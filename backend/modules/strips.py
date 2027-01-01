"""
Aux, Bus, Main, Matrix, and DCA modules - simplified strip types.
"""

import asyncio
import logging
from typing import Any, Dict, Optional
from .base import BaseModule
from .utils import parse_wing_float, parse_wing_int, parse_wing_pan, parse_wing_name, wing_raw_to_db

log = logging.getLogger("wing-strips")


class AuxModule(BaseModule):
    """Manages 8 auxiliary inputs with simplified parameters."""

    def __init__(self):
        super().__init__("aux")
        self.state = self.initialize_state()

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        state = {}
        for i in range(1, 9):
            aid = str(i)
            state[aid] = {
                "name": f"AUX {i}",
                "fader": 0.75,
                "mute": False,
                "solo": False,
                "pan": 0.0,
                "icon": 0,
                "color": 0,
                "eq": {"on": False, "bands": [{"g": 0, "f": 1000, "q": 0.7} for _ in range(6)]},
                "dyn": {"on": False, "thr": -20.0, "ratio": "4.0", "att": 10.0, "rel": 100.0},
                "gate": {"on": False, "thr": -40.0, "range": 60.0, "att": 0.0, "rel": 100.0},
                "sends": {str(b): {"on": False, "lvl": 0.75} for b in range(1, 17)},
                "ins1": {"on": False, "type": "NONE"},
                "gain": 0.0,
                "trim": 0.0,
                "phantom": False,
                "invert": False,
                "locut": False,
                "locut_freq": 80.0,
                "hicut": False,
                "hicut_freq": 18000.0,
            }
        return state

    def handle_osc(self, address: str, *args) -> None:
        n = self._extract_strip_id(address, 2)
        if not n: return
        parts = address.split("/")
        if len(parts) < 4: return
        param = parts[3]
        is_name_param = (
            param in ("$name", "name")
            or (param == "config" and len(parts) > 4 and parts[4] in ("$name", "name"))
        )
        display_param = parts[4] if param == "config" and len(parts) > 4 else param
        if display_param in ("name", "$name", "col", "$col", "icon", "$icon"):
            field = display_param.lstrip("$")
            strip = self._ensure_strip(n)
            if display_param.startswith("$"):
                strip[f"_effective_{field}"] = True
            elif strip.get(f"_effective_{field}"):
                self._send_osc(f"/aux/{n}/${field}", None)
                return

        if param == "fdr":
            val = parse_wing_float(args)
            self._ensure_strip(n)["fader"] = val
            asyncio.create_task(self._broadcast({"type": "fader", "strip": "aux", "ch": n, "value": val}))
        elif param == "mute":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["mute"] = val
            asyncio.create_task(self._broadcast({"type": "mute", "strip": "aux", "ch": n, "value": val}))
        elif param == "pan":
            val = parse_wing_pan(args)
            self._ensure_strip(n)["pan"] = val
            asyncio.create_task(self._broadcast({"type": "pan", "strip": "aux", "ch": n, "value": val}))
        elif is_name_param:
            if not args: return
            name = parse_wing_name(args)
            self._ensure_strip(n)["name"] = name
            asyncio.create_task(self._broadcast({"type": "name", "strip": "aux", "ch": n, "value": name}))
        elif param == "$solo":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["solo"] = val
            asyncio.create_task(self._broadcast({"type": "solo", "strip": "aux", "ch": n, "value": val}))
        elif param in ("icon", "$icon"):
            val = parse_wing_int(args)
            self._ensure_strip(n)["icon"] = val
            asyncio.create_task(self._broadcast({"type": "icon", "strip": "aux", "ch": n, "value": val}))
        elif param in ("col", "$col"):
            val = parse_wing_int(args)
            self._ensure_strip(n)["color"] = val
            asyncio.create_task(self._broadcast({"type": "color", "strip": "aux", "ch": n, "value": val}))
        elif param == "dyn" and len(parts) > 4 and parts[4] == "on":
            strip = self._ensure_strip(n)
            dyn = strip.setdefault("dyn", {"on": False})
            dyn["on"] = bool(parse_wing_int(args))
            asyncio.create_task(self._broadcast({"type": "dyn", "strip": "aux", "ch": n, "dyn": dyn}))
        elif param == "gate" and len(parts) > 4 and parts[4] == "on":
            strip = self._ensure_strip(n)
            gate = strip.setdefault("gate", {"on": False})
            gate["on"] = bool(parse_wing_int(args))
            asyncio.create_task(self._broadcast({"type": "gate", "strip": "aux", "ch": n, "gate": gate}))
        elif param == "send" and len(parts) > 5:
            try:
                bus = str(int(parts[4]))
                send_param = parts[5]
            except (ValueError, IndexError):
                return
            strip = self._ensure_strip(n)
            sends = strip.setdefault("sends", {})
            send_b = sends.setdefault(bus, {"on": False, "lvl": 0.75})
            if send_param == "lvl":
                send_b["lvl"] = parse_wing_float(args)
            elif send_param == "on":
                send_b["on"] = bool(parse_wing_int(args))
            else:
                return
            asyncio.create_task(self._broadcast({
                "type": "send",
                "strip": "aux",
                "ch": n,
                "bus": bus,
                "send": send_b,
            }))

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        if msg.get("strip") != "aux": return
        ch = str(msg.get("ch", 1))
        msg_type = msg.get("type")

        if msg_type == "fader":
            val = float(msg.get("value", 0.75))
            self._send_osc(f"/aux/{ch}/fdr", wing_raw_to_db(val))
            self._ensure_strip(ch)["fader"] = val
        elif msg_type == "mute":
            val = bool(msg.get("value", False))
            self._send_osc(f"/aux/{ch}/mute", 1 if val else 0)
            self._ensure_strip(ch)["mute"] = val
        elif msg_type == "mute_toggle":
            self._send_osc(f"/aux/{ch}/mute", -1)
        elif msg_type == "pan":
            val = float(msg.get("value", 0.0))
            self._send_osc(f"/aux/{ch}/pan", val * 100.0)
            self._ensure_strip(ch)["pan"] = val


