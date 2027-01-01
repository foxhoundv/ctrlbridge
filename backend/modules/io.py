"""
IO Module - handles physical input/output routing for CtrlBridge.

Manages:
  /io/in/{group}/{n}/{param}  - input source properties (name, color, phantom, etc.)
  /io/out/{group}/{n}/{param} - output patch assignments (which source feeds each output)

Channel input patching (/ch/{n}/in/conn) is handled by the ChannelModule and
forwarded here for snapshot inclusion via get_channel_patches().
"""

import asyncio
import logging
from typing import Any, Dict, Optional

from .base import BaseModule
from .utils import parse_wing_int

log = logging.getLogger("wing-io")


# Editable input groups and their max counts (Wing fullsize maximums)
IN_GROUPS: Dict[str, int] = {
    "LCL": 24,
    "AUX": 8,
    "A": 48,
    "B": 48,
    "C": 48,
    "SC": 32,
    "USB": 48,
    "CRD": 64,
    "MOD": 64,
    "PLAY": 4,
    "AES": 2,
    "USR": 56,  # USR sub-routing (User Signals/Patches) is a future implementation
    "OSC": 2,
}

# Read-only input groups — properties pushed by Wing but not editable from remote
IN_GROUPS_RO: Dict[str, int] = {
    "$BUS": 32,
    "$MAIN": 8,
    "$MTX": 16,
    "$SEND": 32,
    "$MON": 4,
}

# All input groups including read-only
ALL_IN_GROUPS: Dict[str, int] = {**IN_GROUPS, **IN_GROUPS_RO}

# Output groups and their max counts
OUT_GROUPS: Dict[str, int] = {
    "LCL": 8,
    "AUX": 8,
    "A": 48,
    "B": 48,
    "C": 48,
    "SC": 32,
    "USB": 48,
    "CRD": 64,
    "MOD": 64,
    "REC": 4,
    "AES": 2,
}

# Groups that support hardware preamp gain and phantom power
GROUPS_WITH_GAIN = frozenset({"LCL", "A", "B", "C"})

# All source groups that can feed an output (including read-only bus/main/matrix inputs)
ALL_SOURCE_GROUPS = list(IN_GROUPS.keys()) + list(IN_GROUPS_RO.keys())

RO_OUT_GROUP_FROM_WING = {
    "BUS": "$BUS",
    "MAIN": "$MAIN",
    "MTX": "$MTX",
    "SEND": "$SEND",
    "MON": "$MON",
}


def _parse_wing_display_number(args: tuple) -> int:
    """Parse 1-based display index from Wing values (prefer string display arg)."""
    if args and isinstance(args[0], str):
        token = str(args[0]).strip()
        if token.isdigit():
            return int(token)
    raw = int(parse_wing_int(args)) if args else 0
    return raw + 1 if raw >= 0 else 0


def _parse_wing_db_value(args: tuple) -> float:
    """Parse dB-style values from Wing (e.g., /io/in/*/g returns ,sff)."""
    if not args:
        return 0.0
    if isinstance(args[0], str):
        # Prefer explicit display value from Wing's triplet payload.
        if len(args) >= 3:
            try:
                return float(args[2])
            except (TypeError, ValueError):
                pass
        try:
            return float(args[1]) if len(args) >= 2 else 0.0
        except (TypeError, ValueError):
            return 0.0
    try:
        return float(args[0])
    except (TypeError, ValueError):
        return 0.0


def _default_in_entry(group: str) -> Dict[str, Any]:
    entry: Dict[str, Any] = {
        "name": "",
        "col": 0,
        "mute": False,
        "pol": False,
        "mode": "M",
        "icon": 0,
        "tags": "",
    }
    if group in GROUPS_WITH_GAIN:
        entry["g"] = 0.0
        entry["vph"] = False
    return entry


