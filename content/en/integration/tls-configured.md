---
title: "TLS Configuration"
description: "Enable TLS for the RustFS S3 API and Console on Linux and Docker."
---

Enable TLS to encrypt traffic to the RustFS S3 API and Console by setting the `RUSTFS_TLS_PATH` environment variable.

## Configuration

### Prerequisites

- A running RustFS instance (see the [Installation Guide](../installation/index.md)).
- A TLS certificate and its matching private key.

:::note[Certificate filenames]

Place the TLS certificate and private key in the configured directory and name them `rustfs_cert.pem` and `rustfs_key.pem`.

:::

### Linux

1. Edit the RustFS configuration file (`/etc/default/rustfs` by default) and set `RUSTFS_TLS_PATH`.

    ```bash
    # Edit RustFS instance configuration file
    sudo vi /etc/default/rustfs

    # Add RUSTFS_TLS_PATH environment variable
    RUSTFS_TLS_PATH="/opt/tls"
    ```

:::note[Custom certificate directory]

You can set `RUSTFS_TLS_PATH` to any directory, provided it contains both `rustfs_cert.pem` and `rustfs_key.pem`.

:::

2. Restart the RustFS service.

    ```bash
    systemctl restart rustfs
    ```

TLS now applies to both listeners: the S3 API at `https://rustfs.example.com:9000` and the Console at `https://rustfs.example.com:9001`.

### Docker

1. Mount the certificate directory with `-v` and pass `RUSTFS_TLS_PATH` with `-e`.

    ```bash
        docker pull rustfs/rustfs:latest
        docker run -d \
        --name rustfs \
        -e RUSTFS_TLS_PATH="/opt/tls/" \
        -v /opt/tls:/opt/tls \
        -p 9000:9000 \
        -p 9001:9001 \
        -v /data:/data \
        rustfs/rustfs:latest
    ```

2. Start or restart the RustFS container, then access the S3 API at `https://rustfs.example.com:9000` and the Console at `https://rustfs.example.com:9001`.

:::note[Certificate file ownership]

The RustFS container runs as the `rustfs` user (UID `10001`) by default. Make sure that user owns `rustfs_key.pem` and `rustfs_cert.pem`. Otherwise, RustFS cannot read the certificate files and TLS fails to start.

:::
