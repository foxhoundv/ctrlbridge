# Proxmox LXC USB Audio Setup

This guide covers a Linux Docker installation running inside a Proxmox VE
LXC. CtrlBridge uses the network connection for mixer control; USB audio
passthrough is needed for recording, not for OSC control.

For optional administrator-approved app updates, also install the
[container update service](UPDATE-INSTALLATION.md) inside the LXC.

The steps below use an unprivileged LXC with cgroup v2 and the project's
default Docker Compose configuration. They expose the host's ALSA sound
devices to the LXC, not the raw USB device. The Proxmox host must recognize
the Wing as a USB audio interface first. USB audio passthrough has not yet been
verified end-to-end on every Proxmox configuration.

> **Security:** This example grants the LXC access to all ALSA devices and
> makes the host's sound devices readable and writable by all local users.
> The project's Compose file also runs CtrlBridge as a privileged Docker
> container and mounts the Docker socket. Use this configuration only on a
> trusted host and LXC; consider a more restricted, site-specific device and
> permission configuration on shared systems.

## 1. Check the Proxmox host

Connect the Wing to the Proxmox host by USB and turn it on. In the Proxmox
web interface, select the **node** and open its **Shell**. The following
commands are run on the Proxmox host as root, not in the LXC:

```bash
pct list
cat /proc/asound/cards
ls -l /dev/snd
```

Find the ID of the LXC running Docker in `pct list`. Confirm that
`/proc/asound/cards` lists the Wing and that `/dev/snd` contains sound
devices. If not, check the USB connection, Wing power and the host's USB
audio driver before continuing. Installations with multiple sound cards may
assign the Wing a card number other than 0.

## 2. Allow access to sound devices

For this simple unprivileged-LXC setup, create a host udev rule. First check
whether the file already exists; do not overwrite an existing rule:

```bash
ls -l /etc/udev/rules.d/99-wing-audio.rules
nano /etc/udev/rules.d/99-wing-audio.rules
```

If the file does not exist, add this line and save it:

```text
SUBSYSTEM=="sound", MODE="0666"
```

This applies to **all** host sound devices, not just the Wing. If the file
already exists, inspect its contents and resolve any conflicting rules rather
than replacing it blindly. Reload the rules and apply them to existing sound
devices:

```bash
udevadm control --reload
udevadm trigger --subsystem-match=sound
udevadm settle
ls -l /dev/snd
```

The relevant device nodes should show read and write permissions for everyone
(`crw-rw-rw-`). If they do not, check for conflicting udev rules before
proceeding.

## 3. Pass ALSA devices to the LXC

On the Proxmox host, open the configuration for the LXC identified in step
1. Replace `<ID>` with its numeric ID; do not type the angle brackets:

```bash
nano /etc/pve/lxc/<ID>.conf
```

Add these lines to the main configuration, before any snapshot sections:

```text
lxc.cgroup2.devices.allow: c 116:* rwm
lxc.mount.entry: /dev/snd dev/snd none bind,optional,create=dir
```

These allow ALSA character devices (major 116) and bind the host's `/dev/snd`
directory into the LXC. Preserve existing settings and review any existing
device rules or mounts for conflicts. The `optional` mount allows the LXC to
start if `/dev/snd` is missing, but it does not automatically add the mount
later: if the directory was absent at LXC start, connect the Wing and restart
the LXC.

Restarting the LXC interrupts CtrlBridge and any other services running in
it. When it is safe to do so, restart it from the Proxmox host:

```bash
pct reboot <ID>
```

## 4. Verify from the LXC and Docker

Open a shell **inside the LXC** and check:

```bash
ls -l /dev/snd
docker exec ctrlbridge ls -l /dev/snd
docker exec ctrlbridge python -c "import sounddevice as sd; print(sd.query_devices())"
docker logs ctrlbridge
```

Look for the Wing in the audio device list with input channels, and for
`[entrypoint] /dev/snd detected` in the logs. Select the Wing in the setup
wizard if needed, then make a short test recording to confirm audio capture.
Seeing device nodes alone does not confirm that recording works.

The default Compose service uses `privileged: true` and detects `/dev/snd`
when the application container starts; this guide assumes that configuration
has not been changed. If USB audio is connected after startup, check that
`/dev/snd` exists both on the host and in the LXC, then restart the Docker
container:

```bash
docker restart ctrlbridge
```

If `/dev/snd` was absent on the host when the LXC started, restart the LXC
first as described above. After a disconnect or power cycle, repeat the
checks; a restart may be needed. A Docker restart keeps the existing
container, but rebuilding or recreating it can discard changes made only
inside that container.

## Troubleshooting

- **Wing absent on the host:** Check the USB cable and power, and confirm the
  host recognizes the interface in `/proc/asound/cards`.
- **Host sees the Wing, but the LXC has no `/dev/snd`:** Check the LXC mount
  configuration and restart the LXC with the Wing connected.
- **Permission denied:** Verify the host device permissions, the cgroup rule
  and any conflicting udev rules. Additional LXC or host security policies
  may require administrator investigation.
- **LXC sees the devices, but Docker does not:** Check that the intended
  Compose service is running with the default privileged configuration, then
  restart it and inspect the logs.
- **Wing appears but recording fails:** Check the selected input device,
  channel count and sample rate in CtrlBridge, and inspect its logs.

To undo this setup, remove the two LXC configuration lines you added and
restart the LXC. If you created the udev rule solely for this setup, remove
that rule, reload udev and retrigger the sound devices; verify permissions
afterward. Preserve any pre-existing rules or configuration.