class IOModule(BaseModule):
    """Manages physical I/O routing state for CtrlBridge."""

    def __init__(self) -> None:
        super().__init__("io")
        self.state = self.initialize_state()
        self._input_refresh_task: Optional[asyncio.Task] = None

    def initialize_state(self) -> Dict[str, Any]:
        state: Dict[str, Any] = {"in": {}, "out": {}, "alt_selected": None}

        for group, max_n in ALL_IN_GROUPS.items():
            state["in"][group] = {
                str(n): _default_in_entry(group) for n in range(1, max_n + 1)
            }

        for group, max_n in OUT_GROUPS.items():
            state["out"][group] = {
                str(n): {"grp": "OFF", "in": 1} for n in range(1, max_n + 1)
            }

        return state

    # ── OSC from Wing ────────────────────────────────────────────────���────────

    def handle_osc(self, address: str, *args) -> None:
        """Route /io/in/... and /io/out/... OSC messages from Wing."""
        if address == "/io/altsw":
            if not args:
                return
            selected = bool(parse_wing_int(args))
            changed = self.state["alt_selected"] != selected
            self.state["alt_selected"] = selected
            asyncio.create_task(self._broadcast({
                "type": "input_select",
                "alt_selected": selected,
            }))
            if changed:
                if self._input_refresh_task and not self._input_refresh_task.done():
                    self._input_refresh_task.cancel()
                self._input_refresh_task = asyncio.create_task(self._refresh_input_selection())
            return

        # Expected form: /io/{direction}/{group}/{n}/{param}
        parts = address.split("/")
        # parts[0]='' parts[1]='io' parts[2]=direction parts[3]=group parts[4]=n parts[5]=param
        if len(parts) < 6:
            return

        direction = parts[2]
        raw_group = parts[3]
        # Wing may emit mixed/lowercase group tokens in push updates.
        # Normalize to canonical keys used by our state maps.
        group = str(raw_group).upper()

        try:
            n = str(int(parts[4]))
        except (IndexError, ValueError):
            return

        param = parts[5]

        if direction == "in":
            self._handle_in_param(group, n, param, args)
        elif direction == "out":
            self._handle_out_param(group, n, param, args)

    async def _refresh_input_selection(self) -> None:
        for strip, count in (("ch", 40), ("aux", 8)):
            for n in range(1, count + 1):
                for param in ("$name", "$col", "$icon"):
                    self._send_osc(f"/{strip}/{n}/{param}", None)
                if strip == "ch":
                    for param in ("in/set/altsrc", "in/conn/grp", "in/conn/in",
                                  "in/conn/altgrp", "in/conn/altin"):
                        self._send_osc(f"/{strip}/{n}/{param}", None)
                await asyncio.sleep(0.01)

    def _handle_in_param(self, group: str, n: str, param: str, args: tuple) -> None:
        max_n = ALL_IN_GROUPS.get(group)
        if max_n is None:
            return
        try:
            if not (1 <= int(n) <= max_n):
                return
        except ValueError:
            return

        grp_dict = self.state["in"].setdefault(group, {})
        entry = grp_dict.setdefault(n, _default_in_entry(group))
        value: Any = None

        if param == "name":
            # Wing may send triplet (label_str, raw_float, display_str) — take first string arg
            raw = args[0] if args else ""
            value = str(raw) if isinstance(raw, str) else entry.get("name", "")
            entry["name"] = value
        elif param == "col":
            value = int(parse_wing_int(args))
            entry["col"] = value
        elif param == "mute":
            value = bool(parse_wing_int(args))
            entry["mute"] = value
        elif param == "pol":
            value = bool(parse_wing_int(args))
            entry["pol"] = value
        elif param == "mode":
            raw = args[0] if args else "M"
            value = str(raw) if isinstance(raw, str) else "M"
            entry["mode"] = value
        elif param == "icon":
            value = int(parse_wing_int(args))
            entry["icon"] = value
        elif param == "tags":
            raw = args[0] if args else ""
            value = str(raw) if isinstance(raw, str) else ""
            entry["tags"] = value
        elif param == "g" and group in GROUPS_WITH_GAIN:
            value = _parse_wing_db_value(args)
            entry["g"] = value
        elif param == "vph" and group in GROUPS_WITH_GAIN:
            value = bool(parse_wing_int(args))
            entry["vph"] = value
        else:
            return  # Unhandled or read-only param — skip broadcast

        asyncio.create_task(self._broadcast({
            "type": "io_update",
            "kind": "in",
            "group": group,
            "n": n,
            "param": param,
            "value": value,
        }))

    def _handle_out_param(self, group: str, n: str, param: str, args: tuple) -> None:
        max_n = OUT_GROUPS.get(group)
        if max_n is None:
            return
        try:
            if not (1 <= int(n) <= max_n):
                return
        except ValueError:
            return

        grp_dict = self.state["out"].setdefault(group, {})
        entry = grp_dict.setdefault(n, {"grp": "OFF", "in": 1})
        value: Any = None

        # Output param case-normalise: Wing may send "IN" or "in"
        p = param.lower()
        if p == "grp":
            raw = args[0] if args else "OFF"
            wing_grp = str(raw).strip().upper() if isinstance(raw, str) else "OFF"
            value = RO_OUT_GROUP_FROM_WING.get(wing_grp, wing_grp)
            entry["grp"] = value
        elif p == "in":
            value = _parse_wing_display_number(args) if args else 1
            entry["in"] = value
        else:
            return

        asyncio.create_task(self._broadcast({
            "type": "io_update",
            "kind": "out",
            "group": group,
            "n": n,
            "param": p,
            "value": value,
        }))

    # ── WebSocket from browser ────────────────────────────────────────────────

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        # All IO changes from the browser arrive as raw OSC (type='osc').
        # Permission checking and OSC dispatch are handled by the Router.
        pass

    # ── State / Snapshot ──────────────────────────────────────────────────────

    def get_state(self) -> Dict[str, Any]:
        return {"in": self.state["in"], "out": self.state["out"], "alt_selected": self.state["alt_selected"]}

    def build_snapshot(self) -> Dict[str, Any]:
        return {
            "type": "io_snapshot",
            "in": self.state["in"],
            "out": self.state["out"],
            "alt_selected": self.state["alt_selected"],
        }
