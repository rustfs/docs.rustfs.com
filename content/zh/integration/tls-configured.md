---
title: "TLS 配置"
description: "在 Linux 和 Docker 环境下为 RustFS S3 API 与控制台启用 TLS。"
---

配置 TLS 以保障访问安全：设置 `RUSTFS_TLS_PATH` 环境变量即可启用。

## 配置

### 前提条件

- 已运行的 RustFS 实例（参见[安装指南](../installation/index.md)）。
- TLS 证书及其匹配的私钥。

**注意**：证书和私钥文件必须分别命名为 `rustfs_cert.pem` 和 `rustfs_key.pem`，并放置于指定目录中。

### Linux

1. 编辑 RustFS 实例配置文件（默认为 `/etc/default/rustfs`），并添加 `RUSTFS_TLS_PATH` 环境变量。

    ```bash
    # Edit RustFS instance configuration file
    sudo vi /etc/default/rustfs

    # Add RUSTFS_TLS_PATH environment variable
    RUSTFS_TLS_PATH="/opt/tls"
    ```

**注意**：`RUSTFS_TLS_PATH` 可指向任意目录，但该目录下必须同时包含 `rustfs_cert.pem` 和 `rustfs_key.pem`。

2. 重启 RustFS 实例。

    ```bash
    systemctl restart rustfs
    ```

启用后，TLS 将同时作用于两个监听端口：S3 API（`https://rustfs.example.com:9000`）与控制台（`https://rustfs.example.com:9001`）。

### Docker

1. 使用 `-v` 挂载证书目录，并通过 `-e` 指定 `RUSTFS_TLS_PATH`。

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

2. 重启 RustFS 实例容器，然后通过 `https://rustfs.example.com:9000` 访问 S3 API，通过 `https://rustfs.example.com:9001` 访问控制台。

:::note[证书文件所有权]

RustFS 容器默认以 `rustfs` 用户（UID `10001`）运行。请确保 `rustfs_key.pem` 和 `rustfs_cert.pem` 归该用户所有，否则 RustFS 无法读取证书，TLS 启动将会失败。

:::
