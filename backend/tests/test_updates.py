import json
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

from backend import main, updates

with patch.dict("sys.modules", {"updates": updates}):
    from scripts import update_service

Updater = update_service.Updater


RELEASE = {"version": "2999.01.01", "image": updates.IMAGE + "@sha256:" + "a" * 64,
           "release_url": "https://github.com/foxhoundv/ctrlbridge/releases/tag/v2999.01.01",
           "release_notes": "Release notes"}


class ReleaseTests(unittest.TestCase):
    def test_manifest_is_pinned_to_the_repository_and_version(self):
        release = {"tag_name": "v2999.01.01", "assets": [{
            "name": "ctrlbridge-image.json",
            "browser_download_url": "https://github.com/foxhoundv/ctrlbridge/releases/download/v2999.01.01/ctrlbridge-image.json",
        }]}
        with patch.object(updates, "fetch_json", side_effect=[
            release, {"version": "2999.01.01", "image": RELEASE["image"]},
        ]):
            self.assertEqual(updates.release_metadata("2999.01.01")["image"], RELEASE["image"])
        with patch.object(updates, "fetch_json", side_effect=[
            release, {"version": "2999.01.01", "image": "ghcr.io/other/image:latest"},
        ]):
            with self.assertRaises(ValueError):
                updates.release_metadata("2999.01.01")

    def test_arbitrary_manifest_url_and_prerelease_are_rejected(self):
        release = {"tag_name": "v2999.01.01", "assets": [{
            "name": "ctrlbridge-image.json", "browser_download_url": "http://localhost/secrets",
        }]}
        with patch.object(updates, "fetch_json", return_value=release) as fetch:
            with self.assertRaises(ValueError):
                updates.release_metadata("2999.01.01")
            self.assertEqual(fetch.call_count, 1)
        for version in ("main", "2999.01.01-rc1", "../2999.01.01", "2027.01.01a"):
            with self.assertRaises(ValueError):
                updates.version_tuple(version)

    def test_date_versions_order_with_same_day_letters(self):
        order = ["2.4.10", "2027.01.01", "2027.01.01b", "2027.01.01c", "2027.01.02"]
        self.assertEqual(sorted(order, key=updates.version_tuple), order)


class UpdateApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_administrator_confirmation_and_recording_guards(self):
        for payload, recording, expected in (
            ({"version": "2999.01.01"}, False, 400),
            ({"version": "2999.01.01", "confirmed": True}, True, 409),
        ):
            with patch.object(main, "_require_admin_user", return_value={"id": 1, "username": "admin"}), \
                 patch.object(main, "read_job", return_value=None), \
                 patch.object(main.app_state, "recording", recording), \
                 patch.object(main, "_approved_release", new_callable=AsyncMock) as release:
                with self.assertRaises(HTTPException) as error:
                    await main.perform_update(payload, None)
                self.assertEqual(error.exception.status_code, expected)
                release.assert_not_awaited()
        with patch.object(main, "_require_admin_user", side_effect=HTTPException(403, "Admin required")):
            with self.assertRaises(HTTPException) as error:
                await main.perform_update({"version": "2999.01.01", "confirmed": True}, None)
            self.assertEqual(error.exception.status_code, 403)

    async def test_approved_job_is_persistent_and_locks_recording(self):
        with tempfile.TemporaryDirectory() as directory, \
             patch.object(main, "UPDATES_DIR", Path(directory)), \
             patch.object(main, "_require_admin_user", return_value={"id": 1, "username": "admin"}), \
             patch.object(main, "updater_available", return_value=True), \
             patch.object(main, "_approved_release", new=AsyncMock(return_value=RELEASE)), \
             patch.object(main.app_state.auth, "log_audit"):
            result = await main.perform_update({"version": "2999.01.01", "confirmed": True,
                                                "downloadUrl": "http://untrusted.invalid"}, None)
            self.assertEqual(result["job"]["status"], "queued")
            self.assertNotIn("downloadUrl", result["job"])
            self.assertEqual(updates.read_job(Path(directory))["id"], result["job"]["id"])
            self.assertEqual((await main.start_recording([1]))["status"], "error")
            with self.assertRaises(HTTPException) as error:
                await main.perform_update({"version": "2999.01.01", "confirmed": True}, None)
            self.assertEqual(error.exception.status_code, 409)

    async def test_rejected_release_releases_request_lock(self):
        with patch.object(main, "_require_admin_user", return_value={"id": 1, "username": "admin"}), \
             patch.object(main, "read_job", return_value=None), \
             patch.object(main, "updater_available", return_value=True), \
             patch.object(main, "_approved_release", side_effect=HTTPException(502, "Invalid manifest")):
            with self.assertRaises(HTTPException):
                await main.perform_update({"version": "2999.01.01", "confirmed": True}, None)
            self.assertFalse(main.app_state.update_request_in_progress)


