"""Run on the Docker host inside the LXC, never inside CtrlBridge."""

import json
from contextlib import closing
import logging
import re
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import threading
import time

from updates import ACTIVE_STATUSES, atomic_json, read_job, release_metadata, version_tuple


log = logging.getLogger("ctrlbridge-updater")


class Updater:
    def __init__(self, config: dict):
        self.project = Path(config["project_directory"]).resolve()
        self.directory = Path(config["updates_directory"]).resolve()
        self.backups = Path(config["backup_directory"]).resolve()
        self.compose_files = [str(Path(path).resolve()) for path in config["compose_files"]]
        self.override = Path(config["image_override"]).resolve()
        self.container = config.get("container_name", "ctrlbridge")
        self.project_name = config["project_name"]
        self.directory.mkdir(parents=True, exist_ok=True)
        self.backups.mkdir(parents=True, exist_ok=True, mode=0o700)

    def docker(self, *args: str, timeout: int = 180) -> str:
        result = subprocess.run(["docker", *args], cwd=self.project, text=True,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
        if result.returncode:
            raise RuntimeError(f"Docker command failed: {result.stderr.strip()[-2000:]}")
        return result.stdout

    def compose(self, *args: str) -> str:
        files = [*self.compose_files, str(self.override)]
        command = ["compose", "--project-name", self.project_name]
        for path in files:
            command.extend(["-f", path])
        return self.docker(*command, *args, timeout=180)

    def inspect(self) -> dict:
        return json.loads(self.docker("inspect", self.container))[0]

    def set_status(self, job: dict, status: str, message: str) -> None:
        job.update(status=status, message=message, updated_at=time.time())
        atomic_json(self.directory / "job.json", job)
        if status in {"succeeded", "failed", "rolled_back"} and isinstance(job.get("id"), str) and re.fullmatch(r"[0-9a-f]{32}", job["id"]):
            atomic_json(self.directory / (job["id"] + ".json"), job)
        log.info("%s: %s", status, message)

    def write_image(self, image: str) -> None:
        self.override.write_text("services:\n  ctrlbridge:\n    image: " + image + "\n", encoding="utf-8")

    def recording_status(self) -> dict:
        code = ("import json,urllib.request;"
                "print(json.dumps(json.load(urllib.request.urlopen("
                "'http://localhost:8000/api/status',timeout=5))))")
        return json.loads(self.docker("exec", self.container, "python", "-c", code))

    def healthy(self, version: str | None) -> None:
        deadline = time.monotonic() + 90
        last_error = "Container did not become healthy."
        while time.monotonic() < deadline:
            try:
                info = self.inspect()
                if info["State"].get("Health", {}).get("Status") == "healthy":
                    status = self.recording_status()
                    if version is not None:
                        code = ("import json,urllib.request;print(json.load(urllib.request.urlopen("
                                "'http://localhost:8000/api/system/version',timeout=5))['version'])")
                        installed = self.docker("exec", self.container, "python", "-c", code).strip()
                        if installed != version:
                            raise RuntimeError("Installed version does not match the release.")
                    if not isinstance(status.get("recording"), bool):
                        raise RuntimeError("Application status is invalid.")
                    return
            except (RuntimeError, KeyError, ValueError, subprocess.TimeoutExpired) as error:
                last_error = str(error)
            time.sleep(3)
        raise RuntimeError(last_error)

    def deploy(self, job: dict) -> None:
        stopped = False
        old_image = None
        backup = self.backups / job["id"]
        try:
            self.set_status(job, "checking", "Verifying published release metadata.")
            release = release_metadata(job["version"])
            if release is None:
                raise RuntimeError("Release is unavailable.")
            current = self.inspect()
            labels = current["Config"].get("Labels") or {}
            if labels.get("com.docker.compose.project") != self.project_name:
                raise RuntimeError("Configured Compose project does not own the CtrlBridge container.")
            old_image = current["Image"]
            environment = dict(item.split("=", 1) for item in current["Config"].get("Env", []) if "=" in item)
            if environment.get("AUTH_DB_PATH", "/data/ctrlbridge.db") != "/data/ctrlbridge.db":
                raise RuntimeError("The updater requires /data/ctrlbridge.db; refusing deployment.")
            self.set_status(job, "pulling", "Downloading the approved release image.")
            self.docker("pull", release["image"], timeout=600)
            status = self.recording_status()
            if status.get("recording") is not False:
                raise RuntimeError("Deployment is blocked while recording or status is unknown.")
            backup.mkdir(mode=0o700)
            env_file = self.project / ".env"
            shutil.copy2(env_file, backup / ".env")
            for index, path in enumerate(self.compose_files):
                shutil.copy2(path, backup / f"compose-{index}.yml")
            self.set_status(job, "deploying", "Backing up settings and replacing the container.")
            # Set before stop: even a timeout may have stopped the container.
            stopped = True
            self.docker("stop", "--time", "30", self.container)
            self.docker("cp", self.container + ":/data", str(backup / "data"))
            # Materialize WAL contents into a clean database for reliable rollback.
            database = backup / "data" / "ctrlbridge.db"
            if not database.exists():
                raise RuntimeError("Expected /data/ctrlbridge.db was not found; refusing deployment.")
            with closing(sqlite3.connect(str(database))) as source, closing(sqlite3.connect(str(backup / "rollback.db"))) as target:
                source.backup(target)
            self.write_image(release["image"])
            self.compose("up", "-d", "--no-build", "--pull", "never", "--force-recreate", "--no-deps", "ctrlbridge")
            self.set_status(job, "verifying", "Checking application health and installed version.")
            self.healthy(release["version"])
            self.set_status(job, "succeeded", "Update verified. Reload the browser to use the new version.")
        except Exception as error:
            log.exception("Update failed")
            if not stopped or old_image is None:
                self.set_status(job, "failed", str(error))
                return
            self.set_status(job, "rolling_back", "Update failed; restoring the previous image and database.")
            try:
                self.write_image(old_image)
                # Ensure a migrated database is restored before the old app can start.
                self.compose("up", "--no-start", "--no-build", "--pull", "never", "--force-recreate", "--no-deps", "ctrlbridge")
                if (backup / "rollback.db").exists():
                    info = self.inspect()
                    mount = next(item for item in info["Mounts"] if item["Destination"] == "/data" and item["Type"] == "volume")
                    code = ("from pathlib import Path; p=Path('/data/ctrlbridge.db');"
                            "[Path(str(p)+s).unlink(missing_ok=True) for s in ('-wal','-shm')];"
                            "import shutil;shutil.copyfile('/backup/rollback.db',str(p))")
                    self.docker("run", "--rm", "--network", "none", "--entrypoint", "python",
                                "--mount", f"type=volume,source={mount['Name']},target=/data",
                                "--mount", f"type=bind,source={backup},target=/backup,readonly",
                                old_image, "-c", code)
                if (backup / ".env").exists():
                    # Preserve the inode of the existing bind-mounted config.
                    (self.project / ".env").write_bytes((backup / ".env").read_bytes())
                self.compose("start", "ctrlbridge")
                self.healthy(None)
                self.set_status(job, "rolled_back", f"Update failed and the previous version was restored: {error}")
            except Exception as rollback_error:
                log.exception("Rollback failed")
                self.set_status(job, "failed", f"Update and rollback failed. Manual recovery required: {rollback_error}")


def main() -> None:
    import fcntl
    logging.basicConfig(level=logging.INFO)
    config = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    updater = Updater(config)
    with (updater.directory / "worker.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        interrupted = read_job(updater.directory)
        if interrupted and interrupted["status"] in ACTIVE_STATUSES - {"queued"}:
            updater.set_status(interrupted, "failed", "Updater was interrupted. Inspect the container and backup before retrying.")
        stop = threading.Event()

        def heartbeat():
            while not stop.is_set():
                atomic_json(updater.directory / "heartbeat.json", {"timestamp": time.time()})
                stop.wait(5)

        thread = threading.Thread(target=heartbeat, daemon=True)
        thread.start()
        try:
            while True:
                job = read_job(updater.directory)
                if job and job["status"] == "queued":
                    version_tuple(job["version"])
                    if not isinstance(job["id"], str) or len(job["id"]) != 32 or any(c not in "0123456789abcdef" for c in job["id"]):
                        updater.set_status(job, "failed", "Invalid job ID.")
                    else:
                        updater.deploy(job)
                time.sleep(3)
        finally:
            stop.set()
            thread.join()


if __name__ == "__main__":
    main()
