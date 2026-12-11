---
title: "选择 RustFS 的安装方式"
description: "根据本地试用、单节点或多节点生产环境、容器及 Kubernetes 场景选择合适的 RustFS 部署方式。"
---

RustFS 是采用 Rust 编写、基于 Apache 2.0 协议发布的分布式对象存储系统，支持运行于 Linux、Windows、macOS、FreeBSD 及容器环境，兼容 x86、ARM、RISC-V 等多种 CPU 架构。

:::warning[仅用于开发和调试]

Windows 版本的 RustFS 仅适用于开发和调试，**不建议用于生产环境**。生产部署建议使用 [Linux](/zh/installation/linux)。

:::

:::warning[立即更改默认凭证]

安装后，在将 RustFS 暴露到网络前，请为 `RUSTFS_ACCESS_KEY` 和 `RUSTFS_SECRET_KEY` 设置唯一值。切勿在任一凭证中使用默认公开值 `rustfsadmin`。

- **Linux 二进制或 systemd 部署**：在 `/etc/default/rustfs` 中配置这两个变量，然后重启 `rustfs` 服务。
- **Docker、Podman 或 Docker Compose 部署**：创建容器时通过环境变量传入这两个值；若已有容器启动时未配置，需重建容器。
- **Docker Swarm 部署**：在安装 Chart 前先将这两个值创建为 Docker Secret。

:::

## 选择部署方式

| 目标 | 推荐方式 | 指南 |
| - | - | - |
| 在本地试用 RustFS | 一键安装脚本或容器 | [Linux 快速入门](./linux/quick-start.md) · [容器](./container/index.md) |
| 单服务器生产环境 | SNSD（单磁盘）或 SNMD（多磁盘） | [在 Linux 上安装 RustFS](./linux/index.md) |
| 多服务器生产集群 | 完成生产检查清单后使用 MNMD | [多节点多磁盘](./linux/multiple-node-multiple-disk.md) · [检查清单](./requirement/checklists/index.md) |
| Kubernetes / 云原生 | 使用 Helm Chart 或 Operator 部署 | [云原生](./cloud-native/index.md) |
| Windows 或 macOS 主机 | 原生安装 | [Windows](./windows/index.md) · [macOS](./macos/index.md) |

## 部署模式对比 [#deployment-mode-comparison]

| 模式 | 节点 | 磁盘 | 容错能力 | 典型用途 |
| - | - | - | - | - |
| [SNSD](./linux/single-node-single-disk.md) | 1 | 1 | 无，需依赖备份 | 开发、测试和小型非关键业务 |
| [SNMD](./linux/single-node-multiple-disk.md) | 1 | 多块 | 节点内最多容忍 M 块校验盘故障 | 单台服务器上的中等规模非关键业务 |
| [MNMD](./linux/multiple-node-multiple-disk.md) | 4+ | 每节点多块 | 通过跨服务器纠删码实现磁盘级和节点级容错 | 生产工作负载 |

## 检查清单

部署生产环境前，请逐项完成[安装前检查清单](./requirement/checklists/index.md)（涵盖硬件、网络、软件与安全），确保环境符合生产要求。
