"""
Monitor Outputs module - handles 2 independent monitor mixes (PA monitoring, IEM, etc).

Monitor 1 & 2 provide separate output mixes with full EQ, dynamics, and control.
Typical use: Main PA on MAIN 1-2, Monitor mix on MON 1, Broadcast mix on MON 2.

Per-monitor controls:
  - Level (fader)
  - Pan (L/R)
  - Mute
  - EQ (6-band or 8-band)
  - Limiter
  - Dynamics/Compressor
  - Delay
  - Width (stereo width %)
  - Invert (phase invert)
  - Pad (input attenuation)
"""

import asyncio
import logging
from typing import Any, Dict, Optional
from .base import BaseModule
from .utils import parse_wing_float, parse_wing_int, parse_wing_pan, wing_raw_to_db

log = logging.getLogger("wing-monitor")


class MonitorModule(BaseModule):
    """Manages 2 independent monitor outputs with full signal chain control."""

    def __init__(self):
        super().__init__("monitor")
        self.state = self.initialize_state()

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        """Build default state for 2 monitor outputs."""
        state = {}
        for i in range(1, 3):
            mon_id = str(i)
            state[mon_id] = {
                "name": f"MON {i}",
                "fader": 0.75,
                "mute": False,
                "pan": 0.0,
                "invert": False,
                "pad": False,  # -20dB input pad
                "width": 0.0,  # Stereo width %
                # EQ
                "eq": {
                    "on": False,
                    "bands": [
                        {"g": 0, "f": 80, "q": 0.7},      # Band 1 - Low shelf
                        {"g": 0, "f": 150, "q": 0.7},     # Band 2
                        {"g": 0, "f": 300, "q": 0.7},     # Band 3
                        {"g": 0, "f": 800, "q": 0.7},     # Band 4
                        {"g": 0, "f": 2000, "q": 0.7},    # Band 5
                        {"g": 0, "f": 5000, "q": 0.7},    # Band 6
                    ]
                },
                # Limiter
                "limiter": {
                    "on": False,
                    "threshold": -6.0,
                    "attack": 10.0,
                    "release": 100.0,
                },
                # Dynamics
                "dyn": {
                    "on": False,
                    "thr": -20.0,
                    "ratio": "4.0",
                    "att": 10.0,
                    "rel": 100.0,
                    "hld": 0.0,
                    "knee": 0,
                    "gain": 0.0,
                },
                # Delay
                "delay": {
                    "on": False,
                    "time": 0.0,  # milliseconds
                    "mode": "ms",  # ms or feet
                },
            }
        return state

    def handle_osc(self, address: str, *args) -> None:
        """Route OSC messages from Wing to appropriate handler."""
        mon = self._extract_strip_id(address, 2)
        if not mon:
            return

        parts = address.split("/")
        if len(parts) < 4:
            return

        param = parts[3]

        # Basic controls
        if param == "$lvl":
            self._handle_fader(mon, args)
        elif param == "inv":
            self._handle_invert(mon, args)
        elif param == "pan":
            self._handle_pan(mon, args)
        elif param == "mute":
            self._handle_mute(mon, args)
        elif param == "wid":
            self._handle_width(mon, args)
        elif param == "pad":
            self._handle_pad(mon, args)
        # EQ
        elif param == "eq" and len(parts) > 4:
            self._handle_eq(mon, parts, args)
        # Limiter
        elif param == "lim" and len(parts) > 4:
            self._handle_limiter(mon, parts, args)
        # Delay
        elif param == "dly" and len(parts) > 4:
            self._handle_delay(mon, parts, args)

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        """Route WebSocket messages from browser."""
        msg_type = msg.get("type")
        mon = str(msg.get("ch", 1))
        strip = msg.get("strip", "mon")

        if strip != "mon":
            return  # Wrong module

        if msg_type == "fader":
            self._ws_fader(mon, msg)
        elif msg_type == "mute":
            self._ws_mute(mon, msg)
        elif msg_type == "mute_toggle":
            self._ws_mute_toggle(mon, msg)
        elif msg_type == "pan":
            self._ws_pan(mon, msg)
        elif msg_type == "osc":
            self._ws_raw_osc(msg)

    # ── OSC Handlers ──────────────────────────────────────────────────────────

    def _handle_fader(self, mon: str, args) -> None:
        val = parse_wing_float(args)
        strip = self._ensure_strip(mon)
        strip["fader"] = val
        asyncio.create_task(self._broadcast({
            "type": "fader",
            "strip": "mon",
            "ch": mon,
            "value": val,
        }))

    def _handle_mute(self, mon: str, args) -> None:
        val = bool(parse_wing_int(args))
        strip = self._ensure_strip(mon)
        strip["mute"] = val
        asyncio.create_task(self._broadcast({
            "type": "mute",
            "strip": "mon",
            "ch": mon,
            "value": val,
        }))

    def _handle_pan(self, mon: str, args) -> None:
        val = parse_wing_pan(args)
        strip = self._ensure_strip(mon)
        strip["pan"] = val
        asyncio.create_task(self._broadcast({
            "type": "pan",
            "strip": "mon",
            "ch": mon,
            "value": val,
        }))

    def _handle_invert(self, mon: str, args) -> None:
        val = bool(parse_wing_int(args))
        strip = self._ensure_strip(mon)
        strip["invert"] = val
        asyncio.create_task(self._broadcast({
            "type": "invert",
            "strip": "mon",
            "ch": mon,
            "value": val,
        }))

    def _handle_width(self, mon: str, args) -> None:
        val = float(args[0]) if args else 0.0
        strip = self._ensure_strip(mon)
        strip["width"] = val
        asyncio.create_task(self._broadcast({
            "type": "width",
            "strip": "mon",
            "ch": mon,
            "value": val,
        }))

    def _handle_pad(self, mon: str, args) -> None:
        val = bool(parse_wing_int(args))
        strip = self._ensure_strip(mon)
        strip["pad"] = val
        asyncio.create_task(self._broadcast({
            "type": "pad",
            "strip": "mon",
            "ch": mon,
            "value": val,
        }))

    def _handle_eq(self, mon: str, parts: list, args) -> None:
        """Handle /mon/{n}/eq/* parameters."""
        strip = self._ensure_strip(mon)
        eq = strip.setdefault("eq", {"on": False, "bands": []})

        if len(parts) < 5:
            return

        param = parts[4]

        if param == "on":
            eq["on"] = bool(parse_wing_int(args))
            asyncio.create_task(self._broadcast({
                "type": "eq_on",
                "strip": "mon",
                "ch": mon,
                "value": eq["on"],
            }))
        else:
            # Band parameter: 1g, 1f, 1q, etc.
            try:
                band_num = int(param[:-1])
                attr = param[-1]  # g, f, q

                while len(eq["bands"]) < band_num:
                    eq["bands"].append({"g": 0, "f": 1000, "q": 0.7})

                val = parse_wing_float(args) if attr == "f" else float(args[0]) if args else 0.0
                eq["bands"][band_num - 1][attr] = val

                asyncio.create_task(self._broadcast({
                    "type": "eq_band",
                    "strip": "mon",
                    "ch": mon,
                    "band": band_num,
                    "attr": attr,
                    "value": val,
                }))
            except (ValueError, IndexError):
                pass

    def _handle_limiter(self, mon: str, parts: list, args) -> None:
        """Handle /mon/{n}/lim/* parameters (Limiter)."""
        strip = self._ensure_strip(mon)
        lim = strip.setdefault("limiter", {"on": False, "threshold": -6.0, "attack": 10.0, "release": 100.0})

        if len(parts) < 5:
            return

        param = parts[4]

        if param == "on":
            lim["on"] = bool(parse_wing_int(args))
        elif param == "thr":
            lim["threshold"] = float(args[0]) if args else -6.0
        elif param == "att":
            lim["attack"] = float(args[0]) if args else 10.0
        elif param == "rel":
            lim["release"] = float(args[0]) if args else 100.0
        else:
            return

        asyncio.create_task(self._broadcast({
            "type": "limiter",
            "strip": "mon",
            "ch": mon,
            "limiter": lim,
        }))

    def _handle_delay(self, mon: str, parts: list, args) -> None:
        """Handle /mon/{n}/dly/* parameters (Delay)."""
        strip = self._ensure_strip(mon)
        dly = strip.setdefault("delay", {"on": False, "time": 0.0, "mode": "ms"})

        if len(parts) < 5:
            return

        param = parts[4]

        if param == "on":
            dly["on"] = bool(parse_wing_int(args))
        elif param == "time":
            dly["time"] = float(args[0]) if args else 0.0
        elif param == "mode":
            dly["mode"] = str(args[0]) if args else "ms"
        else:
            return

        asyncio.create_task(self._broadcast({
            "type": "delay",
            "strip": "mon",
            "ch": mon,
            "delay": dly,
        }))

    # ── WebSocket Handlers ────────────────────────────────────────────────────

    def _ws_fader(self, mon: str, msg: Dict[str, Any]) -> None:
        val = float(msg.get("value", 0.75))
        path = f"/mon/{mon}/$lvl"
        db_val = wing_raw_to_db(val)
        self._send_osc(path, db_val)
        strip = self._ensure_strip(mon)
        strip["fader"] = val

    def _ws_mute(self, mon: str, msg: Dict[str, Any]) -> None:
        muted = bool(msg.get("value", False))
        path = f"/mon/{mon}/mute"
        self._send_osc(path, 1 if muted else 0)
        strip = self._ensure_strip(mon)
        strip["mute"] = muted

    def _ws_mute_toggle(self, mon: str, msg: Dict[str, Any]) -> None:
        path = f"/mon/{mon}/mute"
        self._send_osc(path, -1)  # Wing toggles on -1

    def _ws_pan(self, mon: str, msg: Dict[str, Any]) -> None:
        val = float(msg.get("value", 0.0))
        path = f"/mon/{mon}/pan"
        self._send_osc(path, val * 100.0)
        strip = self._ensure_strip(mon)
        strip["pan"] = val

    def _ws_raw_osc(self, msg: Dict[str, Any]) -> None:
        """Handle raw OSC message from browser."""
        path = msg.get("path")
        value = msg.get("value")
        if path:
            self._send_osc(path, value)
