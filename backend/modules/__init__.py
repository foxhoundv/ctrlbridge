"""
CtrlBridge Modular Architecture

Exports:
  - BaseModule: abstract base class for all mixer modules
  - Router: central dispatcher for OSC/WebSocket routing
  - Individual modules: ChannelModule, AuxModule, BusModule, etc.
  - Utilities: parse functions, conversion functions
"""

from .base import BaseModule
from .auth import AuthModule
from .router import Router
from .channels import ChannelModule
from .fx import FXModule
from .io import IOModule
from .strips import AuxModule, BusModule, MainModule, MatrixModule, DCAModule, MuteGroupModule
from .monitor import MonitorModule
from .solo_config import SoloConfigModule
from .utils import (
    parse_wing_float,
    parse_wing_int,
    parse_wing_pan,
    wing_raw_to_db,
    _wing_db_to_raw,
)

__all__ = [
    "BaseModule",
    "AuthModule",
    "Router",
    "ChannelModule",
    "FXModule",
    "IOModule",
    "AuxModule",
    "BusModule",
    "MainModule",
    "MatrixModule",
    "DCAModule",
    "MuteGroupModule",
    "MonitorModule",
    "SoloConfigModule",
    "parse_wing_float",
    "parse_wing_int",
    "parse_wing_pan",
    "wing_raw_to_db",
]