class BusModule(BaseModule):
    """Manages 16 mix buses."""

    def __init__(self):
        super().__init__("buses")
        self.state = self.initialize_state()

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        state = {}
        for i in range(1, 17):
            bid = str(i)
            state[bid] = {
                "name": f"BUS {i}",
                "fader": 0.75,
                "mute": False,
                "solo": False,
                "pan": 0.0,
                "eq": {"on": False, "bands": [{"g": 0, "f": 1000, "q": 0.7} for _ in range(8)]},
                "dyn": {"on": False, "thr": -20.0, "ratio": 4.0, "att": 10.0, "rel": 100.0},
            }
        return state

    def handle_osc(self, address: str, *args) -> None:
        n = self._extract_strip_id(address, 2)
        if not n: return
        parts = address.split("/")
        if len(parts) < 4: return
        param = parts[3]
        is_name_param = (
            param in ("$name", "name")
            or (param == "config" and len(parts) > 4 and parts[4] in ("$name", "name"))
        )

        if param == "fdr":
            val = parse_wing_float(args)
            self._ensure_strip(n)["fader"] = val
            asyncio.create_task(self._broadcast({"type": "fader", "strip": "bus", "ch": n, "value": val}))
        elif param == "mute":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["mute"] = val
            asyncio.create_task(self._broadcast({"type": "mute", "strip": "bus", "ch": n, "value": val}))
        elif param == "pan":
            val = parse_wing_pan(args)
            self._ensure_strip(n)["pan"] = val
            asyncio.create_task(self._broadcast({"type": "pan", "strip": "bus", "ch": n, "value": val}))
        elif is_name_param:
            if not args: return
            name = parse_wing_name(args)
            self._ensure_strip(n)["name"] = name
            asyncio.create_task(self._broadcast({"type": "name", "strip": "bus", "ch": n, "value": name}))
        elif param == "$solo":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["solo"] = val
            asyncio.create_task(self._broadcast({"type": "solo", "strip": "bus", "ch": n, "value": val}))
        elif param == "dyn" and len(parts) > 4 and parts[4] == "on":
            strip = self._ensure_strip(n)
            dyn = strip.setdefault("dyn", {"on": False})
            dyn["on"] = bool(parse_wing_int(args))
            asyncio.create_task(self._broadcast({"type": "dyn", "strip": "bus", "ch": n, "dyn": dyn}))
        elif param == "gate" and len(parts) > 4 and parts[4] == "on":
            strip = self._ensure_strip(n)
            gate = strip.setdefault("gate", {"on": False})
            gate["on"] = bool(parse_wing_int(args))
            asyncio.create_task(self._broadcast({"type": "gate", "strip": "bus", "ch": n, "gate": gate}))

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        if msg.get("strip") != "bus": return
        ch = str(msg.get("ch", 1))
        msg_type = msg.get("type")

        if msg_type == "fader":
            val = float(msg.get("value", 0.75))
            self._send_osc(f"/bus/{ch}/fdr", wing_raw_to_db(val))
            self._ensure_strip(ch)["fader"] = val
        elif msg_type == "mute":
            val = bool(msg.get("value", False))
            self._send_osc(f"/bus/{ch}/mute", 1 if val else 0)
            self._ensure_strip(ch)["mute"] = val
        elif msg_type == "mute_toggle":
            self._send_osc(f"/bus/{ch}/mute", -1)
        elif msg_type == "pan":
            val = float(msg.get("value", 0.0))
            self._send_osc(f"/bus/{ch}/pan", val * 100.0)
            self._ensure_strip(ch)["pan"] = val


