import asyncio
import struct
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

from backend import main
from backend.setup import build_osc_message


class SampleRateTests(unittest.IsolatedAsyncioTestCase):
    async def test_clock_round_trip_over_udp(self):
        class FakeWing(asyncio.DatagramProtocol):
            rate = 44100

            def connection_made(self, transport):
                self.transport = transport

            def datagram_received(self, packet, peer):
                address, tags, args = main._parse_osc_packet(packet)
                if address == "/$globals/clkrate" and tags == "b":
                    self.rate = int(struct.unpack(">f", args[0][1:])[0])
                    response = build_osc_message("/*", [("s", "OK")])
                elif address == "/$globals/clkrate":
                    response = build_osc_message(address, [("s", str(self.rate)), ("f", 0), ("f", self.rate)])
                else:
                    response = build_osc_message(address, [("s", "INT")])
                self.transport.sendto(response, peer)

        loop = asyncio.get_running_loop()
        transport, _ = await loop.create_datagram_endpoint(FakeWing, local_addr=("127.0.0.1", 0))
        try:
            port = transport.get_extra_info("sockname")[1]
            self.assertEqual(await main._read_wing_clock("127.0.0.1", port), (44100, "INT"))
            await main._set_wing_sample_rate("127.0.0.1", port, 48000)
            self.assertEqual(await main._read_wing_clock("127.0.0.1", port), (48000, "INT"))
        finally:
            transport.close()

    async def test_reads_console_rate_and_clock_source(self):
        responses = [
            build_osc_message("/$globals/clkrate", [("s", "44100.0"), ("f", 1.0), ("f", 44100)]),
            build_osc_message("/$globals/clksrc", [("s", "INT")]),
        ]
        with patch.object(main, "_udp_send_recv", new=AsyncMock(side_effect=responses)):
            self.assertEqual(await main._read_wing_clock("wing", 2223), (44100, "INT"))

    async def test_write_uses_native_float_and_requires_confirmation(self):
        send = AsyncMock(return_value=build_osc_message("/*", [("s", "OK")]))
        with patch.object(main, "_udp_send_recv", send), \
             patch.object(main, "_read_wing_clock", new=AsyncMock(return_value=(48000, "INT"))), \
             patch.object(main.asyncio, "sleep", new=AsyncMock()):
            await main._set_wing_sample_rate("wing", 2223, 48000)
        address, tags, args = main._parse_osc_packet(send.await_args.args[2])
        self.assertEqual((address, tags, args), (
            "/$globals/clkrate", "b", [b"\xd5" + struct.pack(">f", 48000)]
        ))

    async def test_unconfirmed_write_fails(self):
        with patch.object(main, "_udp_send_recv", new=AsyncMock(return_value=None)), \
             patch.object(main, "_read_wing_clock", new=AsyncMock(return_value=(44100, "INT"))), \
             patch.object(main.asyncio, "sleep", new=AsyncMock()):
            with self.assertRaises(HTTPException) as error:
                await main._set_wing_sample_rate("wing", 2223, 48000)
        self.assertIn("did not confirm", error.exception.detail)

    async def test_recording_and_stale_or_external_clock_reject_change(self):
        payload = {"wing_ip": "wing", "sample_rate": 48000, "expected_wing_sample_rate": 44100}
        for recording, clock, expected in (
            (True, (44100, "INT"), 44100),
            (False, (44100, "A"), 44100),
            (False, (48000, "INT"), 44100),
        ):
            request = dict(payload)
            if clock[0] == 48000:
                request["sample_rate"] = 44100
            with self.subTest(recording=recording, clock=clock), \
                 patch.object(main.app_state, "recording", recording), \
                 patch.object(main, "_read_wing_clock", new=AsyncMock(return_value=clock)), \
                 patch.object(main, "_set_wing_sample_rate", new_callable=AsyncMock) as setter, \
                 patch.object(main, "apply_env_config") as save:
                request["expected_wing_sample_rate"] = expected
                with self.assertRaises(HTTPException) as error:
                    await main._apply_setup_config(request)
                self.assertEqual(error.exception.status_code, 409)
                setter.assert_not_awaited()
                save.assert_not_called()

    async def test_record_start_is_blocked_during_apply(self):
        with patch.object(main.app_state, "sample_rate_change_in_progress", True):
            result = await main.start_recording([1])
        self.assertEqual(result["status"], "error")

    async def test_confirmed_rate_is_saved_and_used_immediately(self):
        state = SimpleNamespace(
            recording=False, auth=SimpleNamespace(save_wing_target=lambda *_: {}),
            wing_client=None, wing_connected=True, wing_connected_event=SimpleNamespace(clear=lambda: None),
            rollover_stream_session=lambda *_: None,
        )
        payload = {"wing_ip": "wing", "sample_rate": 44100, "expected_wing_sample_rate": 48000}
        with patch.object(main, "app_state", state), \
             patch.object(main, "SAMPLE_RATE", 48000), \
             patch.object(main, "_read_wing_clock", new=AsyncMock(return_value=(48000, "INT"))), \
             patch.object(main, "_set_wing_sample_rate", new_callable=AsyncMock) as setter, \
             patch.object(main, "apply_env_config", return_value={"success": True}) as save, \
             patch.object(main, "apply_audio_passthrough", return_value={"success": True}), \
             patch.object(main, "set_wing_target"), \
             patch.object(main, "broadcast", new_callable=AsyncMock), \
             patch.object(main.asyncio, "create_task") as task:
            result = await main._apply_setup_config(payload)
            self.assertEqual(main.SAMPLE_RATE, 44100)
            setter.assert_awaited_once_with("wing", 2223, 44100)
            save.assert_called_once_with(payload)
            self.assertTrue(result["osc_client"]["success"])
            task.call_args.args[0].close()

    async def test_setup_lock_is_released_after_failure(self):
        async def fail(_payload):
            raise HTTPException(503, "failed")

        with patch.object(main, "_require_setup_wizard_user"), \
             patch.object(main.app_state, "sample_rate_change_in_progress", False), \
             patch.object(main, "_apply_setup_config", side_effect=fail):
            with self.assertRaises(HTTPException):
                await main.setup_apply({}, None)
            self.assertFalse(main.app_state.sample_rate_change_in_progress)


if __name__ == "__main__":
    unittest.main()
