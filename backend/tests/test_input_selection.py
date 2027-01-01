import asyncio
import unittest

from backend.modules.channels import ChannelModule
from backend.modules.io import IOModule
from backend.modules.strips import AuxModule


class InputSelectionTests(unittest.IsolatedAsyncioTestCase):
    async def test_active_channel_connection_follows_selection(self):
        module = ChannelModule()
        messages = []

        async def broadcast(message):
            messages.append(message)

        module.register_broadcast(broadcast)
        module.handle_osc("/ch/1/in/conn/grp", "LCL")
        module.handle_osc("/ch/1/in/conn/in", "1", 0.0, 0)
        module.handle_osc("/ch/1/in/conn/altgrp", "USB")
        module.handle_osc("/ch/1/in/conn/altin", "2", 0.0, 1)
        module.handle_osc("/ch/1/in/set/altsrc", "1", 1.0, 1)
        await asyncio.sleep(0)
        self.assertEqual(module.state["1"]["in_conn"], "USB 2")
        self.assertEqual(messages[-1]["value"], "USB 2")
        self.assertTrue(messages[-1]["alt_selected"])

        module.handle_osc("/ch/1/in/conn/altgrp", "OFF")
        await asyncio.sleep(0)
        self.assertEqual(module.state["1"]["in_conn"], "OFF")
        module.handle_osc("/ch/1/in/set/altsrc", 0)
        await asyncio.sleep(0)
        self.assertEqual(module.state["1"]["in_conn"], "LCL 1")
        self.assertFalse(messages[-1]["alt_selected"])

    async def test_global_selection_snapshot_and_refresh(self):
        module = IOModule()
        messages = []
        queries = []

        async def broadcast(message):
            messages.append(message)

        module.register_broadcast(broadcast)
        module.register_osc_send(lambda path, value: queries.append((path, value)))
        module.handle_osc("/io/altsw", "1", 1.0, 1)
        await asyncio.sleep(0)
        self.assertTrue(module.build_snapshot()["alt_selected"])
        self.assertEqual(messages[-1], {"type": "input_select", "alt_selected": True})
        self.assertIn(("/ch/1/$name", None), queries)
        self.assertIn(("/ch/1/in/set/altsrc", None), queries)
        module._input_refresh_task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await module._input_refresh_task

    async def test_effective_name_survives_custom_name_update(self):
        for module, prefix in ((ChannelModule(), "ch"), (AuxModule(), "aux")):
            queries = []
            module.register_osc_send(lambda path, value: queries.append((path, value)))

            async def broadcast(message):
                pass

            module.register_broadcast(broadcast)
            module.handle_osc(f"/{prefix}/1/$name", "Active Source")
            module.handle_osc(f"/{prefix}/1/name", "Custom Name")
            await asyncio.sleep(0)
            self.assertEqual(module.state["1"]["name"], "Active Source")
            self.assertIn((f"/{prefix}/1/$name", None), queries)


if __name__ == "__main__":
    unittest.main()