class MainModule(BaseModule):
    """Manages 4 main outputs."""

    def __init__(self):
        super().__init__("main")
        self.state = self.initialize_state()

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        state = {}
        for i in range(1, 5):
            mid = str(i)
            state[mid] = {
                "name": f"MAIN {i}",
                "fader": 0.75,
                "mute": False,
                "solo": False,
                "pan": 0.0,
                "eq": {"on": False, "bands": [{"g": 0, "f": 1000, "q": 0.7} for _ in range(8)]},
                "dyn": {"on": False, "thr": -20.0, "ratio": 4.0},
            }
        return state

    def handle_osc(self, address: str, *args) -> None:
        n = self._extract_strip_id(address, 2)
        if not n: return
        parts = address.split("/")
        if len(parts) < 4: return
        param = parts[3]
        is_name_param = (
            param in ("$name", "name")
            or (param == "config" and len(parts) > 4 and parts[4] in ("$name", "name"))
        )

        if param == "fdr":
            val = parse_wing_float(args)
            self._ensure_strip(n)["fader"] = val
            asyncio.create_task(self._broadcast({"type": "fader", "strip": "main", "ch": n, "value": val}))
        elif param == "mute":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["mute"] = val
            asyncio.create_task(self._broadcast({"type": "mute", "strip": "main", "ch": n, "value": val}))
        elif param == "pan":
            val = parse_wing_pan(args)
            self._ensure_strip(n)["pan"] = val
            asyncio.create_task(self._broadcast({"type": "pan", "strip": "main", "ch": n, "value": val}))
        elif is_name_param:
            if not args: return
            name = parse_wing_name(args)
            self._ensure_strip(n)["name"] = name
            asyncio.create_task(self._broadcast({"type": "name", "strip": "main", "ch": n, "value": name}))
        elif param == "$solo":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["solo"] = val
            asyncio.create_task(self._broadcast({"type": "solo", "strip": "main", "ch": n, "value": val}))
        elif param == "dyn" and len(parts) > 4 and parts[4] == "on":
            strip = self._ensure_strip(n)
            dyn = strip.setdefault("dyn", {"on": False})
            dyn["on"] = bool(parse_wing_int(args))
            asyncio.create_task(self._broadcast({"type": "dyn", "strip": "main", "ch": n, "dyn": dyn}))
        elif param == "gate" and len(parts) > 4 and parts[4] == "on":
            strip = self._ensure_strip(n)
            gate = strip.setdefault("gate", {"on": False})
            gate["on"] = bool(parse_wing_int(args))
            asyncio.create_task(self._broadcast({"type": "gate", "strip": "main", "ch": n, "gate": gate}))

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        if msg.get("strip") != "main": return
        ch = str(msg.get("ch", 1))
        msg_type = msg.get("type")

        if msg_type == "fader":
            val = float(msg.get("value", 0.75))
            self._send_osc(f"/main/{ch}/fdr", wing_raw_to_db(val))
            self._ensure_strip(ch)["fader"] = val
        elif msg_type == "mute":
            val = bool(msg.get("value", False))
            self._send_osc(f"/main/{ch}/mute", 1 if val else 0)
            self._ensure_strip(ch)["mute"] = val
        elif msg_type == "mute_toggle":
            self._send_osc(f"/main/{ch}/mute", -1)


