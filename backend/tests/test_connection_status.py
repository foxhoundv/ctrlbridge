import asyncio
import time
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from backend import main


class ConnectionStatusTests(unittest.IsolatedAsyncioTestCase):
    async def test_probe_broadcasts_reconnection_after_setup_clears_state(self):
        state = SimpleNamespace(
            osc_ready=asyncio.Event(),
            wing_connected_event=asyncio.Event(),
            wing_client=object(),
            wing_connected=False,
            last_osc_recv=time.monotonic(),
            wing_target_source="database",
        )
        state.osc_ready.set()
        broadcasts = AsyncMock()
        count = 0

        async def next_probe(_delay):
            nonlocal count
            count += 1
            if count == 1:
                state.wing_connected = False
                state.wing_connected_event.clear()
            elif count == 3:
                raise asyncio.CancelledError

        with patch.object(main, "app_state", state), \
             patch.object(main, "broadcast", broadcasts), \
             patch.object(main, "_send_wing_subscriptions"), \
             patch.object(main, "bulk_query_wing", new_callable=AsyncMock), \
             patch.object(main.asyncio, "sleep", next_probe):
            with self.assertRaises(asyncio.CancelledError):
                await main.wing_probe_loop()

        self.assertEqual([call.args[0]["connected"] for call in broadcasts.await_args_list], [True, True])
        self.assertTrue(state.wing_connected_event.is_set())


if __name__ == "__main__":
    unittest.main()
