---
title: "Linux Prerequisites and Service Setup"
description: "Complete the shared prerequisites, disk preparation, binary installation, and systemd service setup for RustFS Linux deployments."
---

This page contains the prerequisites and service setup steps shared by all three Linux deployment modes — [SNSD](./single-node-single-disk.md), [SNMD](./single-node-multiple-disk.md), and [MNMD](./multiple-node-multiple-disk.md). Complete these steps first, then return to your mode page to configure the environment file and start the service.

## Operating system version

We recommend Linux kernel 4.x or later; kernels 5.x and 6.x deliver higher I/O throughput and better network performance. Ubuntu 22.04 and RHEL 8.x are both suitable for running RustFS.

## Firewall

Keep the host firewall enabled. With `RUSTFS_ADMIN_LEGACY_ON_S3=false`, the S3 listener uses port `9000` by default. Expose it only where S3 clients and cluster nodes need access. The management listener uses port `9001` for the Admin API and Console. Disabling the Console leaves the management listener running.

Use a loopback management address for a local client or reverse proxy. For direct remote management, bind to a private address and allow only the trusted management subnet. Keep port `9001` closed in the `public` zone.

If you use firewalld, check which zones are active. The example assumes the relevant interfaces belong to the `internal` zone and uses an example management subnet. Use your actual zone and subnet. Omit the management rule when the listener is bound to loopback.

```bash
sudo firewall-cmd --get-active-zones
```

```bash
sudo firewall-cmd --zone=internal --add-port=9000/tcp --permanent
sudo firewall-cmd --zone=internal --add-rich-rule='rule family="ipv4" source address="192.0.2.0/24" port port="9001" protocol="tcp" accept' --permanent
sudo firewall-cmd --reload
```

