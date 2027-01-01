"""
FX module - tracks WING FX slot state and insert routing references.

This module listens to:
  - /fx/{slot}/mdl, /$esrc, /$a_chn, /$a_pos, /$emode
  - /ch|aux|bus/{n}/preins|postins/ins|on

and emits:
  - fx_slot_update (incremental)
  - fx_snapshot (on demand by main websocket bootstrap)
"""

import asyncio
import re
from typing import Any, Dict, Optional, Tuple

from .base import BaseModule
from .utils import parse_wing_int, parse_wing_name


_FX_MODEL_TO_ID = {
    "NONE": None,
    "EXT": None,
    "HALL": "hall-reverb",
    "ROOM": "room-reverb",
    "CHAMBER": "chamber-reverb",
    "PLATE": "plate-reverb",
    "CONCERT": "concert-reverb",
    "AMBI": "ambience",
    "VSS3": "vss3-reverb",
    "V-ROOM": "vintage-room",
    "V-REV": "vintage-reverb",
    "V-PLATE": "vintage-plate",
    "BPLATE": "blue-plate",
    "GATED": "gated-reverb",
    "REVERSE": "reverse-reverb",
    "DEL/REV": "delay-reverb",
    "SHIMMER": "shimmer-reverb",
    "SPRING": "spring-reverb",
    "DIMCRS": "dimension-crs",
    "CHORUS": "stereo-chorus",
    "FLANGER": "stereo-flanger",
    "ST-DL": "stereo-delay",
    "TAP-DL": "ultratap-delay",
    "TAPE-DL": "tape-delay",
    "OILCAN": "oilcan-delay",
    "BBD-DL": "bbd-delay",
    "PITCH": "stereo-pitch",
    "D-PITCH": "dual-pitch",
    "GEQ": "graphic-eq",
    "PIA": "pia-560-geq",
    "DOUBLE": "double-vocal",
    "PCORR": "pitch-fix",
    "LIMITER": "precision-limiter",
    "DE-S2": "2-band-deesser",
    "ENHANCE": "ultra-enhancer",
    "EXCITER": "exciter",
    "P-BASS": "psycho-bass",
    "BODY": "bodyrez",
    "SUB": "sub-octaver",
    "SUB-M": "sub-monster",
    "V-IMG": "velvet-imager",
    "ROTARY": "rotary-speaker",
    "PHASER": "phaser",
    "PANNER": "tremolo-panner",
    "TAPE": "tape-machine",
    "MOOD": "mood-filter",
    "RACKAMP": "rack-amp",
    "UKROCK": "uk-rock-amp",
    "ANGEL": "angel-amp",
    "JAZZC": "jazz-clean-amp",
    "DELUXE": "deluxe-amp",
    "SOUL": "soul-analogue",
    "E88": "even-88-formant",
    "E84": "even-84",
    "F110": "fortissimo-110",
    "PULSAR": "pulsar",
    "MACH4": "mach-eq4",
    "C5-CMB": "combinator",
    "SPKMAN": "speaker-manager",
    "DEQ3": "triple-deq",
    # Channel-strip models share names with existing EQ names; keep raw for UI context.
    "EVEN": "even-strip",
    "VINTAGE": "vintage-strip",
    "BUS": "bus-strip",
    "MASTER": "master-strip",
}

_FX_MODEL_ALIASES = {
    "SOUL ANALOGUE": "SOUL",
    "SOUL ANALOG": "SOUL",
    "SSL CHANNEL STRIP": "SOUL",
    "MASTER CHANNEL STRIP": "MASTER",
    "MASTER CHANNEL-STRIP": "MASTER",
    "MASTER STRIP": "MASTER",
    "MASTER-STRIP": "MASTER",
    "BUS CHANNEL STRIP": "BUS",
    "BUS CHANNEL-STRIP": "BUS",
    "BUS STRIP": "BUS",
    "BUS-STRIP": "BUS",
    "VINTAGE CHANNEL STRIP": "VINTAGE",
    "VINTAGE CHANNEL-STRIP": "VINTAGE",
    "VINTAGE STRIP": "VINTAGE",
    "VINTAGE-STRIP": "VINTAGE",
    "EVEN CHANNEL STRIP": "EVEN",
    "EVEN CHANNEL-STRIP": "EVEN",
    "EVEN STRIP": "EVEN",
    "EVEN-STRIP": "EVEN",
    "SOUL CHANNEL STRIP": "SOUL",
    "SOUL CHANNEL-STRIP": "SOUL",
    "SOUL STRIP": "SOUL",
    "SOUL-STRIP": "SOUL",
}

