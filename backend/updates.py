"""Release metadata and the persistent hand-off to the LXC deployment service."""

import json
import os
from pathlib import Path
import re
import time
from urllib.request import Request, urlopen
from urllib.error import HTTPError


REPOSITORY = "foxhoundv/ctrlbridge"
IMAGE = "ghcr.io/foxhoundv/ctrlbridge"
CURRENT_VERSION = os.getenv("APP_VERSION", "2027.01.01d").removeprefix("v")
ACTIVE_STATUSES = {"queued", "checking", "pulling", "deploying", "verifying", "rolling_back"}


def version_tuple(version: str) -> tuple[int, ...]:
    """Parse YYYY.MM.DD[b-z] release versions (legacy MAJOR.MINOR.PATCH also accepted)."""
    match = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)([b-z]?)", version)
    if not match:
        raise ValueError("Only stable releases in vYYYY.MM.DD[letter] format are supported.")
    suffix = ord(match.group(4)) - 96 if match.group(4) else 0
    return (*(int(part) for part in match.groups()[:3]), suffix)


def fetch_json(url: str) -> dict:
    request = Request(url, headers={"User-Agent": "CtrlBridge-Updater", "Accept": "application/json"})
    with urlopen(request, timeout=20) as response:
        data = response.read(1024 * 1024 + 1)
    if len(data) > 1024 * 1024:
        raise ValueError("Release metadata is too large.")
    result = json.loads(data)
    if not isinstance(result, dict):
        raise ValueError("Invalid release metadata.")
    return result


def release_metadata(version: str | None = None) -> dict | None:
    endpoint = "latest"
    if version is not None:
        version_tuple(version)
        endpoint = "tags/v" + version.removeprefix("v")
    try:
        release = fetch_json(f"https://api.github.com/repos/{REPOSITORY}/releases/{endpoint}")
    except HTTPError as error:
        if error.code == 404 and version is None:
            return None
        raise
    tag = release["tag_name"]
    version_tuple(tag)
    if release.get("draft") or release.get("prerelease"):
        raise ValueError("Draft and prerelease updates are not supported.")
    if version is not None and tag != "v" + version.removeprefix("v"):
        raise ValueError("Release tag does not match the requested version.")
    asset = next((item for item in release.get("assets", [])
                  if item.get("name") == "ctrlbridge-image.json"), None)
    if asset is None:
        raise ValueError("This release has no published container manifest.")
    expected_url = f"https://github.com/{REPOSITORY}/releases/download/{tag}/ctrlbridge-image.json"
    if asset.get("browser_download_url") != expected_url:
        raise ValueError("Unexpected release manifest URL.")
    manifest = fetch_json(expected_url)
    image = manifest.get("image", "")
    if manifest.get("version") != tag.removeprefix("v") or not re.fullmatch(
        re.escape(IMAGE) + r"@sha256:[0-9a-f]{64}", image
    ):
        raise ValueError("Release manifest has an invalid image or version.")
    return {"version": tag.removeprefix("v"), "image": image,
            "release_url": f"https://github.com/{REPOSITORY}/releases/tag/{tag}",
            "release_notes": release.get("body") or ""}


def atomic_json(path: Path, data: dict) -> None:
    temporary = path.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8") as handle:
        json.dump(data, handle)
        handle.flush()
        os.fsync(handle.fileno())
    temporary.replace(path)


def read_job(directory: Path) -> dict | None:
    path = directory / "job.json"
    if not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("status") not in ACTIVE_STATUSES | {"succeeded", "failed", "rolled_back"}:
        raise ValueError("Invalid updater job state.")
    return data


def updater_available(directory: Path) -> bool:
    heartbeat = directory / "heartbeat.json"
    if not heartbeat.exists():
        return False
    data = json.loads(heartbeat.read_text(encoding="utf-8"))
    age = time.time() - float(data["timestamp"])
    return 0 <= age < 30
