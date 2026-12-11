---
title: "Quick Start"
description: "Install RustFS with the installation script, sign in to the Console, and store your first object."
---

This guide takes you from an empty Linux server to a working RustFS instance: install, sign in to the Console, create a bucket, and upload your first object. Production planning (multi-node layout, hardware sizing) is covered in [Next steps](#next-steps).

**Prerequisites**

- A Linux server (x86_64 or aarch64) with `systemd`, and root or sudo access
- `unzip` installed, and outbound network access to download the package
- Ports `9000` (S3 API) and `9001` (Console) reachable from your machine
- [`rc`](/operations/rc) installed on your workstation for the command-line verification workflow

## 1. Install and start RustFS

Run the official installation script:

```bash
curl -O https://rustfs.com/install_rustfs.sh && bash install_rustfs.sh
```

The script installs the binary to `/usr/local/bin/rustfs`, registers a `rustfs` systemd service, and starts it. By default, it stores data in `/data/rustfs0` and listens on ports `9000` (S3 API) and `9001` (Console); you can customize the data path and ports during installation. On success, it prints a summary similar to:

```text
RustFS has been installed and started successfully!
Service port: 9000,  Console port: 9001,  Data directory: /data/rustfs0

[SECURITY WARNING] Please change the default value for RUSTFS_ACCESS_KEY/RUSTFS_SECRET_KEY immediately ...
  Config file: /etc/default/rustfs
```

## 2. Set your credentials

The generated configuration file contains placeholder credentials. Set your own access key and secret key, then restart the service:

```ini title="/etc/default/rustfs" {1,2}
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>   ; e.g. output of: openssl rand -base64 24
```

Use an uppercase alphanumeric access key. Do not use unmodified Base64 output for `RUSTFS_ACCESS_KEY`, because Base64 can contain `/`, which conflicts with the AWS Signature Version 4 credential scope. See [Credential Management](/operations/credentials) for details.

```bash
sudo systemctl restart rustfs
sudo systemctl status rustfs --no-pager   # should report: active (running)
```

:::warning[Do not keep default credentials]

If `RUSTFS_ACCESS_KEY` / `RUSTFS_SECRET_KEY` are not set, the server falls back to the built-in default `rustfsadmin` / `rustfsadmin` — acceptable for a throwaway local test, never for anything reachable by others.

:::

## 3. Sign in to the Console

Open `http://<server-ip>:9001` in your browser and sign in with the access key and secret key from step 2.

![RustFS Console login](./images/console.jpg)

## 4. Create a bucket and upload an object

1. On the Console home page, select **Create Bucket**, name it (for example, `my-bucket`), and confirm.
2. Open the bucket and use the upload action to add any local file.
3. Select the uploaded object to view its details. Your RustFS instance is ready to use.

Prefer the command line? Configure [`rc`](/operations/rc), then perform the same operations:

```bash
rc alias set rustfs http://<server-ip>:9000 <your-access-key> <your-secret-key>
rc bucket create rustfs/my-bucket
rc object copy /path/to/hello.txt rustfs/my-bucket/hello.txt
rc object list rustfs/my-bucket
```

```text
✓ Bucket 'rustfs/my-bucket' created successfully.
/path/to/hello.txt -> rustfs/my-bucket/hello.txt
```

<a id="mode"></a>

## Next steps [#next-steps]

The quick install runs RustFS in **Single Node Single Disk (SNSD)** mode — zero redundancy, right for evaluation and development. Where to go from here:

- **Plan a production deployment** — choose a topology, then follow its guide:
  - [Single Node Single Disk (SNSD)](./single-node-single-disk.md) — dev and small workloads
  - [Single Node Multiple Disk (SNMD)](./single-node-multiple-disk.md) — disk-level fault tolerance on one machine
  - [Multiple Node Multiple Disk (MNMD)](./multiple-node-multiple-disk.md) — production-grade availability and scale, after completing the [Pre-Installation Checklists](../requirement/checklists/index.md)
- **Prefer containers?** — [Install with a container](../container/index.md)
- **Connect your application** — [SDKs and examples](../../developer/sdk/index.md)