class MatrixModule(BaseModule):
    """Manages 8 matrix outputs."""

    def __init__(self):
        super().__init__("matrix")
        self.state = self.initialize_state()

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        state = {}
        for i in range(1, 9):
            mtxid = str(i)
            state[mtxid] = {
                "name": f"MTX {i}",
                "fader": 0.75,
                "mute": False,
                "solo": False,
                "pan": 0.0,
            }
        return state

    def handle_osc(self, address: str, *args) -> None:
        n = self._extract_strip_id(address, 2)
        if not n: return
        parts = address.split("/")
        if len(parts) < 4: return
        param = parts[3]
        is_name_param = (
            param in ("$name", "name")
            or (param == "config" and len(parts) > 4 and parts[4] in ("$name", "name"))
        )

        if param == "fdr":
            val = parse_wing_float(args)
            self._ensure_strip(n)["fader"] = val
            asyncio.create_task(self._broadcast({"type": "fader", "strip": "mtx", "ch": n, "value": val}))
        elif param == "mute":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["mute"] = val
            asyncio.create_task(self._broadcast({"type": "mute", "strip": "mtx", "ch": n, "value": val}))
        elif param == "pan":
            val = parse_wing_pan(args)
            self._ensure_strip(n)["pan"] = val
            asyncio.create_task(self._broadcast({"type": "pan", "strip": "mtx", "ch": n, "value": val}))
        elif is_name_param:
            if not args: return
            name = parse_wing_name(args)
            self._ensure_strip(n)["name"] = name
            asyncio.create_task(self._broadcast({"type": "name", "strip": "mtx", "ch": n, "value": name}))
        elif param == "$solo":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["solo"] = val
            asyncio.create_task(self._broadcast({"type": "solo", "strip": "mtx", "ch": n, "value": val}))

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        if msg.get("strip") != "mtx": return
        ch = str(msg.get("ch", 1))
        msg_type = msg.get("type")

        if msg_type == "fader":
            val = float(msg.get("value", 0.75))
            self._send_osc(f"/mtx/{ch}/fdr", wing_raw_to_db(val))
            self._ensure_strip(ch)["fader"] = val
        elif msg_type == "mute":
            val = bool(msg.get("value", False))
            self._send_osc(f"/mtx/{ch}/mute", 1 if val else 0)
            self._ensure_strip(ch)["mute"] = val
        elif msg_type == "mute_toggle":
            self._send_osc(f"/mtx/{ch}/mute", -1)
        elif msg_type == "pan":
            val = float(msg.get("value", 0.0))
            self._send_osc(f"/mtx/{ch}/pan", val * 100.0)
            self._ensure_strip(ch)["pan"] = val


