"""Install the updater on a systemd Linux Docker host (inside the LXC)."""

import argparse
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project_directory")
    parser.add_argument("--compose-file", action="append", help="Repeat for existing production overrides, in order.")
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error("Run as root inside the LXC.")
    project = Path(args.project_directory).resolve()
    files = [Path(p).resolve() for p in args.compose_file or [project / "docker-compose.yml"]]
    if not (project / ".env").is_file() or not all(path.is_file() for path in files):
        parser.error("The production .env and all Compose files must exist.")
    result = subprocess.run(["docker", "inspect", "ctrlbridge"], capture_output=True, text=True, check=True)
    container = json.loads(result.stdout)[0]
    labels = container["Config"].get("Labels") or {}
    project_name = labels.get("com.docker.compose.project")
    if not project_name:
        parser.error("The running container must be managed by Docker Compose.")
    env = dict(value.split("=", 1) for value in container["Config"].get("Env", []) if "=" in value)
    if env.get("AUTH_DB_PATH", "/data/ctrlbridge.db") != "/data/ctrlbridge.db":
        parser.error("The updater requires AUTH_DB_PATH=/data/ctrlbridge.db.")
    if not any(m["Destination"] == "/data" and m["Type"] == "volume" for m in container["Mounts"]):
        parser.error("The updater requires a named /data volume.")
    install = Path("/opt/ctrlbridge-updater")
    config_dir = Path("/etc/ctrlbridge-updater")
    data = Path("/var/lib/ctrlbridge-updater")
    for directory in (install, config_dir, data, data / "jobs", data / "backups"):
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    source = Path(__file__).resolve().parent.parent
    shutil.copy2(source / "backend" / "updates.py", install / "updates.py")
    shutil.copy2(source / "scripts" / "update_service.py", install / "update_service.py")
    overlay = config_dir / "updates.yml"
    overlay.write_text(
        f"services:\n  ctrlbridge:\n    volumes:\n      - {data / 'jobs'}:/updates\n", encoding="utf-8")
    image_override = config_dir / "image.yml"
    if not image_override.exists():
        image_override.write_text(f"services:\n  ctrlbridge:\n    image: {container['Image']}\n", encoding="utf-8")
    config = {"project_directory": str(project), "updates_directory": str(data / "jobs"),
              "backup_directory": str(data / "backups"), "project_name": project_name,
              "compose_files": [str(p) for p in files] + [str(overlay)],
              "image_override": str(image_override)}
    (config_dir / "config.json").write_text(json.dumps(config, indent=2), encoding="utf-8")
    unit = Path("/etc/systemd/system/ctrlbridge-updater.service")
    unit.write_text(
        "[Unit]\nDescription=CtrlBridge approved release updater\n"
        "After=docker.service network-online.target\nWants=network-online.target\nRequires=docker.service\n\n"
        "[Service]\nType=simple\nUser=root\nUMask=0077\n"
        "ExecStart=/usr/bin/python3 /opt/ctrlbridge-updater/update_service.py /etc/ctrlbridge-updater/config.json\n"
        "Restart=on-failure\nRestartSec=10\n\n[Install]\nWantedBy=multi-user.target\n", encoding="utf-8")
    subprocess.run(["systemctl", "daemon-reload"], check=True)
    subprocess.run(["systemctl", "enable", "--now", "ctrlbridge-updater"], check=True)
    command = ["docker", "compose", "--project-name", project_name]
    for path in [*files, overlay]:
        command.extend(["-f", str(path)])
    print("Installed. When no recording is in progress, bootstrap the new app once:")
    print(shlex.join([*command, "up", "--build", "-d", "--no-deps", "ctrlbridge"]))
    print("For future manual starts, also include -f /etc/ctrlbridge-updater/image.yml and use --no-build.")


if __name__ == "__main__":
    main()