class FakeUpdater(Updater):
    def __init__(self, config, recording=False, fail_health=False, fail_pull=False):
        super().__init__(config)
        self.calls = []
        self.recording = recording
        self.fail_health = fail_health
        self.fail_pull = fail_pull

    def docker(self, *args, timeout=180):
        self.calls.append(args)
        if args[0] == "pull" and self.fail_pull:
            raise RuntimeError("Pull failed")
        if args[0] == "cp":
            destination = Path(args[-1])
            destination.mkdir()
            with closing(sqlite3.connect(destination / "ctrlbridge.db")) as db, db:
                db.execute("CREATE TABLE settings(value TEXT)")
                db.execute("INSERT INTO settings VALUES ('original')")
        return ""

    def inspect(self):
        return {"Image": "sha256:" + "b" * 64, "Config": {"Labels": {"com.docker.compose.project": "wing"}},
                "Mounts": [{"Destination": "/data", "Type": "volume", "Name": "wing_data"}]}

    def recording_status(self):
        return {"recording": self.recording}

    def compose(self, *args):
        self.calls.append(("compose", *args))
        if args[0] == "up" and "--no-start" not in args:
            (self.project / ".env").write_text("new configuration")
        return ""

    def healthy(self, version):
        self.calls.append(("healthy", version))
        if version is not None and self.fail_health:
            raise RuntimeError("New version unhealthy")


class WorkerTests(unittest.TestCase):
    def run_worker(self, **options):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        (root / ".env").write_text("original configuration")
        (root / "compose.yml").write_text("services: {}")
        config = {"project_directory": str(root), "updates_directory": str(root / "jobs"),
                  "backup_directory": str(root / "backups"), "compose_files": [str(root / "compose.yml")],
                  "image_override": str(root / "image.yml"), "project_name": "wing"}
        worker = FakeUpdater(config, **options)
        with patch.object(update_service, "release_metadata", return_value=RELEASE):
            worker.deploy({"id": "a" * 32, "version": "2999.01.01", "status": "queued"})
        return worker, updates.read_job(root / "jobs")

    def test_success_is_reported_only_after_version_health_check(self):
        worker, job = self.run_worker()
        self.assertEqual(job["status"], "succeeded")
        self.assertIn(("healthy", "2999.01.01"), worker.calls)
        self.assertTrue((worker.backups / job["id"] / "rollback.db").exists())
        self.assertIn(RELEASE["image"], worker.override.read_text())
        self.assertFalse(any("down" in call for call in worker.calls))

    def test_pull_failure_and_active_recording_never_stop_container(self):
        for options in ({"fail_pull": True}, {"recording": True}):
            with self.subTest(options=options):
                worker, job = self.run_worker(**options)
                self.assertEqual(job["status"], "failed")
                self.assertFalse(any(call[0] == "stop" for call in worker.calls))

    def test_bad_health_restores_previous_image_database_and_config(self):
        worker, job = self.run_worker(fail_health=True)
        self.assertEqual(job["status"], "rolled_back")
        self.assertIn("sha256:" + "b" * 64, worker.override.read_text())
        self.assertEqual((worker.project / ".env").read_text(), "original configuration")
        restore = next(call for call in worker.calls if call[0] == "run")
        self.assertIn("--network", restore)
        self.assertIn(("healthy", None), worker.calls)
        self.assertLess(worker.calls.index(restore), worker.calls.index(("compose", "start", "ctrlbridge")))

    def test_real_health_check_rejects_wrong_installed_version(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        worker = Updater({"project_directory": str(root), "updates_directory": str(root / "jobs"),
                          "backup_directory": str(root / "backups"), "compose_files": [],
                          "image_override": str(root / "image.yml"), "project_name": "wing"})
        with patch.object(worker, "inspect", return_value={"State": {"Health": {"Status": "healthy"}}}), \
             patch.object(worker, "recording_status", return_value={"recording": False}), \
             patch.object(worker, "docker", return_value="2.4.9"), \
             patch.object(update_service.time, "monotonic", side_effect=[0, 1, 100]), \
             patch.object(update_service.time, "sleep"):
            with self.assertRaisesRegex(RuntimeError, "does not match"):
                worker.healthy("2999.01.01")


if __name__ == "__main__":
    unittest.main()
