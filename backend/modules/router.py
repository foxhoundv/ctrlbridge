"""
CtrlBridge Router - Central message dispatcher.

Bidirectional routing:
  Wing (OSC) → Router → identify module → call handle_osc() → broadcast
  Wing (NRP) → Router hash registry → resolve OSC path → module routing
  Browser (WebSocket) → Router → identify module → call handle_websocket() → send OSC
"""

import asyncio
import inspect
import json
import logging
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, Optional

from pythonosc.dispatcher import Dispatcher

log = logging.getLogger("wing-router")


CONTROL_MESSAGE_TYPES = {
    "fader",
    "mute",
    "mute_toggle",
    "pan",
    "name",
    "solo",
    "solo_config",
    "osc",
}


class Router:
    """
    Central dispatcher that routes messages between Wing transports, browser
    websocket messages, and mixer modules.

    The router also owns the shared NRP hash registry so hash discovery,
    persistence, and unknown-hash capture live in one place instead of global
    state in main.py.
    """

    MODULE_MAP = {
        "auth": "auth",
        "ch": "channels",
        "aux": "aux",
        "bus": "buses",
        "main": "main",
        "mtx": "matrix",
        "dca": "dca",
        "mgrp": "mute_groups",
        "fx": "fx",
        "io": "io",
        "mon": "monitor",
        "cfg": "solo_config",
    }

    def __init__(
        self,
        auth_service: Optional[Any] = None,
        hash_cache_file: Optional[Path] = None,
        unknown_hashes_file: Optional[Path] = None,
        static_hash_files: Optional[list[Path]] = None,
    ):
        self.modules: Dict[str, Any] = {}
        self.osc_dispatcher = Dispatcher()
        self.broadcast_callback: Optional[Callable] = None
        self.osc_send_callback: Optional[Callable] = None
        self.auth_service = auth_service
        self.hash_cache_file = Path(hash_cache_file) if hash_cache_file else None
        self.unknown_hashes_file = Path(unknown_hashes_file) if unknown_hashes_file else None
        self.static_hash_files = [Path(p) for p in (static_hash_files or []) if p]
        self._hash_lock = threading.Lock()
        self._hash_to_path: Dict[int, str] = {}
        self._path_to_hash: Dict[str, int] = {}
        self._dump_seq: list[tuple[int, float]] = []
        self._dump_capturing = False
        self._last_unknown_export = 0.0
        self._pending_unknown: Dict[int, tuple] = {}
        self._unknown_lock = threading.Lock()
        self._unknown_export_running = False
        self.last_static_hash_source: Optional[str] = None
        self.last_static_hash_count: int = 0

    def register_module(self, module_name: str, module_instance: Any) -> None:
        self.modules[module_name] = module_instance
        module_instance.register_broadcast(self._broadcast)
        module_instance.register_osc_send(self._send_osc)
        log.info(f"Registered module: {module_name}")

    def register_broadcast(self, callback: Callable) -> None:
        self.broadcast_callback = callback
        log.info("Registered broadcast callback")

    def register_osc_send(self, callback: Callable) -> None:
        self.osc_send_callback = callback
        log.info("Registered OSC send callback")

    async def _broadcast(self, payload: Dict[str, Any]) -> None:
        if self.broadcast_callback:
            await self.broadcast_callback(payload)

    def _send_osc(self, address: str, value: Any) -> None:
        if self.osc_send_callback:
            self.osc_send_callback(address, value)

    def load_hash_registry(self) -> int:
        loaded: Dict[int, str] = {}

        if self.auth_service:
            try:
                loaded.update(self.auth_service.load_hash_registry())
            except Exception as exc:
                log.warning(f"[NRP] Failed to load hash registry from database: {exc}")

        if self.hash_cache_file and self.hash_cache_file.exists():
            try:
                data = json.loads(self.hash_cache_file.read_text(encoding="utf-8"))
                for key, value in data.items():
                    loaded[int(key, 16)] = value
            except Exception as exc:
                log.warning(f"[NRP] Failed to load hash cache {self.hash_cache_file}: {exc}")

        if loaded:
            with self._hash_lock:
                self._hash_to_path.update(loaded)
                for param_hash, osc_path in loaded.items():
                    self._path_to_hash[str(osc_path)] = int(param_hash)
            if self.auth_service:
                self.auth_service.save_hash_mappings(loaded, source="cache-bootstrap")
        return len(loaded)

    def _resolve_static_hash_files(self) -> list[Path]:
        resolved: list[Path] = []
        seen: set[str] = set()
        for candidate in self.static_hash_files:
            try:
                p = Path(candidate)
                key = str(p.resolve()) if p.exists() else str(p)
            except Exception:
                p = Path(candidate)
                key = str(p)
            if key in seen:
                continue
            seen.add(key)
            if p.exists() and p.is_file():
                resolved.append(p)
        return resolved

    def load_static_hash_registry(self) -> int:
        mappings: Dict[int, str] = {}
        loaded_sources: list[str] = []

        for source_file in self._resolve_static_hash_files():
            try:
                payload = json.loads(source_file.read_text(encoding="utf-8"))
            except Exception as exc:
                log.warning(f"[NRP] Could not read static hash file {source_file}: {exc}")
                continue

            rows = payload.get("hashes") if isinstance(payload, dict) else None
            if not isinstance(rows, list):
                log.warning(f"[NRP] Static hash file has unexpected format: {source_file}")
                continue

            before = len(mappings)
            for row in rows:
                if not isinstance(row, dict):
                    continue
                osc_path = str(row.get("path") or "").strip()
                hash_text = str(row.get("hash") or "").strip().lower()
                if not osc_path or not hash_text.startswith("0x"):
                    continue
                try:
                    mappings[int(hash_text, 16)] = osc_path
                except Exception:
                    continue

            if len(mappings) > before:
                loaded_sources.append(str(source_file))

        if not mappings:
            self.last_static_hash_count = 0
            self.last_static_hash_source = None
            return 0

        saved = self.register_hash_mappings(mappings, source="wing-data-tree")
        self.last_static_hash_count = saved
        self.last_static_hash_source = ", ".join(loaded_sources) if loaded_sources else None
        if saved and self.last_static_hash_source:
            log.info(f"[NRP] Loaded {saved} static hash mappings from {self.last_static_hash_source}")
        return saved

    def bootstrap_hash_registry(self) -> Dict[str, Any]:
        persisted = self.load_hash_registry()
        static = self.load_static_hash_registry()
        return {
            "persisted": persisted,
            "static": static,
            "total": persisted + static,
            "static_source": self.last_static_hash_source,
        }

    def save_hash_cache(self) -> None:
        if not self.hash_cache_file:
            return
        try:
            self.hash_cache_file.parent.mkdir(parents=True, exist_ok=True)
            with self._hash_lock:
                payload = {f"0x{param_hash:08x}": path for param_hash, path in sorted(self._hash_to_path.items())}
            tmp = self.hash_cache_file.with_suffix(self.hash_cache_file.suffix + ".tmp")
            tmp.write_text(json.dumps(payload, sort_keys=True, indent=2), encoding="utf-8")
            tmp.replace(self.hash_cache_file)
        except Exception as exc:
            log.warning(f"[NRP] Failed to save hash cache {self.hash_cache_file}: {exc}")

    def register_hash_mappings(self, mappings: Dict[int, str], source: str = "runtime") -> int:
        clean = {int(param_hash): str(osc_path) for param_hash, osc_path in mappings.items() if osc_path}
        if not clean:
            return 0
        with self._hash_lock:
            self._hash_to_path.update(clean)
            for param_hash, osc_path in clean.items():
                self._path_to_hash[osc_path] = param_hash
        if self.auth_service:
            self.auth_service.save_hash_mappings(clean, source=source)
        self.save_hash_cache()
        self.export_unknown_hashes(force=True)
        return len(clean)

    def start_dump_capture(self) -> None:
        # Phase 2: dump-correlation learning is disabled; static hash files are authoritative.
        with self._hash_lock:
            self._dump_seq.clear()
            self._dump_capturing = False

    def is_dump_capturing(self) -> bool:
        return False

    def capture_dump_value(self, param_hash: int, value: Any, value_type: str) -> None:
        # Phase 2: no runtime dump capture.
        return

    def finish_dump_capture(self, known_paths: list[str], source: str = "initial-dump") -> int:
        log.info("[NRP] Dump-correlation is disabled (Phase 2 static-hash mode)")
        with self._hash_lock:
            self._dump_seq.clear()
            self._dump_capturing = False
        return 0

    def resolve_hash(self, param_hash: int) -> Optional[str]:
        with self._hash_lock:
            return self._hash_to_path.get(int(param_hash))

    def resolve_path_hash(self, osc_path: str) -> Optional[int]:
        with self._hash_lock:
            return self._path_to_hash.get(str(osc_path))

    def route_audio_change(self, param_hash: int, value: Any, value_type: str) -> bool:
        osc_path = self.resolve_hash(param_hash)
        if not osc_path:
            if self.auth_service:
                # Buffered: a synchronous SQLite write per event stalls the event loop.
                with self._unknown_lock:
                    prev = self._pending_unknown.get(int(param_hash))
                    count = (prev[0] if prev else 0) + 1
                    self._pending_unknown[int(param_hash)] = (count, value_type, value)
            self.export_unknown_hashes()
            return False

        if value_type == "float":
            args = (float(value),)
        elif value_type == "raw":
            raw = float(value)
            args = ("nrp", raw, raw) if osc_path.endswith("/fdr") else (raw,)
        elif value_type == "int":
            args = (int(value),)
        else:
            log.warning(f"[NRP] Unknown value type: {value_type}")
            return False

        self.route_osc(osc_path, *args)
        return True

    def export_unknown_hashes(self, force: bool = False) -> None:
        if not self.auth_service or not self.unknown_hashes_file:
            return
        now = time.monotonic()
        if not force:
            if now - self._last_unknown_export < 30.0 or self._unknown_export_running:
                return
            self._last_unknown_export = now
            self._unknown_export_running = True
            # Reading the table and rewriting the file is slow; keep it off the event loop.
            threading.Thread(target=self._export_unknown_hashes_bg, daemon=True).start()
            return
        self._last_unknown_export = now
        self._write_unknown_export()

    def _export_unknown_hashes_bg(self) -> None:
        try:
            self._write_unknown_export()
        except Exception as exc:
            log.warning(f"[NRP] Unknown-hash export failed: {exc}")
        finally:
            self._unknown_export_running = False

    def _write_unknown_export(self) -> None:
        with self._unknown_lock:
            pending, self._pending_unknown = self._pending_unknown, {}
        if pending:
            self.auth_service.record_unknown_hashes(pending)
        unknown_rows = self.auth_service.list_unknown_hashes()
        self.unknown_hashes_file.parent.mkdir(parents=True, exist_ok=True)

        lines = [
            "# Unresolved NRP Hashes",
            "",
            "Auto-generated from runtime unknown hash sightings.",
            "Remove entries from this file by resolving and persisting their hash mappings.",
            "",
        ]
        if not unknown_rows:
            lines.extend([
                "No unresolved hashes are currently recorded.",
                "",
            ])
        else:
            lines.extend([
                "| Hash | Value Type | Last Value | Samples | First Seen | Last Seen |",
                "| --- | --- | --- | ---: | --- | --- |",
            ])
            for row in unknown_rows:
                lines.append(
                    f"| {row['param_hash_hex']} | {row['last_value_type']} | {row['last_value_repr']} | {row['sample_count']} | {row['first_seen_at']} | {row['last_seen_at']} |"
                )
            lines.append("")

        self.unknown_hashes_file.write_text("\n".join(lines), encoding="utf-8")

    def _module_name_for_osc(self, address: str) -> Optional[str]:
        if not address or address[0] != "/":
            log.warning(f"Invalid OSC address: {address}")
            return None
        parts = address.split("/")
        if len(parts) < 2:
            log.debug(f"OSC address too short: {address}")
            return None
        prefix = parts[1]
        module_name = self.MODULE_MAP.get(prefix)
        if not module_name:
            log.debug(f"Unhandled OSC prefix: {prefix} in {address}")
        return module_name

    def _module_name_for_strip(self, strip: str) -> Optional[str]:
        module_name = self.MODULE_MAP.get(strip)
        if not module_name:
            log.debug(f"Unknown strip type: {strip}")
        return module_name

    def route_osc(self, address: str, *args) -> None:
        module_name = self._module_name_for_osc(address)
        if not module_name:
            return
        module = self.modules.get(module_name)
        if not module:
            log.warning(f"Module not registered: {module_name}")
            return
        try:
            module.handle_osc(address, *args)
        except Exception as exc:
            log.error(f"Error in module {module_name} handle_osc({address}): {exc}")

        # Cross-forward channel/bus/aux insert paths to the FX module so it can
        # track which strips reference each FX slot (for route state inference).
        if module_name in ("channels", "buses", "aux"):
            parts = address.split("/")
            if len(parts) >= 5 and parts[3] in ("preins", "postins"):
                fx_module = self.modules.get("fx")
                if fx_module:
                    try:
                        fx_module.handle_osc(address, *args)
                    except Exception as exc:
                        log.error(f"Error forwarding insert to fx module ({address}): {exc}")

    def _has_permission(self, user: Dict[str, Any], msg: Dict[str, Any]) -> bool:
        if user.get("role") == "admin":
            return True

        permissions = user.get("permissions") or {}
        msg_type = str(msg.get("type") or "")
        strip = str(msg.get("strip") or "")

        # Non-control messages are allowed and handled upstream.
        if msg_type not in CONTROL_MESSAGE_TYPES:
            return True

        # Legacy full-control role support.
        if permissions.get("mixer:all") is True:
            return True

        if msg_type == "fader":
            return permissions.get("send:fader") is True

        if msg_type in ("mute", "mute_toggle"):
            return permissions.get("send:mute") is True

        if msg_type in ("pan", "name", "solo", "solo_config"):
            if strip == "mon" and permissions.get("monitor:all") is True:
                return True
            return permissions.get("strip_config:change") is True

        if msg_type == "osc":
            # Frontend sends key "path"; some older callers may use "address" — accept both.
            address = str(msg.get("address") or msg.get("path") or "")
            if not address:
                return False
            if "/send/" in address or address.startswith("/io/") or address.startswith("/cards/"):
                return permissions.get("routing:change") is True
            if address.endswith("/fdr"):
                return permissions.get("send:fader") is True
            if address.endswith("/mute"):
                return permissions.get("send:mute") is True
            if strip == "mon" and permissions.get("monitor:all") is True:
                return True
            return permissions.get("strip_config:change") is True

        return False

    async def route_websocket(self, msg: Dict[str, Any], user: Optional[Dict[str, Any]] = None) -> None:
        msg_type = msg.get("type")
        if not msg_type:
            log.debug("WebSocket message missing 'type'")
            return

        if not user:
            raise PermissionError("Authentication required")

        if not self._has_permission(user, msg):
            raise PermissionError("Insufficient permissions")

        strip = msg.get("strip", "ch")
        module_name = self._module_name_for_strip(strip)
        if not module_name:
            return

        module = self.modules.get(module_name)
        if not module:
            log.warning(f"Module not registered: {module_name}")
            return

        try:
            await self._dispatch_websocket(module, msg)
        except Exception as exc:
            log.error(f"Error in module {module_name} handle_websocket: {exc}")

    async def _dispatch_websocket(self, module: Any, msg: Dict[str, Any]) -> None:
        try:
            if inspect.iscoroutinefunction(module.handle_websocket):
                await module.handle_websocket(msg)
            else:
                module.handle_websocket(msg)
        except TypeError:
            module.handle_websocket(msg)

    def get_full_state(self) -> Dict[str, Dict[str, Any]]:
        result = {}
        for module_name, module in self.modules.items():
            result[module_name] = module.get_state()
        return result

    async def on_wing_connect(self) -> None:
        log.info("Wing connected, notifying modules...")
        for module_name, module in self.modules.items():
            try:
                await module.on_wing_connect()
            except Exception as exc:
                log.error(f"Module {module_name} on_wing_connect failed: {exc}")
