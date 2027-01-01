import base64
import hashlib
import hmac
import json
import logging
import secrets
import sqlite3
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional


SESSION_HOURS = 4
PBKDF2_ITERATIONS = 200_000
DEFAULT_WING_IP = "192.168.1.100"
DEFAULT_WING_OSC_PORT = 2223
SETTING_WING_IP = "wing_ip"
SETTING_WING_OSC_PORT = "wing_osc_port"
SESSION_PRUNE_INTERVAL_SECONDS = 60.0

DEFAULT_GUEST_USERNAME = "guest"
DEFAULT_GUEST_PASSWORD = "guest1234"

CUSTOM_STRIP_SLOTS = 16
CUSTOM_STRIP_LAYOUT_KEYS = ("user_custom_1", "user_custom_2")
CUSTOM_STRIP_LIMITS: Dict[str, int] = {
    "ch": 40,
    "aux": 8,
    "bus": 16,
    "dca": 16,
    "mtx": 8,
    "main": 4,
}

log = logging.getLogger("wing-auth")


ROLE_ALIASES: Dict[str, str] = {
    "admin": "admin",
    "mix_engineer": "mixing_engineer",
    "mixing_engineer": "mixing_engineer",
    "mixing engineer": "mixing_engineer",
    "monitor_ops": "monitor_operations",
    "monitor_operations": "monitor_operations",
    "monitor operations": "monitor_operations",
    "setup_ops": "setup_operations",
    "setup_operations": "setup_operations",
    "setup operations": "setup_operations",
    "guest": "guest",
}

DEFAULT_ROLE_PERMISSIONS: Dict[str, Dict[str, bool]] = {
    "admin": {
        "users:view": True,
        "users:create": True,
        "users:edit": True,
        "users:disable": True,
        "users:manage": True,
        "mixer:view": True,
        "mixer:all": True,
        "monitor:all": True,
        "send:fader": True,
        "send:mute": True,
        "strip_config:change": True,
        "routing:change": True,
        "advanced_customization:manage": True,
        "settings:all": True,
    },
    "mixing_engineer": {
        "mixer:view": True,
        "send:fader": True,
        "send:mute": True,
        "strip_config:change": True,
        "routing:change": False,
        "advanced_customization:enabled": True,
        "settings:view": True,
    },
    "monitor_operations": {
        "mixer:view": True,
        "send:fader": True,
        "send:mute": True,
        "strip_config:change": False,
        "routing:change": False,
        "advanced_customization:enabled": True,
        "settings:view": True,
    },
    "setup_operations": {
        "mixer:view": True,
        "send:fader": True,
        "send:mute": True,
        "strip_config:change": True,
        "routing:change": True,
        "advanced_customization:enabled": True,
        "settings:view": True,
    },
    "guest": {
        "mixer:view": True,
        "send:fader": False,
        "send:mute": False,
        "strip_config:change": False,
        "routing:change": False,
        "advanced_customization:enabled": False,
    },
}


def _normalize_role_name(role: str) -> str:
    cleaned = (role or "").strip().lower().replace("-", "_")
    cleaned = "_".join(part for part in cleaned.replace(" ", "_").split("_") if part)
    return ROLE_ALIASES.get(cleaned, cleaned)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _to_iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat()


def _from_iso(value: str) -> datetime:
    return datetime.fromisoformat(value)


def _default_custom_strips_layout() -> Dict[str, List[Optional[Dict[str, Any]]]]:
    return {
        "user_custom_1": [None for _ in range(CUSTOM_STRIP_SLOTS)],
        "user_custom_2": [None for _ in range(CUSTOM_STRIP_SLOTS)],
    }


