"""
CtrlBridge — Setup & System Configuration Module
Handles auto-detection of audio devices, /dev/snd availability,
docker-compose patching, .env writing, and OSC connectivity testing.

Wing OSC protocol notes (official Patrick-Gilles Maillot documentation):
  - Paths use short names: /ch/1/fdr  (NOT /ch/01/mix/fader — that's X32)
  - Mute:  /ch/1/mute  (NOT /ch/01/mix/on)
  - Probe: send empty OSC message to /  (root node query) — Wing replies with node data
  - Subscription: /#456/*S  sent every <10s enables Wing to push changes back
  - Responses are ,sff (ascii label, raw 0-1 float, dB float) for floats
  - Wing does NOT echo sent UDP messages back to sender
"""

import asyncio
import json
import logging
import os
import re
import shutil
import socket
import struct
import subprocess
import time
from pathlib import Path
from typing import Optional

log = logging.getLogger("ctrlbridge.setup")

COMPOSE_FILE = Path("/app/docker-compose.yml")
ENV_FILE     = Path("/app/.env")
DEV_SND      = Path("/dev/snd")


# ─────────────────────────────────────────────────────────────────────────────
# OSC packet builder (no external lib needed for probing)
# ─────────────────────────────────────────────────────────────────────────────

def _osc_align4(b: bytes) -> bytes:
    """Pad bytes to a 4-byte boundary with 0-3 null bytes."""
    rem = len(b) % 4
    return b if rem == 0 else b + (b"\x00" * (4 - rem))


def _osc_string(s: str) -> bytes:
    """Encode an OSC-string (ASCII + NUL, then 0-3 pad bytes)."""
    return _osc_align4(s.encode("ascii") + b"\x00")


def build_osc_message(address: str, args: list = None) -> bytes:
    """
    Build a minimal OSC 1.0 message.
    args is a list of (type_char, value) tuples e.g. [('f', 0.75), ('s', 'ON')]
    Empty args = no-argument query (Wing will return current value).
    """
    args = args or []
    addr_bytes = _osc_string(address)
    type_tag = _osc_string("," + "".join(str(t) for t, _ in args))
    arg_bytes  = b""
    for t, v in args:
        if t == "f":
            arg_bytes += struct.pack(">f", float(v))
        elif t == "i":
            arg_bytes += struct.pack(">i", int(v))
        elif t == "s":
            arg_bytes += _osc_string(str(v))
        elif t == "b":
            blob = bytes(v)
            arg_bytes += struct.pack(">i", len(blob))
            arg_bytes += _osc_align4(blob)
    return addr_bytes + type_tag + arg_bytes


def parse_osc_response(data: bytes) -> dict:
    """
    Parse a raw OSC response from the Wing.
    Wing returns ,sff for float params: [label_string, raw_0_to_1, dB_value]
    Returns dict with 'address', 'type_tag', 'args'.
    """
    try:
        # Find address (null-terminated, padded to 4 bytes)
        addr_end = data.index(b"\x00")
        address  = data[:addr_end].decode("ascii", errors="replace")
        # Find type tag string (OSC 1.0: starts with comma)
        tag_start = (addr_end + 4) & ~3
        if tag_start >= len(data) or data[tag_start:tag_start + 1] != b",":
            # Be robust with non-standard address-only packets
            return {"address": address, "type_tag": "", "raw": data}
        tag_end   = data.index(b"\x00", tag_start)
        type_tag  = data[tag_start:tag_end].decode("ascii", errors="replace")
        return {"address": address, "type_tag": type_tag, "raw": data}
    except Exception:
        return {"address": "?", "type_tag": "?", "raw": data}


# ─────────────────────────────────────────────────────────────────────────────
# 1. ENVIRONMENT DETECTION
# ─────────────────────────────────────────────────────────────────────────────

