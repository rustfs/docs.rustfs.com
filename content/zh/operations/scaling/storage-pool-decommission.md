---
title: "存储池退役"
description: "通过控制台或 rc 排空并退役 RustFS 存储池，然后验证其数据已完成迁移。"
---

## 概述

### 要求

- 使用本指南中的 `rc` 命令前，请先在管理主机上安装 [`rc`](/operations/rc)。
- 配置具有退役管理权限的凭证。

**存储池退役**会将对象从选定存储池迁移到其余活跃存储池，以便将其从集群部署中移除。可在淘汰硬件、替换存储池或整合容量时执行此操作。

退役与[数据再平衡](./data-rebalancing.md)不同：再平衡保持所有存储池活跃，而退役会排空并停用选定存储池。两项操作不能同时运行。

开始前：

- 确保操作后至少保留一个活跃存储池。
- 确认其余存储池具备足够可用容量：RustFS 要求其余存储池的可用空间能容纳待排空数据量，并额外保留 30% 冗余空间。
- 确认所有节点和磁盘均处于健康状态，且没有正在运行的数据再平衡任务。
- 备份关键数据，并安排在业务低峰期执行。
- 选择目标前，准确记录存储池 ID 和卷表达式。

取消退役不会回滚已完成的迁移，已迁移对象会保留在目标存储池中。

## 操作

### 在控制台中启动退役

1. 使用具有退役管理权限的账户登录 RustFS 控制台。
2. 打开 **Pool Decommission**。
3. 找到要退役的存储池，并核对其 ID、卷表达式、已用容量和状态。

   ![RustFS 控制台显示退役前选定的存储池](./images/pool-decommission-selection-console.png)

4. 为该存储池选择 **Start Decommission**。
5. 仔细查看确认对话框，然后选择 **Start Decommission**。

   ![RustFS 控制台显示存储池退役确认对话框](./images/pool-decommission-confirmation-console.png)

6. 使用 **Sync** 刷新存储池状态和移动计数器，直到操作完成。

   ![RustFS 控制台显示存储池退役进度和移动计数器](./images/pool-decommission-running-console.png)

完成后，从每个剩余节点的 `RUSTFS_VOLUMES` 中删除已排空的存储池表达式，并使用相同顺序的拓扑重启 RustFS。对于 Helm，请先退役存储池，再从 `pools.list` 中删除其条目；切勿删除活跃存储池条目或调整其顺序。

![RustFS 控制台显示选定存储池的退役状态已完成](./images/pool-decommission-completed-console.png)

### 使用 rc 启动退役

如尚未配置，请使用 S3 地址和受信管理地址创建 [`rc` 别名](/operations/rc)，并按提示输入凭证。

```bash
rc alias set rustfs https://rustfs.example.com:9000 --admin-endpoint https://mgmt.internal.example.com:9001
rc admin pool list rustfs
```

使用从 0 开始的索引 ID 启动存储池 `0` 的退役：

```bash
rc admin decommission start rustfs 0 --by-id
```

也可以传入准确的存储池卷表达式，而不使用 `--by-id`：

```bash
rc admin decommission start rustfs 'http://rustfs-node1:9000/data/rustfs{1...4}/mnmd'
```

监控所有存储池或仅监控目标存储池：

```bash
rc admin decommission status rustfs
rc admin decommission status rustfs 0 --by-id
```

要取消正在运行的操作，请使用：

```bash
rc admin decommission cancel rustfs 0 --by-id
```

如果退役失败或被取消，请在重试前清除其元数据：

```bash
rc admin decommission clear rustfs 0 --by-id
```

目标报告 `complete` 后，从每个剩余节点的 `RUSTFS_VOLUMES` 中删除其表达式，并使用缩减后的拓扑重启 RustFS。

## 验证

### 在控制台中验证退役

确认目标存储池状态显示为 `Completed`，且失败对象数和失败字节数均为 0。从启动拓扑中删除该存储池并重启 RustFS 后，验证：

![RustFS 控制台显示移除已退役存储池后仅剩余的存储池](./images/pool-decommission-final-topology-console.png)

- 已退役的存储池不再显示为活跃存储池。
- 所有剩余节点和磁盘均在线。
- 剩余存储池显示已迁移的数据并具有足够的可用容量。
- 仍可列出、读取和下载现有对象。

### 使用 rc 验证退役

从拓扑中删除存储池前，运行：

```bash
rc admin decommission status rustfs 0 --by-id
```

确认状态为 `complete`，失败对象和失败字节计数器均为零。更新 `RUSTFS_VOLUMES` 并重启 RustFS 后，运行：

```bash
rc admin pool list rustfs
```

确认仅保留预期的活跃存储池。读取之前位于已退役存储池中的对象，并通过 S3 API 端点写入新的测试对象。