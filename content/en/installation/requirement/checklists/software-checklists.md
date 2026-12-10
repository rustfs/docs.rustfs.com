---
title: "Software Checklist"
description: "Check the operating system, file system, and host packages before you install RustFS."
---

Verify that each host meets the following operating system, storage, and dependency requirements before deploying RustFS.

## Operating system

- **Operating system**: Use LTS distributions (Ubuntu 20.04+ or RHEL 8/9).
- **Kernel**: We recommend Linux 5.10 or later.
- **CPU and memory**: x86_64 or ARM. Minimum 2 GB RAM for testing, 64 GB or more for production.
- **Disable interfering services**: Disable file indexing and auditing services (for example, `mlocate`, `auditd`, and antivirus) so they do not compete with RustFS I/O.

:::note[Why Linux 5.10 or later]

Modern LTS kernels include mature async I/O and file system improvements. RustFS also offers an optional `io_uring` read path (`RUSTFS_IO_URING_READ_ENABLE`, disabled by default), which requires Linux 5.10 or later.

:::

## Binary deployment

- **Official download**: Download binaries only from official RustFS release channels.
- **Integrity verification**: Verify SHA256 checksums.
- **Consistency**: Ensure all nodes run the same RustFS version.
- **Installation location**: Place binaries in `/usr/local/bin` and ensure they are executable (`chmod +x`).

## File system and drives

- **Dedicated data disks**: Use dedicated disks for RustFS data. Do not share data disks with the operating system.
- **File system**: Use XFS with mount options such as `noatime`. RustFS is developed and tested on XFS. See [File system selection](/installation/linux/prerequisites-and-service#file-system-selection).
- **Disk configuration**: Use JBOD (independent volumes). Do not use hardware RAID.
- **Permissions**: Ensure the RustFS service user has read and write access to all data directories.

## Dependencies

- **Time synchronization**: Synchronize time across all nodes using `ntp` or `chrony`.
- **Hostname and DNS**: Configure persistent hostnames and ensure proper DNS resolution.
- **Network connectivity**: Ensure all nodes can communicate on the RustFS port (default 9000).
- **TLS and certificates**: Install trusted root CA certificates and prepare server certificates when using TLS.
- **Packages**: Ensure standard tools (`bash`, `glibc`, `openssl`) are installed.

## User and security

- **Dedicated user**: Run RustFS as a dedicated user (for example, `rustfs-user`).
- **File permissions**: Restrict access to binaries and configuration files.
- **SELinux/AppArmor**: Configure policies to allow RustFS to access its ports and data directories, or adjust enforcement mode according to your security policy.
- **systemd**: Configure the systemd service file correctly (`User=`, `ExecStart=`, and environment variables).

## Other

- **Monitoring**: Configure Prometheus and Grafana.
- **Rollback plan**: Prepare configuration backups and a rollback plan.
