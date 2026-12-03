# Run the Verve binary

Every [GitHub release](https://github.com/gauthier-se/verve/releases) contains a standalone binary with the web app embedded, for Linux (amd64, arm64), macOS (amd64, arm64) and Windows (amd64). It needs no runtime and no separate database. This guide installs it as a systemd service on Linux.

## Install the binary

Download the archive of your architecture (`amd64` or `arm64`), check it against the release checksums and install the binary:

```sh
version=0.1.0
arch=amd64
curl -fsSLO "https://github.com/gauthier-se/verve/releases/download/v$version/verve_${version}_linux_$arch.tar.gz"
curl -fsSLO "https://github.com/gauthier-se/verve/releases/download/v$version/checksums.txt"
sha256sum --check --ignore-missing checksums.txt
tar -xzf "verve_${version}_linux_$arch.tar.gz" verve
sudo install -m 0755 verve /usr/local/bin/verve
```

`checksums.txt` is signed with cosign: see [Contributing](../../CONTRIBUTING.md#releases) to verify it.

## Create a dedicated user

Verve needs no privileges. Run it as its own system user, without a home directory or a login shell:

```sh
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin verve
```

## Write the environment file

Create `/etc/verve/verve.env`. The [configuration reference](../features/platform-configuration-and-deployment.md#functional-requirements) (FR-3) lists every variable.

```sh
VERVE_PUBLIC_URL=https://verve.example.com
VERVE_LISTEN_ADDR=127.0.0.1:8080
VERVE_TRUSTED_PROXIES=127.0.0.1
```

These values fit a reverse proxy on the same machine: Verve listens on the loopback interface only and trusts forwarded headers from it. See the [reverse proxy guide](reverse-proxy.md). Without a proxy, set `VERVE_PUBLIC_URL` to the URL users reach Verve at, such as `http://192.168.1.10:8080`, and remove the last two lines: Verve then listens on `:8080`.

Only root needs to read this file, because systemd reads it before dropping privileges:

```sh
sudo chmod 0600 /etc/verve/verve.env
```

## Install the systemd unit

Create `/etc/systemd/system/verve.service`:

```ini
[Unit]
Description=Verve health dashboard
Documentation=https://github.com/gauthier-se/verve/blob/main/docs/deployment/binary.md
Wants=network-online.target
After=network-online.target

[Service]
ExecStart=/usr/local/bin/verve serve
User=verve
Group=verve
# Creates /var/lib/verve, owned by the user above.
StateDirectory=verve
StateDirectoryMode=0750
Environment=VERVE_DATA_DIR=/var/lib/verve
EnvironmentFile=/etc/verve/verve.env
Restart=on-failure
RestartSec=5
# verve serve waits up to 30 seconds for in-flight requests when it stops.
TimeoutStopSec=40
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict

[Install]
WantedBy=multi-user.target
```

`VERVE_DATA_DIR` must match `StateDirectory`: its default, `/data`, is meant for the Docker image. Keep this directory on a local disk, because the database uses SQLite in WAL mode, which does not work on network file systems.

Start the service and check it:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now verve
systemctl status verve
curl -f http://127.0.0.1:8080/healthz
journalctl -u verve -f
```

The logs in the journal show the startup warnings and one line per request.

## Upgrades

Schema migrations run automatically at startup, after a backup of the database, and downgrades are not supported. See [Backups](../features/backups.md).

`verve backup` writes a consistent backup of the database and the secret key to the `backups` directory of the data directory while the server runs, and prints its path. Run it as the user of the service, so that it can read the data directory. A backup holds the secret key, which decrypts the secrets stored in the database: keep it as safe as the data directory. With the key in `VERVE_SECRET_KEY`, the backup holds only the database, and you keep the key yourself.

Download and extract the new version as in [Install the binary](#install-the-binary), then replace the running one:

```sh
sudo systemctl stop verve
sudo install -m 0755 verve /usr/local/bin/verve
sudo systemctl start verve
```

`verve restore` restores a backup. It needs the service stopped, and first keeps the current database as a `pre-restore` backup. A backup from an older version is migrated, and one from a newer version is refused. To roll back an upgrade, install the previous binary, here `verve-previous`, then restore the `pre-migration` backup that the new version took before migrating, named after the new version. Run the restore as the user of the service, with the settings of `/etc/verve/verve.env` that matter to it, such as `VERVE_SECRET_KEY`:

```sh
sudo systemctl stop verve
sudo install -m 0755 verve-previous /usr/local/bin/verve
sudo -u verve VERVE_DATA_DIR=/var/lib/verve verve restore /var/lib/verve/backups/verve-0.5.0-20261110T140305Z-pre-migration.tar.zst
sudo systemctl start verve
```

## Off-site copies

Backups stay in `/var/lib/verve/backups`, on the same disk as the database: a failed disk or a lost machine takes both. Copying them elsewhere is up to you. A systemd timer can copy the archives to another machine every day, after the scheduled backup of 03:00. It runs as root here, which needs an SSH key for that machine.

Create `/etc/systemd/system/verve-offsite.service`:

```ini
[Unit]
Description=Copy the Verve backups to another machine

[Service]
Type=oneshot
ExecStart=/usr/bin/rsync -a /var/lib/verve/backups/ backup-host:/srv/verve-backups/
```

And `/etc/systemd/system/verve-offsite.timer`:

```ini
[Unit]
Description=Copy the Verve backups to another machine every day

[Timer]
OnCalendar=*-*-* 04:30:00
Persistent=true

[Install]
WantedBy=timers.target
```

Then enable the timer:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now verve-offsite.timer
```

Without `--delete`, `rsync` keeps every archive on the other machine, which then needs its own cleanup. An archive holds the secret key, unless the key is in `VERVE_SECRET_KEY`: keep the copies on a machine you trust as much as the server, or use a tool that encrypts what it stores, such as restic or Borg.
