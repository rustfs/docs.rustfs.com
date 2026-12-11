---
title: "升级"
description: "在保持集群可用性的同时规划并执行 RustFS 升级。"
---

请根据 RustFS 的部署方式选择对应的升级指南。对于多节点集群，请逐个替换节点或 Pod，待其就绪后再继续。

## 部署方式

- [二进制升级](./binary/index.md)：介绍由 systemd 管理的可执行文件替换与回滚。
- [容器升级](./container/index.md)：介绍保留持久化数据卷的镜像替换流程。
- [Kubernetes 升级](./kubernetes/index.md)：介绍由 Helm 和 Operator 管理的工作负载升级。

执行任何升级前，请先阅读目标版本的发行说明并确认集群健康。