def _normalise_custom_strips_layout(raw: Any) -> Dict[str, List[Optional[Dict[str, Any]]]]:
    """Validate and normalize custom strip layout payloads."""
    base = _default_custom_strips_layout()
    if not isinstance(raw, dict):
        return base

    for key in CUSTOM_STRIP_LAYOUT_KEYS:
        src = raw.get(key)
        if not isinstance(src, list):
            continue
        out: List[Optional[Dict[str, Any]]] = []
        for item in src[:CUSTOM_STRIP_SLOTS]:
            if not isinstance(item, dict):
                out.append(None)
                continue
            strip_type = str(item.get("strip_type", "")).strip().lower()
            strip_id_raw = item.get("id")
            if strip_type not in CUSTOM_STRIP_LIMITS:
                out.append(None)
                continue
            try:
                strip_id = int(strip_id_raw)
            except (TypeError, ValueError):
                out.append(None)
                continue
            max_id = int(CUSTOM_STRIP_LIMITS[strip_type])
            if strip_id < 1 or strip_id > max_id:
                out.append(None)
                continue
            out.append({"strip_type": strip_type, "id": strip_id})

        while len(out) < CUSTOM_STRIP_SLOTS:
            out.append(None)
        base[key] = out
    return base


@dataclass
class AuthSession:
    token: str
    user: Dict[str, Any]
    expires_at: str


