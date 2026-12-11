---
title: "Helm Chart 概述"
description: 了解 RustFS Helm chart 如何在 Kubernetes 上部署单机和分布式集群。
---

官方 **RustFS Helm Chart** 可将单个 RustFS 集群直接部署到 Kubernetes 中。Helm 根据单一 values 文件渲染工作负载、Service、凭证、配置、PersistentVolumeClaim（PVC）、Ingress 以及可选的证书资源。

该 Chart 支持两种部署模式：

- **单机模式**创建单个包含一块数据 PVC 的 Pod，适用于评估和开发。
- **分布式模式**创建包含多个 Pod 和数据 PVC 的 StatefulSet。`replicaCount` 控制 Pod 数量，`drivesPerNode` 控制每个 Pod 挂载的数据 PVC 数量。

默认启用分布式模式。该 Chart 也支持多个仅追加的存储池，但首次部署时采用明确、单一的拓扑更易于运维。必须通过 Chart values 或现有 Secret 提供凭证；除非显式启用不安全的开发默认值，否则 Chart 会拒绝空凭证和默认公开凭证。

如需通过 Helm 管理单个 RustFS 集群，请选用 Helm Chart；如需 Kubernetes 自定义资源、多租户或由 Operator 管理存储池，请选用 [RustFS Operator](../operator/index.md)。

## Helm Chart 工作流

- [安装](./installation.mdx)：介绍环境要求以及单机或分布式部署步骤。
- [mTLS](./mtls.md)：加密 RustFS Pod 间通信并校验双方身份。
- [cert-manager](./cert-manager.md)：为 RustFS Ingress 和 mTLS 自动签发与续期证书。
