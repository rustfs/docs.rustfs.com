---
title: "数据再平衡"
description: "通过控制台或 rc 在活跃的 RustFS 存储池之间重新分布现有对象。"
---

## 概述

### 要求

- 使用本指南中的 `rc` 命令前，请先在管理主机上安装 [`rc`](/operations/rc)。
- 配置具有再平衡管理权限的凭证。

[存储池扩容](./storage-pool-expansion.md)后，新写入可以使用新增容量，但现有对象仍保留在原存储池中。**数据再平衡**会在所有活跃存储池之间迁移现有对象，使各池的已用容量比例趋于一致。

数据再平衡至少需要两个活跃存储池。如果已有数据再平衡或存储池退役任务正在运行，RustFS 会拒绝新的再平衡任务。停止再平衡不会将已迁移的对象移回原存储池。

开始前，请确认所有节点和磁盘均处于健康状态、没有正在执行的退役任务，且集群在操作期间留有足够可用容量处理正常写入。对象迁移会消耗磁盘、网络和 CPU 资源，建议安排在业务低峰期执行。

## 操作

### 在控制台中启动数据再平衡

1. 使用具有再平衡管理权限的账户登录 RustFS 控制台。
2. 打开 **Rebalance**。
3. 查看活跃存储池及其已用容量比例。
4. 选择 **Start Rebalance** 并确认操作。
5. 保持页面打开，或定期返回页面查看各存储池进度。
6. 仅在需要中止操作时选择 **Stop Rebalance**。已迁移的数据会保留在新存储池中。

![RustFS 控制台显示正在进行的数据再平衡，包括已移动的字节数和对象数](./images/rebalance-running-console.png)

### 使用 rc 启动数据再平衡

如尚未配置，请使用 S3 地址和受信管理地址创建 [`rc` 别名](/operations/rc)，并按提示输入凭证。

```bash
rc alias set rustfs https://rustfs.example.com:9000 --admin-endpoint https://mgmt.internal.example.com:9001
```

启动数据再平衡：

```bash
rc admin rebalance start rustfs
```

检查进度：

```bash
rc admin rebalance status rustfs
```

状态信息包括操作 ID，以及各存储池的使用情况、已迁移字节数、对象和版本数量、剩余存储桶数、已用时间，并在可用时提供预计完成时间。

停止正在运行的数据再平衡：

```bash
rc admin rebalance stop rustfs
```

`rc admin expand start|status|stop` 和 `scale` 别名提供相同的扩容后再平衡流程。

## 验证

### 在控制台中验证数据再平衡

等待 **Rebalance** 页面状态变为 `Completed`，然后确认：

![RustFS 控制台显示已完成的数据再平衡以及均衡的存储池使用率](./images/rebalance-completed-console.png)

- 没有存储池报告失败或已停止状态。
- 各活跃存储池的已用容量比例更为接近。
- 所有节点和磁盘保持在线。
- 正常的对象读写成功。

### 使用 rc 验证数据再平衡

运行：

```bash
rc admin rebalance status rustfs
rc admin pool list rustfs
```

确认再平衡状态为 `Completed`、剩余存储桶数为 0 且无失败记录。将各存储池的使用率与操作前记录的值对比，然后通过 S3 API 端点读取现有对象并写入新的测试对象。