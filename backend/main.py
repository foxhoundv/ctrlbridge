"""
CtrlBridge v2027.01.01b - FastAPI Backend
Bridges WebSocket (browser) <-> OSC/UDP (Behringer Wing mixer)
and handles multitrack audio recording via sounddevice.

═══════════════════════════════════════════════════════════════
WING OSC PROTOCOL — V3.1.0  (Patrick-Gilles Maillot / Behringer)
═══════════════════════════════════════════════════════════════

PORT:       Wing target port is UDP 2223 (vendor default).
            Replies go back to the client's sending port.

PROBE:      Send /? (4 bytes) → Wing replies with console info string
            e.g. "WING,192.168.1.50,PGM,ngc-full,NO_SERIAL,1.07.2..."

GET param:  Send OSC address with NO arguments → Wing returns current value
            /ch/1/fdr  →  W replies ,sff  (ascii_label, raw_0_to_1, dB_value)
            /ch/1/mute →  W replies ,sfi  (ascii_label, raw_0_to_1, int_value)

SET float:  /ch/1/fdr  ,f  [0.75]       raw float 0.0-1.0
       or:  /ch/1/fdr  ,s  "-3"         dB string
SET int:    /ch/1/mute ,i  [0 or 1]     0=unmuted 1=muted
TOGGLE:     /ch/1/mute ,i  [-1]         toggles 0↔1 without reading first

SUBSCRIPTION (required for Wing → client push):
    /*s  or  /*S  → Wing pushes OSC change events to the client
    Must be renewed every <10 seconds or Wing silently stops sending.
    Only ONE subscription active at a time on the whole console.
    /*s  sends triplets ,sff / ,sfi
    /*S  sends single-value ,f / ,i (easiest to re-send to Wing unchanged)
    Port redirect: /%23456/*S  → Wing sends events to port 23456 instead

CHANNEL PATHS (ch: 1..40):
    /ch/{n}/fdr          F   -144..10 dB  (raw 0.0..1.0 in OSC)
    /ch/{n}/mute         I   0=unmuted, 1=muted
    /ch/{n}/pan          F   -100..100
    /ch/{n}/wid          F   -150..150 (width %)
    /ch/{n}/$solo        I   0..1
    /ch/{n}/name         S   16 chars max
    /ch/{n}/send/{b}/lvl F   channel→bus send level  (b: 1..16)
    /ch/{n}/send/{b}/on  I   channel→bus send on/off
    /ch/{n}/eq/on|{band}g|{band}f|{band}q  EQ params
    /ch/{n}/dyn/on|thr|ratio|att|hld|rel   Compressor params
    /ch/{n}/gate/on|thr|range|att|hld|rel  Gate params

AUX PATHS (aux: 1..8):
    /aux/{n}/fdr  /aux/{n}/mute  /aux/{n}/pan  — same pattern as channels

BUS PATHS (bus: 1..16):
    /bus/{n}/fdr         F   -144..10 dB
    /bus/{n}/mute        I   0..1
    /bus/{n}/pan         F   -100..100

MAIN (L/R and other mains, main: 1..4):
    /main/{n}/fdr        F   -144..10 dB
    /main/{n}/mute       I   0..1
    /main/{n}/pan        F   -100..100
    NOTE: main 1 = L/R stereo bus. NOT /main/st/fdr (that was wrong)

MATRIX (mtx: 1..8):
    /mtx/{n}/fdr  /mtx/{n}/mute  /mtx/{n}/pan

DCA (dca: 1..16):
    /dca/{n}/fdr  /dca/{n}/mute

MUTE GROUPS (mgrp: 1..8):
    /mgrp/{n}/mute       I   0..1

STATUS (read-only):
    /$stat/solo          I   global solo active
    /$stat/time          S   clock time
    /$stat/usbstate      S   USB player state
"""

import asyncio
from collections import deque
import json
import logging
import os
import re
import struct
import threading
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

import sounddevice as sd
import soundfile as sf
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, Query, Header
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
from pythonosc.dispatcher import Dispatcher
import socket as _socket
from pythonosc.udp_client import SimpleUDPClient   # kept for type compat only
from backend.auth import AuthService, DEFAULT_WING_IP, DEFAULT_WING_OSC_PORT

# ── Modular Architecture ──────────────────────────────────────────────────────
from backend.modules import (
    Router,
    AuthModule,
    ChannelModule,
    FXModule,
    IOModule,
    AuxModule,
    BusModule,
    MainModule,
    MatrixModule,
    DCAModule,
    MuteGroupModule,
    MonitorModule,
    SoloConfigModule,
)

from backend.setup import (
    detect_environment,
    test_osc_connection,
    apply_env_config,
    discover_wing,
    apply_audio_passthrough,
    trigger_container_restart,
    build_osc_message,
    _udp_send_recv,
    _read_env,
)
from backend.updates import (
    ACTIVE_STATUSES, CURRENT_VERSION, atomic_json, read_job,
    release_metadata, updater_available, version_tuple,
)

# ── Logging ───────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
log = logging.getLogger("ctrlbridge")

# ── Config ────────────────────────────────────────────────────────────────────
# Recording settings saved by the wizard must survive a container restart,
# which does not reload Docker Compose's env_file.
_recording_env = _read_env()
LOCAL_OSC_PORT = int(os.getenv("LOCAL_OSC_PORT", "2224"))
SAMPLE_RATE    = int(_recording_env.get("SAMPLE_RATE", os.getenv("SAMPLE_RATE", "48000")))
BIT_DEPTH      = int(_recording_env.get("BIT_DEPTH", os.getenv("BIT_DEPTH", "24")))
CHANNELS       = int(_recording_env.get("RECORD_CHANNELS", os.getenv("RECORD_CHANNELS", "48")))
UPDATES_DIR = Path(os.getenv("UPDATES_DIR", "/updates"))
RECORDINGS_DIR = Path(os.getenv("RECORDINGS_DIR", "/recordings"))
RECORDINGS_DIR.mkdir(parents=True, exist_ok=True)
PROJECT_ROOT   = Path(__file__).resolve().parent.parent
AUTH_DB_PATH   = Path(os.getenv("AUTH_DB_PATH", str(PROJECT_ROOT / "ctrlbridge_auth.db")))
HASH_CACHE_FILE = Path(os.getenv("NRP_HASH_CACHE_FILE", str(PROJECT_ROOT / ".nrp_hashes.json")))
UNKNOWN_HASHES_FILE = Path(os.getenv("NRP_UNKNOWN_HASHES_FILE", str(PROJECT_ROOT / "resource-items" / "Unresolved NRP Hashes.md")))
WING_DATA_TREE_HASHES_FILE = Path(
    os.getenv("WING_DATA_TREE_HASHES_FILE", str(PROJECT_ROOT / "resource-items" / "wing-data-tree-hashes.json"))
)
WING_DATA_TREE_HASHES_FALLBACK = PROJECT_ROOT / "resource-items" / "wing-data-tree-hashes.json"
METER_RENEW_SEC      = 5.0
# Wing subscription timeout = 10s; renew at 9s — minimises dropout frequency.
# Plain /*S from the main socket is the simplest renewal form.
SUBSCRIPTION_INTERVAL = 9.0
WS_AUTH_REVALIDATE_SEC = 20.0
# Use /%PORT/*S to tell Wing exactly which port to push events to.
# Without the port redirect, Wing pushes to whatever source port last
# subscribed — if Wing Edit ran before us, Wing pushes to Wing Edit's port.
# Building the string dynamically so it updates if LOCAL_OSC_PORT changes.
def _wing_subscribe_cmd() -> str:
    # Plain /*S subscription — Wing replies to the source port of this packet
    # (LOCAL_OSC_PORT, 2224), which is the same socket we receive on.
    # No port-redirect prefix needed.
    return "/*S"


def _send_wing_subscriptions() -> None:
    """
    Send the Wing live subscription command.

    Wing uses the root-level /*S subscription command. Strip and subtree forms
    like /ch/*S or /bus/*S are not valid node commands; use concrete node
    queries elsewhere when deeper strip state needs refreshing.
    """
    # Base subscription (global change stream)
    send_osc(_wing_subscribe_cmd(), None)

WING_SUBSCRIBE     = "/*S"
WING_BINARY_PORT   = 2222
NRP_METER_CH       = 3

# Mutable Wing target — updated live by setup_apply without needing restart.
_wing_ip   = os.getenv("WING_IP", DEFAULT_WING_IP)
_wing_port = int(os.getenv("WING_OSC_PORT", str(DEFAULT_WING_OSC_PORT)))

def WING_IP() -> str:
    return _wing_ip

def WING_OSC_PORT() -> int:
    return _wing_port

def set_wing_target(ip: str, port: int):
    global _wing_ip, _wing_port
    _wing_ip   = ip
    _wing_port = int(port)
    log.info(f"Wing target updated → {ip}:{_wing_port}")


# ── Shared State ──────────────────────────────────────────────────────────────
class WingOSCTransport:
    """
    Single UDP socket that both SENDS to and RECEIVES from the Wing.

    Why one socket matters: Wing replies to the source port of every UDP
    packet it receives. By using one socket bound to LOCAL_OSC_PORT (2224)
    for all outgoing messages, Wing sends GET replies AND subscription push
    events back to 2224 — the same socket we read from.

    Using two separate sockets (SimpleUDPClient for send, AsyncIOOSCUDPServer
    for receive) means sends go from an ephemeral port, so Wing replies to
    that ephemeral port — and our receive socket on 2224 never sees them.
    """
    def __init__(self, wing_ip: str, wing_port: int, local_port: int,
                 dispatcher):
        self._wing_ip    = wing_ip
        self._wing_port  = wing_port
        self._local_port = local_port
        self._dispatcher = dispatcher
        self._sock: Optional[_socket.socket] = None
        self._transport  = None   # asyncio transport

    async def start(self, loop):
        """Bind the socket and register it with the asyncio event loop."""

        # ── Minimal OSC parser (no pythonosc dependency) ──────────────────
        # pythonosc's OscMessage references _first_msg_logged as a bare name
        # which raises NameError on every packet. We parse manually instead.
        import struct as _struct

        def _parse_osc(data: bytes):
            """
            Parse a raw OSC UDP packet. Returns (address, args_list) or
            (None, []) on failure.  Handles Wing's push formats:
              ,f  → single float (fader dB, pan, etc.)
              ,i  → single int   (mute, solo, etc.)
              ,s  → single string (name, enum)
              ,sff / ,sfi → GET reply triplets
            """
            try:
                # Address: ASCII, null-terminated, padded to multiple of 4
                null = data.index(b'\x00')
                address = data[:null].decode('ascii', errors='replace')
                addr_end = (null + 4) & ~3   # next multiple-of-4 boundary

                # No type tag → address-only packet (e.g. Wing echoing /*S)
                if addr_end >= len(data) or data[addr_end:addr_end+1] != b',':
                    return address, []

                # Type tag string: ',f', ',i', ',sff', etc.
                null2 = data.index(b'\x00', addr_end)
                tags = data[addr_end+1:null2].decode('ascii', errors='replace')
                pos = (null2 + 4) & ~3

                args = []
                for t in tags:
                    if t == 'f' and pos + 4 <= len(data):
                        args.append(_struct.unpack('>f', data[pos:pos+4])[0])
                        pos += 4
                    elif t == 'i' and pos + 4 <= len(data):
                        args.append(_struct.unpack('>i', data[pos:pos+4])[0])
                        pos += 4
                    elif t == 's':
                        null3 = data.index(b'\x00', pos)
                        args.append(data[pos:null3].decode('ascii', errors='replace'))
                        pos = (null3 + 4) & ~3
                    elif t == 'b' and pos + 4 <= len(data):
                        n = _struct.unpack('>i', data[pos:pos+4])[0]
                        pos += 4
                        if n < 0 or pos + n > len(data):
                            return None, []
                        args.append(data[pos:pos+n])
                        pos = (pos + n + 3) & ~3
                    elif t in ('T', 'F', 'N', 'I'):
                        # OSC 1.0 tags with no argument bytes.
                        if t == 'T':
                            args.append(True)
                        elif t == 'F':
                            args.append(False)
                        elif t == 'N':
                            args.append(None)
                        else:
                            args.append(float('inf'))
                    else:
                        # OSC 1.0: discard messages with unrecognized type tags.
                        return None, []
                return address, args
            except Exception:
                return None, []
        # ─────────────────────────────────────────────────────────────────

        _first_logged = [False]

        class _Protocol(asyncio.DatagramProtocol):
            def __init__(self_, transport_ref):
                self_._ref = transport_ref
            def connection_made(self_, transport):
                self_._ref._transport = transport
            def datagram_received(self_, data, addr):
                import time as _t
                _now = _t.monotonic()
                app_state.last_osc_recv = _now
                # Receiving a push from Wing proves the subscription is alive.
                # Reset last_osc_sent so the keepalive doesn't fire /*S and
                # disrupt the push stream while Wing is actively sending to us.
                app_state.last_osc_sent = _now
                address, args = _parse_osc(data)
                if address is None:
                    log.warning(f"[OSC recv] unparseable packet from {addr}: {data[:20].hex()}")
                    return
                if address in ('/*S', '/*s', '/*b', '/?'):
                    if address == '/?' and args:
                        model = _extract_wing_model_from_console_info(args[0])
                        _update_detected_wing_model(model, source="osc-/?:ack")
                    log.info(f"[OSC recv] Wing ack: {address!r} from {addr}")
                    return
                if not _first_logged[0]:
                    log.info(f"[OSC recv] first push: {address} args={args} from {addr}")
                    _first_logged[0] = True
                handlers = self_._ref._dispatcher.handlers_for_address(address)
                for h in handlers:
                    try:
                        # Bypass Handler.invoke() — its signature varies across
                        # pythonosc versions and causes argument-count errors.
                        # Call the underlying callback directly instead.
                        cb = getattr(h, 'callback', None) or getattr(h, '_callback', None)
                        if cb:
                            cb(address, *args)
                    except Exception as e:
                        log.warning(f"[OSC recv] handler error {address}: {e}")
            def error_received(self_, exc):
                log.debug(f"[OSC recv] error: {exc}")
            def connection_lost(self_, exc):
                pass

        self._sock = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
        self._sock.setsockopt(_socket.SOL_SOCKET, _socket.SO_REUSEADDR, 1)
        self._sock.bind(("0.0.0.0", self._local_port))
        self._sock.setblocking(False)

        self._transport, _ = await loop.create_datagram_endpoint(
            lambda: _Protocol(self),
            sock=self._sock,
        )
        log.info(f"OSC socket bound on UDP :{self._local_port} "
                 f"→ Wing at {self._wing_ip}:{self._wing_port}")

    def send_message(self, address: str, args):
        """Build and send an OSC message to the Wing."""
        from pythonosc import osc_message_builder as _mb
        builder = _mb.OscMessageBuilder(address=address)
        if args is not None and args != []:
            items = args if isinstance(args, (list, tuple)) else [args]
            for a in items:
                if   isinstance(a, bool):  builder.add_arg(int(a))
                elif isinstance(a, int):   builder.add_arg(a)
                elif isinstance(a, float): builder.add_arg(a)
                elif isinstance(a, str):   builder.add_arg(a)
        try:
            msg = builder.build()
            if self._transport:
                self._transport.sendto(msg.dgram, (self._wing_ip, self._wing_port))
            elif self._sock:
                self._sock.sendto(msg.dgram, (self._wing_ip, self._wing_port))
        except Exception as e:
            log.warning(f"[OSC send] {address}: {e}")

    def update_target(self, ip: str, port: int):
        self._wing_ip   = ip
        self._wing_port = port

    def close(self):
        if self._transport:
            self._transport.close()


class AppState:
    def __init__(self):
        self.wing_client: Optional[SimpleUDPClient] = None
        self.osc_server  = None
        self.subscription_task: Optional[asyncio.Task] = None
        self.wing_connected: bool = False   # True once Wing responds to probe
        self.auth = AuthService(AUTH_DB_PATH)
        resolved_target = self.auth.resolve_wing_target(
            env_ip=_wing_ip,
            env_port=_wing_port,
            default_ip=DEFAULT_WING_IP,
            default_port=DEFAULT_WING_OSC_PORT,
        )
        set_wing_target(resolved_target["wing_ip"], resolved_target["wing_osc_port"])
        self.wing_target_source = resolved_target["source"]
        self.wing_model: Optional[str] = None

        # ── Modular Router ────────────────────────────────────────────────────
        self.router = Router(
            auth_service=self.auth,
            hash_cache_file=HASH_CACHE_FILE,
            unknown_hashes_file=UNKNOWN_HASHES_FILE,
            static_hash_files=[WING_DATA_TREE_HASHES_FILE, WING_DATA_TREE_HASHES_FALLBACK],
        )
        # Register all modules
        self.router.register_module("auth", AuthModule(self.auth))
        self.router.register_module("channels", ChannelModule())
        self.router.register_module("fx", FXModule())
        self.router.register_module("io", IOModule())
        self.router.register_module("aux", AuxModule())
        self.router.register_module("buses", BusModule())
        self.router.register_module("main", MainModule())
        self.router.register_module("matrix", MatrixModule())
        self.router.register_module("dca", DCAModule())
        self.router.register_module("mute_groups", MuteGroupModule())
        self.router.register_module("monitor", MonitorModule())
        self.router.register_module("solo_config", SoloConfigModule())
        hash_bootstrap = self.router.bootstrap_hash_registry()
        self.router.export_unknown_hashes(force=True)
        if hash_bootstrap["total"]:
            src = "shared registry"
            if hash_bootstrap.get("static"):
                src = f"shared registry + static file ({hash_bootstrap.get('static_source')})"
            log.info(f"[NRP] Preloaded {hash_bootstrap['total']} hash mappings from {src}")

        # Recording
        self.recording        = False
        self.sample_rate_change_in_progress = False
        self.update_request_in_progress = False
        self.record_stream    = None
        self.record_file      = None
        self.record_path: Optional[Path] = None
        self.record_start_ts  = 0.0
        self.armed_channels: set = set()

        # Build mixer state from router modules
        def _ch_defaults(i):
            return {
                "fader": 0.75, "mute": False, "solo": False, "pan": 0.0,
                "name": f"CH {i}",
                "eq":   {"on": False, "bands": [{"g":0,"f":1000,"q":0.7}]*6},
                "dyn":  {"on": False, "thr": -20.0, "ratio": "4.0", "att": 10.0, "rel": 100.0,
                         "knee": 0, "gain": 0.0},
                "gate": {"on": False, "thr": -40.0, "range": 60.0, "att": 0.0, "rel": 100.0},
                "sends": {str(b): {"on": False, "lvl": 0.75} for b in range(1, 17)},
            }
        def _bus_defaults(i):
            return {
                "fader": 0.75, "mute": False, "solo": False, "pan": 0.0,
                "name": f"BUS {i}",
                "eq":   {"on": False, "bands": [{"g":0,"f":1000,"q":0.7}]*8},
                "dyn":  {"on": False, "thr": -20.0, "ratio": 4.0, "att": 10.0, "rel": 100.0},
            }

        # Legacy mixer dict (for backward compatibility with REST APIs) — now derived from router state
        self.mixer: dict = {
            "channels": {str(i): _ch_defaults(i)  for i in range(1, 41)},
            "aux":      {str(i): {**_ch_defaults(i), "name": f"AUX {i}"} for i in range(1, 9)},
            "buses":    {str(i): _bus_defaults(i)  for i in range(1, 17)},
            "main":     {str(i): {"fader": 0.75, "mute": False, "pan": 0.0, "name": f"MAIN {i}",
                                  "eq": {"on": False, "bands": [{"g":0,"f":1000,"q":0.7}]*8},
                                  "dyn": {"on": False, "thr": -20.0, "ratio": 4.0}} for i in range(1, 5)},
            "matrix":   {str(i): {"fader": 0.75, "mute": False, "pan": 0.0, "name": f"MTX {i}"}
                         for i in range(1, 9)},
            "dca":      {str(i): {"fader": 0.75, "mute": False, "name": f"DCA {i}"}
                         for i in range(1, 17)},
            "mgrp":     {str(i): {"mute": False, "name": f"MG {i}"} for i in range(1, 9)},
            "solo_config": {
                "mode": "normal",
                "dim_level": -12.0,
                "mono": False,
                "flip": False,
                "tap": "ch",
            },
        }

        self.ws_clients: list = []
        self.stream_seq: dict[str, int] = {"control": 0, "meters": 0, "status": 0}
        self.stream_session_id: str = f"wing-{int(time.time())}"
        self.sync_debug: dict[str, int] = {
            "snapshot_resync_requests": 0,
            "session_rollovers": 0,
        }
        self.last_osc_recv: float = 0.0   # monotonic time of last Wing packet
        self.last_osc_sent: float = 0.0   # monotonic time of last packet sent to Wing
        self.last_sub_sent: float = 0.0   # monotonic time of last /*S subscription sent
        self.last_nrp_control_sent: float = 0.0  # monotonic time of last TCP control packet sent to Wing
        self.nrp_control_queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue(maxsize=4096)
        self.input_selection_confirm_task: Optional[asyncio.Task] = None
        self.nrp_control_unsupported: int = 0
        self.nrp_control_dropped: int = 0
        self.request_ch1_dump: bool = False
        self.deep_query_active: bool = False
        self.deep_query_buffer: list[dict] = []
        self.deep_query_task: Optional[asyncio.Task] = None
        self.last_deep_query_started: float = 0.0
        self.last_deep_query_completed: float = 0.0
        # Keep startup lightweight by default. This can still be forced
        # explicitly after setup changes.
        self.force_next_deep_query: bool = False
        self.force_meter_reconnect: bool = False
        self.last_meter_broadcast: float = 0.0
        self.meter_broadcast_inflight: bool = False
        self.meter_broadcast_pending: bool = False
        self.data_tree_crawl_lock = asyncio.Lock()
        self.last_data_tree_crawl: Optional[dict[str, Any]] = None

        # ── Startup synchronisation events ───────────────────────────────────
        # Set once the OSC socket is bound and wing_client is assigned.
        # Coroutines that need the OSC transport (subscription keepalive,
        # probe loop, auto-discovery, meter loop) wait on this instead of
        # sleeping for a fixed duration.
        self.osc_ready: asyncio.Event = asyncio.Event()
        # Mirrors wing_connected.  Set when Wing becomes reachable, cleared
        # when it becomes unreachable.  Lets the meter loop block efficiently
        # instead of polling every 2 s.
        self.wing_connected_event: asyncio.Event = asyncio.Event()

    def next_stream_seq(self, stream: str) -> int:
        cur = int(self.stream_seq.get(stream, 0)) + 1
        self.stream_seq[stream] = cur
        return cur

    def rollover_stream_session(self, reason: str = "") -> None:
        self.stream_session_id = f"wing-{int(time.time())}"
        self.stream_seq = {"control": 0, "meters": 0, "status": 0}
        self.sync_debug["session_rollovers"] = int(self.sync_debug.get("session_rollovers", 0)) + 1
        if reason:
            log.info(f"Stream session rollover: {self.stream_session_id} ({reason})")
        else:
            log.info(f"Stream session rollover: {self.stream_session_id}")