_FX_ID_TO_MODEL = {
    "hall-reverb": "HALL",
    "room-reverb": "ROOM",
    "chamber-reverb": "CHAMBER",
    "plate-reverb": "PLATE",
    "concert-reverb": "CONCERT",
    "ambience": "AMBI",
    "vss3-reverb": "VSS3",
    "vintage-room": "V-ROOM",
    "vintage-reverb": "V-REV",
    "vintage-plate": "V-PLATE",
    "blue-plate": "BPLATE",
    "gated-reverb": "GATED",
    "reverse-reverb": "REVERSE",
    "delay-reverb": "DEL/REV",
    "shimmer-reverb": "SHIMMER",
    "spring-reverb": "SPRING",
    "dimension-crs": "DIMCRS",
    "stereo-chorus": "CHORUS",
    "stereo-flanger": "FLANGER",
    "stereo-delay": "ST-DL",
    "ultratap-delay": "TAP-DL",
    "tape-delay": "TAPE-DL",
    "oilcan-delay": "OILCAN",
    "bbd-delay": "BBD-DL",
    "stereo-pitch": "PITCH",
    "dual-pitch": "D-PITCH",
    "graphic-eq": "GEQ",
    "pia-560-geq": "PIA",
    "double-vocal": "DOUBLE",
    "pitch-fix": "PCORR",
    "precision-limiter": "LIMITER",
    "2-band-deesser": "DE-S2",
    "ultra-enhancer": "ENHANCE",
    "exciter": "EXCITER",
    "psycho-bass": "P-BASS",
    "bodyrez": "BODY",
    "sub-octaver": "SUB",
    "sub-monster": "SUB-M",
    "velvet-imager": "V-IMG",
    "rotary-speaker": "ROTARY",
    "phaser": "PHASER",
    "tremolo-panner": "PANNER",
    "tape-machine": "TAPE",
    "mood-filter": "MOOD",
    "rack-amp": "RACKAMP",
    "uk-rock-amp": "UKROCK",
    "angel-amp": "ANGEL",
    "jazz-clean-amp": "JAZZC",
    "deluxe-amp": "DELUXE",
    "soul-analogue": "SOUL",
    "even-88-formant": "E88",
    "even-84": "E84",
    "fortissimo-110": "F110",
    "pulsar": "PULSAR",
    "mach-eq4": "MACH4",
    "combinator": "C5-CMB",
    "speaker-manager": "SPKMAN",
    "triple-deq": "DEQ3",
    "even-strip": "EVEN",
    "soul-strip": "SOUL",
    "vintage-strip": "VINTAGE",
    "bus-strip": "BUS",
    "master-strip": "MASTER",
}


