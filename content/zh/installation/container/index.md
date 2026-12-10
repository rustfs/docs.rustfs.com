---
title: "容器"
description: "使用 Docker 或 Podman 运行官方 RustFS 容器镜像。"
---

RustFS 是兼容 S3 的开源分布式对象存储系统。在单节点单磁盘（SNSD）部署模式下，RustFS 不启用纠删码，也不保留冗余副本，仅适用于本地测试和小型工作负载。官方 RustFS 镜像将二进制文件与运行环境打包至容器中，单条命令即可启动带持久化存储的服务。

容器以非 root 用户 `rustfs`（UID `10001`）运行，因此绑定挂载的宿主机目录必须归属 `10001`，否则会触发权限不足错误。

## 容器运行时

- [Docker](./docker.md)：运行带持久化存储的单节点实例，并可扩展 Docker Compose、TLS 和多节点网络。
- [Podman](./podman.md)：以无守护进程的方式运行同一镜像。

:::note[目录权限]

如果使用 `-v` 将宿主机目录挂载到容器，请确保宿主机目录归属 UID `10001`：

```bash
chown -R 10001:10001 /path/to/host_directory
```

:::

如需在 Kubernetes 中部署，请参阅 [Helm Chart](/installation/cloud-native/helm-chart) 或 [Operator](/installation/cloud-native/operator)。