app_state = AppState()


# ── Lifespan ──────────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    log.info("Starting CtrlBridge backend…")
    log.info(f"Wing target: {WING_IP()}:{WING_OSC_PORT()}  |  Local OSC listen: {LOCAL_OSC_PORT}")
    log.info(
        "Protocol map: OSC queries/subscription UDP %s↔%s (local %s); "
        "Binary hash control writes TCP %s ChID 1; meter commands TCP %s ChID %s → meter payload UDP %s",
        WING_IP(), WING_OSC_PORT(), LOCAL_OSC_PORT,
        WING_BINARY_PORT,
        WING_BINARY_PORT, NRP_METER_CH, METER_UDP_PORT,
    )

    try:
        # WingOSCTransport uses ONE socket for both sending and receiving
        # so Wing replies always come back to LOCAL_OSC_PORT where we listen.
        # It is started inside start_osc_server() after the dispatcher is built.
        log.info(f"Wing target: {WING_IP()}:{WING_OSC_PORT()} | local OSC port: {LOCAL_OSC_PORT}")
    except Exception as e:
        log.warning(f"Could not create OSC client: {e}")

    asyncio.create_task(start_osc_server())
    # /*S subscription loop — keeps Wing pushing mute/solo/gate/pan/name to OSC port
    # while binary TCP (ChID 1) carries hash-based control/data stream traffic.
    asyncio.create_task(subscription_keepalive())
    # Start meter polling loop (real hardware VU levels via TCP binary protocol)
    asyncio.create_task(meter_poll_loop())
    # Auto-probe Wing connectivity and keep wing_connected status updated
    asyncio.create_task(wing_probe_loop())
    # One-shot startup discovery so the target is resolved before first UI visit when possible.
    asyncio.create_task(startup_autodiscover_wing())

    yield

    log.info("Shutting down…")
    # Stop meter thread gracefully before closing OSC server
    await _stop_meter_thread(join_timeout=2.0, reason="shutdown")
    log.info("Meter thread stopped")
    if app_state.recording:
        await stop_recording()
    if app_state.osc_server:
        try:
            app_state.osc_server.close()
        except Exception:
            pass


app = FastAPI(title="CtrlBridge", lifespan=lifespan)


def _build_ws_snapshot_mixer() -> dict:
    """Build a websocket snapshot from live module state.

    This keeps websocket bootstrap payloads aligned with router/module data,
    including deep-query-populated fields.
    """
    modules = app_state.router.modules
    snapshot = {
        "channels": modules.get("channels").get_state() if modules.get("channels") else app_state.mixer.get("channels", {}),
        "aux": modules.get("aux").get_state() if modules.get("aux") else app_state.mixer.get("aux", {}),
        "buses": modules.get("buses").get_state() if modules.get("buses") else app_state.mixer.get("buses", {}),
        "main": modules.get("main").get_state() if modules.get("main") else app_state.mixer.get("main", {}),
        "matrix": modules.get("matrix").get_state() if modules.get("matrix") else app_state.mixer.get("matrix", {}),
        "dca": modules.get("dca").get_state() if modules.get("dca") else app_state.mixer.get("dca", {}),
        "mgrp": modules.get("mute_groups").get_state() if modules.get("mute_groups") else app_state.mixer.get("mgrp", {}),
        "solo_config": app_state.mixer.get("solo_config", {}),
    }
    return snapshot


def _extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        return None
    return token.strip()


def _normalize_wing_model(raw: Any) -> Optional[str]:
    text = str(raw or "").strip().lower()
    if not text:
        return None
    if "compact" in text or "ngc-compact" in text:
        return "compact"
    if "rack" in text or "ngc-rack" in text:
        return "rack"
    if "full" in text or "ngc-full" in text:
        return "fullsize"
    return None


def _extract_wing_model_from_console_info(console_info: Any) -> Optional[str]:
    text = str(console_info or "").strip()
    if not text:
        return None
    parts = [p.strip() for p in text.split(",") if p is not None]
    if len(parts) >= 4:
        model = _normalize_wing_model(parts[3])
        if model:
            return model
    return _normalize_wing_model(text)


def _update_detected_wing_model(model: Optional[str], source: str = "") -> None:
    normalized = _normalize_wing_model(model)
    if not normalized:
        return
    prev = getattr(app_state, "wing_model", None)
    app_state.wing_model = normalized
    if prev != normalized:
        if source:
            log.info(f"Detected Wing model: {normalized} ({source})")
        else:
            log.info(f"Detected Wing model: {normalized}")


_LCL_INPUT_PATH_RX = re.compile(r"^/io/in/lcl/(\d+)$", re.IGNORECASE)


def _path_supported_for_detected_wing_model(path: str) -> bool:
    path_str = str(path or "").strip()
    if not path_str:
        return True

    m = _LCL_INPUT_PATH_RX.match(path_str)
    if not m:
        return True

    try:
        idx = int(m.group(1))
    except (TypeError, ValueError):
        return True

    model = getattr(app_state, "wing_model", None)
    if model == "fullsize":
        return 1 <= idx <= 8
    if model in ("compact", "rack"):
        return 1 <= idx <= 24
    return True


def _extract_ws_token(websocket: WebSocket) -> Optional[str]:
    """Extract auth token from WebSocket query string or Authorization header."""
    query_token = (websocket.query_params.get("token") or "").strip()
    if query_token:
        return query_token
    return _extract_bearer_token(websocket.headers.get("Authorization"))


def _is_default_wing_ip(ip: str) -> bool:
    return (ip or "").strip() in ("", DEFAULT_WING_IP)


def _require_authenticated_user(authorization: Optional[str]) -> dict:
    token = _extract_bearer_token(authorization)
    user = app_state.auth.get_user_by_token(token or "")
    if not user:
        app_state.auth.log_audit(
            None,
            None,
            "auth_denied",
            detail="missing_or_invalid_token",
        )
        raise HTTPException(status_code=401, detail="Authentication required")
    return user


def _require_admin_user(authorization: Optional[str]) -> dict:
    user = _require_authenticated_user(authorization)
    if user.get("role") != "admin":
        app_state.auth.log_audit(
            int(user.get("id", 0)) or None,
            user.get("username"),
            "permission_denied",
            target_user_id=int(user.get("id", 0)) or None,
            target_username=user.get("username"),
            detail="admin_access_required",
        )
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


def _require_permission_user(authorization: Optional[str], permission: str) -> dict:
    user = _require_authenticated_user(authorization)
    permissions = user.get("permissions") or {}
    if permissions.get(permission) is True:
        return user
    if user.get("role") == "admin":
        return user
    app_state.auth.log_audit(
        int(user.get("id", 0)) or None,
        user.get("username"),
        "permission_denied",
        target_user_id=int(user.get("id", 0)) or None,
        target_username=user.get("username"),
        detail=f"permission_required:{permission}",
    )
    raise HTTPException(status_code=403, detail=f"Permission required: {permission}")


def _require_setup_wizard_user(authorization: Optional[str]) -> dict:
    user = _require_authenticated_user(authorization)
    if app_state.auth.needs_bootstrap():
        return user
    permissions = user.get("permissions") or {}
    if user.get("role") == "admin" or permissions.get("settings:all") is True:
        return user
    app_state.auth.log_audit(
        int(user.get("id", 0)) or None,
        user.get("username"),
        "permission_denied",
        target_user_id=int(user.get("id", 0)) or None,
        target_username=user.get("username"),
        detail="permission_required:settings:all",
    )
    raise HTTPException(status_code=403, detail="Permission required: settings:all")


def _ws_user_has_permission(user: Optional[dict], permission: str) -> bool:
    """Fast in-memory permission check for authenticated WebSocket users."""
    if not user:
        return False
    if user.get("role") == "admin":
        return True
    permissions = user.get("permissions") or {}
    return permissions.get(permission) is True


# ── Subscription Keepalive ────────────────────────────────────────────────────

async def subscription_keepalive():
    """
    Periodically send OSC /*S to keep Wing pushing mute/solo/gate/pan/name
    changes back to our OSC receive port.

        OSC subscription traffic remains enabled so Wing continuously pushes updates
        to our UDP receiver while binary TCP ChID 1 is used for hash-based control
        requests and control-stream snapshots.
    """
    await app_state.osc_ready.wait()  # Wait for OSC socket to be bound
    while True:
        if app_state.wing_client and app_state.wing_connected:
            _send_wing_subscriptions()
            app_state.last_sub_sent = time.monotonic()
            log.debug("[OSC] /*S subscription renewed")
        await asyncio.sleep(SUBSCRIPTION_INTERVAL)


async def wing_probe_loop():
    """
    Continuously probe the Wing with an OSC /? query.
    Updates app_state.wing_connected and broadcasts status changes to all
    browser clients so the top-bar indicators update automatically.
    Runs every 5s when disconnected, every 15s when connected.
    """
    await app_state.osc_ready.wait()  # Wait for OSC socket to be bound
    last_state = None

    while True:
        connected = False
        if app_state.wing_client:
            import time as _t
            # If we received a packet from Wing recently, we're connected.
            # This avoids opening a new UDP socket (which disrupts push delivery).
            if _t.monotonic() - app_state.last_osc_recv < 20.0:
                connected = True
            else:
                # Haven't heard from Wing in 20s — do an active probe
                try:
                    from backend.setup import test_osc_connection
                    result = await asyncio.wait_for(
                        test_osc_connection(WING_IP(), WING_OSC_PORT(), timeout=2.0),
                        timeout=3.0
                    )
                    connected = result.get("success", False)
                    model = _extract_wing_model_from_console_info(result.get("console_info"))
                    _update_detected_wing_model(model, source="probe")
                except Exception:
                    connected = False

        state_changed = connected != last_state or connected != app_state.wing_connected
        app_state.wing_connected = connected
        # Keep the event in sync so meter_poll_loop can await connectivity
        # rather than polling every 2 s.
        if connected:
            app_state.wing_connected_event.set()
        else:
            app_state.wing_connected_event.clear()

        # Broadcast status change to all browsers
        if state_changed:
            last_state = connected
            status_msg = {
                "type":      "wing_status",
                "connected": connected,
                "wing_ip":   WING_IP(),
                "wing_port": WING_OSC_PORT(),
                "wing_target_source": app_state.wing_target_source,
            }
            await broadcast(status_msg)
            if connected:
                log.info(f"Wing connected at {WING_IP()}:{WING_OSC_PORT()}")
                # Send immediate /*S subscription so Wing starts pushing
                # mute/solo/gate/pan/name changes to our OSC port.
                # NRP (ChID 1) handles faders; OSC handles everything else.
                try:
                    import time as _t2
                    _send_wing_subscriptions()
                    app_state.last_osc_sent = _t2.monotonic()
                    app_state.last_sub_sent = app_state.last_osc_sent
                    log.info("[OSC] /*S subscription sent on Wing connect")
                except Exception as _e:
                    log.warning(f"Wing connect setup failed: {_e}")
                # Wing just (re)connected — do the one-time full state query
                asyncio.create_task(bulk_query_wing())
            else:
                log.warning(f"Wing not reachable at {WING_IP()}:{WING_OSC_PORT()}")

        await asyncio.sleep(5.0 if not connected else 15.0)


async def startup_autodiscover_wing() -> None:
    """One-shot startup discovery so first page load already has a resolved Wing target when possible."""
    await app_state.osc_ready.wait()  # Wait for OSC socket to be bound

    current_ip = WING_IP()
    if not _is_default_wing_ip(current_ip):
        log.info(f"Startup auto-discovery skipped — existing Wing target preserved: {current_ip}:{WING_OSC_PORT()}")
        return

    try:
        log.info(f"Startup auto-discovery started on known subnet derived from {current_ip}")
        found = await discover_wing(timeout=4.0, known_ip=current_ip, preferred_ip="")
        if not found.get("found"):
            log.info("Startup auto-discovery found no Wing")
            return

        discovered_ip = str(found.get("ip") or "").strip()
        _update_detected_wing_model(found.get("model"), source="autodiscovery")
        if found.get("mac"):
            log.info(f"Startup auto-discovery OUI-verified device: ip={discovered_ip} mac={found.get('mac')}")
        if not discovered_ip:
            log.info("Startup auto-discovery returned no usable IP")
            return

        if discovered_ip == WING_IP():
            log.info(f"Startup auto-discovery confirmed existing Wing target: {discovered_ip}:{WING_OSC_PORT()}")
            # Even when IP is unchanged, verify connectivity once and start
            # startup sync immediately instead of waiting for the probe loop.
            try:
                probe = await asyncio.wait_for(
                    test_osc_connection(discovered_ip, WING_OSC_PORT(), timeout=1.5),
                    timeout=2.5,
                )
                if probe.get("success"):
                    model = _extract_wing_model_from_console_info(probe.get("console_info"))
                    _update_detected_wing_model(model, source="autodiscovery-probe")
                    app_state.wing_connected = True
                    app_state.wing_connected_event.set()
                    import time as _t3
                    _send_wing_subscriptions()
                    app_state.last_osc_sent = _t3.monotonic()
                    app_state.last_sub_sent = app_state.last_osc_sent
                    log.info("[OSC] /*S subscription sent after startup auto-discovery confirm")
                    asyncio.create_task(bulk_query_wing())
            except Exception as exc:
                log.warning(f"Startup auto-discovery confirm probe failed: {exc}")
            return

        set_wing_target(discovered_ip, DEFAULT_WING_OSC_PORT)
        app_state.wing_target_source = "auto-discovery"
        try:
            app_state.auth.save_wing_target(discovered_ip, DEFAULT_WING_OSC_PORT)
        except Exception as exc:
            log.warning(f"Startup auto-discovery could not persist target {discovered_ip}: {exc}")

        if app_state.wing_client:
            app_state.wing_client.update_target(discovered_ip, DEFAULT_WING_OSC_PORT)

        log.info(f"Startup auto-discovery found Wing at {discovered_ip}:{DEFAULT_WING_OSC_PORT}")

        # Treat autodiscovery as a fresh connection: probe, subscribe, then
        # kick off ordered startup query immediately.
        try:
            probe = await asyncio.wait_for(
                test_osc_connection(discovered_ip, DEFAULT_WING_OSC_PORT, timeout=1.5),
                timeout=2.5,
            )
            if probe.get("success"):
                model = _extract_wing_model_from_console_info(probe.get("console_info"))
                _update_detected_wing_model(model, source="autodiscovery-probe")
                app_state.wing_connected = True
                app_state.wing_connected_event.set()
                await broadcast({
                    "type": "wing_status",
                    "connected": True,
                    "wing_ip": WING_IP(),
                    "wing_port": WING_OSC_PORT(),
                    "wing_target_source": app_state.wing_target_source,
                })
                import time as _t4
                _send_wing_subscriptions()
                app_state.last_osc_sent = _t4.monotonic()
                app_state.last_sub_sent = app_state.last_osc_sent
                log.info("[OSC] /*S subscription sent after startup auto-discovery")
                asyncio.create_task(bulk_query_wing())
        except Exception as exc:
            log.warning(f"Startup auto-discovery post-connect setup failed: {exc}")
    except Exception as exc:
        log.warning(f"Startup auto-discovery failed: {exc}")


# ── OSC Response Parsers ──────────────────────────────────────────────────────

def _wing_db_to_raw(db: float) -> float:
    """
    Convert Wing dB push event value to raw 0.0–1.0 fader position for the UI.

    Calibrated against Wing bulk query ground truth (,sff args[1] = actual raw):
      0dB→0.750, -0.2dB→0.745, -3.5dB→0.663, -8.3dB→0.543
      -10dB→0.500, -20.3dB→0.371, -29dB→0.263, -47.3dB→0.142

    Two-segment piecewise:
      Linear  (-10dB .. +10dB): raw = 0.75 + dB * 0.025
        At -10dB: 0.500 ✓  At 0dB: 0.750 ✓  At +4dB: 0.850 ✓  At +10dB: 1.0
      Power   (-144dB .. -10dB): raw = 0.5 * ((dB + 144) / 134) ^ 3.86
        At -144dB: 0.0 ✓  At -10dB: 0.500 ✓  At -47.3dB: ~0.133 (vs actual 0.142)
      Above +10dB: raw = 0.9233 + (dB - 10) * 0.01 (capped at 1.0)
    """
    if db <= -144.0:
        return 0.0
    elif db <= -10.0:
        t = (db + 144.0) / 134.0
        return max(0.0, 0.5 * (t ** 3.86))
    elif db <= 10.0:
        return max(0.0, min(1.0, 0.75 + db * 0.025))
    else:
        return min(1.0, 0.9233 + (db - 10.0) * 0.01)


def _wing_raw_to_db(raw: float) -> float:
    """
    Convert raw 0.0–1.0 fader position to Wing dB value for OSC SET commands.

    V3.1.0 docs confirm Wing expects dB on SET:
      ->W /ch/2/fdr ,f [-3.0000]   ← dB, not raw

    Inverse piecewise from _wing_db_to_raw() data points:
      raw < 0.675  → dB = (raw/0.675 - 1) * 57 - 3   (maps 0→-60, 0.675→-3)
      0.675..0.85  → dB = (raw - 0.75) / 0.025        (0.75→0, 0.85→+4)
      0.85..0.9233 → dB = 4 + (raw - 0.85) / 0.01222  (0.85→+4, 0.9233→+10)
      raw > 0.9233 → dB = 10 + (raw - 0.9233) / 0.01  (capped at +10 for safety)
    """
    if raw <= 0.0:
        return -144.0
    elif raw < 0.675:
        return (raw / 0.675 - 1.0) * 57.0 - 3.0
    elif raw <= 0.85:
        return (raw - 0.75) / 0.025
    elif raw <= 0.9233:
        return 4.0 + (raw - 0.85) / ((0.9233 - 0.85) / 6.0)
    else:
        return min(10.0, 10.0 + (raw - 0.9233) / 0.01)


def parse_wing_float(args) -> float:
    """
    Parse a Wing OSC float argument into a raw 0.0–1.0 fader position.

    Wing GET response (,sff): args = (ascii_label, raw_0_to_1, dB_value)
      → use args[1] directly — it IS the raw position.

    Wing PUSH event (,f via /*S subscription): args = (dB_value,)
      → the pushed value is in dB (e.g. -3.0, 0.0, +4.0), NOT raw 0–1.
      → convert using _wing_db_to_raw().

    The distinction: if args[0] is a string the response is a GET reply.
    If args[0] is a float it is a subscription push carrying a dB value.
    """
    if not args:
        return 0.0
    # ,sff GET reply: args[0] is the string label, args[1] is raw 0–1
    if isinstance(args[0], str) and len(args) >= 2:
        try:
            return max(0.0, min(1.0, float(args[1])))
        except (ValueError, TypeError):
            pass
    # ,f subscription push: args[0] is the dB value — convert to raw
    try:
        db = float(args[0])
        return _wing_db_to_raw(db)
    except (ValueError, TypeError):
        return 0.0


def parse_wing_int(args) -> int:
    """
    Wing GET response for ints is ,sfi: [ascii_label, raw_0_to_1, int_value]
    Wing PUSH event (/*S subscription) sends ,i: [int_value]
    Returns the integer value.
    """
    if not args:
        return 0
    # ,sfi format from GET: args = (label_str, raw_float, int_value)
    if isinstance(args[0], str) and len(args) >= 3:
        try:
            return int(args[2])
        except (ValueError, TypeError, IndexError):
            pass
    # ,i format from /*S subscription: args = (int_value,)
    try:
        return int(args[0])
    except (ValueError, TypeError):
        return 0


