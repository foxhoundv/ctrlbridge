"""
Authentication module wrapper for the modular backend architecture.

This module delegates credential/session/user operations to the existing
AuthService while exposing a module-style interface that can be routed through
the shared Router when desired.
"""

from __future__ import annotations

from typing import Any, Dict

from backend.auth import AuthService

from .base import BaseModule


class AuthModule(BaseModule):
    def __init__(self, auth_service: AuthService):
        super().__init__("auth")
        self.auth_service = auth_service
        self.state = self.initialize_state()

    def initialize_state(self) -> Dict[str, Dict[str, Any]]:
        return {
            "status": {
                "needs_setup": self.auth_service.needs_bootstrap(),
                "user_count": self.auth_service.user_count(),
            }
        }

    def handle_osc(self, address: str, *args) -> None:
        # Auth is not driven by Wing OSC addresses.
        return

    async def handle_websocket(self, msg: Dict[str, Any]) -> None:
        """
        Optional websocket auth helpers for future UI wiring.

        Existing REST auth endpoints remain the primary auth surface.
        """
        msg_type = str(msg.get("type") or "")

        if msg_type == "auth_status":
            self.state = self.initialize_state()
            await self._broadcast(
                {
                    "type": "auth_status",
                    "needs_setup": self.state["status"]["needs_setup"],
                    "user_count": self.state["status"]["user_count"],
                    "roles": self.auth_service.get_roles(),
                }
            )

    def get_state(self) -> Dict[str, Dict[str, Any]]:
        # Keep status values fresh when queried by snapshots.
        self.state = self.initialize_state()
        return super().get_state()
