---
title: "Operator 概述"
description: 了解 RustFS Operator 如何在 Kubernetes 上管理 RustFS 集群。
---

**RustFS Operator** 将 Kubernetes Operator 模式应用于 RustFS 集群。你无需手动创建 StatefulSet、Service、PersistentVolumeClaim（PVC）和配置，只需将所需的存储集群声明为 Kubernetes 自定义资源。控制器会监视该资源，并持续协调运行中集群与声明状态，使二者保持一致。

Operator 会安装两个 Custom Resource Definition（CRD）：

- `Tenant`（`rustfs.com/v1alpha1`）表示一个 RustFS 集群，用于定义存储池、凭证、调度策略、传输层安全（TLS）和密钥管理服务（KMS）配置。
- `PolicyBinding`（`sts.rustfs.com/v1alpha1`）在工作负载向 Operator Security Token Service（STS）请求临时凭证时，将 Kubernetes ServiceAccount 映射到 RustFS 策略。

单个 Operator 可跨命名空间管理多个租户。每个租户拥有独立的存储、凭证、S3 与控制台服务及生命周期。Operator 为每个存储池创建独立的 StatefulSet，因此可通过追加存储池实现扩容，无需重建集群。Operator 还会上报 `Ready`、`Progressing` 或 `Degraded` 状态及 Kubernetes Event，并暴露用于集群监控的健康检查与指标端点。

同一套 API 同时适用于小型测试集群与分布式部署。敏感凭证与 KMS 密钥保存在 Kubernetes Secret 中，纳入版本控制的 Tenant 清单仅保存 Secret 引用。这使得部署具备可重复性，天然适配 GitOps 工作流，并支持通过 Kubernetes 原生工具完成多租户管理、存储池扩容、TLS 与加密等日常运维。

## Operator 工作流

- [安装](./installation.md)：介绍环境要求、Helm 安装、控制台访问与 TLS 配置。
- [多租户](./tenant.md)：为不同团队或工作负载创建相互隔离的 RustFS 集群。
- [存储池扩容](./pool-expansion.md)：通过向现有租户追加存储池扩展存储容量。
- [KMS 集成](./kms.md)：为加密数据配置本地或 HashiCorp Vault 密钥管理。

:::warning[预发布软件]

RustFS Operator 当前仍处于 `v0.1.0` 预发布阶段，仍在积极开发中。请先在非生产集群中验证升级与租户变更。

:::