def detect_environment() -> dict:
    result = {
        "platform":               _detect_platform(),
        "dev_snd_exists":         DEV_SND.exists() and bool(list(DEV_SND.iterdir())) if DEV_SND.exists() else False,
        "dev_snd_devices":        _list_snd_devices(),
        "audio_devices":          _probe_audio_devices(),
        "docker_socket":          Path("/var/run/docker.sock").exists(),
        "compose_path":           str(COMPOSE_FILE) if COMPOSE_FILE.exists() else None,
        "env_path":               str(ENV_FILE) if ENV_FILE.exists() else None,
        "current_env":            _read_env(),
        "env_matches_example":    _env_matches_example(),
        "audio_group":            _check_audio_group(),
        "compose_audio_enabled":  _compose_audio_enabled(),
    }
    log.info(f"Environment detected: platform={result['platform']}, "
             f"dev_snd={result['dev_snd_exists']}, "
             f"audio_devices={len(result['audio_devices'])}")
    return result


def _detect_platform() -> str:
    try:
        with open("/proc/version") as f:
            v = f.read().lower()
        if "microsoft" in v or "wsl" in v:
            return "wsl"
    except Exception:
        pass
    try:
        with open("/proc/1/cgroup") as f:
            cg = f.read()
        if "docker" in cg or "containerd" in cg:
            hostname = socket.gethostname()
            if "docker-desktop" in hostname.lower():
                return "docker-desktop-mac"
    except Exception:
        pass
    return "linux"


def _list_snd_devices() -> list:
    if not DEV_SND.exists():
        return []
    try:
        return [d.name for d in DEV_SND.iterdir()]
    except Exception:
        return []


def _probe_audio_devices() -> list:
    try:
        import sounddevice as sd
        from concurrent.futures import ThreadPoolExecutor, TimeoutError as _Timeout

        def _query():
            return sd.query_devices()

        # Some hosts can block for many seconds on ALSA enumeration.
        # Cap probe time so setup detection remains responsive.
        with ThreadPoolExecutor(max_workers=1) as ex:
            fut = ex.submit(_query)
            try:
                devices = fut.result(timeout=2.5)
            except _Timeout:
                log.warning("sounddevice probe timed out")
                return []

        return [
            {
                "index":        i,
                "name":         d["name"],
                "max_input_ch": d["max_input_channels"],
                "default_sr":   int(d["default_samplerate"]),
                "is_input":     d["max_input_channels"] > 0,
            }
            for i, d in enumerate(devices)
            if d["max_input_channels"] > 0
        ]
    except Exception as e:
        log.warning(f"sounddevice probe failed: {e}")
        return []


def _check_audio_group() -> bool:
    try:
        import grp
        groups = os.getgroups()
        try:
            audio_gid = grp.getgrnam("audio").gr_gid
            return audio_gid in groups
        except KeyError:
            return False
    except Exception:
        return False


def _read_env() -> dict:
    env = {}
    if not ENV_FILE.exists():
        return env
    try:
        for line in ENV_FILE.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, _, v = line.partition("=")
                env[k.strip()] = v.strip()
    except Exception:
        pass
    return env


def _compose_audio_enabled() -> bool:
    """Returns True if audio passthrough is enabled (AUDIO_AVAILABLE=1 in .env)."""
    try:
        env = _read_env()
        return env.get("AUDIO_AVAILABLE", "0") == "1"
    except Exception:
        return False


def _env_matches_example() -> bool:
    """Return True when /app/.env and /app/.env.example currently match."""
    env_example = Path("/app/.env.example")
    if not ENV_FILE.exists() or not env_example.exists():
        return False
    try:
        a = ENV_FILE.read_text(encoding="utf-8").replace("\r\n", "\n").strip()
        b = env_example.read_text(encoding="utf-8").replace("\r\n", "\n").strip()
        return a == b
    except Exception:
        return False


# ─────────────────────────────────────────────────────────────────────────────
# 2. OSC CONNECTIVITY TEST  (Wing-correct protocol)
# ─────────────────────────────────────────────────────────────────────────────

BEHRINGER_OUI_PREFIX = "00:15:64"


def _normalize_mac(mac: str) -> str:
    return (mac or "").strip().lower().replace("-", ":")


def _mac_matches_behringer_oui(mac: str) -> bool:
    return bool(_normalize_mac(mac).startswith(BEHRINGER_OUI_PREFIX))


def _mac_from_proc_arp(ip: str) -> Optional[str]:
    arp_path = Path("/proc/net/arp")
    if not arp_path.exists():
        return None
    try:
        lines = arp_path.read_text(encoding="utf-8", errors="replace").splitlines()
        for row in lines[1:]:
            cols = row.split()
            if len(cols) >= 4 and cols[0] == ip:
                return _normalize_mac(cols[3])
    except Exception:
        return None
    return None