Every RustFS node in a deployment **must** use the same S3 listening port. See the [firewalld command reference](https://firewalld.org/documentation/man-pages/firewall-cmd.html).

## Memory requirements

RustFS requires at least 2 GB of memory for a test environment; production environments require a minimum of 128 GB of memory.

## Time synchronization

All nodes in a RustFS distributed deployment **must** maintain synchronized clocks. RustFS relies on timestamps for request signing, object versioning, distributed locking, and replication. Significant clock drift between nodes can cause:

- **Request signing failures** — S3 signature verification depends on accurate timestamps.
- **Replication and consistency issues** — Clock skew can lead to stale or conflicting object versions.
- **Lock contention problems** — Distributed locks use timestamps for lease expiration.
- **Service startup failures** — RustFS refuses to start if clock skew between nodes exceeds safe thresholds.

:::warning[Maximum clock drift]

Clock drift between any two nodes should not exceed **15 minutes**. For production environments, we recommend keeping drift under **1 second**.

:::

### Recommended NTP tools

Use any of the following time synchronization services on **every** node. Choose one and configure it consistently across the deployment.

#### chrony (Recommended)

`chrony` is the preferred NTP implementation for modern Linux distributions. It synchronizes faster and handles intermittent network connectivity better than legacy `ntpd`.

Install chrony:

```bash
# RHEL / CentOS / Rocky Linux
sudo dnf install chrony -y

# Ubuntu / Debian
sudo apt install chrony -y
```

Edit the configuration file `/etc/chrony.conf` (RHEL) or `/etc/chrony/chrony.conf` (Debian/Ubuntu) to point to your preferred NTP servers:

```ini
server time1.google.com iburst
server time2.google.com iburst
server time3.google.com iburst
server time4.google.com iburst
```

:::tip[Internal NTP servers]

Replace the server addresses with your organization's internal NTP servers if available. Using `iburst` speeds up initial synchronization.

:::

Enable and start the service:

```bash
sudo systemctl enable chronyd
sudo systemctl start chronyd
```

#### systemd-timesyncd

`systemd-timesyncd` is a lightweight SNTP client built into systemd-based distributions. It is suitable for environments where a full NTP daemon is not required.

Edit `/etc/systemd/timesyncd.conf` to configure NTP servers:

```ini
[Time]
NTP=time1.google.com time2.google.com time3.google.com time4.google.com
FallbackNTP=0.pool.ntp.org 1.pool.ntp.org
```

Enable and start the service:

```bash
sudo timedatectl set-ntp true
sudo systemctl enable systemd-timesyncd
sudo systemctl start systemd-timesyncd
```

#### ntpd (Legacy)

The classic `ntpd` from the NTP reference implementation is still widely available. Use `chrony` instead unless your environment specifically requires `ntpd`.

```bash
# RHEL / CentOS / Rocky Linux
sudo dnf install ntp -y

# Ubuntu / Debian
sudo apt install ntp -y
```

Edit `/etc/ntp.conf` to configure your NTP servers, then enable and start the service:

```bash
sudo systemctl enable ntpd
sudo systemctl start ntpd
```

### Verify time synchronization

After configuring your NTP service, verify synchronization on each node.

Check the system clock status:

```bash
timedatectl status
```

The output should show `System clock synchronized: yes` and `NTP service: active`.

For `chrony`, use the following command to check detailed synchronization status:

```bash
chronyc tracking
```

Key fields to verify:

- **Leap status** — Should be `Normal` (not `Not synchronised`).
- **System time** — The offset from the reference server. Should be close to `0.000000000 seconds`.
- **Root delay** — Round-trip time to the reference server.

To list the current NTP sources and their status:

```bash
chronyc sources -v
```

Columns to watch:

- **`*`** — The currently selected synchronization source.
- **`+`** — Other acceptable sources.
- **`-`** — Sources rejected by the selection algorithm.
- **`?`** — Sources whose connectivity is in question.

For `ntpd`, use:

```bash
ntpq -p
```

### Verify clocks across nodes

After all nodes are synchronized, verify that clocks are consistent across the cluster. On each node, compare timestamps:

```bash
# Run on each node and compare the output
date -u '+%Y-%m-%d %H:%M:%S'
```

For a more precise comparison across nodes over SSH (with key-based authentication configured), run:

```bash
for host in node1 node2 node3 node4; do
  echo -n "$host: "
  ssh "$host" date -u '+%Y-%m-%d %H:%M:%S.%N'
done
```

The difference between any two nodes should be negligible (under 1 millisecond in a well-configured environment).

## Capacity planning

When planning object storage capacity, we recommend considering:

- **Initial data volume:** How much data do you plan to migrate or store initially (for example, 500 TB)?
- **Data growth rate:** What is your expected daily, weekly, or monthly growth?
- **Planning horizon:** How long should this hardware serve the workload? We recommend planning for 3 years.
- **Hardware refresh cycle:** How does this deployment align with your organization's hardware refresh schedule?

Review [EC Configuration](../requirement/ec-configuration.md) to calculate usable capacity, understand the automatic parity defaults, and validate any explicit parity or erasure-set width before deployment.

## Drive planning

**Do not use NFS** as the underlying storage for RustFS: under heavy I/O, NFS can cause phantom writes and locking problems. We strongly recommend **JBOD (Just a Bunch of Disks)** mode: expose physical disks directly and independently to the operating system, and let the RustFS software layer handle data redundancy and protection.

This approach has several advantages:

- **Per-drive access:** RustFS reads and writes multiple drives in an erasure set. A hardware RAID volume hides those drives, so RustFS cannot heal a single failed drive.
- **Healing:** RustFS reconstructs missing shards onto a replacement drive. A hardware RAID rebuild is a different operation and is not required.
- **Operations:** RustFS manages the drives directly, using the mount paths in `RUSTFS_VOLUMES`.

We recommend NVMe SSDs when your workload requires lower latency than spinning hard drives can provide.

## File system selection

We strongly recommend formatting all data disks with XFS. RustFS is developed and tested on XFS. Avoid other file systems such as ext4, Btrfs, or ZFS, which can cause performance degradation or unexpected behavior.

XFS suits RustFS's workload for three reasons:

- **Concurrent I/O:** XFS journaling and its B+ tree indexes handle large numbers of parallel reads and writes. That matches how RustFS shards a large object and reads or writes several drives in an erasure set at once.
- **Many files and very large files:** XFS is a 64-bit file system supporting extremely large files (up to 8 EB). Its metadata management stays efficient even with millions of files in a single directory — important because RustFS stores each object (or object version) as an independent file.
- **Space reservation:** XFS provides an efficient `fallocate` API. RustFS uses it to reserve contiguous disk space before writing objects, avoiding the overhead of dynamic expansion and metadata updates during writes and minimizing fragmentation.

To make disks easier to identify and mount, we recommend assigning a file system label (`-L`) when you format each disk.

First, check the disk layout:

```bash
sudo lsblk

NAME        MAJ:MIN RM   SIZE RO TYPE MOUNTPOINT
sda           8:0    0 465.7G  0 disk
├─sda1        8:1    0   512M  0 part /boot/efi
└─sda2        8:2    0 465.2G  0 part /
nvme0n1           8:16   0   3.7T  0 disk  <-- if this is our format new disk
nvme1n1           8:32   0   3.7T  0 disk  <-- if this is our format new disk
nvme2n1          8:48   0   3.7T   0  disk
```

Format each data disk:

```bash
sudo mkfs.xfs  -i size=512 -n ftype=1 -L RUSTFS0 /dev/sdb
```

Formatting options:

- `-L <label>`: Set a label for the file system for easier identification and mounting.
- `-i size=512`: We recommend an inode size of 512 bytes, which helps workloads that store many small objects.
- `-n ftype=1`: Enable ftype so the file system records file types in directory entries, improving operations such as readdir and unlink.

Mount the formatted disk:

```bash
# write new line
vim /etc/fstab
LABEL=RUSTFS0 /data/rustfs0   xfs   defaults,noatime,nodiratime   0   0

#save & exit

# mount disk
sudo mount -a
```

## Configure the service user

We recommend running RustFS as a dedicated user with no login shell.

1. **Keep the default account:** The default user and group in the service unit are `root` and `root`; no changes are needed if you use them.
2. **Use a dedicated account:** Create a user and group, then update the service unit accordingly.

The following optional commands create the user and group and assign ownership of the RustFS data directories:

```bash
groupadd -r rustfs-user
useradd -M -r -g rustfs-user rustfs-user
chown rustfs-user:rustfs-user  /data/rustfs*
```

:::note[Custom service user]

- If you created the rustfs-user account, update `User` and `Group` in `/etc/systemd/system/rustfs.service` to `rustfs-user`.
- Adjust `/data/rustfs*` to your actual mount directories.

:::

## Download the installation package

Install wget or curl first, then download and install the RustFS binary:

```bash
# Download address
wget https://dl.rustfs.com/artifacts/rustfs/release/rustfs-linux-x86_64-musl-latest.zip
unzip rustfs-linux-x86_64-musl-latest.zip
chmod +x rustfs
mv rustfs /usr/local/bin/
```

## Configure the systemd service

1. Create the systemd service file:

```bash
sudo tee /etc/systemd/system/rustfs.service <<EOF
[Unit]
Description=RustFS Object Storage Server
Documentation=https://rustfs.com/docs/
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
NotifyAccess=main
User=root
Group=root

WorkingDirectory=/usr/local
EnvironmentFile=-/etc/default/rustfs
ExecStart=/usr/local/bin/rustfs \$RUSTFS_VOLUMES

LimitNOFILE=1048576
LimitNPROC=32768
TasksMax=infinity

Restart=always
RestartSec=10s

OOMScoreAdjust=-1000
SendSIGKILL=no

TimeoutStartSec=120s
TimeoutStopSec=30s

NoNewPrivileges=true
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectClock=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictRealtime=true

# service log configuration
StandardOutput=append:/var/log/rustfs/rustfs.log
StandardError=append:/var/log/rustfs/rustfs-err.log

[Install]
WantedBy=multi-user.target
EOF
```

The service reads `RUSTFS_VOLUMES` and the other settings from `/etc/default/rustfs`, which is mode-specific — your deployment mode page shows the exact content.

2. Reload the systemd daemon:

```bash
sudo systemctl daemon-reload
```

## Next steps

Return to your deployment mode page to configure the environment file and start the service:

- [Single Node Single Disk Mode (SNSD)](./single-node-single-disk.md)
- [Single Node Multiple Disk Mode (SNMD)](./single-node-multiple-disk.md)
- [Multiple Node Multiple Disk Mode (MNMD)](./multiple-node-multiple-disk.md)
