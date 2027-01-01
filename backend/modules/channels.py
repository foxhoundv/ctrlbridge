"""
Channel module - handles 40 input channels with full signal chain control.
"""

import asyncio
import logging
from typing import Any, Dict, Optional
from .base import BaseModule
from .utils import parse_wing_float, parse_wing_int, parse_wing_pan, parse_wing_name, wing_raw_to_db

log = logging.getLogger("wing-channel")


class ChannelModule(BaseModule):
    """Manages 40 input channels with faders, mutes, pans, EQ, dynamics, gate, sends, inserts."""

    def __init__(self):
        super().__init__("channels")
        self.state = self.initialize_state()

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        """Build default state for all 40 channels."""
        state = {}
        for i in range(1, 41):
            ch_id = str(i)
            state[ch_id] = {
                "name": f"CH {i}",
                "fader": 0.75,
                "mute": False,
                "solo": False,
                "pan": 0.0,
                "icon": 0,
                "color": 0,
                # EQ
                "eq": {"on": False, "bands": [{"g": 0, "f": 1000, "q": 0.7} for _ in range(6)]},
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
                # Gate
                "gate": {
                    "on": False,
                    "thr": -40.0,
                    "range": 60.0,
                    "att": 0.0,
                    "rel": 100.0,
                    "hld": 0.0,
                },
                # Sends to buses
                "sends": {str(b): {"on": False, "lvl": 0.75} for b in range(1, 17)},
                # Inserts
                "ins1": {"on": False, "type": "NONE"},
                "ins2": {"on": False, "type": "NONE"},
                # Input options
                "gain": 0.0,
                "trim": 0.0,
                "phantom": False,
                "invert": False,
                "delay": False,
                "delay_time": 0.0,
                "locut": False,
                "locut_freq": 80.0,
                "hicut": False,
                "hicut_freq": 18000.0,
                "tilt": False,
                # Input patch connection — raw value from Wing (/ch/{n}/in/conn)
                # Format is hardware-determined; may be a string like "A 7" or an integer index.
                "in_conn": None,
                "in_conn_grp": None,
                "in_conn_in": None,
                "in_alt_conn": None,
                "in_alt_conn_grp": None,
                "in_alt_conn_in": None,
                "in_alt_selected": None,
            }
        return state

    def handle_osc(self, address: str, *args) -> None:
        """Route OSC messages from Wing to appropriate handler."""
        ch = self._extract_strip_id(address, 2)
        if not ch:
            return

        parts = address.split("/")
        if len(parts) < 4:
            return

        param = parts[3]  # fdr, mute, pan, name, etc.
        is_name_param = (
            param in ("$name", "name")
            or (param == "config" and len(parts) > 4 and parts[4] in ("$name", "name"))
        )
        display_param = parts[4] if param == "config" and len(parts) > 4 else param
        if display_param in ("name", "$name", "col", "$col", "icon", "$icon"):
            field = display_param.lstrip("$")
            strip = self._ensure_strip(ch)
            if display_param.startswith("$"):
                strip[f"_effective_{field}"] = True
            elif strip.get(f"_effective_{field}"):
                self._send_osc(f"/ch/{ch}/${field}", None)
                return

        # Fader
        if param == "fdr":
            self._handle_fader(ch, args)
        # Mute
        elif param == "mute":
            self._handle_mute(ch, args)
        # Pan
        elif param == "pan":
            self._handle_pan(ch, args)
        # Name
        elif is_name_param:
            self._handle_name(ch, args)
        # Solo
        elif param == "$solo":
            self._handle_solo(ch, args)
        # Icon/color
        elif param in ("icon", "$icon"):
            self._handle_icon(ch, args)
        elif param in ("col", "$col"):
            self._handle_color(ch, args)
        # Input connection patch (/ch/{n}/in/conn/grp, /ch/{n}/in/conn/in)
        elif param == "in" and len(parts) >= 6 and parts[4] == "conn":
            self._handle_input_conn_param(ch, parts[5], args)
        # Input options (/ch/{n}/in/set/$g, /ch/{n}/in/set/$vph, etc.)
        elif param == "in" and len(parts) > 5:
            self._handle_input_option(ch, parts, args)
        # Input connection patch (/ch/{n}/in/conn)
        elif param == "in" and len(parts) == 5 and parts[4] == "conn":
            self._handle_input_conn(ch, args)
        # Filter options
        elif param == "flt" and len(parts) > 4:
            self._handle_filter(ch, parts, args)
        # EQ
        elif param == "eq" and len(parts) > 4:
            self._handle_eq(ch, parts, args)
        # Dynamics
        elif param == "dyn" and len(parts) > 4:
            self._handle_dyn(ch, parts, args)
        # Gate
        elif param == "gate" and len(parts) > 4:
            self._handle_gate(ch, parts, args)
        # Sends
        elif param == "send" and len(parts) > 5:
            self._handle_send(ch, parts, args)
        # Inserts
        elif param in ("preins", "postins") and len(parts) > 4:
            self._handle_insert(ch, param, parts, args)

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        """Route WebSocket messages from browser."""
        msg_type = msg.get("type")
        ch = str(msg.get("ch", 1))
        strip = msg.get("strip", "ch")

        if strip != "ch":
            return  # Wrong module

        if msg_type == "fader":
            self._ws_fader(ch, msg)
        elif msg_type == "mute":
            self._ws_mute(ch, msg)
        elif msg_type == "mute_toggle":
            self._ws_mute_toggle(ch, msg)
        elif msg_type == "pan":
            self._ws_pan(ch, msg)
        elif msg_type == "name":
            self._ws_name(ch, msg)
        elif msg_type == "solo":
            self._ws_solo(ch, msg)
        elif msg_type == "osc":
            self._ws_raw_osc(msg)

    # ── OSC Handlers ──────────────────────────────────────────────────────────

    def _handle_fader(self, ch: str, args) -> None:
        val = parse_wing_float(args)
        strip = self._ensure_strip(ch)
        strip["fader"] = val
        asyncio.create_task(self._broadcast({
            "type": "fader",
            "strip": "ch",
            "ch": ch,
            "value": val,
        }))

    def _handle_mute(self, ch: str, args) -> None:
        val = bool(parse_wing_int(args))
        strip = self._ensure_strip(ch)
        strip["mute"] = val
        asyncio.create_task(self._broadcast({
            "type": "mute",
            "strip": "ch",
            "ch": ch,
            "value": val,
        }))

    def _handle_pan(self, ch: str, args) -> None:
        val = parse_wing_pan(args)
        strip = self._ensure_strip(ch)
        strip["pan"] = val
        asyncio.create_task(self._broadcast({
            "type": "pan",
            "strip": "ch",
            "ch": ch,
            "value": val,
        }))

    def _handle_name(self, ch: str, args) -> None:
        if not args:
            return
        name = parse_wing_name(args)
        strip = self._ensure_strip(ch)
        strip["name"] = name
        asyncio.create_task(self._broadcast({
            "type": "name",
            "strip": "ch",
            "ch": ch,
            "value": name,
        }))

    def _handle_solo(self, ch: str, args) -> None:
        val = bool(parse_wing_int(args))
        strip = self._ensure_strip(ch)
        strip["solo"] = val
        asyncio.create_task(self._broadcast({
            "type": "solo",
            "strip": "ch",
            "ch": ch,
            "value": val,
        }))

    def _handle_icon(self, ch: str, args) -> None:
        val = parse_wing_int(args)
        strip = self._ensure_strip(ch)
        strip["icon"] = val
        asyncio.create_task(self._broadcast({
            "type": "icon",
            "strip": "ch",
            "ch": ch,
            "value": val,
        }))

    def _handle_color(self, ch: str, args) -> None:
        val = parse_wing_int(args)
        strip = self._ensure_strip(ch)
        strip["color"] = val
        asyncio.create_task(self._broadcast({
            "type": "color",
            "strip": "ch",
            "ch": ch,
            "value": val,
        }))

    def _handle_input_option(self, ch: str, parts: list, args) -> None:
        """Handle /ch/{n}/in/set/* parameters."""
        if len(parts) < 6:
            return
        param = parts[5]  # $g, trim, $vph, inv, dlyon, dly
        strip = self._ensure_strip(ch)

        if param == "$g":
            val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 0.0
            strip["gain"] = val
            key = "gain"
        elif param == "trim":
            val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 0.0
            strip["trim"] = val
            key = "trim"
        elif param == "$vph":
            val = bool(parse_wing_int(args))
            strip["phantom"] = val
            key = "phantom"
        elif param == "inv":
            val = bool(parse_wing_int(args))
            strip["invert"] = val
            key = "invert"
        elif param == "dlyon":
            val = bool(parse_wing_int(args))
            strip["delay"] = val
            key = "delay"
        elif param == "dly":
            val = float(args[1]) if isinstance(args[0], str) and len(args) >= 2 else float(args[0]) if args else 0.0
            strip["delay_time"] = val
            key = "delay_time"
        elif param == "altsrc":
            if not args:
                return
            strip["in_alt_selected"] = bool(parse_wing_int(args))
            self._publish_input_conn(ch)
            return
        else:
            return

        asyncio.create_task(self._broadcast({
            "type": "input_options",
            "strip": "ch",
            "ch": ch,
            "key": key,
            "value": strip[key],
        }))

    def _handle_input_conn(self, ch: str, args) -> None:
        """Handle /ch/{n}/in/conn — channel input patch connection.

        The raw value from Wing encodes which physical input feeds this channel.
        It may be a string (e.g. "A 7", "LCL 3") or an integer flat-index;
        the format is determined by the Wing firmware.
        """
        raw = args[0] if args else None
        if raw is None:
            return
        strip = self._ensure_strip(ch)
        strip["in_conn"] = str(raw) if not isinstance(raw, str) else raw
        asyncio.create_task(self._broadcast({
            "type": "ch_in_conn",
            "ch": ch,
            "value": strip["in_conn"],
        }))

    def _handle_input_conn_param(self, ch: str, conn_param: str, args) -> None:
        """Handle /ch/{n}/in/conn/{param} nested input routing fields."""
        strip = self._ensure_strip(ch)
        p = str(conn_param or "").lower()

        if p in ("grp", "altgrp"):
            raw = args[0] if args else None
            if raw is None:
                return
            strip["in_alt_conn_grp" if p == "altgrp" else "in_conn_grp"] = str(raw).strip().upper()
        elif p in ("in", "altin"):
            in_num = 0
            first = args[0] if args else None
            if isinstance(first, str):
                token = first.strip()
                if token.isdigit():
                    in_num = int(token)
            if in_num <= 0:
                raw_idx = int(parse_wing_int(args))
                in_num = raw_idx + 1 if raw_idx >= 0 else 0
            strip["in_alt_conn_in" if p == "altin" else "in_conn_in"] = in_num
        else:
            return

        self._publish_input_conn(ch)

    def _publish_input_conn(self, ch: str) -> None:
        strip = self._ensure_strip(ch)
        for prefix, target in (("in_conn", "in_main_conn"), ("in_alt_conn", "in_alt_conn")):
            grp = str(strip.get(f"{prefix}_grp") or "").strip().upper()
            inp = int(strip.get(f"{prefix}_in") or 0)
            if grp:
                strip[target] = f"{grp} {inp}" if inp > 0 and grp != "OFF" else grp

        if strip.get("in_alt_selected") is True:
            strip["in_conn"] = strip.get("in_alt_conn")
        else:
            strip["in_conn"] = strip.get("in_main_conn")
        asyncio.create_task(self._broadcast({
            "type": "ch_in_conn",
            "ch": ch,
            "value": strip["in_conn"],
            "alt_selected": strip.get("in_alt_selected"),
        }))

    def _handle_filter(self, ch: str, parts: list, args) -> None:
        """Handle /ch/{n}/flt/* parameters."""
        if len(parts) < 5:
            return
        param = parts[4]
        strip = self._ensure_strip(ch)

        if param == "lc":
            val = bool(parse_wing_int(args))
            strip["locut"] = val
            key = "locut"
        elif param == "lcf":
            val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 80.0
            strip["locut_freq"] = val
            key = "locut_freq"
        elif param == "hc":
            val = bool(parse_wing_int(args))
            strip["hicut"] = val
            key = "hicut"
        elif param == "hcf":
            val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 18000.0
            strip["hicut_freq"] = val
            key = "hicut_freq"
        elif param == "tf":
            val = bool(parse_wing_int(args))
            strip["tilt"] = val
            key = "tilt"
        else:
            return

        asyncio.create_task(self._broadcast({
            "type": "input_options",
            "strip": "ch",
            "ch": ch,
            "key": key,
            "value": strip.get(key),
        }))

    def _handle_eq(self, ch: str, parts: list, args) -> None:
        """Handle /ch/{n}/eq/* parameters."""
        strip = self._ensure_strip(ch)
        eq = strip.setdefault("eq", {"on": False, "bands": []})

        if len(parts) < 5:
            return

        param = parts[4]

        if param == "on":
            eq["on"] = bool(parse_wing_int(args))
            asyncio.create_task(self._broadcast({
                "type": "eq_on",
                "strip": "ch",
                "ch": ch,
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
                    "strip": "ch",
                    "ch": ch,
                    "band": band_num,
                    "attr": attr,
                    "value": val,
                }))
            except (ValueError, IndexError):
                pass

    def _handle_dyn(self, ch: str, parts: list, args) -> None:
        """Handle /ch/{n}/dyn/* parameters."""
        strip = self._ensure_strip(ch)
        dyn = strip.setdefault("dyn", {"on": False})

        if len(parts) < 5:
            return

        param = parts[4]

        if param == "on":
            dyn["on"] = bool(parse_wing_int(args))
        elif param == "thr":
            dyn["thr"] = float(args[0]) if args else 0.0
        elif param == "ratio":
            dyn["ratio"] = str(args[0]) if args else "4.0"
        elif param == "att":
            dyn["att"] = float(args[0]) if args else 0.0
        elif param == "rel":
            dyn["rel"] = float(args[0]) if args else 0.0
        elif param == "hld":
            dyn["hld"] = float(args[0]) if args else 0.0
        elif param == "gain":
            dyn["gain"] = float(args[0]) if args else 0.0
        elif param == "knee":
            dyn["knee"] = parse_wing_int(args)
        else:
            return

        asyncio.create_task(self._broadcast({
            "type": "dyn",
            "strip": "ch",
            "ch": ch,
            "dyn": dyn,
        }))

    def _handle_gate(self, ch: str, parts: list, args) -> None:
        """Handle /ch/{n}/gate/* parameters."""
        strip = self._ensure_strip(ch)
        gate = strip.setdefault("gate", {"on": False})

        if len(parts) < 5:
            return

        param = parts[4]

        if param == "on":
            gate["on"] = bool(parse_wing_int(args))
        elif param == "thr":
            gate["thr"] = float(args[0]) if args else 0.0
        elif param == "range":
            gate["range"] = float(args[0]) if args else 0.0
        elif param == "att":
            gate["att"] = float(args[0]) if args else 0.0
        elif param == "rel":
            gate["rel"] = float(args[0]) if args else 0.0
        elif param == "hld":
            gate["hld"] = float(args[0]) if args else 0.0
        else:
            return

        asyncio.create_task(self._broadcast({
            "type": "gate",
            "strip": "ch",
            "ch": ch,
            "gate": gate,
        }))

    def _handle_send(self, ch: str, parts: list, args) -> None:
        """Handle /ch/{n}/send/{b}/{param} messages."""
        if len(parts) < 6:
            return

        try:
            bus = str(int(parts[4]))
            param = parts[5]  # lvl or on
        except (ValueError, IndexError):
            return

        strip = self._ensure_strip(ch)
        sends = strip.setdefault("sends", {})
        send_b = sends.setdefault(bus, {"on": False, "lvl": 0.75})

        if param == "lvl":
            send_b["lvl"] = parse_wing_float(args)
        elif param == "on":
            send_b["on"] = bool(parse_wing_int(args))
        else:
            return

        asyncio.create_task(self._broadcast({
            "type": "send",
            "strip": "ch",
            "ch": ch,
            "bus": bus,
            "send": send_b,
        }))

    def _handle_insert(self, ch: str, param: str, parts: list, args) -> None:
        """Handle /ch/{n}/preins/* and /postins/* messages."""
        if len(parts) < 5:
            return

        sub_param = parts[4]  # on or ins
        slot = 1 if param == "preins" else 2
        slot_key = f"ins{slot}"

        strip = self._ensure_strip(ch)
        ins = strip.setdefault(slot_key, {"on": False, "type": "NONE"})

        if sub_param == "on":
            ins["on"] = bool(parse_wing_int(args))
            key = "on"
            value = ins["on"]
        elif sub_param == "ins":
            ins["type"] = str(args[0]) if args else "NONE"
            key = "type"
            value = ins["type"]
        else:
            return

        asyncio.create_task(self._broadcast({
            "type": "insert",
            "strip": "ch",
            "ch": ch,
            "slot": slot,
            "key": key,
            "value": value,
        }))

    # ── WebSocket Handlers ────────────────────────────────────────────────────

    def _ws_fader(self, ch: str, msg: Dict[str, Any]) -> None:
        val = float(msg.get("value", 0.75))
        path = f"/ch/{ch}/fdr"
        db_val = wing_raw_to_db(val)
        self._send_osc(path, db_val)
        strip = self._ensure_strip(ch)
        strip["fader"] = val

    def _ws_mute(self, ch: str, msg: Dict[str, Any]) -> None:
        muted = bool(msg.get("value", False))
        path = f"/ch/{ch}/mute"
        self._send_osc(path, 1 if muted else 0)
        strip = self._ensure_strip(ch)
        strip["mute"] = muted

    def _ws_mute_toggle(self, ch: str, msg: Dict[str, Any]) -> None:
        path = f"/ch/{ch}/mute"
        self._send_osc(path, -1)  # Wing toggles on -1

    def _ws_pan(self, ch: str, msg: Dict[str, Any]) -> None:
        val = float(msg.get("value", 0.0))
        path = f"/ch/{ch}/pan"
        self._send_osc(path, val * 100.0)
        strip = self._ensure_strip(ch)
        strip["pan"] = val

    def _ws_name(self, ch: str, msg: Dict[str, Any]) -> None:
        name = str(msg.get("value", ""))
        path = f"/ch/{ch}/name"
        self._send_osc(path, name)
        strip = self._ensure_strip(ch)
        strip["name"] = name

    def _ws_solo(self, ch: str, msg: Dict[str, Any]) -> None:
        val = bool(msg.get("value", False))
        path = f"/ch/{ch}/$solo"
        self._send_osc(path, 1 if val else 0)
        strip = self._ensure_strip(ch)
        strip["solo"] = val

    def _ws_raw_osc(self, msg: Dict[str, Any]) -> None:
        """Handle raw OSC passthrough."""
        path = msg.get("path", "")
        value = msg.get("value")
        if path:
            self._send_osc(path, value)