def _mac_from_subprocess(ip: str) -> Optional[str]:
    cmds = [
        ["ip", "neigh", "show", ip],
        ["arp", "-an", ip],
        ["arp", "-a", ip],
    ]
    rx = re.compile(r"([0-9a-fA-F]{2}(?:[:-][0-9a-fA-F]{2}){5})")
    for cmd in cmds:
        try:
            cp = subprocess.run(cmd, capture_output=True, text=True, timeout=1.0)
        except Exception:
            continue
        text = (cp.stdout or "") + "\n" + (cp.stderr or "")
        m = rx.search(text)
        if m:
            return _normalize_mac(m.group(1))
    return None


def _resolve_mac_for_ip(ip: str) -> Optional[str]:
    mac = _mac_from_proc_arp(ip)
    if mac:
        return mac
    return _mac_from_subprocess(ip)


def _verify_behringer_oui(ip: str) -> tuple[bool, Optional[str], str]:
    mac = _resolve_mac_for_ip(ip)
    if not mac:
        return False, None, "mac_unresolved"
    if _mac_matches_behringer_oui(mac):
        return True, mac, "ok"
    return False, mac, "oui_mismatch"


def _ipv4_subnet_broadcast(ip: str) -> Optional[str]:
    parts = (ip or "").strip().split(".")
    if len(parts) != 4:
        return None
    try:
        octets = [int(p) for p in parts]
    except ValueError:
        return None
    if any(o < 0 or o > 255 for o in octets):
        return None
    return f"{octets[0]}.{octets[1]}.{octets[2]}.255"


def _candidate_local_ips() -> list[str]:
    ips: list[str] = []

    # The default route source IP is usually the most useful subnet hint.
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        route_ip = s.getsockname()[0]
        s.close()
        if route_ip and route_ip not in ips:
            ips.append(route_ip)
    except Exception:
        pass

    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            clean = (ip or "").strip()
            if clean and clean not in ips:
                ips.append(clean)
    except Exception:
        pass

    return [ip for ip in ips if ip and not ip.startswith("127.")]


async def _discover_wing_on_targets(targets: list[str], timeout: float, require_oui: bool, reason: str) -> Optional[dict]:
    import socket as _socket

    if not targets:
        return None

    loop = asyncio.get_event_loop()
    result_future: asyncio.Future = loop.create_future()

    class _Discovery(asyncio.DatagramProtocol):
        def connection_made(self, transport):
            for tgt in targets:
                try:
                    transport.sendto(b"WING?", (tgt, 2222))
                except Exception:
                    pass

        def datagram_received(self, data, addr):
            if result_future.done():
                return
            try:
                msg = data.decode("ascii", errors="replace").strip()
                if not msg.startswith("WING,"):
                    return
                parts = msg.split(",")
                detected_ip = (parts[1] if len(parts) > 1 else "").strip() or addr[0]
                oui_ok = False
                mac: Optional[str] = None
                oui_reason = "skipped"
                if require_oui:
                    oui_ok, mac, oui_reason = _verify_behringer_oui(detected_ip)
                if require_oui and not oui_ok:
                    log.warning(
                        "Discovery rejected %s (reason=%s, mac=%s)",
                        detected_ip,
                        oui_reason,
                        mac or "unknown",
                    )
                    return
                result_future.set_result({
                    "found": True,
                    "ip": detected_ip,
                    "name": parts[2] if len(parts) > 2 else "Wing",
                    "model": parts[3] if len(parts) > 3 else "",
                    "serial": parts[4] if len(parts) > 4 else "",
                    "firmware": parts[5] if len(parts) > 5 else "",
                    "raw": msg,
                    "mac": mac,
                    "oui_match": oui_ok,
                    "discovery_reason": reason,
                })
            except Exception:
                pass

        def error_received(self, exc):
            pass

    transport = None
    try:
        sock = _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM)
        sock.setsockopt(_socket.SOL_SOCKET, _socket.SO_BROADCAST, 1)
        sock.setsockopt(_socket.SOL_SOCKET, _socket.SO_REUSEADDR, 1)
        sock.bind(("", 0))
        transport, _ = await loop.create_datagram_endpoint(
            lambda: _Discovery(),
            sock=sock,
        )
        return await asyncio.wait_for(asyncio.shield(result_future), timeout=timeout)
    except asyncio.TimeoutError:
        return None
    except Exception:
        return None
    finally:
        if transport:
            transport.close()

