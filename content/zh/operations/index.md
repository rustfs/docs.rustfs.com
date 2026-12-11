---
title: "运维与可观测性"
description: "运维、监控、扩缩容、升级 RustFS 部署并排查问题。"
---

本节涵盖升级、扩缩容、高可用规划、监控与事件响应，帮助你保障 RustFS 集群稳定运行。

## 运维领域

- [升级](./upgrade/index.md)：介绍二进制、容器和 Kubernetes 环境的升级流程。
- [扩缩容](./scaling/index.md)：介绍存储池扩容、数据再平衡和存储池退役。
- [高可用](./high-availability/index.md)：介绍节点修复和站点复制。
- [集群生命周期运维](./cluster-lifecycle.md)：以一站式运维手册形式涵盖布局边界、法定数量、扩容、数据再平衡、退役、修复与重启。
- [可观测性](./observability.md)：介绍指标、日志、链路追踪、监控集成和告警信号。
- [状态检查](./status-check.md)：介绍网络端口、健康探针、集群状态和存储容量检查。
- [事件通知](./event-notifications.md)：介绍存储桶事件通知目标与规则配置。