class FXModule(BaseModule):
    """Tracks 16 FX slot models and route references inferred from inserts."""

    _INS_RX = re.compile(r"^FX\s*[- ]?\s*(\d{1,2})$", re.IGNORECASE)

    def __init__(self):
        super().__init__("fx")
        self.state = self.initialize_state()
        self._insert_map: Dict[Tuple[str, str, int], Dict[str, Any]] = {}

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        slots: Dict[str, Dict[str, Any]] = {}
        for slot in range(1, 17):
            slots[str(slot)] = {
                "slot": slot,
                "model_raw": "NONE",
                "fx_id": None,
                "loaded": False,
                "fxmix": None,
                "routes": [],
                "engine": {"esrc": None, "a_chn": None, "a_pos": None, "emode": None},
            }
        return slots

    def handle_osc(self, address: str, *args) -> None:
        """Handle /fx/* updates routed by module map."""
        self.observe_osc(address, *args)

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        msg_type = str(msg.get("type") or "")

        if msg_type == "fx_assign_model":
            slot = self._safe_slot(msg.get("slot"))
            fx_id = str(msg.get("fx_id") or "").strip()
            if slot is None or not fx_id:
                return
            model_token = _FX_ID_TO_MODEL.get(fx_id)
            if not model_token:
                return
            self._send_osc(f"/fx/{slot}/mdl", model_token)
            slot_state = self.state[str(slot)]
            slot_state["model_raw"] = model_token
            slot_state["fx_id"] = _FX_MODEL_TO_ID.get(model_token)
            slot_state["loaded"] = model_token not in ("NONE", "EXT", "")
            asyncio.create_task(self._broadcast(self._slot_update_event(slot)))
            return

        if msg_type == "fx_clear_model":
            slot = self._safe_slot(msg.get("slot"))
            if slot is None:
                return
            self._send_osc(f"/fx/{slot}/mdl", "NONE")
            slot_state = self.state[str(slot)]
            slot_state["model_raw"] = "NONE"
            slot_state["fx_id"] = None
            slot_state["loaded"] = False
            asyncio.create_task(self._broadcast(self._slot_update_event(slot)))
            return

        if msg_type == "fx_assign_route":
            slot = self._safe_slot(msg.get("slot"))
            target_type = str(msg.get("target_type") or "").strip().lower()
            target = self._safe_strip(msg.get("target"))
            insert_slot = int(msg.get("insert_slot") or 1)
            if slot is None or target is None or target_type not in ("ch", "bus", "aux") or insert_slot not in (1, 2):
                return
            if target_type == "aux" and insert_slot == 2:
                return

            # Enforce one route per FX slot by clearing existing assignments first.
            slot_state = self.state.get(str(slot)) or {}
            routes = list(slot_state.get("routes", []))
            for route in routes:
                prev_type = str(route.get("target_type") or "").strip().lower()
                prev_target = self._safe_strip(route.get("target"))
                prev_insert = int(route.get("insert_slot") or 1)
                if prev_type not in ("ch", "bus", "aux") or prev_target is None or prev_insert not in (1, 2):
                    continue
                if prev_type == "aux" and prev_insert == 2:
                    continue
                prev_group = "preins" if prev_insert == 1 else "postins"
                self._send_osc(f"/{prev_type}/{prev_target}/{prev_group}/ins", "NONE")
                self._send_osc(f"/{prev_type}/{prev_target}/{prev_group}/on", 0)
                self._remove_route(slot, prev_type, prev_target, prev_insert)

            ins_group = "preins" if insert_slot == 1 else "postins"
            self._send_osc(f"/{target_type}/{target}/{ins_group}/ins", f"FX{slot}")
            self._send_osc(f"/{target_type}/{target}/{ins_group}/on", 1)
            self._upsert_route(slot, target_type, target, insert_slot, True)
            asyncio.create_task(self._broadcast(self._slot_update_event(slot)))
            return

        if msg_type == "fx_remove_route":
            slot = self._safe_slot(msg.get("slot"))
            target_type = str(msg.get("target_type") or "").strip().lower()
            target = self._safe_strip(msg.get("target"))
            insert_slot = int(msg.get("insert_slot") or 1)
            if slot is None or target is None or target_type not in ("ch", "bus", "aux") or insert_slot not in (1, 2):
                return
            if target_type == "aux" and insert_slot == 2:
                return
            ins_group = "preins" if insert_slot == 1 else "postins"
            self._send_osc(f"/{target_type}/{target}/{ins_group}/ins", "NONE")
            self._send_osc(f"/{target_type}/{target}/{ins_group}/on", 0)
            self._remove_route(slot, target_type, target, insert_slot)
            asyncio.create_task(self._broadcast(self._slot_update_event(slot)))
            return

        if msg_type == "fx_set_slot_routes_enabled":
            slot = self._safe_slot(msg.get("slot"))
            if slot is None:
                return
            enabled = bool(msg.get("enabled"))
            slot_state = self.state.get(str(slot)) or {}
            routes = list(slot_state.get("routes", []))
            if not routes:
                return

            for route in routes:
                target_type = str(route.get("target_type") or "").strip().lower()
                target = self._safe_strip(route.get("target"))
                insert_slot = int(route.get("insert_slot") or 1)
                if target_type not in ("ch", "bus", "aux") or target is None or insert_slot not in (1, 2):
                    continue
                if target_type == "aux" and insert_slot == 2:
                    continue
                ins_group = "preins" if insert_slot == 1 else "postins"
                self._send_osc(f"/{target_type}/{target}/{ins_group}/on", 1 if enabled else 0)
                self._upsert_route(slot, target_type, target, insert_slot, enabled)

            asyncio.create_task(self._broadcast(self._slot_update_event(slot)))
            return

    def observe_osc(self, address: str, *args) -> None:
        """Observe raw OSC updates from any strip for FX route inference."""
        parts = address.split("/")
        if len(parts) < 4:
            return

        root = parts[1]
        if root == "fx":
            self._handle_fx_path(parts, args)
            return

        if root in ("ch", "aux", "bus") and len(parts) >= 5 and parts[3] in ("preins", "postins"):
            self._handle_insert_path(root, parts, args)

    def build_snapshot_event(self) -> Dict[str, Any]:
        return {
            "type": "fx_snapshot",
            "slots": {str(i): self._slot_payload(i) for i in range(1, 17)},
        }

    def _handle_fx_path(self, parts: list[str], args: tuple[Any, ...]) -> None:
        slot = self._safe_slot(parts[2])
        if slot is None:
            return

        key = parts[3] if len(parts) > 3 else ""
        slot_state = self.state[str(slot)]
        changed = False

        if key == "mdl":
            raw = parse_wing_name(args).strip() if args else "NONE"
            normalized = self._normalize_model_token(raw)
            fx_id = _FX_MODEL_TO_ID.get(normalized)
            loaded = normalized not in ("", "NONE", "EXT")
            if slot_state.get("model_raw") != raw:
                slot_state["model_raw"] = raw
                changed = True
            if slot_state.get("fx_id") != fx_id:
                slot_state["fx_id"] = fx_id
                changed = True
            if bool(slot_state.get("loaded")) != loaded:
                slot_state["loaded"] = loaded
                changed = True
        elif key == "fxmix":
            val = self._safe_float(args)
            if slot_state.get("fxmix") != val:
                slot_state["fxmix"] = val
                changed = True
        elif key in ("$esrc", "$a_chn", "$a_pos", "$emode"):
            ival = parse_wing_int(args)
            eng_key = key[1:]
            if slot_state["engine"].get(eng_key) != ival:
                slot_state["engine"][eng_key] = ival
                changed = True

        if changed:
            asyncio.create_task(self._broadcast(self._slot_update_event(slot)))

    def _handle_insert_path(self, root: str, parts: list[str], args: tuple[Any, ...]) -> None:
        strip_no = self._safe_strip(parts[2])
        if strip_no is None:
            return

        insert_group = parts[3]
        insert_key = parts[4] if len(parts) > 4 else ""
        insert_slot = 1 if insert_group == "preins" else 2
        target_key = (root, strip_no, insert_slot)

        rec = self._insert_map.setdefault(target_key, {"slot": None, "enabled": False})
        changed_slots: set[int] = set()

        if insert_key == "ins":
            fx_slot = self._slot_from_insert_type(args[0] if args else "")
            prev_slot = rec.get("slot")
            if prev_slot and prev_slot != fx_slot:
                self._remove_route(prev_slot, root, strip_no, insert_slot)
                changed_slots.add(prev_slot)
            rec["slot"] = fx_slot
            if fx_slot:
                self._upsert_route(fx_slot, root, strip_no, insert_slot, bool(rec.get("enabled")))
                changed_slots.add(fx_slot)
        elif insert_key == "on":
            rec["enabled"] = bool(parse_wing_int(args))
            fx_slot = rec.get("slot")
            if fx_slot:
                self._upsert_route(fx_slot, root, strip_no, insert_slot, bool(rec.get("enabled")))
                changed_slots.add(fx_slot)
        else:
            return

        for slot in sorted(changed_slots):
            asyncio.create_task(self._broadcast(self._slot_update_event(slot)))

    def _slot_update_event(self, slot: int) -> Dict[str, Any]:
        payload = self._slot_payload(slot)
        payload.update({"type": "fx_slot_update", "slot": slot})
        return payload

    def _slot_payload(self, slot: int) -> Dict[str, Any]:
        slot_state = self.state.get(str(slot), {})
        return {
            "fx_id": slot_state.get("fx_id"),
            "model_raw": slot_state.get("model_raw"),
            "loaded": bool(slot_state.get("loaded")),
            "fxmix": slot_state.get("fxmix"),
            "routes": list(slot_state.get("routes", [])),
            "engine": dict(slot_state.get("engine", {})),
        }

    def _upsert_route(self, fx_slot: int, target_type: str, target: str, insert_slot: int, enabled: bool) -> None:
        slot_state = self.state.get(str(fx_slot))
        if not slot_state:
            return
        routes = slot_state.setdefault("routes", [])
        for route in routes:
            if route.get("target_type") == target_type and str(route.get("target")) == str(target) and int(route.get("insert_slot", 0)) == insert_slot:
                route["enabled"] = bool(enabled)
                return
        routes.append({
            "target_type": target_type,
            "target": int(target),
            "insert_slot": insert_slot,
            "enabled": bool(enabled),
        })

    def _normalize_model_token(self, raw: Any) -> str:
        text = str(raw or "").replace("\x00", "").strip()
        if not text:
            return "NONE"
        upper = text.upper()
        if upper in _FX_MODEL_TO_ID:
            return upper
        compact = re.sub(r"[^A-Z0-9]+", " ", upper).strip()
        if compact in _FX_MODEL_TO_ID:
            return compact
        alias = _FX_MODEL_ALIASES.get(compact)
        if alias:
            return alias
        compact_no_space = compact.replace(" ", "")
        if compact_no_space in _FX_MODEL_TO_ID:
            return compact_no_space
        return upper

    def _remove_route(self, fx_slot: int, target_type: str, target: str, insert_slot: int) -> None:
        slot_state = self.state.get(str(fx_slot))
        if not slot_state:
            return
        routes = slot_state.setdefault("routes", [])
        slot_state["routes"] = [
            r for r in routes
            if not (
                r.get("target_type") == target_type
                and str(r.get("target")) == str(target)
                and int(r.get("insert_slot", 0)) == insert_slot
            )
        ]

    def _slot_from_insert_type(self, value: Any) -> Optional[int]:
        text = str(value or "").strip().upper()
        if not text or text == "NONE":
            return None
        m = self._INS_RX.match(text)
        if not m:
            return None
        slot = self._safe_slot(m.group(1))
        return slot

    @staticmethod
    def _safe_slot(value: Any) -> Optional[int]:
        try:
            slot = int(value)
        except (TypeError, ValueError):
            return None
        return slot if 1 <= slot <= 16 else None

    @staticmethod
    def _safe_strip(value: Any) -> Optional[str]:
        try:
            v = int(value)
            if v < 1:
                return None
            return str(v)
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _safe_float(args: tuple[Any, ...]) -> Optional[float]:
        if not args:
            return None
        if isinstance(args[0], str) and len(args) >= 2:
            try:
                return float(args[1])
            except (TypeError, ValueError):
                return None
        try:
            return float(args[0])
        except (TypeError, ValueError):
            return None