async def discover_wing(timeout: float = 2.0, known_ip: str = '', preferred_ip: str = '') -> dict:
    """
    Auto-discover a Behringer Wing on the local network.

    Discovery order:
    1) broadcast WING? on UDP 2222 (255.255.255.255 + subnet broadcasts)
    2) first targeted fallback: unicast to preferred/known IP
    3) targeted OSC /? probe fallback

    Device acceptance can be gated by Behringer OUI verification (00:15:64)
    when WING_DISCOVERY_REQUIRE_OUI is enabled (default: false).

    Returns dict with found=True/False, and if found: ip, name, model, firmware.
    """
    require_oui = os.getenv("WING_DISCOVERY_REQUIRE_OUI", "0").strip().lower() in (
        "1", "true", "yes", "on"
    )

    def _is_real_ip(ip: str) -> bool:
        clean = (ip or "").strip()
        return bool(clean and clean != "192.168.1.100")

    unicast_candidates: list[str] = []
    if _is_real_ip(preferred_ip):
        unicast_candidates.append(preferred_ip.strip())
    if _is_real_ip(known_ip) and known_ip.strip() not in unicast_candidates:
        unicast_candidates.append(known_ip.strip())

    broadcast_targets: list[str] = ["255.255.255.255"]
    for src_ip in [preferred_ip, known_ip]:
        bcast = _ipv4_subnet_broadcast((src_ip or "").strip())
        if bcast and bcast not in broadcast_targets:
            broadcast_targets.append(bcast)

    for local_ip in _candidate_local_ips():
        bcast = _ipv4_subnet_broadcast(local_ip)
        if bcast and bcast not in broadcast_targets:
            broadcast_targets.append(bcast)

    stage1_timeout = max(0.8, timeout * 0.65)
    stage2_timeout = max(0.6, timeout * 0.35)

    # 1) Broadcast-first discovery.
    found = await _discover_wing_on_targets(broadcast_targets, stage1_timeout, require_oui, "broadcast")
    if found:
        return found

    # 2) First targeted fallback: direct unicast to preferred/known IP.
    found = await _discover_wing_on_targets(unicast_candidates, stage2_timeout, require_oui, "targeted-unicast")
    if found:
        return found

    # 3) Final targeted fallback: direct OSC probe.
    probe_timeout = min(1.0, max(0.4, timeout * 0.25))
    for ip in unicast_candidates:
        try:
            osc = await test_osc_connection(ip, 2223, timeout=probe_timeout)
        except Exception:
            continue
        if not osc.get("success"):
            continue
        oui_ok, mac, reason = _verify_behringer_oui(ip)
        if require_oui and not oui_ok:
            log.warning(
                "OSC probe rejected %s (reason=%s, mac=%s)",
                ip,
                reason,
                mac or "unknown",
            )
            continue
        return {
            "found": True,
            "ip": ip,
            "name": "Wing",
            "model": "",
            "serial": "",
            "firmware": "",
            "raw": "OSC_DIRECT_PROBE",
            "mac": mac,
            "oui_match": oui_ok,
            "discovery_reason": "targeted-osc-probe",
        }

    return {
        "found": False,
        "message": "No Wing found on local network",
    }


