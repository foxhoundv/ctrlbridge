"""
Base module class for CtrlBridge modular architecture.

All mixer modules (Channel, Aux, Bus, Matrix, DCA, etc.) inherit from this
to provide a consistent bidirectional interface:
  - handle_osc(address, *args) ← OSC messages from Wing
  - handle_websocket(msg) ← WebSocket messages from browser
  - Both methods can trigger state updates and broadcasts
"""

import asyncio
import json
import logging
from abc import ABC, abstractmethod
from typing import Any, Dict, Optional, Callable

log = logging.getLogger("wing-module")


class BaseModule(ABC):
    """
    Abstract base class for mixer modules.
    
    Each module manages a collection of strips (channels, buses, etc.) and
    routes incoming OSC/WebSocket traffic to the appropriate handlers.
    """

    def __init__(self, module_name: str):
        """
        Args:
            module_name: e.g. "channels", "buses", "dca"
        """
        self.module_name = module_name
        self.state: Dict[str, Dict[str, Any]] = {}  # {strip_id: {param: value}}
        self.broadcast_callback: Optional[Callable] = None
        self.osc_send_callback: Optional[Callable] = None

    def register_broadcast(self, callback: Callable):
        """Register the broadcast function from the Router."""
        self.broadcast_callback = callback

    def register_osc_send(self, callback: Callable):
        """Register the OSC send function from the Router."""
        self.osc_send_callback = callback

    @abstractmethod
    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        """
        Build the default state dictionary for this module.
        Returns: {strip_id: {param: default_value}}
        Example: {"1": {"fader": 0.75, "mute": False}, "2": {...}}
        """
        pass

    @abstractmethod
    def handle_osc(self, address: str, *args) -> None:
        """
        Route an incoming OSC message.
        
        Called when Wing pushes a state change.
        Implementation should:
          1. Parse the OSC address to extract strip ID and parameter
          2. Update internal state
          3. Call self._broadcast() to notify browsers
          
        Args:
            address: OSC path, e.g. "/ch/1/fdr"
            args: OSC arguments (type-dependent)
        """
        pass

    @abstractmethod
    def handle_websocket(self, msg: Dict[str, Any]) -> None:
        """
        Route an incoming WebSocket message from the browser.
        
        Called when a browser client sends a control message.
        Implementation should:
          1. Parse the message type and parameters
          2. Call self._send_osc() to update the Wing
          3. Update internal state
          4. Call self._broadcast() to notify other browsers
          
        Args:
            msg: Parsed JSON dict with keys like {"type": "fader", "ch": 1, "value": 0.5}
        """
        pass

    def _extract_strip_id(self, address: str, segment: int = 2) -> Optional[str]:
        """Helper: extract strip number from OSC path.
        
        Args:
            address: OSC path, e.g. "/ch/1/fdr"
            segment: path segment containing the ID (default 2)
        
        Returns:
            Strip ID as string (e.g. "1"), or None if invalid
        """
        try:
            parts = address.split("/")
            return str(int(parts[segment]))
        except (IndexError, ValueError):
            return None

    async def _broadcast(self, payload: Dict[str, Any]) -> None:
        """Broadcast a state change to all connected browsers."""
        if self.broadcast_callback:
            await self.broadcast_callback(payload)
        else:
            log.warning(f"[{self.module_name}] No broadcast callback registered")

    def _send_osc(self, address: str, value: Any) -> None:
        """Send an OSC message to the Wing."""
        if self.osc_send_callback:
            self.osc_send_callback(address, value)
        else:
            log.warning(f"[{self.module_name}] No OSC send callback registered")

    def _ensure_strip(self, strip_id: str) -> Dict[str, Any]:
        """Ensure a strip exists in state; return reference."""
        if strip_id not in self.state:
            self.state[strip_id] = {}
        return self.state[strip_id]

    def get_state(self) -> Dict[str, Dict[str, Any]]:
        """Return a snapshot of this module's state."""
        return self.state.copy()

    async def on_wing_connect(self) -> None:
        """
        Called when the Wing first connects/reconnects.
        Default: no-op. Override to perform module-specific setup.
        """
        pass