def parse_wing_pan(args) -> float:
    """
    Parse Wing pan value and return normalised -1.0..1.0 for the UI.

    Wing GET reply (,sff): args = (ascii_str, raw_0_to_1, actual_value)
      - arg0 is a string (e.g. '0')
      - arg1 is normalised 0..1 (0.5 = centre) — NOT the pan value
      - arg2 IS the pan value in Wing's -100..100 range
      → use args[2]

    Wing /*S push (,f): args = (actual_value,)
      - arg0 is the pan value in -100..100
      → use args[0]
    """
    if not args:
        return 0.0
    val = 0.0
    if isinstance(args[0], str):
        # GET reply: use args[2] — the actual -100..100 value
        try:
            val = float(args[2]) if len(args) >= 3 else 0.0
        except Exception:
            val = 0.0
    else:
        # /*S push: arg0 is already the -100..100 value
        try:
            val = float(args[0])
        except Exception:
            val = 0.0
    return max(-1.0, min(1.0, val / 100.0))


# ── OSC Server (receive FROM Wing) ────────────────────────────────────────────

def build_dispatcher() -> Dispatcher:
    """Build OSC dispatcher - all messages routed through the Router."""
    d = Dispatcher()
    
    # Route all OSC messages through a single handler that dispatches to the Router
    d.set_default_handler(_osc_router_handler)
    return d


def _osc_router_handler(address: str, *args):
    """Default OSC handler that routes through the Router."""
    # FX module also needs to observe insert paths from channel/bus/aux modules
    # so it can emit per-slot route summaries.
    if (
        (address.startswith("/ch/") or address.startswith("/aux/") or address.startswith("/bus/"))
        and ("/preins/" in address or "/postins/" in address)
    ):
        fx_module = app_state.router.modules.get("fx")
        if fx_module and hasattr(fx_module, "observe_osc"):
            try:
                fx_module.observe_osc(address, *args)
            except Exception:
                pass
    app_state.router.route_osc(address, *args)


def _ch_num(address: str, seg: int = 2) -> Optional[str]:
    """Extract channel number from OSC address path segment."""
    try:
        return str(int(address.split("/")[seg]))
    except (IndexError, ValueError):
        return None


# ── Input Options Handlers ────────────────────────────────────────────────────

def _set_ch(address, key, value, broadcast_type="input_options"):
    ch = _ch_num(address)
    if not ch: return
    app_state.mixer["channels"].setdefault(ch, {})[key] = value
    asyncio.create_task(broadcast({"type": broadcast_type, "strip": "ch", "ch": ch, "key": key, "value": value}))

def _set_aux(address, key, value, broadcast_type="input_options"):
    n = _ch_num(address)
    if not n: return
    app_state.mixer["aux"].setdefault(n, {})[key] = value
    asyncio.create_task(broadcast({"type": broadcast_type, "strip": "aux", "ch": n, "key": key, "value": value}))

def handle_ch_gain(address, *args):
    ch = _ch_num(address)
    if not ch: return
    # GET reply ,sff: arg0=str, arg1=raw, arg2=dB value. Push ,f: arg0=dB.
    val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 0.0
    app_state.mixer["channels"].setdefault(ch, {})["gain"] = val
    asyncio.create_task(broadcast({"type": "input_options", "strip": "ch", "ch": ch, "key": "gain", "value": val}))

def handle_ch_trim(address, *args):
    ch = _ch_num(address)
    if not ch: return
    # GET reply ,sff: use arg2 (actual dB value)
    val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 0.0
    app_state.mixer["channels"].setdefault(ch, {})["trim"] = val
    asyncio.create_task(broadcast({"type": "input_options", "strip": "ch", "ch": ch, "key": "trim", "value": val}))

