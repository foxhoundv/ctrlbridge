# Administrator-approved container updates

CtrlBridge checks stable GitHub releases and installs a pinned Docker image
only after administrator confirmation. It does not download source archives
into the running app, run `git pull`, or overwrite your Compose files.

## One-time installation inside a Proxmox LXC

Run these steps **inside the LXC running Docker**, not on the Proxmox node.
The LXC must have systemd, Python 3, Docker Engine and the Docker Compose plugin.
Complete [USB audio passthrough](PROXMOX-INSTALLATION.md) separately.

1. Back up your existing deployment and review any local source or Compose
   changes. Obtain this version of the repository without overwriting those
   changes. Stop recording before bootstrapping the new application.
2. From the checkout, install the separate updater as root:

   ```bash
   python3 scripts/install_updater.py "$(pwd)"
   ```

   If you use production Compose overrides, specify **every** file in the
   same order as your existing deployment:

   ```bash
   python3 scripts/install_updater.py "$(pwd)" \
     --compose-file "$(pwd)/docker-compose.yml" \
     --compose-file "$(pwd)/docker-compose.production.yml"
   ```

   Do not use the development source-bind-mount override: it would override
   code in the downloaded image. The installer expects the existing
   `ctrlbridge` container to be Compose-managed, with a named `/data` volume
   and `AUTH_DB_PATH=/data/ctrlbridge.db`.
3. Run the bootstrap command printed by the installer. This is a one-time
   build/recreation to add the new web-app update API and `/updates` mount.
   It causes a brief outage and discards edits made only inside the old
   container. Named volumes are preserved; do **not** use `down -v`.
4. Check the worker:

   ```bash
   systemctl status ctrlbridge-updater
   journalctl -u ctrlbridge-updater -n 50 --no-pager
   ```

The installer creates host-only configuration under
`/etc/ctrlbridge-updater`, worker code under `/opt/ctrlbridge-updater`, and
job state/backups under `/var/lib/ctrlbridge-updater`. None of these local
configuration or backup files should be committed or uploaded.

The service runs as root **inside the LXC** and controls its Docker daemon.
Restrict access to the LXC, the configuration and job directories. The app
already has privileged Docker access; this feature is for trusted deployments,
not isolation from a compromised application.

## Using the web app

Sign in as an administrator. Check for updates from the setup wizard, or use
the update notification. Review the release notes and select **Update Now**.
Confirm the service interruption.

The server rejects missing confirmation, non-administrators, arbitrary URLs,
older versions, concurrent update requests and updates during recording/setup.
Recording cannot start while a queued update or deployment is active.

The worker:

1. Independently verifies the selected GitHub release and its image manifest.
2. Pulls the published image by SHA-256 digest.
3. Rechecks recording status, gracefully stops the app and backs up `.env`,
   Compose configuration and the SQLite database.
4. Recreates only CtrlBridge using the existing Compose project, mounts,
   volumes, networking and resource settings. It never replaces host Compose
   files or removes named volumes.
5. Verifies Docker health and the installed app version before reporting
   success. If deployment/startup fails, it attempts to restore the previous
   image, `.env` and database, then verifies the restored app's health.

The browser polls persistent job status and resumes monitoring after reload.
It may show a reconnecting message during recreation. A timeout is not reported
as success. Reload after the update is verified to obtain the new frontend.

## Publishing updates

Publish a **stable GitHub Release** with a tag such as `v2.5.0`. The
`release-image.yml` workflow tests the code, builds Linux AMD64/ARM64 images,
pushes to `ghcr.io/foxhoundv/ctrlbridge` and attaches
`ctrlbridge-image.json` containing the version and image digest.

Ensure the GHCR package is public for unauthenticated installations. The
workflow needs permission to write packages and release assets. Until the
workflow finishes and attaches the manifest, the app reports that the release
is not installable. Tags without releases, drafts and prereleases are not
installation sources.

## Recovery and maintenance

- Backups contain sensitive configuration and user data. Keep them private
  and monitor disk usage; this initial implementation does not auto-prune them.
- After installing a release, future manual Compose commands must include
  your original files, `/etc/ctrlbridge-updater/updates.yml` and
  `/etc/ctrlbridge-updater/image.yml`, in that order. Use `--no-build` to avoid
  rebuilding over the installed release. The worker remembers the project name.
- If a release requires Compose changes or changes the persistent storage
  layout, install those changes manually before offering it as an in-app
  update. This worker deliberately preserves existing host configuration.
- Rollback restores the application database and `.env`, not recordings,
  snapshots or every file a future release might modify. Releases must keep
  those other formats backward compatible. Test migrations and rollback
  before publishing.
- If the updater is interrupted mid-deployment, it marks the job failed on
  restart rather than guessing that recovery succeeded. Inspect the container,
  backup and journal before retrying. If automatic rollback fails, the UI
  explicitly requests manual recovery.
- The root updater itself is not self-updated by an app image. To update it,
  stop `ctrlbridge-updater` when no job is active, obtain the reviewed worker
  code and rerun the installer with the same production Compose file list.