class AuthService:
    def __init__(self, db_path: Path):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._last_session_prune_monotonic = 0.0
        self._init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username TEXT NOT NULL UNIQUE,
                    first_name TEXT NOT NULL DEFAULT '',
                    last_name TEXT NOT NULL DEFAULT '',
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL,
                    permissions_json TEXT NOT NULL,
                    custom_strips_json TEXT NOT NULL DEFAULT '{}',
                    is_active INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    last_login_at TEXT
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    FOREIGN KEY(user_id) REFERENCES users(id)
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS app_settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS hash_registry (
                    param_hash INTEGER PRIMARY KEY,
                    osc_path TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'runtime',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_hash_registry_osc_path ON hash_registry(osc_path)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS unknown_hash_events (
                    param_hash INTEGER PRIMARY KEY,
                    last_value_type TEXT NOT NULL,
                    last_value_repr TEXT NOT NULL,
                    sample_count INTEGER NOT NULL DEFAULT 1,
                    first_seen_at TEXT NOT NULL,
                    last_seen_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_unknown_hash_last_seen ON unknown_hash_events(last_seen_at DESC)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS audit_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    actor_user_id INTEGER,
                    actor_username TEXT,
                    action TEXT NOT NULL,
                    target_user_id INTEGER,
                    target_username TEXT,
                    detail TEXT,
                    timestamp TEXT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log(timestamp DESC)"
            )
            existing_columns = {
                row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()
            }
            if "first_name" not in existing_columns:
                conn.execute("ALTER TABLE users ADD COLUMN first_name TEXT NOT NULL DEFAULT ''")
            if "last_name" not in existing_columns:
                conn.execute("ALTER TABLE users ADD COLUMN last_name TEXT NOT NULL DEFAULT ''")
            if "custom_strips_json" not in existing_columns:
                conn.execute("ALTER TABLE users ADD COLUMN custom_strips_json TEXT NOT NULL DEFAULT '{}' ")
            rows = conn.execute("SELECT id, role FROM users").fetchall()
            for row in rows:
                normalized_role = _normalize_role_name(str(row["role"] or ""))
                if normalized_role in DEFAULT_ROLE_PERMISSIONS and normalized_role != row["role"]:
                    conn.execute(
                        "UPDATE users SET role = ?, permissions_json = ? WHERE id = ?",
                        (
                            normalized_role,
                            json.dumps(self._permissions_for_role(normalized_role), sort_keys=True),
                            int(row["id"]),
                        ),
                    )
        self.prune_expired_sessions(force=True)

    def _log_audit_conn(
        self,
        conn: sqlite3.Connection,
        actor_user_id: Optional[int],
        actor_username: Optional[str],
        action: str,
        target_user_id: Optional[int] = None,
        target_username: Optional[str] = None,
        detail: Optional[str] = None,
    ) -> None:
        conn.execute(
            """
            INSERT INTO audit_log
                (actor_user_id, actor_username, action, target_user_id, target_username, detail, timestamp)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (actor_user_id, actor_username, action, target_user_id, target_username, detail, _to_iso(utc_now())),
        )

    def log_audit(
        self,
        actor_user_id: Optional[int],
        actor_username: Optional[str],
        action: str,
        target_user_id: Optional[int] = None,
        target_username: Optional[str] = None,
        detail: Optional[str] = None,
    ) -> None:
        with self._connect() as conn:
            self._log_audit_conn(
                conn, actor_user_id, actor_username, action,
                target_user_id, target_username, detail,
            )

    def get_audit_log(self, limit: int = 100) -> List[Dict[str, Any]]:
        limit = max(1, min(int(limit), 500))
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, actor_user_id, actor_username, action,
                       target_user_id, target_username, detail, timestamp
                FROM audit_log
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [
            {
                "id": row["id"],
                "actor_user_id": row["actor_user_id"],
                "actor_username": row["actor_username"],
                "action": row["action"],
                "target_user_id": row["target_user_id"],
                "target_username": row["target_username"],
                "detail": row["detail"],
                "timestamp": row["timestamp"],
            }
            for row in rows
        ]

    def _password_hash(self, password: str, salt: Optional[bytes] = None) -> str:
        salt = salt or secrets.token_bytes(16)
        digest = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt,
            PBKDF2_ITERATIONS,
        )
        return "$".join(
            [
                "pbkdf2_sha256",
                str(PBKDF2_ITERATIONS),
                base64.b64encode(salt).decode("ascii"),
                base64.b64encode(digest).decode("ascii"),
            ]
        )

    def _verify_password(self, password: str, stored_hash: str) -> bool:
        try:
            algorithm, iteration_str, salt_b64, digest_b64 = stored_hash.split("$", 3)
            if algorithm != "pbkdf2_sha256":
                return False
            derived = hashlib.pbkdf2_hmac(
                "sha256",
                password.encode("utf-8"),
                base64.b64decode(salt_b64.encode("ascii")),
                int(iteration_str),
            )
            return hmac.compare_digest(
                derived,
                base64.b64decode(digest_b64.encode("ascii")),
            )
        except Exception:
            return False

    def _permissions_for_role(self, role: str) -> Dict[str, bool]:
        normalized_role = _normalize_role_name(role)
        return dict(DEFAULT_ROLE_PERMISSIONS.get(normalized_role, DEFAULT_ROLE_PERMISSIONS["guest"]))

    def _serialize_user(self, row: sqlite3.Row) -> Dict[str, Any]:
        custom_layout = _normalise_custom_strips_layout(
            json.loads(row["custom_strips_json"] or "{}") if "custom_strips_json" in row.keys() else {}
        )
        return {
            "id": row["id"],
            "username": row["username"],
            "first_name": row["first_name"],
            "last_name": row["last_name"],
            "display_name": f'{row["first_name"]} {row["last_name"]}'.strip(),
            "role": row["role"],
            "permissions": json.loads(row["permissions_json"]),
            "custom_strips": custom_layout,
            "is_active": bool(row["is_active"]),
            "created_at": row["created_at"],
            "last_login_at": row["last_login_at"],
        }

    def user_count(self) -> int:
        with self._connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS count FROM users").fetchone()
            return int(row["count"])

    def has_admin_user(self) -> bool:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT 1 FROM users WHERE lower(role) = 'admin' AND is_active = 1 LIMIT 1"
            ).fetchone()
            return row is not None

    def needs_bootstrap(self) -> bool:
        return not self.has_admin_user()

    def prune_expired_sessions(self, force: bool = False) -> None:
        now_monotonic = time.monotonic()
        if not force and (now_monotonic - self._last_session_prune_monotonic) < SESSION_PRUNE_INTERVAL_SECONDS:
            return
        with self._connect() as conn:
            conn.execute(
                "DELETE FROM sessions WHERE expires_at <= ?",
                (_to_iso(utc_now()),),
            )
        self._last_session_prune_monotonic = now_monotonic

    def get_setting(self, key: str, default: Optional[str] = None) -> Optional[str]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT value FROM app_settings WHERE key = ?",
                (key,),
            ).fetchone()
            if not row:
                return default
            return row["value"]

    def set_setting(self, key: str, value: Any) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO app_settings (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = excluded.updated_at
                """,
                (key, str(value), _to_iso(utc_now())),
            )

    def get_saved_wing_target(self) -> Dict[str, Any]:
        saved_ip = (self.get_setting(SETTING_WING_IP, "") or "").strip()
        saved_port_raw = self.get_setting(SETTING_WING_OSC_PORT, str(DEFAULT_WING_OSC_PORT))
        try:
            saved_port = int(saved_port_raw or DEFAULT_WING_OSC_PORT)
        except (TypeError, ValueError):
            saved_port = DEFAULT_WING_OSC_PORT
        return {
            "wing_ip": saved_ip,
            "wing_osc_port": saved_port,
            "persisted": bool(saved_ip),
        }

    def save_wing_target(self, wing_ip: str, wing_osc_port: int) -> Dict[str, Any]:
        clean_ip = wing_ip.strip()
        try:
            clean_port = int(wing_osc_port)
        except (TypeError, ValueError):
            clean_port = DEFAULT_WING_OSC_PORT
        if clean_port < 1 or clean_port > 65535:
            clean_port = DEFAULT_WING_OSC_PORT
        if not clean_ip:
            raise ValueError("Wing IP is required")
        self.set_setting(SETTING_WING_IP, clean_ip)
        self.set_setting(SETTING_WING_OSC_PORT, clean_port)
        return {
            "wing_ip": clean_ip,
            "wing_osc_port": clean_port,
            "persisted": True,
        }

    def resolve_wing_target(
        self,
        env_ip: str,
        env_port: int,
        default_ip: str = DEFAULT_WING_IP,
        default_port: int = DEFAULT_WING_OSC_PORT,
    ) -> Dict[str, Any]:
        env_ip = (env_ip or default_ip).strip() or default_ip
        try:
            env_port = int(env_port)
        except (TypeError, ValueError):
            env_port = default_port

        saved = self.get_saved_wing_target()
        effective_ip = env_ip
        effective_port = env_port
        source = "env"

        if saved["persisted"] and env_ip == default_ip:
            effective_ip = saved["wing_ip"]
            source = "database"
        if saved["persisted"] and env_port == default_port:
            effective_port = saved["wing_osc_port"]
            source = "database"

        return {
            "wing_ip": effective_ip,
            "wing_osc_port": effective_port,
            "source": source,
            "persisted": saved["persisted"],
            "stored_wing_ip": saved["wing_ip"],
            "stored_wing_osc_port": saved["wing_osc_port"],
        }

    def load_hash_registry(self) -> Dict[int, str]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT param_hash, osc_path FROM hash_registry ORDER BY osc_path ASC, param_hash ASC"
            ).fetchall()
        return {int(row["param_hash"]): row["osc_path"] for row in rows}

    def save_hash_mappings(self, mappings: Dict[int, str], source: str = "runtime") -> int:
        if not mappings:
            return 0
        now = _to_iso(utc_now())
        rows = [
            (int(param_hash), str(osc_path), source, now, now)
            for param_hash, osc_path in mappings.items()
            if osc_path
        ]
        if not rows:
            return 0
        with self._connect() as conn:
            conn.executemany(
                """
                INSERT INTO hash_registry (param_hash, osc_path, source, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(param_hash) DO UPDATE SET
                    osc_path = excluded.osc_path,
                    source = excluded.source,
                    updated_at = excluded.updated_at
                """,
                rows,
            )
            conn.executemany(
                "DELETE FROM unknown_hash_events WHERE param_hash = ?",
                [(row[0],) for row in rows],
            )
        return len(rows)

    def record_unknown_hash(self, param_hash: int, value_type: str, value: Any) -> None:
        now = _to_iso(utc_now())
        value_repr = json.dumps(value)
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO unknown_hash_events (
                    param_hash,
                    last_value_type,
                    last_value_repr,
                    sample_count,
                    first_seen_at,
                    last_seen_at
                )
                VALUES (?, ?, ?, 1, ?, ?)
                ON CONFLICT(param_hash) DO UPDATE SET
                    last_value_type = excluded.last_value_type,
                    last_value_repr = excluded.last_value_repr,
                    sample_count = unknown_hash_events.sample_count + 1,
                    last_seen_at = excluded.last_seen_at
                """,
                (int(param_hash), value_type, value_repr, now, now),
            )

    def record_unknown_hashes(self, batch: Dict[int, tuple]) -> None:
        """Record many sightings in one transaction; batch maps hash -> (count, type, value)."""
        now = _to_iso(utc_now())
        rows = [
            (int(h), vtype, json.dumps(value), int(count), now, now, int(count))
            for h, (count, vtype, value) in batch.items()
        ]
        with self._connect() as conn:
            conn.executemany(
                """
                INSERT INTO unknown_hash_events (
                    param_hash, last_value_type, last_value_repr, sample_count, first_seen_at, last_seen_at
                )
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(param_hash) DO UPDATE SET
                    last_value_type = excluded.last_value_type,
                    last_value_repr = excluded.last_value_repr,
                    sample_count = unknown_hash_events.sample_count + ?,
                    last_seen_at = excluded.last_seen_at
                """,
                rows,
            )

    def list_unknown_hashes(self) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT param_hash, last_value_type, last_value_repr, sample_count, first_seen_at, last_seen_at
                FROM unknown_hash_events
                ORDER BY last_seen_at DESC, param_hash ASC
                """
            ).fetchall()
        return [
            {
                "param_hash": int(row["param_hash"]),
                "param_hash_hex": f"0x{int(row['param_hash']):08x}",
                "last_value_type": row["last_value_type"],
                "last_value_repr": row["last_value_repr"],
                "sample_count": int(row["sample_count"]),
                "first_seen_at": row["first_seen_at"],
                "last_seen_at": row["last_seen_at"],
            }
            for row in rows
        ]

    def bootstrap_admin(self, username: str, password: str, first_name: str, last_name: str) -> AuthSession:
        if not self.needs_bootstrap():
            raise ValueError("Initial admin has already been created")
        session = self._create_user_and_session(username, password, first_name, last_name, "admin")
        self.remove_default_guest_user()
        return session

    def ensure_default_guest_user(self) -> Dict[str, Any]:
        """Create a default guest account for demo/read-only access before admin bootstrap."""
        with self._connect() as conn:
            existing = conn.execute(
                "SELECT id, username, role, is_active FROM users WHERE lower(username) = lower(?)",
                (DEFAULT_GUEST_USERNAME,),
            ).fetchone()

            if existing:
                if not bool(existing["is_active"]):
                    conn.execute(
                        "UPDATE users SET is_active = 1 WHERE id = ?",
                        (existing["id"],),
                    )
                return {
                    "created": False,
                    "username": existing["username"],
                    "password": DEFAULT_GUEST_PASSWORD,
                    "already_exists": True,
                }

        guest = self.create_user(
            username=DEFAULT_GUEST_USERNAME,
            password=DEFAULT_GUEST_PASSWORD,
            first_name="Guest",
            last_name="User",
            role="guest",
        )

        log.warning(
            "First-run guest account created for demo access: %s / %s",
            DEFAULT_GUEST_USERNAME,
            DEFAULT_GUEST_PASSWORD,
        )

        return {
            "created": True,
            "username": guest["username"],
            "password": DEFAULT_GUEST_PASSWORD,
            "already_exists": False,
        }

    def remove_default_guest_user(self) -> None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id FROM users WHERE lower(username) = lower(?) AND lower(role) = 'guest' LIMIT 1",
                (DEFAULT_GUEST_USERNAME,),
            ).fetchone()
            if not row:
                return
            user_id = int(row["id"])
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            conn.execute("DELETE FROM users WHERE id = ?", (user_id,))

    def login_demo_guest(self) -> AuthSession:
        if not self.needs_bootstrap():
            raise ValueError("Demo mode is unavailable after admin setup")
        self.ensure_default_guest_user()
        return self.authenticate(DEFAULT_GUEST_USERNAME, DEFAULT_GUEST_PASSWORD)

    def authenticate(self, username: str, password: str) -> AuthSession:
        self.prune_expired_sessions()
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE lower(username) = lower(?)",
                (username.strip(),),
            ).fetchone()
            if not row or not bool(row["is_active"]):
                raise ValueError("Invalid username or password")
            if not self._verify_password(password, row["password_hash"]):
                raise ValueError("Invalid username or password")

            now = utc_now()
            expires_at = now + timedelta(hours=SESSION_HOURS)
            token = secrets.token_urlsafe(32)

            conn.execute(
                "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
                (token, row["id"], _to_iso(now), _to_iso(expires_at)),
            )
            conn.execute(
                "UPDATE users SET last_login_at = ? WHERE id = ?",
                (_to_iso(now), row["id"]),
            )

            updated = conn.execute("SELECT * FROM users WHERE id = ?", (row["id"],)).fetchone()
            return AuthSession(
                token=token,
                user=self._serialize_user(updated),
                expires_at=_to_iso(expires_at),
            )

    def _create_user_and_session(self, username: str, password: str, first_name: str, last_name: str, role: str) -> AuthSession:
        user = self.create_user(
            username=username,
            password=password,
            first_name=first_name,
            last_name=last_name,
            role=role,
        )
        return self.authenticate(user["username"], password)

    def create_user(
        self,
        username: str,
        password: str,
        first_name: str,
        last_name: str,
        role: str,
        permissions_override: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        username = username.strip()
        first_name = first_name.strip()
        last_name = last_name.strip()
        role = _normalize_role_name(role)
        if len(username) < 3:
            raise ValueError("Username must be at least 3 characters")
        if len(first_name) < 1 or len(last_name) < 1:
            raise ValueError("First and last name are required")
        if len(password) < 8:
            raise ValueError("Password must be at least 8 characters")
        if role not in DEFAULT_ROLE_PERMISSIONS:
            raise ValueError("Invalid role")

        now = _to_iso(utc_now())
        password_hash = self._password_hash(password)
        permissions = self._permissions_for_role(role)
        if permissions_override is not None:
            if not isinstance(permissions_override, dict):
                raise ValueError("permissions_override must be an object")
            for key, value in permissions_override.items():
                if not isinstance(key, str) or not key:
                    continue
                if isinstance(value, bool):
                    permissions[key] = value
        permissions_json = json.dumps(permissions, sort_keys=True)
        custom_strips_json = json.dumps(_default_custom_strips_layout(), separators=(",", ":"), sort_keys=True)
        try:
            with self._connect() as conn:
                conn.execute(
                    """
                    INSERT INTO users (username, first_name, last_name, password_hash, role, permissions_json, custom_strips_json, is_active, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
                    """,
                    (username, first_name, last_name, password_hash, role, permissions_json, custom_strips_json, now),
                )
                row = conn.execute(
                    "SELECT * FROM users WHERE username = ?",
                    (username,),
                ).fetchone()
                return self._serialize_user(row)
        except sqlite3.IntegrityError as exc:
            raise ValueError("Username already exists") from exc

    def list_users(self) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM users ORDER BY created_at DESC, id DESC"
            ).fetchall()
            return [self._serialize_user(row) for row in rows]

    def verify_user_password(self, user_id: int, password: str) -> bool:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT password_hash, is_active FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            if not row or not bool(row["is_active"]):
                return False
            return self._verify_password(password, row["password_hash"])

    def delete_user(self, user_id: int) -> Dict[str, Any]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            if not row:
                raise ValueError("User not found")
            if not bool(row["is_active"]):
                raise ValueError("Disabled users must be enabled before editing")

            if _normalize_role_name(str(row["role"] or "")) == "admin":
                admin_count = conn.execute(
                    "SELECT COUNT(*) AS count FROM users WHERE lower(role) = 'admin' AND is_active = 1"
                ).fetchone()
                if int(admin_count["count"]) <= 1:
                    raise ValueError("At least one active admin is required")

            deleted_user = self._serialize_user(row)
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (int(user_id),))
            conn.execute("DELETE FROM users WHERE id = ?", (int(user_id),))
            return deleted_user

    def update_user(
        self,
        user_id: int,
        first_name: Optional[str] = None,
        last_name: Optional[str] = None,
        role: Optional[str] = None,
        permissions_override: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        updates: list[str] = []
        params: list[Any] = []

        if first_name is not None:
            clean_first = first_name.strip()
            if not clean_first:
                raise ValueError("First name is required")
            updates.append("first_name = ?")
            params.append(clean_first)

        if last_name is not None:
            clean_last = last_name.strip()
            if not clean_last:
                raise ValueError("Last name is required")
            updates.append("last_name = ?")
            params.append(clean_last)

        role_permissions_json = None
        if role is not None:
            clean_role = _normalize_role_name(role)
            if clean_role not in DEFAULT_ROLE_PERMISSIONS:
                raise ValueError("Invalid role")
            updates.append("role = ?")
            params.append(clean_role)
            role_permissions_json = json.dumps(self._permissions_for_role(clean_role), sort_keys=True)
            updates.append("permissions_json = ?")
            params.append(role_permissions_json)

        if not updates:
            raise ValueError("No valid fields to update")

        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            if not row:
                raise ValueError("User not found")

            if permissions_override is not None:
                if not isinstance(permissions_override, dict):
                    raise ValueError("permissions_override must be an object")
                current_permissions = json.loads(row["permissions_json"] or "{}")
                if not isinstance(current_permissions, dict):
                    current_permissions = {}
                for key, value in permissions_override.items():
                    if not isinstance(key, str) or not key:
                        continue
                    if isinstance(value, bool):
                        current_permissions[key] = value
                updates.append("permissions_json = ?")
                params.append(json.dumps(current_permissions, sort_keys=True))

            # Keep at least one active admin account in the system.
            if role is not None and row["role"] == "admin" and role.strip() != "admin":
                admin_count = conn.execute(
                    "SELECT COUNT(*) AS count FROM users WHERE lower(role) = 'admin' AND is_active = 1"
                ).fetchone()
                if int(admin_count["count"]) <= 1:
                    raise ValueError("At least one active admin is required")

            params.append(int(user_id))
            conn.execute(
                f"UPDATE users SET {', '.join(updates)} WHERE id = ?",
                tuple(params),
            )

            updated = conn.execute(
                "SELECT * FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            return self._serialize_user(updated)

    def disable_user(self, user_id: int) -> Dict[str, Any]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            if not row:
                raise ValueError("User not found")
            if row["role"] == "admin":
                raise ValueError("Admin users cannot be disabled")

            conn.execute("UPDATE users SET is_active = 0 WHERE id = ?", (int(user_id),))
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (int(user_id),))

            updated = conn.execute(
                "SELECT * FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            return self._serialize_user(updated)

    def enable_user(self, user_id: int) -> Dict[str, Any]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            if not row:
                raise ValueError("User not found")
            if row["role"] == "admin":
                raise ValueError("Admin users are always enabled")

            conn.execute("UPDATE users SET is_active = 1 WHERE id = ?", (int(user_id),))

            updated = conn.execute(
                "SELECT * FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            return self._serialize_user(updated)

    def reset_password(self, user_id: int, new_password: str) -> Dict[str, Any]:
        if len(new_password) < 8:
            raise ValueError("Password must be at least 8 characters")

        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            if not row:
                raise ValueError("User not found")
            if not bool(row["is_active"]):
                raise ValueError("Disabled users must be enabled before editing")

            password_hash = self._password_hash(new_password)
            conn.execute(
                "UPDATE users SET password_hash = ? WHERE id = ?",
                (password_hash, int(user_id)),
            )
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (int(user_id),))

            updated = conn.execute(
                "SELECT * FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            return self._serialize_user(updated)

    def get_user_custom_strips(self, user_id: int) -> Dict[str, List[Optional[Dict[str, Any]]]]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT custom_strips_json FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            if not row:
                raise ValueError("User not found")
            raw = json.loads(row["custom_strips_json"] or "{}")
            return _normalise_custom_strips_layout(raw)

    def set_user_custom_strips(self, user_id: int, layout: Dict[str, Any]) -> Dict[str, List[Optional[Dict[str, Any]]]]:
        normalized = _normalise_custom_strips_layout(layout)
        encoded = json.dumps(normalized, separators=(",", ":"), sort_keys=True)
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id FROM users WHERE id = ?",
                (int(user_id),),
            ).fetchone()
            if not row:
                raise ValueError("User not found")
            conn.execute(
                "UPDATE users SET custom_strips_json = ? WHERE id = ?",
                (encoded, int(user_id)),
            )
        return normalized

    def get_user_by_token(self, token: str) -> Optional[Dict[str, Any]]:
        if not token:
            return None
        self.prune_expired_sessions()
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT users.*
                FROM sessions
                JOIN users ON users.id = sessions.user_id
                WHERE sessions.token = ?
                """,
                (token,),
            ).fetchone()
            if not row or not bool(row["is_active"]):
                return None
            return self._serialize_user(row)

    def revoke_session(self, token: str) -> None:
        if not token:
            return
        with self._connect() as conn:
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))

    def get_roles(self) -> List[Dict[str, Any]]:
        return [
            {
                "name": role,
                "permissions": dict(permissions),
            }
            for role, permissions in DEFAULT_ROLE_PERMISSIONS.items()
        ]