async def test_osc_connection(ip: str, port: int, timeout: float = 3.0) -> dict:
    """
    Test OSC connectivity to a Behringer Wing.

        Vendor behavior:
            - Wing OSC server target port is 2223
      - Probe: /? (4 bytes) → Wing replies with console info string
        "WING,<ip>,PGM,<build>,<serial>,<fw_version>"
      - Fallback: /ch/1/fdr query → Wing replies ,sff (label, raw, dB)
    """
    # Primary probe: /? — documented Wing console info request
    probe = build_osc_message("/?")
    response = await _udp_send_recv(ip, port, probe, timeout)

    if response:
        try:
            text = response.decode("ascii", errors="replace")
            info = ""
            if "WING" in text:
                start = text.index("WING")
                info  = text[start:start+80].split("\x00")[0]
            return {
                "success":        True,
                "reachable":      True,
                "message":        f"Wing responded at {ip}:{port} ✓  — {info or 'console info received'}",
                "response_bytes": len(response),
                "console_info":   info,
            }
        except Exception:
            return {
                "success":        True,
                "reachable":      True,
                "message":        f"Wing responded at {ip}:{port} ✓  ({len(response)} bytes)",
                "response_bytes": len(response),
            }

    # Fallback: query /ch/1/fdr
    fdr      = build_osc_message("/ch/1/fdr")
    response = await _udp_send_recv(ip, port, fdr, timeout)

    if response:
        parsed = parse_osc_response(response)
        return {
            "success":        True,
            "reachable":      True,
            "message":        f"Wing responded at {ip}:{port} ✓  (fader query: {parsed['type_tag']})",
            "response_bytes": len(response),
        }

    # UDP reachability check
    reachable = await _udp_probe(ip, port, timeout * 0.5)

    if not reachable:
        return {
            "success":   False,
            "reachable": False,
            "message": (
                f"Cannot reach {ip}:{port}. Check the Wing IP address "
                f"and that both devices are on the same network. "
                f"Wing target port is 2223."
            ),
        }

    return {
        "success":   False,
        "reachable": True,
        "message": (
            f"Reached {ip}:{port} but Wing did not respond to OSC. "
            f"On the Wing: SETUP → Network → Remote Control → enable OSC."
        ),
        "hint": (
            "1. SETUP → Network on Wing → enable OSC.\n"
            "2. Wing target port is 2223.\n"
            "3. Ensure UDP 2223 is not blocked by a firewall."
        ),
    }


async def _udp_probe(ip: str, port: int, timeout: float) -> bool:
    """Send a tiny UDP packet and wait briefly — if we don't get ICMP unreachable we assume reachable."""
    try:
        loop = asyncio.get_event_loop()

        class _Probe(asyncio.DatagramProtocol):
            def __init__(self):
                self.received = False
            def connection_made(self, t):
                # Send a harmless 4-byte packet
                t.sendto(b"\x00\x00\x00\x00")
            def datagram_received(self, data, addr):
                self.received = True
            def error_received(self, exc):
                pass

        p = _Probe()
        transport, _ = await loop.create_datagram_endpoint(
            lambda: p, remote_addr=(ip, port)
        )
        await asyncio.sleep(min(timeout * 0.4, 1.0))
        transport.close()
        # If no ICMP error raised by this point, the host is likely reachable
        return True
    except OSError:
        return False
    except Exception:
        return False


async def _udp_send_recv(ip: str, port: int, packet: bytes, timeout: float) -> Optional[bytes]:
    """Send a UDP packet and wait for a response, returning as soon as one arrives."""
    loop = asyncio.get_event_loop()
    future: asyncio.Future = loop.create_future()

    class _Proto(asyncio.DatagramProtocol):
        def connection_made(self, t):
            t.sendto(packet)
        def datagram_received(self, data, addr):
            if not future.done():
                future.set_result(data)
        def error_received(self, exc):
            if not future.done():
                future.set_exception(exc)

    transport = None
    try:
        transport, _ = await loop.create_datagram_endpoint(
            lambda: _Proto(), remote_addr=(ip, port)
        )
        return await asyncio.wait_for(asyncio.shield(future), timeout=timeout)
    except asyncio.TimeoutError:
        return None
    except Exception as e:
        log.warning(f"UDP send/recv error: {e}")
        return None
    finally:
        if transport:
            transport.close()


# ─────────────────────────────────────────────────────────────────────────────
# 3. APPLY CONFIGURATION
# ─────────────────────────────────────────────────────────────────────────────

