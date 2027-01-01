"""
Global solo configuration module.

Handles Wing-level solo settings under /cfg/solo/* so browsers can
control dim/mono/flip/tap behavior and keep state synchronized.
"""

import asyncio
import logging
from typing import Any, Dict

from .base import BaseModule
from .utils import parse_wing_int

log = logging.getLogger("wing-solo-config")


def _to_float(args, default=0.0) -> float:
    if not args:
        return float(default)
    try:
        if isinstance(args[0], str) and len(args) >= 3:
            return float(args[2])
        return float(args[0])
    except Exception:
        return float(default)


class SoloConfigModule(BaseModule):
    """Manages global solo configuration under /cfg/solo/*."""

    TAP_TO_SRC = {
        "ch": "CHTAP",
        "bus": "BUSTAP",
        "main": "MAINTAP",
        "mtx": "MTXTAP",
    }
    SRC_TO_TAP = {v: k for k, v in TAP_TO_SRC.items()}

    def __init__(self):
        super().__init__("solo_config")
        self.state = self.initialize_state()

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        return {
            "global": {
                "mode": "normal",
                "dim_level": -12.0,
                "mono": False,
                "flip": False,
                "tap": "ch",
            }
        }

    def handle_osc(self, address: str, *args) -> None:
        parts = address.split("/")
        if len(parts) < 4:
            return
        if parts[1] != "cfg" or parts[2] != "solo":
            return

        key = parts[3]
        cfg = self.state["global"]
        changed = False

        if key == "$dim":
            cfg["dim_level"] = _to_float(args, cfg["dim_level"])
            changed = True
        elif key == "$mono":
            cfg["mono"] = bool(parse_wing_int(args))
            changed = True
        elif key == "$flip":
            cfg["flip"] = bool(parse_wing_int(args))
            changed = True
        elif key in ("$srcsolo", "$tap"):
            if args:
                raw = str(args[0]).upper()
                cfg["tap"] = self.SRC_TO_TAP.get(raw, cfg["tap"])
                changed = True

        if changed:
            cfg["mode"] = self._derive_mode(cfg)
            asyncio.create_task(self._broadcast({
                "type": "solo_config",
                "solo_config": cfg.copy(),
            }))

    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        if msg.get("type") != "solo_config":
            return

        patch = msg.get("value") if isinstance(msg.get("value"), dict) else msg
        cfg = self.state["global"]

        if "mode" in patch:
            mode = str(patch.get("mode") or "normal").lower()
            if mode not in ("normal", "dim", "mono", "flip"):
                mode = "normal"
            cfg["mode"] = mode
            if mode == "mono":
                cfg["mono"] = True
                cfg["flip"] = False
            elif mode == "flip":
                cfg["mono"] = False
                cfg["flip"] = True
            else:
                cfg["mono"] = False
                cfg["flip"] = False

        if "dim_level" in patch:
            try:
                cfg["dim_level"] = float(patch["dim_level"])
            except Exception:
                pass

        if "mono" in patch:
            cfg["mono"] = bool(patch["mono"])
        if "flip" in patch:
            cfg["flip"] = bool(patch["flip"])

        if "tap" in patch:
            tap = str(patch["tap"] or "ch").lower()
            if tap in self.TAP_TO_SRC:
                cfg["tap"] = tap

        cfg["mode"] = self._derive_mode(cfg)

        # Push updates to Wing
        self._send_osc("/cfg/solo/$dim", float(cfg["dim_level"]))
        self._send_osc("/cfg/solo/$mono", 1 if cfg["mono"] else 0)
        self._send_osc("/cfg/solo/$flip", 1 if cfg["flip"] else 0)
        self._send_osc("/cfg/solo/$srcsolo", self.TAP_TO_SRC.get(cfg["tap"], "CHTAP"))

        asyncio.create_task(self._broadcast({
            "type": "solo_config",
            "solo_config": cfg.copy(),
        }))

    @staticmethod
    def _derive_mode(cfg: Dict[str, Any]) -> str:
        if cfg.get("flip"):
            return "flip"
        if cfg.get("mono"):
            return "mono"
        dim = float(cfg.get("dim_level", -12.0))
        if dim < -0.1:
            return "dim"
        return "normal"