def handle_ch_phantom(address, *args):  _set_ch(address, "phantom", bool(parse_wing_int(args)))
def handle_ch_invert(address, *args):   _set_ch(address, "invert",  bool(parse_wing_int(args)))
def handle_ch_hpf_on(address, *args):   _set_ch(address, "locut",   bool(parse_wing_int(args)))
def handle_ch_hpf_freq(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 80.0
    app_state.mixer["channels"].setdefault(ch, {})["locut_freq"] = val
    asyncio.create_task(broadcast({"type": "input_options", "strip": "ch", "ch": ch, "key": "locut_freq", "value": val}))
def handle_ch_lpf_on(address, *args):   _set_ch(address, "hicut",  bool(parse_wing_int(args)))
def handle_ch_lpf_freq(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 18000.0
    app_state.mixer["channels"].setdefault(ch, {})["hicut_freq"] = val
    asyncio.create_task(broadcast({"type": "input_options", "strip": "ch", "ch": ch, "key": "hicut_freq", "value": val}))
def handle_ch_dly_on(address, *args):   _set_ch(address, "delay", bool(parse_wing_int(args)))
def handle_ch_dly_time(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = float(args[1]) if isinstance(args[0], str) and len(args) >= 2 else float(args[0]) if args else 0.0
    app_state.mixer["channels"].setdefault(ch, {})["delay_time"] = val
    asyncio.create_task(broadcast({"type": "input_options", "strip": "ch", "ch": ch, "key": "delay_time", "value": val}))
def handle_ch_icon(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = parse_wing_int(args)
    app_state.mixer["channels"].setdefault(ch, {})["iconId"] = val
    asyncio.create_task(broadcast({"type": "icon", "strip": "ch", "ch": ch, "value": val}))
def handle_ch_col(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = parse_wing_int(args)
    app_state.mixer["channels"].setdefault(ch, {})["colorIdx"] = val
    asyncio.create_task(broadcast({"type": "color", "strip": "ch", "ch": ch, "value": val}))

# Aux input options
def handle_aux_gain(address, *args):
    n = _ch_num(address)
    if not n: return
    val = float(args[1]) if isinstance(args[0], str) and len(args) >= 2 else float(args[0]) if args else 0.0
    app_state.mixer["aux"].setdefault(n, {})["gain"] = val
    asyncio.create_task(broadcast({"type": "input_options", "strip": "aux", "ch": n, "key": "gain", "value": val}))
def handle_aux_trim(address, *args):
    n = _ch_num(address)
    if not n: return
    val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 0.0
    app_state.mixer["aux"].setdefault(n, {})["trim"] = val
    asyncio.create_task(broadcast({"type": "input_options", "strip": "aux", "ch": n, "key": "trim", "value": val}))
def handle_aux_phantom(address, *args): _set_aux(address, "phantom", bool(parse_wing_int(args)))
def handle_aux_invert(address, *args):  _set_aux(address, "invert",  bool(parse_wing_int(args)))
def handle_aux_hpf_on(address, *args):  _set_aux(address, "locut",   bool(parse_wing_int(args)))
def handle_aux_hpf_freq(address, *args):
    n = _ch_num(address)
    if not n: return
    val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 80.0
    app_state.mixer["aux"].setdefault(n, {})["locut_freq"] = val
    asyncio.create_task(broadcast({"type": "input_options", "strip": "aux", "ch": n, "key": "locut_freq", "value": val}))
def handle_aux_lpf_on(address, *args):   _set_aux(address, "hicut", bool(parse_wing_int(args)))
def handle_aux_lpf_freq(address, *args):
    n = _ch_num(address)
    if not n: return
    val = float(args[2]) if isinstance(args[0], str) and len(args) >= 3 else float(args[0]) if args else 18000.0
    app_state.mixer["aux"].setdefault(n, {})["hicut_freq"] = val
    asyncio.create_task(broadcast({"type": "input_options", "strip": "aux", "ch": n, "key": "hicut_freq", "value": val}))
def handle_ch_tilt_on(address, *args): _set_ch(address, "tilt", bool(parse_wing_int(args)))
def handle_aux_icon(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_int(args)
    app_state.mixer["aux"].setdefault(n, {})["iconId"] = val
    asyncio.create_task(broadcast({"type": "icon", "strip": "aux", "ch": n, "value": val}))
def handle_aux_col(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_int(args)
    app_state.mixer["aux"].setdefault(n, {})["colorIdx"] = val
    asyncio.create_task(broadcast({"type": "color", "strip": "aux", "ch": n, "value": val}))

# Insert handlers
def handle_ch_preins_on(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = bool(parse_wing_int(args))
    app_state.mixer["channels"].setdefault(ch, {}).setdefault("ins1", {})["on"] = val
    asyncio.create_task(broadcast({"type": "insert", "strip": "ch", "ch": ch, "slot": 1, "key": "on", "value": val}))
def handle_ch_preins_ins(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = str(args[0]) if args else "NONE"
    app_state.mixer["channels"].setdefault(ch, {}).setdefault("ins1", {})["type"] = val
    asyncio.create_task(broadcast({"type": "insert", "strip": "ch", "ch": ch, "slot": 1, "key": "type", "value": val}))
def handle_ch_postins_on(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = bool(parse_wing_int(args))
    app_state.mixer["channels"].setdefault(ch, {}).setdefault("ins2", {})["on"] = val
    asyncio.create_task(broadcast({"type": "insert", "strip": "ch", "ch": ch, "slot": 2, "key": "on", "value": val}))
def handle_ch_postins_ins(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = str(args[0]) if args else "NONE"
    app_state.mixer["channels"].setdefault(ch, {}).setdefault("ins2", {})["type"] = val
    asyncio.create_task(broadcast({"type": "insert", "strip": "ch", "ch": ch, "slot": 2, "key": "type", "value": val}))
def handle_aux_preins_on(address, *args):
    n = _ch_num(address)
    if not n: return
    val = bool(parse_wing_int(args))
    app_state.mixer["aux"].setdefault(n, {}).setdefault("ins1", {})["on"] = val
    asyncio.create_task(broadcast({"type": "insert", "strip": "aux", "ch": n, "slot": 1, "key": "on", "value": val}))
def handle_aux_preins_ins(address, *args):
    n = _ch_num(address)
    if not n: return
    val = str(args[0]) if args else "NONE"
    app_state.mixer["aux"].setdefault(n, {}).setdefault("ins1", {})["type"] = val
    asyncio.create_task(broadcast({"type": "insert", "strip": "aux", "ch": n, "slot": 1, "key": "type", "value": val}))


# Channel handlers
def handle_ch_fader(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = parse_wing_float(args)
    app_state.mixer["channels"].setdefault(ch, {})["fader"] = val
    asyncio.create_task(broadcast({"type": "fader", "strip": "ch", "ch": ch, "value": val}))


def handle_ch_mute(address, *args):
    ch = _ch_num(address)
    if not ch: return
    muted = bool(parse_wing_int(args))
    app_state.mixer["channels"].setdefault(ch, {})["mute"] = muted
    asyncio.create_task(broadcast({"type": "mute", "strip": "ch", "ch": ch, "value": muted}))

def handle_ch_pan(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = parse_wing_pan(args)
    app_state.mixer["channels"].setdefault(ch, {})["pan"] = val
    asyncio.create_task(broadcast({"type": "pan", "strip": "ch", "ch": ch, "value": val}))

def handle_ch_name(address, *args):
    ch = _ch_num(address)
    if not ch or not args: return
    name = str(args[0]) if not isinstance(args[0], str) else args[0]
    app_state.mixer["channels"].setdefault(ch, {})["name"] = name
    asyncio.create_task(broadcast({"type": "name", "strip": "ch", "ch": ch, "value": name}))

def handle_ch_solo(address, *args):
    ch = _ch_num(address)
    if not ch: return
    val = bool(parse_wing_int(args))
    app_state.mixer["channels"].setdefault(ch, {})["solo"] = val
    asyncio.create_task(broadcast({"type": "solo", "strip": "ch", "ch": ch, "value": val}))

# Aux handlers
def handle_aux_fader(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_float(args)
    app_state.mixer["aux"].setdefault(n, {})["fader"] = val
    asyncio.create_task(broadcast({"type": "fader", "strip": "aux", "ch": n, "value": val}))

def handle_aux_mute(address, *args):
    n = _ch_num(address)
    if not n: return
    muted = bool(parse_wing_int(args))
    app_state.mixer["aux"].setdefault(n, {})["mute"] = muted
    asyncio.create_task(broadcast({"type": "mute", "strip": "aux", "ch": n, "value": muted}))

def handle_aux_pan(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_pan(args)
    app_state.mixer["aux"].setdefault(n, {})["pan"] = val
    asyncio.create_task(broadcast({"type": "pan", "strip": "aux", "ch": n, "value": val}))

def handle_aux_name(address, *args):
    n = _ch_num(address)
    if not n or not args: return
    name = str(args[0]) if args else ""
    app_state.mixer["aux"].setdefault(n, {})["name"] = name
    asyncio.create_task(broadcast({"type": "name", "strip": "aux", "ch": n, "value": name}))


# Bus handlers
def handle_bus_fader(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_float(args)
    app_state.mixer["buses"].setdefault(n, {})["fader"] = val
    asyncio.create_task(broadcast({"type": "fader", "strip": "bus", "ch": n, "value": val}))

def handle_bus_mute(address, *args):
    n = _ch_num(address)
    if not n: return
    muted = bool(parse_wing_int(args))
    app_state.mixer["buses"].setdefault(n, {})["mute"] = muted
    asyncio.create_task(broadcast({"type": "mute", "strip": "bus", "ch": n, "value": muted}))

def handle_bus_pan(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_pan(args)
    app_state.mixer["buses"].setdefault(n, {})["pan"] = val
    asyncio.create_task(broadcast({"type": "pan", "strip": "bus", "ch": n, "value": val}))

def handle_bus_name(address, *args):
    n = _ch_num(address)
    if not n or not args: return
    name = str(args[0]) if args else ""
    app_state.mixer["buses"].setdefault(n, {})["name"] = name
    asyncio.create_task(broadcast({"type": "name", "strip": "bus", "ch": n, "value": name}))


# Main handlers
def handle_main_fader(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_float(args)
    app_state.mixer["main"].setdefault(n, {})["fader"] = val
    asyncio.create_task(broadcast({"type": "fader", "strip": "main", "ch": n, "value": val}))

def handle_main_mute(address, *args):
    n = _ch_num(address)
    if not n: return
    muted = bool(parse_wing_int(args))
    app_state.mixer["main"].setdefault(n, {})["mute"] = muted
    asyncio.create_task(broadcast({"type": "mute", "strip": "main", "ch": n, "value": muted}))

def handle_main_pan(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_pan(args)
    app_state.mixer["main"].setdefault(n, {})["pan"] = val
    asyncio.create_task(broadcast({"type": "pan", "strip": "main", "ch": n, "value": val}))

def handle_main_name(address, *args):
    n = _ch_num(address)
    if not n or not args: return
    name = str(args[0]) if args else ""
    app_state.mixer["main"].setdefault(n, {})["name"] = name
    asyncio.create_task(broadcast({"type": "name", "strip": "main", "ch": n, "value": name}))


# Matrix handlers
def handle_mtx_fader(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_float(args)
    app_state.mixer["matrix"].setdefault(n, {})["fader"] = val
    asyncio.create_task(broadcast({"type": "fader", "strip": "mtx", "ch": n, "value": val}))

def handle_mtx_mute(address, *args):
    n = _ch_num(address)
    if not n: return
    muted = bool(parse_wing_int(args))
    app_state.mixer["matrix"].setdefault(n, {})["mute"] = muted
    asyncio.create_task(broadcast({"type": "mute", "strip": "mtx", "ch": n, "value": muted}))

# DCA handlers
def handle_mtx_pan(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_pan(args)
    app_state.mixer["matrix"].setdefault(n, {})["pan"] = val
    asyncio.create_task(broadcast({"type": "pan", "strip": "mtx", "ch": n, "value": val}))

def handle_mtx_name(address, *args):
    n = _ch_num(address)
    if not n or not args: return
    name = str(args[0]) if args else ""
    app_state.mixer["matrix"].setdefault(n, {})["name"] = name
    asyncio.create_task(broadcast({"type": "name", "strip": "mtx", "ch": n, "value": name}))

def handle_aux_solo(address, *args):
    n = _ch_num(address)
    if not n: return
    val = bool(parse_wing_int(args))
    app_state.mixer["aux"].setdefault(n, {})["solo"] = val
    asyncio.create_task(broadcast({"type": "solo", "strip": "aux", "ch": n, "value": val}))

def handle_bus_solo(address, *args):
    n = _ch_num(address)
    if not n: return
    val = bool(parse_wing_int(args))
    app_state.mixer["buses"].setdefault(n, {})["solo"] = val
    asyncio.create_task(broadcast({"type": "solo", "strip": "bus", "ch": n, "value": val}))

def handle_main_solo(address, *args):
    n = _ch_num(address)
    if not n: return
    val = bool(parse_wing_int(args))
    app_state.mixer["main"].setdefault(n, {})["solo"] = val
    asyncio.create_task(broadcast({"type": "solo", "strip": "main", "ch": n, "value": val}))

def handle_mtx_solo(address, *args):
    n = _ch_num(address)
    if not n: return
    val = bool(parse_wing_int(args))
    app_state.mixer["matrix"].setdefault(n, {})["solo"] = val
    asyncio.create_task(broadcast({"type": "solo", "strip": "mtx", "ch": n, "value": val}))

def handle_dca_solo(address, *args):
    n = _ch_num(address)
    if not n: return
    val = bool(parse_wing_int(args))
    app_state.mixer["dca"].setdefault(n, {})["solo"] = val
    asyncio.create_task(broadcast({"type": "solo", "strip": "dca", "ch": n, "value": val}))

def handle_dca_fader(address, *args):
    n = _ch_num(address)
    if not n: return
    val = parse_wing_float(args)
    app_state.mixer["dca"].setdefault(n, {})["fader"] = val
    asyncio.create_task(broadcast({"type": "fader", "strip": "dca", "ch": n, "value": val}))

def handle_dca_mute(address, *args):
    n = _ch_num(address)
    if not n: return
    muted = bool(parse_wing_int(args))
    app_state.mixer["dca"].setdefault(n, {})["mute"] = muted
    asyncio.create_task(broadcast({"type": "mute", "strip": "dca", "ch": n, "value": muted}))

def handle_dca_name(address, *args):
    n = _ch_num(address)
    if not n or not args: return
    name = str(args[0]) if args else ""
    app_state.mixer["dca"].setdefault(n, {})["name"] = name
    asyncio.create_task(broadcast({"type": "name", "strip": "dca", "ch": n, "value": name}))


# Mute group handler
def handle_mgrp_mute(address, *args):
    n = _ch_num(address)
    if not n: return
    muted = bool(parse_wing_int(args))
    app_state.mixer["mgrp"].setdefault(n, {})["mute"] = muted
    asyncio.create_task(broadcast({"type": "mute", "strip": "mgrp", "ch": n, "value": muted}))

# ── EQ handlers ──────────────────────────────────────────────────────────────
# Wing EQ paths: /ch/{n}/eq/on, /ch/{n}/eq/{1-4}g, /ch/{n}/eq/{1-4}f, /ch/{n}/eq/{1-4}q
# Same pattern for /aux/, /bus/, /main/

def _eq_handler(address: str, section: str, store_key: str, args):
    """Generic EQ parameter handler. address e.g. /ch/1/eq/1g"""
    parts = address.split("/")
    try:
        n = str(int(parts[2]))
    except (IndexError, ValueError):
        return
    param = parts[4] if len(parts) > 4 else ""
    store = app_state.mixer.get(section, {}).get(n, {})
    eq    = store.setdefault("eq", {"on": False, "bands": []})

    if param == "on":
        val = bool(parse_wing_int(args))
        eq["on"] = val
        asyncio.create_task(broadcast({"type": "eq_on", "strip": store_key, "ch": n, "value": val}))
    elif len(param) >= 2 and param[-1] in "gfq":
        try:
            band_num = int(param[:-1])  # e.g. "1g" → 1
            attr     = param[-1]        # g, f, or q
            val      = parse_wing_float(args) if attr == "f" else float(args[0]) if args else 0.0
            # Ensure bands list is long enough
            while len(eq["bands"]) < band_num:
                eq["bands"].append({"g": 0, "f": 1000, "q": 0.7})
            eq["bands"][band_num - 1][attr] = val
            asyncio.create_task(broadcast({
                "type": "eq_band", "strip": store_key, "ch": n,
                "band": band_num, "attr": attr, "value": val
            }))
        except (ValueError, IndexError):
            pass

def handle_ch_eq(address, *args):   _eq_handler(address, "channels", "ch",   args)
def handle_aux_eq(address, *args):  _eq_handler(address, "aux",      "aux",  args)
def handle_bus_eq(address, *args):  _eq_handler(address, "buses",    "bus",  args)
def handle_main_eq(address, *args): _eq_handler(address, "main",     "main", args)


# ── Dynamics handlers ─────────────────────────────────────────────────────────
# Wing dyn paths: /ch/{n}/dyn/on, /thr, /ratio, /att, /hld, /rel, /gain

def _dyn_handler(address: str, section: str, store_key: str, args):
    parts = address.split("/")
    try:
        n = str(int(parts[2]))
    except (IndexError, ValueError):
        return
    param = parts[4] if len(parts) > 4 else ""
    store = app_state.mixer.get(section, {}).get(n, {})
    dyn   = store.setdefault("dyn", {"on": False})

    def float_val():
        return float(args[0]) if args else 0.0

    updated = True
    if param == "on":
        dyn["on"] = bool(parse_wing_int(args))
    elif param == "thr":
        dyn["thr"] = float_val()
    elif param == "ratio":
        dyn["ratio"] = str(args[0]) if args else "4.0"
    elif param == "att":
        dyn["att"] = float_val()
    elif param in ("rel", "hld"):
        dyn[param] = float_val()
    elif param == "gain":
        dyn["gain"] = float_val()
    elif param == "knee":
        dyn["knee"] = parse_wing_int(args)
    else:
        updated = False

    if updated:
        asyncio.create_task(broadcast({
            "type": "dyn", "strip": store_key, "ch": n, "dyn": dyn
        }))

def handle_ch_dyn(address, *args):   _dyn_handler(address, "channels", "ch",   args)
def handle_aux_dyn(address, *args):  _dyn_handler(address, "aux",      "aux",  args)
def handle_bus_dyn(address, *args):  _dyn_handler(address, "buses",    "bus",  args)
def handle_main_dyn(address, *args): _dyn_handler(address, "main",     "main", args)


# ── Gate handlers ─────────────────────────────────────────────────────────────
# Wing gate paths: /ch/{n}/gate/on, /thr, /range, /att, /hld, /rel

def _gate_handler(address: str, section: str, store_key: str, args):
    parts = address.split("/")
    try:
        n = str(int(parts[2]))
    except (IndexError, ValueError):
        return
    param = parts[4] if len(parts) > 4 else ""
    store = app_state.mixer.get(section, {}).get(n, {})
    gate  = store.setdefault("gate", {"on": False})

    def float_val():
        return float(args[0]) if args else 0.0

    if param == "on":
        gate["on"] = bool(parse_wing_int(args))
    elif param == "thr":
        gate["thr"] = float_val()
    elif param == "range":
        gate["range"] = float_val()
    elif param == "att":
        gate["att"] = float_val()
    elif param in ("rel", "hld"):
        gate[param] = float_val()

    asyncio.create_task(broadcast({
        "type": "gate", "strip": store_key, "ch": n, "gate": gate
    }))

def handle_ch_gate(address, *args):  _gate_handler(address, "channels", "ch",  args)
def handle_aux_gate(address, *args): _gate_handler(address, "aux",      "aux", args)


# ── Bus send handlers ─────────────────────────────────────────────────────────
# Wing send paths: /ch/{n}/send/{b}/lvl, /ch/{n}/send/{b}/on

def _send_handler(address: str, section: str, store_key: str, args):
    """address e.g. /ch/1/send/3/lvl"""
    parts = address.split("/")
    try:
        n     = str(int(parts[2]))   # channel number
        b     = str(int(parts[4]))   # bus number
        param = parts[5]             # lvl or on
    except (IndexError, ValueError):
        return
    store  = app_state.mixer.get(section, {}).get(n, {})
    sends  = store.setdefault("sends", {})
    send_b = sends.setdefault(b, {"on": False, "lvl": 0.75})

    if param == "lvl":
        send_b["lvl"] = parse_wing_float(args)
    elif param == "on":
        send_b["on"] = bool(parse_wing_int(args))

    asyncio.create_task(broadcast({
        "type": "send", "strip": store_key, "ch": n, "bus": b, "send": send_b
    }))

def handle_ch_send(address, *args):  _send_handler(address, "channels", "ch",  args)
def handle_aux_send(address, *args): _send_handler(address, "aux",      "aux", args)


def osc_default_handler(address: str, *args):
    log.debug(f"[OSC unhandled] {address} {args}")


async def start_osc_server():
    try:
        dispatcher = build_dispatcher()
        loop = asyncio.get_event_loop()
        transport = WingOSCTransport(
            WING_IP(), WING_OSC_PORT(), LOCAL_OSC_PORT, dispatcher
        )
        await transport.start(loop)
        app_state.wing_client = transport
        app_state.osc_server  = transport   # kept for shutdown reference

        # Register the router's callbacks
        app_state.router.register_broadcast(broadcast)
        app_state.router.register_osc_send(send_osc)
        log.info("Router initialized with broadcast and OSC send callbacks")

        # Signal coroutines that were waiting for the OSC socket to be ready.
        app_state.osc_ready.set()
    except Exception as e:
        log.error(f"OSC server failed to start: {e}")


# ── WebSocket Hub ─────────────────────────────────────────────────────────────

async def broadcast(payload: dict):
    deep_query_types = {
        "input_options", "icon", "color", "insert", "eq_on", "eq_band",
        "dyn", "gate", "send", "solo_config",
    }

    # Update app_state.mixer to maintain state for REST APIs
    msg_type = payload.get("type")

    # During deep query, collect deep update messages and emit a single batch later.
    if app_state.deep_query_active and msg_type in deep_query_types:
        app_state.deep_query_buffer.append(payload)
        return

    if msg_type in ("fader", "mute", "pan", "name", "solo"):
        strip = payload.get("strip", "ch")
        ch = payload.get("ch", "1")
        section_map = {
            "ch": "channels", "aux": "aux", "bus": "buses",
            "main": "main", "mtx": "matrix", "dca": "dca", "mgrp": "mgrp",
        }
        section = section_map.get(strip)
        if section and section in app_state.mixer:
            app_state.mixer[section].setdefault(str(ch), {})[msg_type] = payload.get("value")
    elif msg_type == "solo_config":
        cfg = payload.get("solo_config")
        if isinstance(cfg, dict):
            app_state.mixer["solo_config"] = cfg

    msg_type = payload.get("type", "")
    if msg_type == "meters":
        stream = "meters"
    elif msg_type in ("wing_status", "setup_applied", "resync_required"):
        stream = "status"
    else:
        stream = "control"

    event = dict(payload)
    event["stream"] = stream
    event["seq"] = app_state.next_stream_seq(stream)
    event["ts"] = time.time()
    event["session_id"] = app_state.stream_session_id

    msg  = json.dumps(event)
    dead = []
    for ws in app_state.ws_clients:
        try:
            # Add timeout so one slow client doesn't block all broadcasts
            await asyncio.wait_for(ws.send_text(msg), timeout=1.0)
        except asyncio.TimeoutError:
            log.debug(f"WebSocket send timeout — removing slow client")
            dead.append(ws)
        except Exception:
            dead.append(ws)
    for ws in dead:
        if ws in app_state.ws_clients:
            app_state.ws_clients.remove(ws)


async def _broadcast_meters_latest() -> None:
    """Broadcast latest meter snapshot, coalescing intermediate frames."""
    try:
        with _meter_lock:
            levels_snapshot = dict(_live_meters)
        await broadcast({"type": "meters", "levels": levels_snapshot})
    finally:
        app_state.meter_broadcast_inflight = False
        if app_state.meter_broadcast_pending:
            app_state.meter_broadcast_pending = False
            app_state.meter_broadcast_inflight = True
            asyncio.create_task(_broadcast_meters_latest())


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    token = _extract_ws_token(websocket)
    user = app_state.auth.get_user_by_token(token or "")
    if not user:
        app_state.auth.log_audit(None, None, "ws_auth_failed", detail="missing_or_invalid_token")
        await websocket.accept()
        await websocket.close(code=4008, reason="Unauthorized")
        return

    await websocket.accept()
    websocket.state.auth_token = token
    websocket.state.auth_user = user
    websocket.state.auth_next_check = time.monotonic() + WS_AUTH_REVALIDATE_SEC
    app_state.ws_clients.append(websocket)
    log.info(f"Browser connected ({len(app_state.ws_clients)} total)")
    # Send current mixer state + Wing connection status on connect
    snapshot_event = {
        "type": "snapshot",
        "mixer": _build_ws_snapshot_mixer(),
        "stream": "control",
        "seq": app_state.next_stream_seq("control"),
        "ts": time.time(),
        "session_id": app_state.stream_session_id,
    }
    wing_status_event = {
        "type": "wing_status",
        "connected": app_state.wing_connected,
        "wing_ip": WING_IP(),
        "wing_port": WING_OSC_PORT(),
        "wing_target_source": app_state.wing_target_source,
        "wing_model": getattr(app_state, "wing_model", None),
        "stream": "status",
        "seq": app_state.next_stream_seq("status"),
        "ts": time.time(),
        "session_id": app_state.stream_session_id,
    }
    fx_snapshot_event = {
        "type": "fx_snapshot",
        "slots": {},
        "stream": "control",
        "seq": app_state.next_stream_seq("control"),
        "ts": time.time(),
        "session_id": app_state.stream_session_id,
    }
    fx_module = app_state.router.modules.get("fx")
    if fx_module and hasattr(fx_module, "build_snapshot_event"):
        try:
            fx_payload = fx_module.build_snapshot_event()
            if isinstance(fx_payload, dict) and isinstance(fx_payload.get("slots"), dict):
                fx_snapshot_event["slots"] = fx_payload["slots"]
        except Exception:
            pass
    io_module = app_state.router.modules.get("io")
    io_snapshot_event: dict = {
        "type": "io_snapshot",
        "in": {},
        "out": {},
        "stream": "control",
        "seq": app_state.next_stream_seq("control"),
        "ts": time.time(),
        "session_id": app_state.stream_session_id,
    }
    if io_module and hasattr(io_module, "build_snapshot"):
        try:
            io_payload = io_module.build_snapshot()
            io_snapshot_event["in"] = io_payload.get("in", {})
            io_snapshot_event["out"] = io_payload.get("out", {})
            io_snapshot_event["alt_selected"] = io_payload.get("alt_selected")
        except Exception:
            pass
    await websocket.send_text(json.dumps(snapshot_event))
    await websocket.send_text(json.dumps(wing_status_event))
    await websocket.send_text(json.dumps(fx_snapshot_event))
    await websocket.send_text(json.dumps(io_snapshot_event))
    # New browsers receive the cached snapshot above — no re-query needed.
    # app_state.mixer stays current via /*S push events and the one-time
    # bulk query that runs when Wing first connects. Only Wing reconnects
    # (detected by wing_probe_loop) trigger a fresh bulk query.
    try:
        async for raw in websocket.iter_text():
            await handle_ws_message(raw, websocket)
    except WebSocketDisconnect:
        pass
    finally:
        if websocket in app_state.ws_clients:
            app_state.ws_clients.remove(websocket)
        log.info("Browser disconnected")


async def handle_ws_message(raw: str, ws: WebSocket):
    """Route messages from the browser - either to the Router or to special handlers."""
    try:
        msg = json.loads(raw)
    except json.JSONDecodeError:
        return

    token = getattr(ws.state, "auth_token", None)
    user = getattr(ws.state, "auth_user", None)
    if not token or not user:
        app_state.auth.log_audit(None, None, "ws_auth_failed", detail="missing_ws_session")
        await ws.send_text(json.dumps({"type": "auth_error", "detail": "Session expired or invalid"}))
        await ws.close(code=4008, reason="Unauthorized")
        return

    now = time.monotonic()
    next_check = float(getattr(ws.state, "auth_next_check", 0.0) or 0.0)
    if now >= next_check:
        fresh_user = app_state.auth.get_user_by_token(token or "")
        if not fresh_user:
            app_state.auth.log_audit(
                int(user.get("id", 0)) or None,
                user.get("username"),
                "ws_auth_failed",
                target_user_id=int(user.get("id", 0)) or None,
                target_username=user.get("username"),
                detail="session_revalidation_failed",
            )
            await ws.send_text(json.dumps({"type": "auth_error", "detail": "Session expired or invalid"}))
            await ws.close(code=4008, reason="Unauthorized")
            return
        ws.state.auth_user = fresh_user
        ws.state.auth_next_check = now + WS_AUTH_REVALIDATE_SEC

    t = msg.get("type")
    if t == "osc" and (msg.get("path") or msg.get("address")) == "/$globals/clkrate":
        await ws.send_text(json.dumps({
            "type": "error", "code": "clock_change_requires_setup",
            "detail": "Change the Wing sample rate through the setup wizard.",
            "message_type": t,
        }))
        return

    # Router-delegated messages (fader, mute, pan, FX control, etc.)
    if t in ("fader", "mute", "mute_toggle", "pan", "name", "solo", "solo_config", "osc") or str(t).startswith("fx_"):
        try:
            await app_state.router.route_websocket(msg, user=getattr(ws.state, "auth_user", None))
        except PermissionError as exc:
            actor = getattr(ws.state, "auth_user", None) or {}
            app_state.auth.log_audit(
                int(actor.get("id", 0)) or None,
                actor.get("username"),
                "permission_denied",
                target_user_id=int(actor.get("id", 0)) or None,
                target_username=actor.get("username"),
                detail=f"ws:{t}:{str(exc)}",
            )
            await ws.send_text(json.dumps({
                "type": "error",
                "code": "forbidden",
                "detail": str(exc),
                "message_type": t,
            }))

    elif t == "query":
        if not (
            _ws_user_has_permission(user, "mixer:view")
            or _ws_user_has_permission(user, "mixer:all")
            or _ws_user_has_permission(user, "monitor:all")
        ):
            app_state.auth.log_audit(
                int(user.get("id", 0)) or None,
                user.get("username"),
                "permission_denied",
                target_user_id=int(user.get("id", 0)) or None,
                target_username=user.get("username"),
                detail="ws:query:insufficient_permissions",
            )
            await ws.send_text(json.dumps({
                "type": "error",
                "code": "forbidden",
                "detail": "Insufficient permissions",
                "message_type": t,
            }))
            return
        # Raw query to Wing
        path = msg.get("path", "")
        if path:
            send_osc(path, None)

    elif t == "record_start":
        if not _ws_user_has_permission(user, "mixer:all"):
            app_state.auth.log_audit(
                int(user.get("id", 0)) or None,
                user.get("username"),
                "permission_denied",
                target_user_id=int(user.get("id", 0)) or None,
                target_username=user.get("username"),
                detail="ws:record_start:insufficient_permissions",
            )
            await ws.send_text(json.dumps({
                "type": "error",
                "code": "forbidden",
                "detail": "Insufficient permissions",
                "message_type": t,
            }))
            return
        channels = msg.get("channels", list(range(1, CHANNELS + 1)))
        result   = await start_recording(channels)
        await ws.send_text(json.dumps(result))

    elif t == "record_stop":
        if not _ws_user_has_permission(user, "mixer:all"):
            app_state.auth.log_audit(
                int(user.get("id", 0)) or None,
                user.get("username"),
                "permission_denied",
                target_user_id=int(user.get("id", 0)) or None,
                target_username=user.get("username"),
                detail="ws:record_stop:insufficient_permissions",
            )
            await ws.send_text(json.dumps({
                "type": "error",
                "code": "forbidden",
                "detail": "Insufficient permissions",
                "message_type": t,
            }))
            return
        result = await stop_recording()
        await ws.send_text(json.dumps(result))

    elif t == "arm":
        if not _ws_user_has_permission(user, "mixer:all"):
            app_state.auth.log_audit(
                int(user.get("id", 0)) or None,
                user.get("username"),
                "permission_denied",
                target_user_id=int(user.get("id", 0)) or None,
                target_username=user.get("username"),
                detail="ws:arm:insufficient_permissions",
            )
            await ws.send_text(json.dumps({
                "type": "error",
                "code": "forbidden",
                "detail": "Insufficient permissions",
                "message_type": t,
            }))
            return
        ch  = int(msg.get("ch", 0))
        arm = bool(msg.get("value", False))
        if arm:
            app_state.armed_channels.add(ch)
        else:
            app_state.armed_channels.discard(ch)
        await broadcast({"type": "arm", "ch": ch, "value": arm})

    elif t == "ping":
        await ws.send_text(json.dumps({"type": "pong", "ts": time.time()}))


# ── OSC Path Helpers ──────────────────────────────────────────────────────────

def _fader_path(strip: str, n: int) -> Optional[str]:
    paths = {
        "ch":   f"/ch/{n}/fdr",
        "aux":  f"/aux/{n}/fdr",
        "bus":  f"/bus/{n}/fdr",
        "main": f"/main/{n}/fdr",
        "mtx":  f"/mtx/{n}/fdr",
        "dca":  f"/dca/{n}/fdr",
    }
    return paths.get(strip)

def _mute_path(strip: str, n: int) -> Optional[str]:
    paths = {
        "ch":   f"/ch/{n}/mute",
        "aux":  f"/aux/{n}/mute",
        "bus":  f"/bus/{n}/mute",
        "main": f"/main/{n}/mute",
        "mtx":  f"/mtx/{n}/mute",
        "dca":  f"/dca/{n}/mute",
        "mgrp": f"/mgrp/{n}/mute",
    }
    return paths.get(strip)

def _pan_path(strip: str, n: int) -> Optional[str]:
    paths = {
        "ch":   f"/ch/{n}/pan",
        "aux":  f"/aux/{n}/pan",
        "bus":  f"/bus/{n}/pan",
        "main": f"/main/{n}/pan",
        "mtx":  f"/mtx/{n}/pan",
    }
    return paths.get(strip)

def _update_mirror(strip: str, n: int, param: str, value):
    section_map = {
        "ch": "channels", "aux": "aux", "bus": "buses",
        "main": "main", "mtx": "matrix", "dca": "dca", "mgrp": "mgrp",
    }
    section = section_map.get(strip)
    if section and section in app_state.mixer:
        app_state.mixer[section].setdefault(str(n), {})[param] = value


# ── OSC Send Helper ───────────────────────────────────────────────────────────

def _osc_is_query_or_subscription(path: str, value: Any) -> bool:
    if value is None or value == []:
        return True
    cmd = (path or "").strip()
    if cmd in ("/*S", "/*s", "/*b", "/?"):
        return True
    return False


def _encode_nrp_control_value(value: Any) -> Optional[bytes]:
    if isinstance(value, bool):
        return bytes([0xD4]) + int(value).to_bytes(4, "big", signed=True)
    if isinstance(value, int):
        return bytes([0xD4]) + int(value).to_bytes(4, "big", signed=True)
    if isinstance(value, float):
        return bytes([0xD5]) + struct.pack(">f", float(value))
    return None


def _build_nrp_control_packet(param_hash: int, value: Any) -> Optional[bytes]:
    value_token = _encode_nrp_control_value(value)
    if value_token is None:
        return None
    payload = bytes([0xD7]) + int(param_hash).to_bytes(4, "big") + value_token
    return bytes([NRP_ESCAPE, NRP_CH_BASE + NRP_CTRL_CH]) + _nrp_escape(payload)


def _queue_nrp_control(path: str, value: Any) -> bool:
    param_hash = app_state.router.resolve_path_hash(path)
    if param_hash is None:
        log.warning(f"[NRP] No hash mapping for control path {path}; command dropped")
        return False

    if _build_nrp_control_packet(param_hash, value) is None:
        app_state.nrp_control_unsupported += 1
        log.warning(
            f"[NRP] Unsupported control value type for {path}: {type(value).__name__}; command dropped"
        )
        return False

    try:
        app_state.nrp_control_queue.put_nowait((path, value))
        return True
    except asyncio.QueueFull:
        app_state.nrp_control_dropped += 1
        log.warning("[NRP] Control queue full; dropping command")
        return False


def _send_osc_typed_udp(path: str, value: Any) -> bool:
    """Fallback typed OSC send over UDP for value types not supported by NRP control writes."""
    if not app_state.wing_client:
        return False
    try:
        if not isinstance(value, (bool, int, float, str)):
            return False
        if not (getattr(app_state.wing_client, "_transport", None) or getattr(app_state.wing_client, "_sock", None)):
            log.warning(f"[OSC UDP fallback] no socket/transport available for {path}")
            return False

        # Use the canonical transport sender (python-osc builder) to avoid
        # any custom packet-encoding edge cases for string values like /name.
        app_state.wing_client.send_message(path, value)
        import time as _t
        app_state.last_osc_sent = _t.monotonic()
        log.info(f"[OSC UDP fallback] {path} = {repr(value)}")
        return True
    except Exception as e:
        log.warning(f"OSC fallback send error ({path}): {e}")
        return False

async def _confirm_input_selection(selected: bool) -> None:
    for delay in (0.3, 0.7, 1.0):
        await asyncio.sleep(delay)
        send_osc("/io/altsw", None)
        await asyncio.sleep(0.2)
        module = app_state.router.modules.get("io")
        if module and module.state.get("alt_selected") is selected:
            return
    log.warning("Wing did not confirm the requested Main/Alt input selection")


def _schedule_input_selection_confirmation(selected: bool) -> None:
    task = app_state.input_selection_confirm_task
    if task and not task.done():
        task.cancel()
    app_state.input_selection_confirm_task = asyncio.create_task(_confirm_input_selection(selected))


def send_osc(path: str, value):
    """
    Transport policy:
      - OSC/UDP is used for queries/subscription only.
      - Binary hash/TCP is used for all set/push control writes.
    """
    if path == "/$globals/clkrate" and not _osc_is_query_or_subscription(path, value):
        log.warning("Wing sample rate changes must use the setup wizard")
        return
    if not app_state.wing_client:
        log.debug(f"[OSC offline] {path} = {value}")
        return

    if not _path_supported_for_detected_wing_model(path):
        model = getattr(app_state, "wing_model", None) or "unknown"
        log.warning(f"[OSC blocked] {path} is not valid for detected Wing model '{model}'")
        return

    if not _osc_is_query_or_subscription(path, value):
        # NRP control writes currently support bool/int/float; names are strings
        # and should go straight to typed OSC UDP.
        if isinstance(value, str):
            out = value[:16]
            ok = _send_osc_typed_udp(path, out)
            if not ok:
                log.warning(f"[OSC send failed] {path} = {repr(value)}")
            return
        if _queue_nrp_control(path, value):
            log.info(f"[NRP queued] {path} = {repr(value)}")
            if path == "/io/altsw":
                _schedule_input_selection_confirmation(bool(value))
        else:
            sent = _send_osc_typed_udp(path, value)
            if sent and path == "/io/altsw":
                _schedule_input_selection_confirmation(bool(value))
        return

    try:
        # GET/subscription query: address-only packet (no type tags)
        addr_b = path.encode()
        needed = (len(addr_b) + 1 + 3) & ~3
        raw = addr_b + b"\x00" * (needed - len(addr_b))
        if app_state.wing_client._transport:
            app_state.wing_client._transport.sendto(
                raw, (app_state.wing_client._wing_ip, app_state.wing_client._wing_port)
            )
        import time as _t
        app_state.last_osc_sent = _t.monotonic()
    except Exception as e:
        log.warning(f"OSC send error ({path}): {e}")


def _parse_osc_packet(data: bytes) -> tuple[str, str, list[Any]]:
    """Parse one OSC packet into (address, type tag without comma, args)."""
    if not data:
        return "", "", []

    addr_end = data.find(b"\x00")
    if addr_end <= 0:
        return "", "", []
    address = data[:addr_end].decode("ascii", errors="replace")

    tag_start = (addr_end + 4) & ~3
    if tag_start >= len(data) or data[tag_start:tag_start + 1] != b",":
        return address, "", []

    tag_end = data.find(b"\x00", tag_start)
    if tag_end < 0:
        return address, "", []
    tags = data[tag_start + 1:tag_end].decode("ascii", errors="replace")

    pos = (tag_end + 4) & ~3
    args: list[Any] = []

    for tag in tags:
        if tag == "i" and pos + 4 <= len(data):
            args.append(struct.unpack(">i", data[pos:pos + 4])[0])
            pos += 4
        elif tag == "f" and pos + 4 <= len(data):
            args.append(struct.unpack(">f", data[pos:pos + 4])[0])
            pos += 4
        elif tag == "s":
            str_end = data.find(b"\x00", pos)
            if str_end < 0:
                break
            args.append(data[pos:str_end].decode("ascii", errors="replace"))
            pos = (str_end + 4) & ~3
        elif tag == "b" and pos + 4 <= len(data):
            blob_len = struct.unpack(">i", data[pos:pos + 4])[0]
            pos += 4
            if blob_len < 0 or pos + blob_len > len(data):
                break
            args.append(data[pos:pos + blob_len])
            pos = (pos + blob_len + 3) & ~3
        elif tag == "T":
            args.append(True)
        elif tag == "F":
            args.append(False)
        elif tag == "N":
            args.append(None)
        elif tag == "I":
            args.append(float("inf"))
        else:
            break

    return address, tags, args


def _query_wing_osc(sock: _socket.socket, address: str, args: list[tuple[str, Any]], timeout: float) -> tuple[str, str, list[Any]]:
    """Send one OSC query and wait for one response packet."""
    packet = build_osc_message(address, args)
    sock.settimeout(timeout)
    sock.sendto(packet, (WING_IP(), WING_OSC_PORT()))
    data, _ = sock.recvfrom(65535)
    return _parse_osc_packet(data)


def _extract_hash_from_dd_blob(blob: bytes) -> Optional[int]:
    """Extract node hash from a Wing native 'dd' response blob."""
    if not blob or len(blob) < 11 or blob[0] != 0xDF:
        return None
    seg_len = int.from_bytes(blob[1:3], "big")
    if seg_len < 8 or 3 + seg_len > len(blob):
        return None
    payload = blob[3:3 + seg_len]
    return int.from_bytes(payload[4:8], "big")


def _join_wing_path(parent: str, child: str) -> str:
    c = (child or "").strip()
    if not c:
        return parent
    if c.startswith("/"):
        return c
    if parent == "/":
        return f"/{c}"
    return f"{parent.rstrip('/')}/{c}"


def _crawl_wing_data_tree_sync(max_nodes: int = 6000, timeout: float = 1.5) -> dict[str, Any]:
    """Crawl Wing OSC tree and collect path->hash mappings via native 'dd' blob calls."""
    visited: set[str] = set()
    queued = deque(["/"])
    path_hashes: dict[str, str] = {}
    errors: list[dict[str, str]] = []

    sock = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
    try:
        sock.bind(("0.0.0.0", 0))

        while queued and len(visited) < max_nodes:
            path = queued.popleft()
            if path in visited:
                continue
            visited.add(path)

            # 1) Resolve this node's hash via native data-description query.
            try:
                _, _, dd_args = _query_wing_osc(sock, path, [("b", b"\xdd")], timeout)
                if dd_args and isinstance(dd_args[0], (bytes, bytearray)):
                    node_hash = _extract_hash_from_dd_blob(bytes(dd_args[0]))
                    if node_hash is not None:
                        path_hashes[path] = f"0x{node_hash:08x}"
            except Exception as exc:
                errors.append({"path": path, "error": f"dd query failed: {exc}"})

            # 2) Ask for child names using standard OSC node query.
            try:
                _, tags, child_args = _query_wing_osc(sock, path, [], timeout)
                if tags and all(t == "s" for t in tags):
                    for child_name in child_args:
                        if not isinstance(child_name, str) or not child_name:
                            continue
                        child_path = _join_wing_path(path, child_name)
                        if child_path not in visited:
                            queued.append(child_path)
            except Exception as exc:
                errors.append({"path": path, "error": f"children query failed: {exc}"})

            time.sleep(0.003)
    finally:
        sock.close()

    return {
        "generated_at": datetime.utcnow().isoformat() + "Z",
        "wing_target": {
            "ip": WING_IP(),
            "port": WING_OSC_PORT(),
        },
        "totals": {
            "visited_nodes": len(visited),
            "hashed_nodes": len(path_hashes),
            "error_count": len(errors),
            "max_nodes": max_nodes,
            "timeout_sec": timeout,
        },
        "hashes": [
            {"path": path, "hash": path_hashes[path]}
            for path in sorted(path_hashes.keys())
        ],
        "errors": errors,
    }


# ── Recording ─────────────────────────────────────────────────────────────────

async def start_recording(channels: list) -> dict:
    try:
        job = read_job(UPDATES_DIR)
    except (ValueError, OSError) as error:
        log.error("Could not read updater state: %s", error)
        return {"type": "record_status", "status": "error", "message": "Updater state is unavailable. Check the server logs."}
    if app_state.update_request_in_progress or (job and job["status"] in ACTIVE_STATUSES):
        return {"type": "record_status", "status": "error", "message": "Cannot start recording while an update is in progress."}
    if app_state.sample_rate_change_in_progress:
        return {"type": "record_status", "status": "error",
                "message": "Cannot start recording while the sample rate is being changed."}
    if app_state.recording:
        return {"type": "record_status", "status": "already_recording"}

    timestamp   = datetime.now().strftime("%Y%m%d_%H%M%S")
    filename    = f"session_{timestamp}.wav"
    record_path = RECORDINGS_DIR / filename
    ch_count    = max(1, min(len(channels), 64))

    try:
        try:
            device_info = sd.query_devices(kind="input")
        except Exception:
            return {
                "type":    "record_status",
                "status":  "error",
                "message": "No audio input device found. Connect Wing via USB and enable /dev/snd in the Setup Wizard.",
            }

        subtype_map = {16: "PCM_16", 24: "PCM_24", 32: "FLOAT"}
        subtype     = subtype_map.get(BIT_DEPTH, "FLOAT")

        sf_file = sf.SoundFile(
            str(record_path), mode="w",
            samplerate=SAMPLE_RATE, channels=ch_count, subtype=subtype,
        )
        app_state.record_file = sf_file
        app_state.record_path = record_path

        def audio_callback(indata, frames, time_info, status):
            if status:
                log.warning(f"Audio callback status: {status}")
            if app_state.recording and app_state.record_file:
                app_state.record_file.write(indata[:, :ch_count])

        max_hw_ch = min(ch_count, int(device_info["max_input_channels"]))
        stream = sd.InputStream(
            samplerate=SAMPLE_RATE, channels=max_hw_ch,
            dtype="float32", callback=audio_callback, blocksize=1024,
        )
        stream.start()
        app_state.record_stream   = stream
        app_state.recording       = True
        app_state.record_start_ts = time.time()

        log.info(f"Recording started → {record_path} ({ch_count}ch @ {SAMPLE_RATE}Hz)")
        await broadcast({"type": "record_status", "status": "recording", "file": filename})
        return {"type": "record_status", "status": "recording", "file": filename}

    except Exception as e:
        log.error(f"Failed to start recording: {e}")
        return {"type": "record_status", "status": "error", "message": str(e)}


async def stop_recording() -> dict:
    if not app_state.recording:
        return {"type": "record_status", "status": "not_recording"}

    app_state.recording = False

    if app_state.record_stream:
        app_state.record_stream.stop()
        app_state.record_stream.close()
        app_state.record_stream = None

    if app_state.record_file:
        app_state.record_file.close()
        app_state.record_file = None

    duration = round(time.time() - app_state.record_start_ts, 2)
    fname    = app_state.record_path.name if app_state.record_path else "unknown"

    log.info(f"Recording stopped. Duration={duration}s → {fname}")
    await broadcast({"type": "record_status", "status": "stopped", "file": fname, "duration": duration})
    return {"type": "record_status", "status": "stopped", "file": fname, "duration": duration}


# ── REST Endpoints ────────────────────────────────────────────────────────────

@app.get("/api/auth/status")
async def get_auth_status(authorization: Optional[str] = Header(default=None)):
    token = _extract_bearer_token(authorization)
    user = app_state.auth.get_user_by_token(token) if token else None
    needs_setup = app_state.auth.needs_bootstrap()
    if needs_setup:
        app_state.auth.ensure_default_guest_user()
    return {
        "needs_setup": needs_setup,
        "demo_available": needs_setup,
        "user_count": app_state.auth.user_count(),
        "roles": app_state.auth.get_roles(),
        "user": user,
    }


@app.post("/api/auth/bootstrap")
async def bootstrap_admin(payload: dict):
    try:
        session = app_state.auth.bootstrap_admin(
            username=str(payload.get("username", "")).strip(),
            password=str(payload.get("password", "")),
            first_name=str(payload.get("first_name", "")).strip(),
            last_name=str(payload.get("last_name", "")).strip(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    app_state.auth.log_audit(session.user["id"], session.user["username"], "bootstrap")
    return {
        "token": session.token,
        "expires_at": session.expires_at,
        "user": session.user,
    }


@app.post("/api/auth/demo-login")
async def demo_login():
    try:
        session = app_state.auth.login_demo_guest()
    except ValueError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    app_state.auth.log_audit(session.user["id"], session.user["username"], "demo_login")
    return {
        "token": session.token,
        "expires_at": session.expires_at,
        "user": session.user,
        "demo_mode": True,
    }


@app.post("/api/auth/login")
async def login(payload: dict):
    username = str(payload.get("username", "")).strip()
    try:
        session = app_state.auth.authenticate(
            username=username,
            password=str(payload.get("password", "")),
        )
    except ValueError as exc:
        app_state.auth.log_audit(None, None, "login_failed", detail=username)
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    app_state.auth.log_audit(session.user["id"], session.user["username"], "login")
    return {
        "token": session.token,
        "expires_at": session.expires_at,
        "user": session.user,
    }


@app.post("/api/auth/logout")
async def logout(authorization: Optional[str] = Header(default=None)):
    token = _extract_bearer_token(authorization)
    if token:
        user = app_state.auth.get_user_by_token(token)
        app_state.auth.revoke_session(token)
        if user:
            app_state.auth.log_audit(user["id"], user["username"], "logout")
    return {"success": True}


@app.get("/api/auth/me")
async def get_current_user(authorization: Optional[str] = Header(default=None)):
    user = _require_authenticated_user(authorization)
    return {"user": user}


@app.get("/api/auth/roles")
async def get_auth_roles(authorization: Optional[str] = Header(default=None)):
    _require_admin_user(authorization)
    return {"roles": app_state.auth.get_roles()}


@app.get("/api/auth/users")
async def list_users(authorization: Optional[str] = Header(default=None)):
    _require_admin_user(authorization)
    return {"users": app_state.auth.list_users()}


@app.post("/api/auth/users")
async def create_user(payload: dict, authorization: Optional[str] = Header(default=None)):
    admin_user = _require_admin_user(authorization)
    try:
        user = app_state.auth.create_user(
            username=str(payload.get("username", "")).strip(),
            password=str(payload.get("password", "")),
            first_name=str(payload.get("first_name", "")).strip(),
            last_name=str(payload.get("last_name", "")).strip(),
            role=str(payload.get("role", "guest")).strip(),
            permissions_override=payload.get("permissions_override"),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    app_state.auth.log_audit(
        admin_user["id"], admin_user["username"], "user_created",
        target_user_id=user["id"], target_username=user["username"],
    )
    return {"user": user}


@app.post("/api/auth/users/{user_id}/delete")
async def delete_user(user_id: int, payload: dict, authorization: Optional[str] = Header(default=None)):
    admin_user = _require_admin_user(authorization)
    admin_password = str(payload.get("admin_password", ""))
    if not admin_password:
        app_state.auth.log_audit(
            int(admin_user.get("id", 0)) or None,
            admin_user.get("username"),
            "permission_denied",
            target_user_id=int(admin_user.get("id", 0)) or None,
            target_username=admin_user.get("username"),
            detail="user_delete:missing_admin_password",
        )
        raise HTTPException(status_code=400, detail="Admin password is required")

    if not app_state.auth.verify_user_password(int(admin_user.get("id", 0)), admin_password):
        app_state.auth.log_audit(
            int(admin_user.get("id", 0)) or None,
            admin_user.get("username"),
            "permission_denied",
            target_user_id=int(user_id),
            detail="user_delete:invalid_admin_password",
        )
        raise HTTPException(status_code=403, detail="Incorrect admin password")

    if int(user_id) == int(admin_user.get("id", 0)):
        app_state.auth.log_audit(
            int(admin_user.get("id", 0)) or None,
            admin_user.get("username"),
            "permission_denied",
            target_user_id=int(user_id),
            target_username=admin_user.get("username"),
            detail="user_delete:self_delete_blocked",
        )
        raise HTTPException(status_code=400, detail="You cannot delete your own account")

    try:
        deleted = app_state.auth.delete_user(user_id)
    except ValueError as exc:
        message = str(exc)
        status_code = 404 if message == "User not found" else 400
        raise HTTPException(status_code=status_code, detail=message) from exc

    app_state.auth.log_audit(
        admin_user["id"], admin_user["username"], "user_deleted",
        target_user_id=deleted["id"], target_username=deleted["username"],
    )
    return {"deleted_user": deleted}


@app.patch("/api/auth/users/{user_id}")
async def update_user(user_id: int, payload: dict, authorization: Optional[str] = Header(default=None)):
    admin_user = _require_admin_user(authorization)

    first_name = payload.get("first_name")
    last_name = payload.get("last_name")
    role = payload.get("role")

    try:
        updated = app_state.auth.update_user(
            user_id=user_id,
            first_name=str(first_name).strip() if first_name is not None else None,
            last_name=str(last_name).strip() if last_name is not None else None,
            role=str(role).strip() if role is not None else None,
            permissions_override=payload.get("permissions_override"),
        )
    except ValueError as exc:
        message = str(exc)
        status_code = 404 if message == "User not found" else 409 if message == "Disabled users must be enabled before editing" else 400
        raise HTTPException(status_code=status_code, detail=message) from exc

    app_state.auth.log_audit(
        admin_user["id"], admin_user["username"], "user_updated",
        target_user_id=updated["id"], target_username=updated["username"],
    )
    return {"user": updated}


@app.post("/api/auth/users/{user_id}/disable")
async def disable_user(user_id: int, authorization: Optional[str] = Header(default=None)):
    admin_user = _require_admin_user(authorization)

    if int(user_id) == int(admin_user.get("id", 0)):
        app_state.auth.log_audit(
            int(admin_user.get("id", 0)) or None,
            admin_user.get("username"),
            "permission_denied",
            target_user_id=int(user_id),
            target_username=admin_user.get("username"),
            detail="user_disable:self_disable_blocked",
        )
        raise HTTPException(status_code=400, detail="You cannot disable your own account")

    try:
        disabled = app_state.auth.disable_user(user_id)
    except ValueError as exc:
        message = str(exc)
        status_code = 404 if message == "User not found" else 400
        raise HTTPException(status_code=status_code, detail=message) from exc

    app_state.auth.log_audit(
        admin_user["id"], admin_user["username"], "user_disabled",
        target_user_id=disabled["id"], target_username=disabled["username"],
    )
    return {"user": disabled}


@app.post("/api/auth/users/{user_id}/enable")
async def enable_user(user_id: int, authorization: Optional[str] = Header(default=None)):
    admin_user = _require_admin_user(authorization)

    try:
        enabled = app_state.auth.enable_user(user_id)
    except ValueError as exc:
        message = str(exc)
        status_code = 404 if message == "User not found" else 400
        raise HTTPException(status_code=status_code, detail=message) from exc

    app_state.auth.log_audit(
        admin_user["id"], admin_user["username"], "user_enabled",
        target_user_id=enabled["id"], target_username=enabled["username"],
    )
    return {"user": enabled}


@app.post("/api/auth/password-reset")
async def reset_password(payload: dict, authorization: Optional[str] = Header(default=None)):
    actor = _require_authenticated_user(authorization)

    try:
        target_user_id = int(payload.get("user_id"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="user_id is required")

    new_password = str(payload.get("new_password", ""))
    if len(new_password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")

    is_admin = actor.get("role") == "admin"
    is_self = int(actor.get("id", 0)) == target_user_id
    if not is_admin and not is_self:
        app_state.auth.log_audit(
            int(actor.get("id", 0)) or None,
            actor.get("username"),
            "permission_denied",
            target_user_id=target_user_id,
            detail="password_reset:forbidden_target",
        )
        raise HTTPException(status_code=403, detail="Forbidden")

    if is_self and not is_admin:
        current_password = str(payload.get("current_password", ""))
        if not app_state.auth.verify_user_password(target_user_id, current_password):
            app_state.auth.log_audit(
                int(actor.get("id", 0)) or None,
                actor.get("username"),
                "permission_denied",
                target_user_id=target_user_id,
                detail="password_reset:invalid_current_password",
            )
            raise HTTPException(status_code=403, detail="Current password is incorrect")

    try:
        updated = app_state.auth.reset_password(target_user_id, new_password)
    except ValueError as exc:
        message = str(exc)
        status_code = 404 if message == "User not found" else 409 if message == "Disabled users must be enabled before editing" else 400
        raise HTTPException(status_code=status_code, detail=message) from exc

    detail = "admin_reset" if is_admin and not is_self else "self_reset"
    app_state.auth.log_audit(
        actor["id"], actor["username"], "password_reset",
        target_user_id=updated["id"], target_username=updated["username"], detail=detail,
    )
    return {"success": True}


@app.get("/api/user/custom-strips")
async def get_user_custom_strips(authorization: Optional[str] = Header(default=None)):
    user = _require_authenticated_user(authorization)
    layout = app_state.auth.get_user_custom_strips(int(user["id"]))
    return {"layout": layout}


@app.put("/api/user/custom-strips")
async def set_user_custom_strips(payload: dict, authorization: Optional[str] = Header(default=None)):
    user = _require_authenticated_user(authorization)
    if str(user.get("role", "")).lower() == "guest":
        raise HTTPException(status_code=403, detail="Guest users cannot modify custom strips")

    layout_payload = payload.get("layout", payload)
    updated_layout = app_state.auth.set_user_custom_strips(int(user["id"]), layout_payload)
    app_state.auth.log_audit(
        int(user["id"]), user.get("username"), "custom_strips_updated",
        target_user_id=int(user["id"]), target_username=user.get("username"),
    )
    return {"layout": updated_layout}


@app.get("/api/audit-log")
async def get_audit_log(
    limit: int = Query(default=100, ge=1, le=500),
    authorization: Optional[str] = Header(default=None),
):
    admin_user = _require_admin_user(authorization)
    entries = app_state.auth.get_audit_log(limit=limit)
    app_state.auth.log_audit(
        int(admin_user.get("id", 0)) or None,
        admin_user.get("username"),
        "audit_log_viewed",
        target_user_id=int(admin_user.get("id", 0)) or None,
        target_username=admin_user.get("username"),
        detail=f"limit:{limit}",
    )
    return {"entries": entries, "total": len(entries)}

@app.get("/api/status")
async def get_status():
    import os as _os
    resolved_target = app_state.auth.resolve_wing_target(
        env_ip=WING_IP(),
        env_port=WING_OSC_PORT(),
        default_ip=DEFAULT_WING_IP,
        default_port=DEFAULT_WING_OSC_PORT,
    )
    return {
        "connected":        app_state.wing_client is not None,
        "wing_connected":   app_state.wing_connected,
        "recording":        app_state.recording,
        "ws_clients":       len(app_state.ws_clients),
        "wing_ip":          WING_IP(),
        "wing_port":        WING_OSC_PORT(),
        "wing_target_source": resolved_target["source"],
        "wing_model": getattr(app_state, "wing_model", None),
        "stored_wing_target": {
            "wing_ip": resolved_target["stored_wing_ip"],
            "wing_osc_port": resolved_target["stored_wing_osc_port"],
            "persisted": resolved_target["persisted"],
        },
        "local_port":       LOCAL_OSC_PORT,
        "sample_rate":      SAMPLE_RATE,
        "bit_depth":        BIT_DEPTH,
        "audio_available":  _os.getenv("AUDIO_AVAILABLE", "0") == "1",
        "dev_snd_present":  Path("/dev/snd").exists() and bool(list(Path("/dev/snd").iterdir())) if Path("/dev/snd").exists() else False,
        "stream_session_id": app_state.stream_session_id,
        "stream_seq": dict(app_state.stream_seq),
        "sync_debug": dict(app_state.sync_debug),
    }


@app.get("/api/state/snapshot")
async def get_state_snapshot(
    reason: str = Query(default="manual"),
    authorization: Optional[str] = Header(default=None),
):
    _require_authenticated_user(authorization)
    app_state.sync_debug["snapshot_resync_requests"] = int(app_state.sync_debug.get("snapshot_resync_requests", 0)) + 1
    log.info(
        "[Sync] Snapshot resync requested: reason=%s session=%s seq=%s",
        reason,
        app_state.stream_session_id,
        dict(app_state.stream_seq),
    )
    return {
        "session_id": app_state.stream_session_id,
        "stream_seq": dict(app_state.stream_seq),
        "snapshot": {
            "type": "snapshot",
            "mixer": _build_ws_snapshot_mixer(),
        },
        "wing_status": {
            "type": "wing_status",
            "connected": app_state.wing_connected,
            "wing_ip": WING_IP(),
            "wing_port": WING_OSC_PORT(),
            "wing_target_source": app_state.wing_target_source,
        },
        "fx_snapshot": (
            app_state.router.modules.get("fx").build_snapshot_event()
            if app_state.router.modules.get("fx") and hasattr(app_state.router.modules.get("fx"), "build_snapshot_event")
            else {"type": "fx_snapshot", "slots": {}}
        ),
        "io_snapshot": (
            app_state.router.modules.get("io").build_snapshot()
            if app_state.router.modules.get("io") and hasattr(app_state.router.modules.get("io"), "build_snapshot")
            else {"type": "io_snapshot", "in": {}, "out": {}}
        ),
    }


@app.get("/api/mixer")
async def get_mixer():
    return JSONResponse(_build_ws_snapshot_mixer())


@app.post("/api/osc")
async def post_osc(payload: dict):
    path  = payload.get("path", "")
    value = payload.get("value")
    if not path:
        raise HTTPException(400, "Missing 'path'")
    if path == "/$globals/clkrate" and not _osc_is_query_or_subscription(path, value):
        raise HTTPException(409, "Change the Wing sample rate through the setup wizard.")
    send_osc(path, value)
    return {"sent": True, "path": path, "value": value}


@app.get("/api/recordings")
async def list_recordings():
    files = sorted(RECORDINGS_DIR.glob("*.wav"), key=lambda f: f.stat().st_mtime, reverse=True)
    return [
        {
            "name":     f.name,
            "size_mb":  round(f.stat().st_size / 1_048_576, 2),
            "modified": datetime.fromtimestamp(f.stat().st_mtime).isoformat(),
        }
        for f in files
    ]


@app.get("/api/recordings/{filename}")
async def download_recording(filename: str):
    path = RECORDINGS_DIR / filename
    if not path.exists() or not path.is_file():
        raise HTTPException(404, "File not found")
    return FileResponse(str(path), media_type="audio/wav", filename=filename)


@app.delete("/api/recordings/{filename}")
async def delete_recording(filename: str):
    path = RECORDINGS_DIR / filename
    if not path.exists():
        raise HTTPException(404, "File not found")
    path.unlink()
    return {"deleted": filename}


@app.get("/api/audio-devices")
async def list_audio_devices():
    try:
        devices = sd.query_devices()
        return [
            {
                "index":        i,
                "name":         d["name"],
                "max_input_ch": d["max_input_channels"],
                "max_output_ch":d["max_output_channels"],
                "default_sr":   d["default_samplerate"],
            }
            for i, d in enumerate(devices)
        ]
    except Exception as e:
        log.warning(f"Could not query audio devices: {e}")
        return {"error": str(e), "hint": "No audio hardware detected. Mount /dev/snd in docker-compose.yml."}


# ── Setup Wizard API ──────────────────────────────────────────────────────────

@app.get("/api/setup/discover")
async def setup_discover_wing(preferred_ip: str = Query(default=""), authorization: Optional[str] = Header(default=None)):
    _require_setup_wizard_user(authorization)
    """
    Auto-discover a Wing on the local network.
    Uses Wing broadcast discovery first (UDP/2222 datagram: "WING?") against
    255.255.255.255 and subnet broadcasts, then falls back to targeted probes.
    """
    return await discover_wing(timeout=4.0, known_ip=WING_IP(), preferred_ip=preferred_ip)


@app.get("/api/setup/detect")
async def setup_detect(authorization: Optional[str] = Header(default=None)):
    _require_setup_wizard_user(authorization)
    detection = detect_environment()
    env_values = dict(detection.get("current_env") or {})
    resolved_target = app_state.auth.resolve_wing_target(
        env_ip=env_values.get("WING_IP", DEFAULT_WING_IP),
        env_port=env_values.get("WING_OSC_PORT", DEFAULT_WING_OSC_PORT),
        default_ip=DEFAULT_WING_IP,
        default_port=DEFAULT_WING_OSC_PORT,
    )
    effective_env = dict(env_values)
    effective_env["WING_IP"] = resolved_target["wing_ip"]
    effective_env["WING_OSC_PORT"] = str(resolved_target["wing_osc_port"])
    detection["env_file_values"] = env_values
    detection["current_env"] = effective_env
    detection["effective_wing_target"] = {
        "wing_ip": resolved_target["wing_ip"],
        "wing_osc_port": resolved_target["wing_osc_port"],
        "source": resolved_target["source"],
        "persisted": resolved_target["persisted"],
    }
    detection["stored_wing_target"] = {
        "wing_ip": resolved_target["stored_wing_ip"],
        "wing_osc_port": resolved_target["stored_wing_osc_port"],
        "persisted": resolved_target["persisted"],
    }
    return detection


@app.post("/api/setup/test-osc")
async def setup_test_osc(payload: dict, authorization: Optional[str] = Header(default=None)):
    _require_setup_wizard_user(authorization)
    ip      = payload.get("ip", WING_IP())
    port    = int(payload.get("port", WING_OSC_PORT()))
    timeout = float(payload.get("timeout", 3.0))
    return await test_osc_connection(ip, port, timeout)


async def _read_wing_clock(ip: str, port: int) -> tuple[int, str]:
    values = []
    for path in ("/$globals/clkrate", "/$globals/clksrc"):
        packet = await _udp_send_recv(ip, port, build_osc_message(path), 2.0)
        if not packet:
            raise HTTPException(503, f"Could not read Wing clock setting {path}.")
        address, _, args = _parse_osc_packet(packet)
        if address != path or not args:
            raise HTTPException(502, f"Invalid Wing clock response for {path}.")
        values.append(args)
    try:
        rate = int(float(values[0][-1]))
    except (ValueError, TypeError, OverflowError):
        raise HTTPException(502, "Invalid Wing sample rate response.")
    if rate not in (44100, 48000) or not isinstance(values[1][0], str):
        raise HTTPException(502, "Unsupported Wing clock response.")
    return rate, values[1][0]


@app.get("/api/setup/sample-rate")
async def setup_sample_rate(ip: str, port: int = 2223, authorization: Optional[str] = Header(default=None)):
    _require_setup_wizard_user(authorization)
    rate, source = await _read_wing_clock(ip, port)
    return {"sample_rate": rate, "clock_source": source, "recording": app_state.recording}


async def _set_wing_sample_rate(ip: str, port: int, rate: int) -> None:
    # Native float value (D5), not the normalized OSC float representation.
    packet = build_osc_message("/$globals/clkrate", [("b", b"\xd5" + struct.pack(">f", rate))])
    response = await _udp_send_recv(ip, port, packet, 2.0)
    if response:
        address, _, args = _parse_osc_packet(response)
        if address == "/*" and args and args[0] != "OK":
            raise HTTPException(502, f"Wing rejected the sample rate change: {args[0]}")
    for _ in range(5):
        await asyncio.sleep(0.5)
        try:
            current, _source = await _read_wing_clock(ip, port)
        except HTTPException as exc:
            raise HTTPException(502, f"Wing clock change could not be verified; check the console. {exc.detail}") from exc
        if current == rate:
            return
    raise HTTPException(502, "Wing did not confirm the requested sample rate; check the console before retrying.")


@app.post("/api/setup/apply")
async def setup_apply(payload: dict, authorization: Optional[str] = Header(default=None)):
    _require_setup_wizard_user(authorization)
    _require_no_update()
    if app_state.sample_rate_change_in_progress:
        raise HTTPException(409, "A setup change is already in progress.")
    app_state.sample_rate_change_in_progress = True
    try:
        return await _apply_setup_config(payload)
    finally:
        app_state.sample_rate_change_in_progress = False


async def _apply_setup_config(payload: dict):
    global SAMPLE_RATE, BIT_DEPTH, CHANNELS
    results = {}

    try:
        bit_depth = int(payload.get("bit_depth", BIT_DEPTH))
        channels = int(payload.get("record_channels", CHANNELS))
        port = int(payload.get("wing_osc_port", DEFAULT_WING_OSC_PORT))
    except (ValueError, TypeError):
        raise HTTPException(400, "Invalid recording or network settings.")
    if bit_depth not in (16, 24, 32) or not 1 <= channels <= 48 or not 1 <= port <= 65535:
        raise HTTPException(400, "Unsupported recording or network settings.")
    if "sample_rate" in payload:
        try:
            rate = int(payload["sample_rate"])
        except (ValueError, TypeError):
            raise HTTPException(400, "Invalid sample rate.")
        if rate not in (44100, 48000):
            raise HTTPException(400, "Unsupported sample rate.")
        ip = str(payload.get("wing_ip", WING_IP()))
        current, source = await _read_wing_clock(ip, port)
        if app_state.recording and (rate != current or rate != SAMPLE_RATE):
            raise HTTPException(409, "Sample rate cannot be changed while recording.")
        if rate != current:
            if payload.get("expected_wing_sample_rate") != current:
                raise HTTPException(409, "Wing sample rate changed since detection. Return to Recording and check it again.")
            if source != "INT":
                raise HTTPException(409, f"Wing clock source is {source}; change its external clock instead.")
            await _set_wing_sample_rate(ip, port, rate)

    env_result       = apply_env_config(payload)
    results["env"]   = env_result
    if not env_result.get("success"):
        raise HTTPException(500, f"Could not save settings; the Wing clock may already have changed. {env_result.get('message', 'unknown error')}")
    if "sample_rate" in payload:
        SAMPLE_RATE = rate
    if "bit_depth" in payload:
        BIT_DEPTH = bit_depth
    if "record_channels" in payload:
        CHANNELS = channels

    enable_audio     = payload.get("enable_audio_passthrough", False)
    audio_result     = apply_audio_passthrough(enable_audio)
    results["audio"] = audio_result

    new_ip   = payload.get("wing_ip", WING_IP())
    new_port = int(payload.get("wing_osc_port", DEFAULT_WING_OSC_PORT))
    try:
        saved_target = app_state.auth.save_wing_target(str(new_ip), new_port)
        results["database"] = {
            "success": True,
            "saved": saved_target,
        }
        # Update the live Wing target — takes effect immediately, no restart needed
        set_wing_target(new_ip, new_port)
        app_state.rollover_stream_session("setup_apply")
        app_state.wing_target_source = "database"
        if app_state.wing_client:
            app_state.wing_client.update_target(new_ip, new_port)
            # Send initial subscription to new endpoint (raw 4-byte form)
            import time as _tr
            app_state.last_osc_sent = _tr.monotonic()
            # No /*S needed — ChID 1 Control Engine subscription via TCP
        # Force probe loop to re-establish subscription on next cycle.
        # Reset last_osc_recv so the probe loop can't shortcut via the
        # "recently heard from Wing" path — it must do a full reconnect,
        # which sends /*S and re-establishes the push subscription.
        app_state.wing_connected = False
        app_state.wing_connected_event.clear()
        app_state.last_osc_recv  = 0.0
        app_state.force_meter_reconnect = True
        app_state.force_next_deep_query = True
        await broadcast({"type": "resync_required", "reason": "wing_target_changed"})
        results["osc_client"] = {"success": True, "message": f"OSC client updated → {new_ip}:{new_port}"}

        # No explicit re-query here: wing_connected was reset above, so the probe
        # loop reconnects and runs bulk_query_wing() itself.
    except Exception as e:
        results.setdefault("database", {"success": False, "message": str(e)})
        results["osc_client"] = {"success": False, "message": str(e)}

    results["restart_required"] = audio_result.get("restart_required", False)

    await broadcast({"type": "setup_applied", "results": results})
    return results


@app.post("/api/setup/audio-passthrough")
async def setup_audio_passthrough(payload: dict, authorization: Optional[str] = Header(default=None)):
    _require_setup_wizard_user(authorization)
    _require_no_update()
    enable = bool(payload.get("enable", False))
    return apply_audio_passthrough(enable)


@app.post("/api/utility/wing-data-tree-crawl")
async def utility_wing_data_tree_crawl(payload: Optional[dict] = None, authorization: Optional[str] = Header(default=None)):
    _require_setup_wizard_user(authorization)

    payload = payload or {}
    max_nodes = max(100, min(int(payload.get("max_nodes", 6000)), 20000))
    timeout = max(0.3, min(float(payload.get("timeout_sec", 1.5)), 6.0))

    if app_state.data_tree_crawl_lock.locked():
        raise HTTPException(status_code=409, detail="Wing data tree crawl already in progress")

    async with app_state.data_tree_crawl_lock:
        started = time.monotonic()
        crawl_payload = await asyncio.to_thread(_crawl_wing_data_tree_sync, max_nodes, timeout)
        WING_DATA_TREE_HASHES_FILE.write_text(json.dumps(crawl_payload, indent=2), encoding="utf-8")

        duration = round(time.monotonic() - started, 3)
        result = {
            "ok": True,
            "duration_sec": duration,
            "output_file": str(WING_DATA_TREE_HASHES_FILE),
            "filename": WING_DATA_TREE_HASHES_FILE.name,
            "download_url": "/api/utility/wing-data-tree-crawl/download",
            "generated_at": crawl_payload.get("generated_at"),
            "totals": crawl_payload.get("totals", {}),
        }
        app_state.last_data_tree_crawl = result
        log.info(
            "[Utility] Wing data tree crawl complete: visited=%s hashed=%s errors=%s file=%s",
            result["totals"].get("visited_nodes", 0),
            result["totals"].get("hashed_nodes", 0),
            result["totals"].get("error_count", 0),
            WING_DATA_TREE_HASHES_FILE,
        )
        return result


@app.get("/api/utility/wing-data-tree-crawl/download")
async def utility_wing_data_tree_crawl_download(authorization: Optional[str] = Header(default=None)):
    _require_setup_wizard_user(authorization)
    if not WING_DATA_TREE_HASHES_FILE.exists() or not WING_DATA_TREE_HASHES_FILE.is_file():
        raise HTTPException(status_code=404, detail="No Wing data tree export is available yet")
    return FileResponse(
        str(WING_DATA_TREE_HASHES_FILE),
        media_type="application/json",
        filename=WING_DATA_TREE_HASHES_FILE.name,
    )


@app.post("/api/setup/restart")
async def setup_restart(authorization: Optional[str] = Header(default=None)):
    _require_setup_wizard_user(authorization)
    _require_no_update()
    if app_state.recording:
        raise HTTPException(409, "Cannot restart while recording.")
    return trigger_container_restart()


# ── Update System ─────────────────────────────────────────────────────────────

@app.get("/api/system/version")
async def get_version():
    """Return current application version."""
    return {
        "version": CURRENT_VERSION,
        "name": "CtrlBridge",
        "revision": os.getenv("APP_REVISION", "local")
    }


def _require_no_update() -> None:
    try:
        job = read_job(UPDATES_DIR)
    except (ValueError, OSError) as error:
        log.error("Invalid updater state: %s", error)
        raise HTTPException(503, "Could not read updater state.") from error
    if app_state.update_request_in_progress or (job and job["status"] in ACTIVE_STATUSES):
        raise HTTPException(409, "An update is already in progress.")


async def _approved_release(version: Optional[str] = None) -> Optional[dict]:
    try:
        return await asyncio.to_thread(release_metadata, version)
    except (ValueError, OSError, KeyError) as error:
        log.error("Release check failed: %s", error)
        raise HTTPException(502, f"Release check failed: {error}") from error


@app.get("/api/system/updates")
async def check_updates(authorization: Optional[str] = Header(default=None)):
    _require_admin_user(authorization)
    release = await _approved_release()
    try:
        available = updater_available(UPDATES_DIR)
    except (ValueError, OSError, KeyError) as error:
        log.error("Updater heartbeat failed: %s", error)
        raise HTTPException(503, "Updater status is invalid.") from error
    return {"current_version": CURRENT_VERSION, "release": release,
            "has_update": bool(release and version_tuple(release["version"]) > version_tuple(CURRENT_VERSION)),
            "updater_available": available}


@app.get("/api/system/update")
async def update_status(authorization: Optional[str] = Header(default=None)):
    _require_admin_user(authorization)
    try:
        return {"job": read_job(UPDATES_DIR), "updater_available": updater_available(UPDATES_DIR)}
    except (ValueError, OSError, KeyError) as error:
        log.error("Updater status failed: %s", error)
        raise HTTPException(503, "Could not read updater status.") from error


@app.post("/api/system/update", status_code=202)
async def perform_update(payload: dict, authorization: Optional[str] = Header(default=None)):
    user = _require_admin_user(authorization)
    if payload.get("confirmed") is not True:
        raise HTTPException(400, "Administrator confirmation is required.")
    version = payload.get("version")
    if not isinstance(version, str):
        raise HTTPException(400, "A release version is required.")
    try:
        requested = version_tuple(version)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    if requested <= version_tuple(CURRENT_VERSION):
        raise HTTPException(400, "Only newer stable releases can be installed.")
    _require_no_update()
    if app_state.recording or app_state.sample_rate_change_in_progress:
        raise HTTPException(409, "Stop recording and finish setup before updating.")
    app_state.update_request_in_progress = True
    try:
        if not updater_available(UPDATES_DIR):
            raise HTTPException(503, "The LXC update service is not installed or running.")
        release = await _approved_release(version)
        if release is None:
            raise HTTPException(404, "Release not found.")
        job = {"id": uuid.uuid4().hex, "version": release["version"], "status": "queued",
               "message": "Administrator-approved update queued.", "created_at": time.time(),
               "requested_by": user["id"]}
        atomic_json(UPDATES_DIR / "job.json", job)
        app_state.auth.log_audit(user["id"], user["username"], "update_approved", detail=f"version={release['version']};job={job['id']}")
        return {"job": job}
    except (ValueError, OSError, KeyError) as error:
        log.error("Could not queue update: %s", error)
        raise HTTPException(503, "Could not queue the update. Check the server logs.") from error
    finally:
        app_state.update_request_in_progress = False


# ── Serve Frontend ────────────────────────────────────────────────────────────
STATIC_DIR = Path(__file__).parent.parent / "frontend" / "static"
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    @app.get("/")
    async def serve_index():
        return FileResponse(str(STATIC_DIR / "index.html"))


# ── Bulk State Query (run on connect / reconnect) ─────────────────────────────

# How many channels/buses to query on startup
QUERY_CHANNELS = 40
QUERY_BUSES    = 16
QUERY_AUX      = 8
QUERY_MAINS    = 4
QUERY_DCA      = 16
QUERY_MTX      = 8

# Small delay between batched OSC queries (seconds) — avoids flooding the Wing
QUERY_BATCH_DELAY = 0.02
QUERY_BATCH_SIZE = 20
# Guard interval for subscription refresh while long startup query bursts are running.
# Wing subscription timeout is ~10s; refresh at 7s keeps margin for jitter.
QUERY_KEEPALIVE_GUARD_SEC = float(os.getenv("QUERY_KEEPALIVE_GUARD_SEC", "7.0"))
DEEP_QUERY_START_DELAY_SEC = float(os.getenv("DEEP_QUERY_START_DELAY_SEC", "0.35"))
DEEP_QUERY_BATCH_SIZE = int(os.getenv("DEEP_QUERY_BATCH_SIZE", "24"))
DEEP_QUERY_BATCH_DELAY_SEC = float(os.getenv("DEEP_QUERY_BATCH_DELAY_SEC", "0.015"))
DEEP_QUERY_RECONNECT_COOLDOWN_SEC = float(os.getenv("DEEP_QUERY_RECONNECT_COOLDOWN_SEC", "90"))
ENABLE_CONNECT_DEEP_QUERY = os.getenv("ENABLE_CONNECT_DEEP_QUERY", "0").strip().lower() in (
    "1", "true", "yes", "on"
)


async def _query_phase(paths: list[str], phase_name: str) -> None:
    """Send one startup query phase in batches with subscription guard refresh."""
    if not paths:
        return

    import time as _t

    # Pre-phase guard: refresh subscription if it's close to timeout.
    now = _t.monotonic()
    if app_state.wing_connected and app_state.wing_client and (now - app_state.last_sub_sent) >= QUERY_KEEPALIVE_GUARD_SEC:
        send_osc(_wing_subscribe_cmd(), None)
        app_state.last_sub_sent = _t.monotonic()
        log.debug(f"[OSC] /*S guard refresh before phase '{phase_name}'")

    sent = 0
    t0 = _t.monotonic()
    for i in range(0, len(paths), QUERY_BATCH_SIZE):
        # Mid-phase guard for large phases (notably IO).
        now = _t.monotonic()
        if app_state.wing_connected and app_state.wing_client and (now - app_state.last_sub_sent) >= QUERY_KEEPALIVE_GUARD_SEC:
            send_osc(_wing_subscribe_cmd(), None)
            app_state.last_sub_sent = _t.monotonic()
            log.debug(f"[OSC] /*S guard refresh during phase '{phase_name}'")

        for path in paths[i:i + QUERY_BATCH_SIZE]:
            send_osc(path, None)
            sent += 1
        await asyncio.sleep(QUERY_BATCH_DELAY)

    log.info(f"Startup query phase '{phase_name}' sent ({sent} queries in {(_t.monotonic() - t0):.2f}s)")


_bulk_query_running = False


async def bulk_query_wing():
    """Run the startup state query, skipping the request if one is already in flight."""
    global _bulk_query_running
    if _bulk_query_running:
        log.info("Bulk Wing query already running — skipping duplicate request")
        return
    _bulk_query_running = True
    try:
        await _bulk_query_wing_impl()
    finally:
        _bulk_query_running = False


async def _bulk_query_wing_impl():
    """
    Two-tier Wing state query:

    Tier 1 — ESSENTIAL (runs every browser connect, ~240 queries, ~0.5s):
      name, fader, mute, pan, solo for all 40ch/8aux/16bus/4main/8mtx/16dca
      These are the parameters visible in the mixer strip UI.

    Tier 2 — DEEP (runs once after Wing connects, ~800 queries, background):
      EQ, dynamics, gate, sends, inserts, input options for ch/aux/bus/main
      These are only needed when the Channel Settings panel is opened.
      Runs with longer gaps so it never blocks meter/fader updates.
    """
    if not app_state.wing_client:
        log.warning("bulk_query_wing: no OSC client — skipping")
        return

    # ── Tier 1: Essential strip state by ordered phases ─────────────────────
    phase_channels: list[str] = ["/io/altsw"]
    phase_aux: list[str] = []
    phase_bus: list[str] = []
    phase_main: list[str] = []
    phase_mtx: list[str] = []
    phase_dca: list[str] = []
    phase_fx: list[str] = [f"/fx/{n}/mdl" for n in range(1, 17)]
    phase_io: list[str] = []

    for n in range(1, QUERY_CHANNELS + 1):
        phase_channels += [
            f"/ch/{n}/$name", f"/ch/{n}/fdr", f"/ch/{n}/mute",
            f"/ch/{n}/pan", f"/ch/{n}/$solo",
            f"/ch/{n}/in/conn/grp", f"/ch/{n}/in/conn/in",
            f"/ch/{n}/in/conn/altgrp", f"/ch/{n}/in/conn/altin",
            f"/ch/{n}/in/set/altsrc",
            f"/ch/{n}/$icon", f"/ch/{n}/$col",
            f"/ch/{n}/preins/ins", f"/ch/{n}/preins/on",
            f"/ch/{n}/postins/ins", f"/ch/{n}/postins/on",
        ]

    for n in range(1, QUERY_AUX + 1):
        phase_aux += [
            f"/aux/{n}/$name", f"/aux/{n}/fdr", f"/aux/{n}/mute",
            f"/aux/{n}/pan", f"/aux/{n}/$solo",
            f"/aux/{n}/$icon", f"/aux/{n}/$col",
            f"/aux/{n}/preins/ins", f"/aux/{n}/preins/on",
        ]

    for n in range(1, QUERY_BUSES + 1):
        phase_bus += [
            f"/bus/{n}/name", f"/bus/{n}/fdr", f"/bus/{n}/mute",
            f"/bus/{n}/pan", f"/bus/{n}/$solo",
            f"/bus/{n}/preins/ins", f"/bus/{n}/preins/on",
            f"/bus/{n}/postins/ins", f"/bus/{n}/postins/on",
        ]

    for n in range(1, QUERY_MAINS + 1):
        phase_main += [
            f"/main/{n}/name", f"/main/{n}/fdr", f"/main/{n}/mute",
            f"/main/{n}/pan", f"/main/{n}/$solo",
        ]

    for n in range(1, QUERY_MTX + 1):
        phase_mtx += [
            f"/mtx/{n}/name", f"/mtx/{n}/fdr", f"/mtx/{n}/mute",
            f"/mtx/{n}/pan", f"/mtx/{n}/$solo",
        ]

    for n in range(1, QUERY_DCA + 1):
        phase_dca += [
            f"/dca/{n}/name", f"/dca/{n}/fdr", f"/dca/{n}/mute",
            f"/dca/{n}/$solo",
        ]

    # IO phase is intentionally last since it is the largest startup query set.
    io_in_groups = {
        "LCL": 24, "AUX": 8, "A": 48, "B": 48, "C": 48, "SC": 32,
        "USB": 48, "CRD": 64, "MOD": 64, "PLAY": 4, "AES": 2,
        "USR": 56, "OSC": 2,
        "$BUS": 32, "$MAIN": 8, "$MTX": 16, "$SEND": 32, "$MON": 4,
    }
    io_out_groups = {
        "LCL": 8, "AUX": 8, "A": 48, "B": 48, "C": 48, "SC": 32,
        "USB": 48, "CRD": 64, "MOD": 64, "REC": 4, "AES": 2,
    }
    io_gain_groups = {"LCL", "A", "B", "C"}

    for grp, max_n in io_in_groups.items():
        for n in range(1, max_n + 1):
            phase_io += [
                f"/io/in/{grp}/{n}/name", f"/io/in/{grp}/{n}/col",
                f"/io/in/{grp}/{n}/mute", f"/io/in/{grp}/{n}/pol",
                f"/io/in/{grp}/{n}/mode", f"/io/in/{grp}/{n}/icon",
                f"/io/in/{grp}/{n}/tags",
            ]
            if grp in io_gain_groups:
                phase_io += [f"/io/in/{grp}/{n}/g", f"/io/in/{grp}/{n}/vph"]

    for grp, max_n in io_out_groups.items():
        for n in range(1, max_n + 1):
            phase_io += [f"/io/out/{grp}/{n}/grp", f"/io/out/{grp}/{n}/in"]

    total_essential = (
        len(phase_channels) + len(phase_aux) + len(phase_bus) +
        len(phase_main) + len(phase_mtx) + len(phase_dca) + len(phase_fx) + len(phase_io)
    )
    log.info(
        "Querying Wing (ordered startup phases): CH=%s AUX=%s BUS=%s MAIN=%s MTX=%s DCA=%s FX=%s IO=%s (total=%s)",
        len(phase_channels), len(phase_aux), len(phase_bus), len(phase_main),
        len(phase_mtx), len(phase_dca), len(phase_fx), len(phase_io), total_essential,
    )

    await _query_phase(phase_fx, "fx")
    await _query_phase(phase_channels, "channel")
    await _query_phase(phase_aux, "aux")
    await _query_phase(phase_bus, "bus")
    await _query_phase(phase_main, "main")
    await _query_phase(phase_mtx, "matrix")
    await _query_phase(phase_dca, "dca")
    await _query_phase(phase_io, "io")

    log.info("Ordered Wing startup query phases complete — evaluating deep query scheduling…")

    now = time.monotonic()
    recently_completed = (
        app_state.last_deep_query_completed > 0
        and (now - app_state.last_deep_query_completed) < DEEP_QUERY_RECONNECT_COOLDOWN_SEC
    )
    if app_state.deep_query_task and not app_state.deep_query_task.done():
        log.info("Deep Wing query already running — skipping duplicate schedule")
        return

    if recently_completed and not app_state.force_next_deep_query:
        age = now - app_state.last_deep_query_completed
        log.info(
            "Skipping deep query (completed %.1fs ago; reconnect cooldown %.1fs)",
            age,
            DEEP_QUERY_RECONNECT_COOLDOWN_SEC,
        )
        return

    if not ENABLE_CONNECT_DEEP_QUERY and not app_state.force_next_deep_query:
        log.info("Deep Wing query deferred (connect-time deep query disabled)")
        return

    app_state.deep_query_task = asyncio.create_task(_deep_query_wing())
    app_state.force_next_deep_query = False


async def _deep_query_wing():
    """
        Deep query is handled by one native NRP Control Engine request:
            dfd1dadc  => select ChID 1, goto root, data request.

        This asks Wing to emit the control-engine state stream from root and avoids
        sending hundreds of OSC UDP requests for deep-state hydration.
    """
    await asyncio.sleep(max(0.0, DEEP_QUERY_START_DELAY_SEC))
    if not app_state.wing_client:
        app_state.deep_query_task = None
        return

    app_state.last_deep_query_started = time.monotonic()

    app_state.deep_query_active = True
    app_state.deep_query_buffer = []

    # Signal browsers that deep query has started.
    await broadcast({"type": "deep_query", "status": "start"})

    # Meter/control loop will send dfd1dadc on the active TCP connection.
    app_state.request_ch1_dump = True
    log.info("Deep query requested via NRP root request dfd1dadc")
    await asyncio.sleep(0)

    app_state.deep_query_active = False
    if app_state.deep_query_buffer:
        await broadcast({
            "type": "deep_query_batch",
            "messages": app_state.deep_query_buffer,
        })
        app_state.deep_query_buffer = []

    await broadcast({"type": "deep_query", "status": "complete"})
    log.info("Deep Wing query complete")
    app_state.last_deep_query_completed = time.monotonic()
    app_state.deep_query_task = None


# ── Wing Native Binary Meter Engine ──────────────────────────────────────────
#
# The Wing sends real hardware VU meter data (pre-fader input levels, post-fader
# output levels, gate/dyn state) via its native binary TCP protocol on port 2222.
#
# Binary framing (NRP protocol, from official V3.1.0 docs):
#   - TCP connection to Wing port 2222
#   - Channel select:  0xDF 0xD<ChID>  (0xDF 0xD3 = select channel 3 = meters)
#   - Escape byte 0xDF must be doubled if it appears in data
#
# Meter channel 3 token stream:
#   0xD3 <port_hi> <port_lo>         = declare UDP return port (2 bytes big-endian)
#   0xD4 <id_b3> <id_b2> <id_b1> <id_b0>  = report id (4 bytes)
#   0xDC                              = start meter collection
#     0xA0 <idx>                      = channel strip (idx 0x00=ch1, 0x01=ch2…)
#     0xA1 <idx>                      = aux strip
#     0xA2 <idx>                      = bus strip
#   0xDE                              = end collection
#
# Wing sends back UDP packets to the declared port:
#   4-byte report ID + N×2-byte signed big-endian meter words in 1/256 dB
#   Per channel: input_L, input_R, output_L, output_R, gate_key, gate_gain,
#                dyn_key, dyn_gain  (8 words = 16 bytes per strip)
#
# Level conversion: dB = raw_int16 / 256.0
# To 0.0–1.0 UI range: clamp(dB, -60, 0) mapped to 0.0–1.0
#

METER_UDP_PORT     = int(os.getenv("METER_UDP_PORT", "2225"))  # UDP port Wing sends meter data to
METER_REPORT_ID    = 3             # Wing Edit's active steady-state meter report ID
METER_CHANNELS     = 40            # Request all 40 channel strips
METER_UDP_READ_TIMEOUT_SEC = 0.065  # Wing meter frames are typically ~50 ms apart

# Shared meter level store: {"ch-1": 0.75, "ch-2": 0.0, ...}
# Written by UDP receive thread, read by async broadcast loop
_live_meters: dict = {}
_meter_lock: threading.Lock = threading.Lock()  # Protect _live_meters from concurrent access
_meter_thread_stop: threading.Event = threading.Event()  # Signal meter thread to shut down
_meter_thread: Optional[threading.Thread] = None  # Reference to meter worker thread
_meter_thread_id: int = 0  # Monotonic identifier for the currently active meter worker
_meter_thread_seq: int = 0  # Monotonic counter used to assign worker ids
_meter_thread_stop_reason: str = "idle"


def _nrp_escape(data: bytes) -> bytes:
    """Apply NRP escape encoding: 0xDF → 0xDF 0xDE."""
    out = bytearray()
    for b in data:
        out.append(b)
        if b == 0xDF:
            out.append(0xDE)
    return bytes(out)


# Strip type tokens and counts — from official Wing V3.1.0 docs Table 4
METER_STRIP_SPECS = [
    # (type_token, count, strip_key)  — order matters: Wing returns in request order
    (0xa0, 40, "ch"),    # channels 1..40
    (0xa1,  8, "aux"),   # aux inputs 1..8
    (0xa2, 16, "bus"),   # mix buses 1..16
    (0xa3,  4, "main"),  # mains 1..4
    (0xa4,  8, "mtx"),   # matrix 1..8
    (0xa5, 16, "dca"),   # DCA groups 1..16
]
# Pre-compute total strip count and ordered metadata for the parser
METER_STRIP_ORDER: list = []   # [(strip_key, 1-based-id), ...]
for _tok, _cnt, _key in METER_STRIP_SPECS:
    for _n in range(1, _cnt + 1):
        METER_STRIP_ORDER.append((_key, _n))
METER_TOTAL_STRIPS = len(METER_STRIP_ORDER)


def _build_meter_request(udp_port: int, report_id: int) -> tuple[bytes, bytes]:
    """
    Build the binary meter subscription for Wing channel 3.

    Returns two packets that must be sent as separate TCP writes, matching
    the two-step sequence in the Wing V3.1.0 protocol docs:
      packet1 — declare the UDP return port
      packet2 — set report ID and define the meter collection

    Wing returns meter data in exactly the order requested.
    """
    select_ch3 = bytes([0xDF, NRP_CH_BASE + NRP_METER_CH])

    # Packet 1: declare UDP return port (token 0xD3 + 2-byte big-endian port + 0xDE end)
    port_hi  = (udp_port >> 8) & 0xFF
    port_lo  = udp_port & 0xFF
    port_pkt = select_ch3 + _nrp_escape(bytes([0xD3, port_hi, port_lo])) + bytes([0xDE])

    # Packet 2: set report ID (0xD4) + meter collection (0xDC … 0xDE)
    set_id = bytes([0xD4]) + report_id.to_bytes(4, 'big')
    collection = bytearray([0xDC])
    for type_token, count, _ in METER_STRIP_SPECS:
        for idx in range(count):
            collection += bytes([type_token, idx])
    collection += bytes([0xDE])
    coll_pkt = select_ch3 + _nrp_escape(set_id + bytes(collection))

    return port_pkt, coll_pkt


def _build_meter_resubscribe(report_id: int) -> bytes:
    """Re-select ChID 3 and resend report_id + collection after a ChID1 dump request."""
    select_ch3 = bytes([0xDF, NRP_CH_BASE + NRP_METER_CH])
    set_id = bytes([0xD4]) + report_id.to_bytes(4, 'big')
    collection = bytearray([0xDC])
    for type_token, count, _ in METER_STRIP_SPECS:
        for idx in range(count):
            collection += bytes([type_token, idx])
    collection += bytes([0xDE])
    return select_ch3 + _nrp_escape(set_id + bytes(collection))


def _build_meter_renew(report_id: int) -> bytes:
    """Renew packet on ChID 3: re-select meter channel then send D4 + report_id."""
    select_ch3 = bytes([0xDF, NRP_CH_BASE + NRP_METER_CH])
    renew = bytes([0xD4]) + report_id.to_bytes(4, 'big')
    return select_ch3 + _nrp_escape(renew)


async def _send_nrp_ch1_root_dump(tcp_writer, now: float) -> None:
    """Send dfd1dadc: ChID1 + goto root + data request."""
    dump_request = bytes([0xDF, 0xD1, 0xDA, 0xDC])
    tcp_writer.write(dump_request)
    await asyncio.wait_for(tcp_writer.drain(), timeout=0.100)
    app_state.last_nrp_control_sent = now


def _raw_to_level(chunk_bytes: bytes, word_idx: int) -> float:
    """Extract one signed int16 meter word and convert to 0.0-1.0 level."""
    offset  = word_idx * 2
    raw     = int.from_bytes(chunk_bytes[offset:offset+2], 'big', signed=True)
    db      = raw / 256.0
    clamped = max(-60.0, min(0.0, db))
    return round((clamped + 60.0) / 60.0, 4)


# Per-strip word counts from Wing V3.1.0 Table 5.
# channel/aux/bus/main/matrix: 8 words (16 bytes)
# dca: 4 words (8 bytes) — pre/post fader L+R only, no gate/dyn words
METER_WORDS_PER_STRIP = {
    "ch":   8,
    "aux":  8,
    "bus":  8,
    "main": 8,
    "mtx":  8,
    "dca":  4,   # pre-fader L/R, post-fader L/R — no gate/dyn words
}

# For logging/diagnostics only: equivalent count in "8-word full strips".
# DCA strips carry 4 words each, so 16 DCA = 8 full-strip equivalents.
METER_EQUIV_FULL_STRIPS = sum(
    METER_WORDS_PER_STRIP.get(strip_key, 8) / 8.0
    for strip_key, _ in METER_STRIP_ORDER
)


def _parse_meter_udp(data: bytes) -> dict:
    """
    Parse a Wing meter UDP packet containing all requested strip types.
    Format: 4-byte report_id followed by strips in subscription order.

    Word layout per strip type (signed int16 big-endian, 1/256 dB):
      channel/aux/bus/main/matrix (8 words = 16 bytes):
        0: in_L   1: in_R   2: out_L  3: out_R
        4: gate_key  5: gate_gain  6: dyn_key  7: dyn_gain
      dca (4 words = 8 bytes):
        0: pre_fader_L  1: pre_fader_R  2: post_fader_L  3: post_fader_R

    Returns flat dict keyed by "stripType-id":
      "ch-1"        → 0.0–1.0 output level (VU)
      "ch-1-r"      → 0.0–1.0 right-channel output level
      "ch-1-in"     → 0.0–1.0 input level (pre-fader)
      "ch-1-gate"   → 0 or 1  gate state
      "ch-1-dyn"    → 0 or 1  compressor state
    DCA are omitted from the result (no meaningful audio metering for a VU strip).
    """
    if len(data) < 4:
        return {}

    payload = data[4:]   # skip 4-byte report ID
    offset  = 0
    result  = {}

    for strip_key, strip_num in METER_STRIP_ORDER:
        words = METER_WORDS_PER_STRIP.get(strip_key, 8)
        nbytes = words * 2
        if offset + nbytes > len(payload):
            break
        chunk  = payload[offset : offset + nbytes]
        offset += nbytes

        if strip_key == "dca":
            continue   # no meaningful VU display for DCA groups

        key = f"{strip_key}-{strip_num}"

        # Primary VU: output_L (word 2)
        result[key]         = _raw_to_level(chunk, 2)
        result[f"{key}-r"]  = _raw_to_level(chunk, 3)   # output_R
        result[f"{key}-in"] = _raw_to_level(chunk, 0)   # input_L

        # Gate/dyn state from word 4 and word 6
        gate_raw = int.from_bytes(chunk[8:10],  'big', signed=True)
        dyn_raw  = int.from_bytes(chunk[12:14], 'big', signed=True)
        result[f"{key}-gate"] = 1 if gate_raw > 0 else 0
        result[f"{key}-dyn"]  = 1 if dyn_raw  > 0 else 0

    return result


def _apply_meter_states_to_modules(levels: dict) -> None:
    """
    Extract gate/dyn activity states from meter dict and update module state.
    
    Meter dict contains keys like:
      "ch-1-gate" → 1 if gate is engaging, 0 otherwise
      "ch-1-dyn"  → 1 if compressor is engaging, 0 otherwise
      "bus-5-gate", "main-2-dyn", etc.
    
    Update the corresponding module state so the G/D indicators light up in the UI.
    """
    if not app_state or not app_state.router:
        return
    
    for key, state in levels.items():
        if not any(key.endswith(x) for x in ["-gate", "-dyn"]):
            continue  # Skip meter-only keys (VU levels, etc.)
        
        # Parse key: "ch-1-gate" → strip_type="ch", strip_num="1", indicator="gate"
        parts = key.rsplit("-", 1)
        if len(parts) != 2:
            continue
        
        strip_key, indicator = parts  # "ch-1", "gate" OR "ch-1", "dyn"
        sub_parts = strip_key.rsplit("-", 1)
        if len(sub_parts) != 2:
            continue
        
        strip_type, strip_num = sub_parts  # "ch", "1" OR "bus", "5"
        
        # Map strip type to module name and state key
        module_map = {
            "ch":  "channels",
            "aux": "aux",
            "bus": "buses",
            "main": "main",
            "mtx": "matrix",
        }
        
        module_name = module_map.get(strip_type)
        if not module_name:
            continue  # Ignore unknown strip types (dca, etc.)
        
        # Get the module from router
        module = app_state.router.modules.get(module_name)
        if not module:
            continue
        
        # Update the module state: ch["1"]["gate"]["on"] = (state > 0)
        if strip_num in module.state:
            strip_state = module.state[strip_num]
            if indicator == "gate":
                if "gate" not in strip_state:
                    strip_state["gate"] = {"on": False}
                # Meter packets expose live activity, not configured enable state.
                strip_state["gateActive"] = (state > 0)
            elif indicator == "dyn":
                if "dyn" not in strip_state:
                    strip_state["dyn"] = {"on": False}
                strip_state["dynActive"] = (state > 0)


# ── Wing NRP Binary TCP Parser ───────────────────────────────────────────────
#
# The Wing multiplexes 14 logical channels over a single TCP connection on
# port 2222. Channel switches are signalled with NRP framing:
#   0xDF 0xD<ChID>  = switch active channel to ChID
#   0xDF 0xDE       = escaped 0xDF literal (data, not a channel switch)
#
# Currently used channels in this app:
#   ChID 1 = Control Engine hash stream (fader/parameter push events)
#   ChID 3 = Meter command channel (declare UDP meter port, report ID, renewals)
# Meter payload data itself is returned by Wing over UDP to METER_UDP_PORT.
#
# Wing pushes parameter changes (fader moves, mutes, etc.) on ChID 1.
# These arrive interleaved with meter channel traffic on the same TCP stream.
# We must demultiplex properly or every channel-switch byte misaligns the parser.

# ── NRP Control Engine hash→path mapping ────────────────────────────────────
#
# Phase 2: hash resolution is static-file based. Control Engine hashes are
# loaded from wing-data-tree-hashes.json and routed directly. Runtime
# dump-correlation learning is intentionally disabled.
#


# ── NRP Protocol Constants (from Wing V3.1.0 binary protocol) ──────────────
NRP_ESCAPE        = 0xDF       # Escape byte for NRP framing
NRP_CH_BASE       = 0xD0       # Base for channel select bytes (0xD0-0xDF)
NRP_CTRL_CH       = 1          # Control Engine channel ID (0xD1 = 0xD0 + 1)
NRP_NUM_CHANNELS  = 14         # Total NRP channels

# NRP receive state (global, reset on TCP reconnect)
_nrp_escf  = False   # Escape flag (True if previous byte was 0xDF)
_nrp_ch_rx = -1      # Current channel ID (-1 = unknown)
_nrp_buf   = bytearray()  # Accumulated data buffer (currently unused)


def _dispatch_audio_change(param_hash: int, value, value_type: str) -> None:
    """Dispatch a Control Engine parameter change through the router hash registry."""
    try:
        app_state.router.route_audio_change(param_hash, value, value_type)
    except Exception as e:
        log.warning(f"[NRP] route_audio_change(0x{param_hash:08x}) failed: {e}")


def _nrp_reset() -> None:
    """Reset NRP receive state on TCP reconnect."""
    global _nrp_escf, _nrp_ch_rx, _nrp_buf
    _nrp_escf  = False
    _nrp_ch_rx = -1
    _nrp_buf   = bytearray()


def _nrp_feed(raw: bytes) -> bytearray:
    """
    Feed raw TCP bytes through the NRP demultiplexer (direct Python port of
    the C receive routine in V3.1.0 docs). Returns accumulated bytes for the
    Control Engine channel (ChID 1) ready to parse for parameter tokens.
    """
    global _nrp_escf, _nrp_ch_rx, _nrp_buf

    audio_data = bytearray()

    for db in raw:
        if db == NRP_ESCAPE and not _nrp_escf:
            _nrp_escf = True
        else:
            if _nrp_escf:
                if db != NRP_ESCAPE:
                    _nrp_escf = False
                    if db == NRP_ESCAPE - 1:          # 0xDE → escaped 0xDF literal
                        db = NRP_ESCAPE
                    elif NRP_CH_BASE <= db < NRP_CH_BASE + NRP_NUM_CHANNELS:
                        new_ch = db - NRP_CH_BASE
                        if new_ch != _nrp_ch_rx:
                            log.info(f"[NRP] channel switch {_nrp_ch_rx} → {new_ch}")
                        _nrp_ch_rx = new_ch            # channel switch
                        continue                        # don't pass to data handler
                    else:
                        if _nrp_ch_rx == NRP_CTRL_CH:
                            audio_data.append(NRP_ESCAPE)
                # if db == NRP_ESCAPE: escf stays True (double-escape = literal)

            if _nrp_ch_rx == NRP_CTRL_CH:
                audio_data.append(db)

    return audio_data


def _parse_audio_engine_tokens(data: bytearray) -> None:
    """
    Parse Control Engine (ChID 1) token stream for parameter change events.

    Token format per V3.1.0 Table 2:
        0xD7 <4-byte hash BE>              = node hash (parameter address)
        followed by value token:
        0xD5 <4-byte float32 BE>           = float (e.g. fader in dB)
        0xD6 <4-byte raw float32 BE 0..1>  = raw float
        0xD4 <4-byte int32 BE>             = integer
        0xD3 <2-byte int16 BE>             = short integer
        0xD8                               = toggle/click
        0x00                               = false / 0
        0x01                               = true  / 1
        0x02..0x3F                         = small integer (value = byte)
    """
    import struct
    i = 0
    while i < len(data):
        b = data[i]

        if b == 0xD7:
            # Node hash — 4 bytes follow
            if i + 4 >= len(data):
                break
            param_hash = int.from_bytes(data[i+1:i+5], 'big')
            i += 5
            if i >= len(data):
                break

            vt = data[i]
            if vt == 0xD5 and i + 4 < len(data):           # float32
                val = struct.unpack('>f', data[i+1:i+5])[0]
                _dispatch_audio_change(param_hash, float(val), 'float')
                i += 5
            elif vt == 0xD6 and i + 4 < len(data):         # raw float 0..1
                val = struct.unpack('>f', data[i+1:i+5])[0]
                _dispatch_audio_change(param_hash, float(val), 'raw')
                i += 5
            elif vt == 0xD4 and i + 4 < len(data):         # int32
                val = int.from_bytes(data[i+1:i+5], 'big', signed=True)
                _dispatch_audio_change(param_hash, int(val), 'int')
                i += 5
            elif vt == 0xD3 and i + 2 < len(data):         # int16
                val = int.from_bytes(data[i+1:i+3], 'big', signed=True)
                _dispatch_audio_change(param_hash, int(val), 'int')
                i += 3
            elif vt == 0xD8:                                # toggle
                log.debug(f"[NRP] toggle hash=0x{param_hash:08x}")
                i += 1
            elif vt == 0x00:                                # false
                _dispatch_audio_change(param_hash, 0, 'int')
                i += 1
            elif vt == 0x01:                                # true
                _dispatch_audio_change(param_hash, 1, 'int')
                i += 1
            elif 0x02 <= vt <= 0x3F:                       # small int
                _dispatch_audio_change(param_hash, int(vt), 'int')
                i += 1
            else:
                i += 1
        else:
            i += 1


async def _read_binary_tcp_changes(tcp_reader, max_reads: int = 6) -> bool:
    """
    Non-blocking drain of the Wing meter TCP connection.
    Passes raw bytes through the NRP demultiplexer to extract Control Engine
    (ChID 1) data, then parses parameter change tokens from that stream.
    """
    read_any = False
    for _ in range(max_reads):
        try:
            timeout = 0.001 if read_any else 0.003
            chunk = await asyncio.wait_for(tcp_reader.read(4096), timeout=timeout)
            if not chunk:
                break

            read_any = True
            audio_bytes = _nrp_feed(chunk)
            if audio_bytes:
                _parse_audio_engine_tokens(audio_bytes)

            # Stop early when socket read did not fill a full chunk.
            if len(chunk) < 4096:
                break
        except asyncio.TimeoutError:
            break
        except Exception as e:
            log.debug(f"[NRP] TCP read error: {e}")
            break

    return read_any


def _meter_thread_worker(worker_id: int, udp_port: int) -> None:
    """
    Dedicated thread: receives Wing meter UDP packets, parses them, updates shared buffer.
    
    Runs in a separate thread so that blocking socket.recvfrom() doesn't block the
    main asyncio event loop. The async meter loop just reads snapshots from the
    shared _live_meters buffer at broadcast intervals.
    
    Life cycle:
    - Opens UDP socket bound to udp_port, sets blocking recv with timeout
    - Loops receiving packets and updating _live_meters (thread-safe via _meter_lock)
    - Exits when _meter_thread_stop is set or on fatal errors
    """
    udp_sock = None
    try:
        udp_sock = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
        udp_sock.setsockopt(_socket.SOL_SOCKET, _socket.SO_REUSEADDR, 1)
        udp_sock.bind(("0.0.0.0", udp_port))
        udp_sock.settimeout(METER_UDP_READ_TIMEOUT_SEC)
        udp_sock.setsockopt(_socket.SOL_SOCKET, _socket.SO_RCVBUF, 32768)
        log.info(f"[Meter Thread #{worker_id}] UDP listener bound on :{udp_port}")
    except Exception as e:
        log.error(f"[Meter Thread #{worker_id}] UDP bind failed: {e}")
        return
    
    pkt_count = 0
    last_pkt_time = time.monotonic()
    pkt_log_next = last_pkt_time + 10.0
    
    try:
        while not _meter_thread_stop.is_set():
            now = time.monotonic()
            try:
                data, addr = udp_sock.recvfrom(32768)
                if data:
                    pkt_count += 1
                    last_pkt_time = now
                    if pkt_count == 1:
                        log.info(
                            "[Meter Thread #%d] first UDP packet from %s (%d bytes) — "
                            "meter thread live",
                            worker_id, addr, len(data)
                        )
                    
                    levels = _parse_meter_udp(data)
                    if levels:
                        with _meter_lock:
                            _live_meters.update(levels)
                        # Apply gate/dyn states to module state for UI indicators
                        _apply_meter_states_to_modules(levels)
                    elif pkt_count <= 3:
                        log.warning(
                            "[Meter Thread #%d] packet %d from %s parsed empty (len=%d)",
                            worker_id,
                            pkt_count, addr, len(data)
                        )
            except _socket.timeout:
                # Normal: no packet within timeout window
                pass
            except Exception as e:
                log.warning(f"[Meter Thread #{worker_id}] UDP recv error: {e}")
                break
            
            # Periodic log
            elapsed = now - last_pkt_time
            if now >= pkt_log_next and pkt_count > 0:
                log.info(
                    "[Meter Thread #%d] %d packets received (last ~%.1fs ago)",
                    worker_id,
                    pkt_count, elapsed
                )
                pkt_log_next = now + 60.0
            
            # Detect stall (no packets for >2× renewal interval)
            if elapsed > (METER_RENEW_SEC * 2.5):
                log.warning(f"[Meter Thread #{worker_id}] stalled ({pkt_count} packets, no data for {elapsed:.1f}s)")
                break
    finally:
        if udp_sock:
            try:
                udp_sock.close()
            except:
                pass
        stop_reason = _meter_thread_stop_reason
        if _meter_thread_stop.is_set() and stop_reason in {"forced meter reconnect", "shutdown", "meter reconnect cleanup"}:
            log.info(f"[Meter Thread #{worker_id}] stopped cleanly ({stop_reason})")
        else:
            log.info(f"[Meter Thread #{worker_id}] exited after {pkt_count} packets")


async def _stop_meter_thread(join_timeout: float = 1.0, reason: str = "meter reconnect cleanup") -> None:
    """Stop the UDP meter worker so TCP reconnects start from a clean meter state."""
    global _meter_thread, _meter_thread_stop_reason, _meter_thread_id
    _meter_thread_stop_reason = reason
    _meter_thread_stop.set()
    if _meter_thread and _meter_thread.is_alive():
        await asyncio.to_thread(_meter_thread.join, join_timeout)
    _meter_thread = None
    _meter_thread_id = 0


async def _flush_nrp_control_queue(tcp_writer, max_commands: int = 64) -> int:
    sent = 0
    loop_now = asyncio.get_event_loop().time

    while sent < max_commands:
        try:
            path, value = app_state.nrp_control_queue.get_nowait()
        except asyncio.QueueEmpty:
            break

        param_hash = app_state.router.resolve_path_hash(path)
        if param_hash is None:
            log.warning(f"[NRP] Missing hash for queued control path {path}; dropped")
            continue

        packet = _build_nrp_control_packet(param_hash, value)
        if packet is None:
            app_state.nrp_control_unsupported += 1
            log.warning(
                f"[NRP] Unsupported queued control value type for {path}: {type(value).__name__}; dropped"
            )
            continue

        try:
            tcp_writer.write(packet)
            await asyncio.wait_for(tcp_writer.drain(), timeout=0.100)
            app_state.last_nrp_control_sent = loop_now()
            sent += 1
        except Exception as exc:
            try:
                app_state.nrp_control_queue.put_nowait((path, value))
            except asyncio.QueueFull:
                app_state.nrp_control_dropped += 1
                log.warning("[NRP] Control queue full while re-queueing after send failure")
            raise ConnectionResetError(f"NRP control write failed: {exc}") from exc

    return sent



async def meter_engine():
    """
    Wing hardware meter coordination loop (TCP-based keepalive + async broadcast):

    UDP receive/parse is now handled in a dedicated thread (_meter_thread_worker).
    This async function only:
      1. Opens TCP connection to Wing binary port 2222
      2. Sends meter subscription (ChID 3) + renew keepalives (~4s interval)
      3. Sends Control Engine subscription (ChID 1) requests
      4. Reads parsed meter snapshots from shared _live_meters buffer
      5. Broadcasts to browser clients via WebSocket
      6. Reconnects on TCP failure

    Meter thread life cycle:
      - Starts when first TCP connect succeeds
      - Stops when _meter_thread_stop is set (on shutdown)
      - Restarts on reconect if killed
    """
    global _meter_thread, _meter_thread_id, _meter_thread_seq, _meter_thread_stop_reason
    await app_state.osc_ready.wait()  # Wait for OSC socket to be bound

    tcp_writer    = None
    last_renew    = 0.0
    backoff       = 2.0
    audio_sub_at = None
    meter_resubscribe_at = None
    meter_resubscribe_pkt = b""
    ch1_dump_sent_at = None
    reconnect_reason = "startup"

    while True:
        # Wait until Wing is reachable before attempting TCP meter connection
        if not app_state.wing_client or not app_state.wing_connected:
            await app_state.wing_connected_event.wait()
            continue

        # ── Open TCP connection to Wing binary port ───────────────────────
        try:
            tcp_reader, tcp_writer = await asyncio.wait_for(
                asyncio.open_connection(WING_IP(), WING_BINARY_PORT),
                timeout=5.0
            )
            log.info(f"Meter TCP connected → {WING_IP()}:{WING_BINARY_PORT}")
            backoff = 2.0   # reset backoff on success
            _nrp_reset()    # clear NRP demux state for fresh connection
            audio_sub_at = None
            meter_resubscribe_at = None
            meter_resubscribe_pkt = b""
            ch1_dump_sent_at = None
            hash_bootstrap = app_state.router.bootstrap_hash_registry()
            if hash_bootstrap["total"]:
                src = "shared registry"
                if hash_bootstrap.get("static"):
                    src = f"shared registry + static file ({hash_bootstrap.get('static_source')})"
                log.info(f"[NRP] Loaded {hash_bootstrap['total']} hashes from {src} — instant sync")
            else:
                log.warning("[NRP] No hash mappings loaded — static hash file is required for hash-based routing")
            
            # Start meter thread on successful TCP connection (if not already running)
            if not _meter_thread or not _meter_thread.is_alive():
                _meter_thread_stop.clear()
                _meter_thread_stop_reason = "running"
                _meter_thread_seq += 1
                _meter_thread_id = _meter_thread_seq
                _meter_thread = threading.Thread(
                    target=_meter_thread_worker,
                    args=(_meter_thread_id, METER_UDP_PORT),
                    daemon=True,
                    name=f"MeterUDPWorker-{_meter_thread_id}"
                )
                _meter_thread.start()
                log.info(f"[Meter] UDP worker thread started (worker=#{_meter_thread_id})")

        except Exception as e:
            log.warning(f"Meter TCP connect failed ({WING_IP()}:{WING_BINARY_PORT}): {e}")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 1.5, 30.0)
            continue

        # ── Send meter subscription (ChID 3) + Control Engine subscription (ChID 1) ─
        try:
            port_pkt, coll_pkt = _build_meter_request(METER_UDP_PORT, METER_REPORT_ID)
            meter_resubscribe_pkt = _build_meter_resubscribe(METER_REPORT_ID)
            # Step 1: declare UDP return port (ChID 3)
            tcp_writer.write(port_pkt)
            await tcp_writer.drain()
            app_state.last_nrp_control_sent = asyncio.get_event_loop().time()
            await asyncio.sleep(0.05)
            # Step 2: set report ID + collection (ChID 3)
            tcp_writer.write(coll_pkt)
            await tcp_writer.drain()
            app_state.last_nrp_control_sent = asyncio.get_event_loop().time()
            await asyncio.sleep(0.05)
            last_renew = asyncio.get_event_loop().time()
            log.info(
                "Meter subscription sent (%d logical strips, %.0f full-strip equiv) — port=%d id=%d",
                METER_TOTAL_STRIPS, METER_EQUIV_FULL_STRIPS, METER_UDP_PORT, METER_REPORT_ID,
            )
            # Wing Edit lets the meter stream stabilize first, then requests the
            # ChID 1 state dump about 2.1s later. Requesting it immediately after
            # the meter collection setup appears to interfere with live updates.
            audio_sub_at = asyncio.get_event_loop().time() + 2.1
            log.info("[NRP] Meter stream armed — scheduling Ch1 state dump request")

        except Exception as e:
            log.warning(f"Meter subscription send failed: {e}")
            tcp_writer.close()
            await asyncio.sleep(backoff)
            continue

        # ── Async broadcast loop: read buffer, send to browsers ────────────────────
        try:
            reconnect_reason = "normal"
            while True:
                now = asyncio.get_event_loop().time()

                if app_state.force_meter_reconnect:
                    app_state.force_meter_reconnect = False
                    log.info("Meter reconnect requested — restarting TCP meter stream")
                    reconnect_reason = "forced meter reconnect"
                    raise ConnectionResetError("forced meter reconnect")

                # If the dedicated UDP worker thread exits (for example after a
                # detected stall), force a TCP reconnect so the worker is relaunched.
                if _meter_thread and not _meter_thread.is_alive():
                    reconnect_reason = "meter UDP worker stopped"
                    raise ConnectionResetError("meter UDP worker stopped")

                # Match Wing Edit: wait for the meter stream to settle, then request
                # the ChID 1 control stream token.
                if (audio_sub_at and now >= audio_sub_at) or app_state.request_ch1_dump:
                    await _send_nrp_ch1_root_dump(tcp_writer, now)
                    audio_sub_at = None
                    app_state.request_ch1_dump = False
                    ch1_dump_sent_at = now
                    log.info("[NRP] Ch1 control stream request sent (dfd1dadc)")
                    meter_resubscribe_at = now + 0.125

                # Wing Edit restores ChID 3 after the ChID 1 dump request, then uses
                # bare D4 keepalives. Without this re-select, later renewals can target
                # the wrong channel and eventually corrupt the live stream state.
                if meter_resubscribe_at and now >= meter_resubscribe_at:
                    tcp_writer.write(meter_resubscribe_pkt)
                    await asyncio.wait_for(tcp_writer.drain(), timeout=0.100)
                    app_state.last_nrp_control_sent = now
                    meter_resubscribe_at = None
                    last_renew = now
                    if ch1_dump_sent_at is not None:
                        pause = now - ch1_dump_sent_at
                        log.info("[Meter] Ch3 meter stream restored after state dump (%.3fs pause)", pause)
                    else:
                        log.info("[Meter] Ch3 meter stream restored after state dump")
                    ch1_dump_sent_at = None

                # Renew meter subscription before Wing's timeout window.
                # Wing Edit uses a bare 5-byte D4 + report_id keepalive here.
                if now - last_renew >= METER_RENEW_SEC:
                    try:
                        renew_pkt = _build_meter_renew(METER_REPORT_ID)
                        tcp_writer.write(renew_pkt)
                        # Flush promptly, but never let a slow socket stall the meter loop.
                        await asyncio.wait_for(tcp_writer.drain(), timeout=0.050)
                        app_state.last_nrp_control_sent = now
                        last_renew = now
                    except asyncio.TimeoutError:
                        log.debug("[Meter] Renewal drain timed out")
                    except Exception as e:
                        log.debug(f"[Meter] Renewal send failed: {e}")

                sent_controls = await _flush_nrp_control_queue(tcp_writer)
                if sent_controls:
                    log.debug(f"[NRP] sent {sent_controls} queued control writes")

                # Read latest meter snapshot from shared buffer (thread-safe)
                with _meter_lock:
                    current_levels = dict(_live_meters) if _live_meters else {}
                
                # Broadcast to WebSocket clients at ~20 Hz (50 ms intervals)
                if current_levels and app_state.ws_clients and (now - app_state.last_meter_broadcast) >= 0.05:
                    app_state.last_meter_broadcast = now
                    if not app_state.meter_broadcast_inflight:
                        app_state.meter_broadcast_inflight = True
                        asyncio.create_task(_broadcast_meters_latest())
                    else:
                        app_state.meter_broadcast_pending = True

                # Drain a small amount of ChID 1 control data (fader hash updates).
                # This keeps fader updates flowing without delaying Ch3 restore/renew.
                had_tcp_data = await _read_binary_tcp_changes(tcp_reader)

                # Adaptive yielding: run hot when data is flowing, back off when idle.
                if had_tcp_data:
                    await asyncio.sleep(0)
                else:
                    await asyncio.sleep(0.002)

        except ConnectionResetError as e:
            log.info(f"Meter TCP reconnect cycle: {e}")
        except Exception as e:
            reconnect_reason = str(e)
            log.warning(f"Meter TCP loop error: {e}")
        finally:
            await _stop_meter_thread()
            try:
                tcp_writer.close()
            except:
                pass
            log.info(f"Meter TCP reconnecting… (reason: {reconnect_reason})")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 1.5, 30.0)


# Alias so lifespan can call meter_poll_loop (backward compat)
async def meter_poll_loop():
    await meter_engine()


# ── Hook bulk query into lifespan and WebSocket connect ───────────────────────
# (These are registered at the bottom via monkey-patching startup and ws handler)
