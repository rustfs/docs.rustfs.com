---
title: "Podman"
description: "使用 Podman 和持久化容器存储运行单节点 RustFS 实例。"
---

Podman 无需守护进程即可运行官方 RustFS OCI（Open Container Initiative）镜像。操作前需准备可用的 Podman 环境，并具备创建容器的权限。

## 1. 拉取镜像

```bash
podman pull docker.io/rustfs/rustfs:latest
```

## 2. 创建持久化存储

创建命名卷，以便替换容器后对象数据仍然可用：

```bash
podman volume create rustfs-data
```

:::note[绑定挂载宿主机目录]

使用上述命名卷时无需额外配置权限。如果改用宿主机目录挂载，请注意容器默认以非 root 用户 `rustfs`（UID `10001`）运行，须确保宿主机目录归属 `10001`，否则会触发权限不足错误：

```bash
chown -R 10001:10001 /path/to/host_directory
```

:::

## 3. 启动 RustFS

运行容器前，请替换凭证占位符：

```bash
podman run -d \
  --name rustfs \
  -p 9000:9000 \
  -p 9001:9001 \
  -v rustfs-data:/data \
  -e RUSTFS_ACCESS_KEY="<your-access-key>" \
  -e RUSTFS_SECRET_KEY="<your-secret-key>" \
  -e RUSTFS_ADDRESS=":9000" \
  -e RUSTFS_CONSOLE_ADDRESS=":9001" \
  -e RUSTFS_CONSOLE_ENABLE=true \
  -e RUSTFS_OBS_LOGGER_LEVEL=error \
  -e RUSTFS_OBS_LOG_DIRECTORY="/var/log/rustfs/" \
  docker.io/rustfs/rustfs:latest \
  /data
```

:::warning[创建容器时设置凭证]

在将 RustFS 暴露到网络前，请为 `RUSTFS_ACCESS_KEY` 和 `RUSTFS_SECRET_KEY` 设置唯一值，切勿在任一凭证中使用默认公开值 `rustfsadmin`。若容器启动时未配置自定义凭证，请停止容器并使用上述两个 `-e` 参数重建；`rustfs-data` 卷中的数据会保留不变。

:::

## 4. 验证部署

检查容器和 S3 API 健康检查端点：

```bash
podman ps --filter name=rustfs
curl --fail http://localhost:9000/health
```

S3 API 位于 `http://localhost:9000`，控制台位于 `http://localhost:9001`。

## 后续步骤

- [RustFS 控制台](/administration/console)
- [配置 S3 客户端](../../developer/examples/aws-cli.md)
- [TLS 配置](../../integration/tls-configured.md)