def apply_env_config(config: dict) -> dict:
    existing_env = _read_env()
    keys_to_write = {
        "WING_IP":          str(config.get("wing_ip", existing_env.get("WING_IP", "192.168.1.100"))),
        "WING_OSC_PORT":    str(config.get("wing_osc_port", existing_env.get("WING_OSC_PORT", 2223))),
        "LOCAL_OSC_PORT":   str(config.get("local_osc_port", existing_env.get("LOCAL_OSC_PORT", 2224))),
        "SAMPLE_RATE":      str(config.get("sample_rate", existing_env.get("SAMPLE_RATE", 48000))),
        "BIT_DEPTH":        str(config.get("bit_depth", existing_env.get("BIT_DEPTH", 24))),
        "RECORD_CHANNELS":  str(config.get("record_channels", existing_env.get("RECORD_CHANNELS", 48))),
    }
    try:
        existing_lines = ENV_FILE.read_text().splitlines() if ENV_FILE.exists() else []

        # Sanity check: if the file looks corrupted (e.g. contains JS/code
        # instead of KEY=VALUE pairs) start fresh rather than propagating corruption.
        valid_lines = [l for l in existing_lines
                       if not l.strip() or l.strip().startswith('#')
                       or '=' in l.split('#')[0]]
        if len(valid_lines) < len(existing_lines) * 0.5 and len(existing_lines) > 5:
            log.warning(".env appears corrupted — rebuilding from scratch")
            existing_lines = []

        updated_keys   = set()
        new_lines      = []

        for line in existing_lines:
            stripped = line.strip()
            if stripped.startswith("#") or "=" not in stripped:
                new_lines.append(line)
                continue
            k = stripped.split("=", 1)[0].strip()
            if k in keys_to_write:
                new_lines.append(f"{k}={keys_to_write[k]}")
                updated_keys.add(k)
            else:
                new_lines.append(line)

        for k, v in keys_to_write.items():
            if k not in updated_keys:
                new_lines.append(f"{k}={v}")

        ENV_FILE.write_text("\n".join(new_lines) + "\n")
        log.info(f"Wrote .env: {keys_to_write}")
        return {"success": True, "written": keys_to_write}
    except Exception as e:
        log.error(f"Failed to write .env: {e}")
        return {"success": False, "message": str(e)}


def apply_audio_passthrough(enable: bool) -> dict:
    """
    Configure audio passthrough preference.

    Audio device access is now handled at runtime by entrypoint.sh using
    privileged mode — the container detects /dev/snd at startup automatically.
    This function records the user's preference in .env (AUDIO_AVAILABLE) and
    returns restart_required=False since no docker-compose.yml change is needed.

    The old approach of commenting/uncommenting a devices: block in
    docker-compose.yml caused "no such file or directory" errors on hosts where
    /dev/snd doesn't exist at compose-up time. privileged: true avoids this.
    """
    try:
        # Write preference to .env so the app knows intent
        env_lines = ENV_FILE.read_text().splitlines() if ENV_FILE.exists() else []
        new_lines = [l for l in env_lines if not l.startswith("AUDIO_AVAILABLE=")]
        new_lines.append(f"AUDIO_AVAILABLE={'1' if enable else '0'}")
        ENV_FILE.write_text("\n".join(new_lines) + "\n")
        log.info(f"Audio passthrough preference set to: {enable}")
        return {
            "success": True,
            "changed": True,
            "enabled": enable,
            # No restart needed — entrypoint.sh detects /dev/snd at runtime
            "restart_required": False,
            "message": (
                "Audio passthrough is now handled automatically at container startup. "
                "Connect the Wing USB cable and run: docker compose restart ctrlbridge"
                if enable else
                "Audio recording disabled."
            ),
        }
    except Exception as e:
        log.error(f"Failed to set audio passthrough preference: {e}")
        return {"success": False, "message": str(e)}


def trigger_container_restart() -> dict:
    try:
        hostname = socket.gethostname()
        result   = subprocess.run(
            ["docker", "restart", hostname],
            capture_output=True, text=True, timeout=10,
        )
        if result.returncode == 0:
            return {"success": True, "message": "Container restart initiated."}
        return {
            "success": False,
            "message": result.stderr.strip() or "docker restart failed",
            "hint":    "Run: docker compose restart ctrlbridge  from your host terminal.",
        }
    except FileNotFoundError:
        return {
            "success": False,
            "message": "docker CLI not available inside container.",
            "hint":    "Run: docker compose restart ctrlbridge  from your host terminal.",
        }
    except Exception as e:
        return {"success": False, "message": str(e)}