class DCAModule(BaseModule):
    """Manages 16 DCA groups."""

    def __init__(self):
        super().__init__("dca")
        self.state = self.initialize_state()

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        state = {}
        for i in range(1, 17):
            dcaid = str(i)
            state[dcaid] = {
                "name": f"DCA {i}",
                "fader": 0.75,
                "mute": False,
                "solo": False,
            }
        return state

    def handle_osc(self, address: str, *args) -> None:
        n = self._extract_strip_id(address, 2)
        if not n: return
        parts = address.split("/")
        if len(parts) < 4: return
        param = parts[3]
        is_name_param = (
            param in ("$name", "name")
            or (param == "config" and len(parts) > 4 and parts[4] in ("$name", "name"))
        )

        if param == "fdr":
            val = parse_wing_float(args)
            self._ensure_strip(n)["fader"] = val
            asyncio.create_task(self._broadcast({"type": "fader", "strip": "dca", "ch": n, "value": val}))
        elif param == "mute":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["mute"] = val
            asyncio.create_task(self._broadcast({"type": "mute", "strip": "dca", "ch": n, "value": val}))
        elif is_name_param:
            if not args: return
            name = parse_wing_name(args)
            self._ensure_strip(n)["name"] = name
            asyncio.create_task(self._broadcast({"type": "name", "strip": "dca", "ch": n, "value": name}))
        elif param == "$solo":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["solo"] = val
            asyncio.create_task(self._broadcast({"type": "solo", "strip": "dca", "ch": n, "value": val}))

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        if msg.get("strip") != "dca": return
        ch = str(msg.get("ch", 1))
        msg_type = msg.get("type")

        if msg_type == "fader":
            val = float(msg.get("value", 0.75))
            self._send_osc(f"/dca/{ch}/fdr", wing_raw_to_db(val))
            self._ensure_strip(ch)["fader"] = val
        elif msg_type == "mute":
            val = bool(msg.get("value", False))
            self._send_osc(f"/dca/{ch}/mute", 1 if val else 0)
            self._ensure_strip(ch)["mute"] = val
        elif msg_type == "mute_toggle":
            self._send_osc(f"/dca/{ch}/mute", -1)


class MuteGroupModule(BaseModule):
    """Manages 8 mute groups."""

    def __init__(self):
        super().__init__("mute_groups")
        self.state = self.initialize_state()

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        state = {}
        for i in range(1, 9):
            mgid = str(i)
            state[mgid] = {"name": f"MG {i}", "mute": False}
        return state

    def handle_osc(self, address: str, *args) -> None:
        n = self._extract_strip_id(address, 2)
        if not n: return
        parts = address.split("/")
        if len(parts) < 4: return
        param = parts[3]
        is_name_param = (
            param in ("$name", "name")
            or (param == "config" and len(parts) > 4 and parts[4] in ("$name", "name"))
        )

        if param == "mute":
            val = bool(parse_wing_int(args))
            self._ensure_strip(n)["mute"] = val
            asyncio.create_task(self._broadcast({"type": "mute", "strip": "mgrp", "ch": n, "value": val}))
        elif is_name_param:
            if not args: return
            name = parse_wing_name(args)
            self._ensure_strip(n)["name"] = name
            asyncio.create_task(self._broadcast({"type": "name", "strip": "mgrp", "ch": n, "value": name}))

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        if msg.get("strip") != "mgrp": return
        ch = str(msg.get("ch", 1))
        msg_type = msg.get("type")

        if msg_type == "mute":
            val = bool(msg.get("value", False))
            self._send_osc(f"/mgrp/{ch}/mute", 1 if val else 0)
            self._ensure_strip(ch)["mute"] = val
        elif msg_type == "mute_toggle":
            self._send_osc(f"/mgrp/{ch}/mute", -1)
