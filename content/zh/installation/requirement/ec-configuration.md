---
title: "EC 配置"
description: "部署存储池前，规划并配置 RustFS 纠删集大小和校验分片数。"
---

RustFS 使用 Reed-Solomon 纠删码（EC）将每个对象分布到纠删集中的各块磁盘上。本页帮助你估算可用容量、了解自动校验默认值，并评估部署是否需要显式设置校验数。

## 了解布局

每个存储池划分为一个或多个纠删集。对于包含 `N` 块磁盘和 `M` 个校验分片的纠删集：

- 数据分片：`N - M`
- 校验分片：`M`
- 最多可重建的不可用分片数：`M`
- 近似容量效率：`(N - M) / N`

例如，采用 `EC:4` 的 16 盘纠删集包含 12 个数据分片和 4 个校验分片。在扣除文件系统、元数据和运维开销前，近似容量效率为 75%。

:::note[故障域]

校验数衡量的是单个纠删集内允许的不可用分片数。节点级容错能力取决于该纠删集的磁盘如何分布在各节点上。切勿假定 `EC:4` 总能容忍 4 个整节点故障——单个节点可能承载同一纠删集中的多块磁盘。

:::

## 自动校验

除非有明确且经过验证的持久性或容量要求，否则建议不要设置 `RUSTFS_STORAGE_CLASS_STANDARD`。RustFS 会根据每个纠删集的磁盘数，为各存储池独立确定 STANDARD 校验数：

| 每个纠删集的磁盘数（`N`） | 自动 STANDARD 校验 | 数据分片 | 近似效率 |
| --- | --- | --- | --- |
| 1 | `EC:0` | 1 | 100% |
| 2–3 | `EC:1` | `N - 1` | 50%–67% |
| 4–5 | `EC:2` | `N - 2` | 50%–60% |
| 6–7 | `EC:3` | `N - 3` | 50%–57% |
| 8–16 | `EC:4` | `N - 4` | 50%–75% |

多盘纠删集包含 2 至 16 块磁盘；单盘部署为无校验的独立布局。

:::warning[按纠删集宽度而非集群总盘数校验]

校验数必须按单个纠删集内的磁盘数校验，而非整个集群的磁盘总数。一个集群可以包含宽度不同的多个纠删集或存储池。

:::

## 估算可用容量

如果存储池中的纠删集具有相同的宽度和校验数，可使用以下公式估算 EC 可用容量：

$$
\text{usable capacity} \approx \text{raw capacity} \times \frac{N-M}{N}
$$

例如，将 16 块 10 TiB 磁盘组成一个采用 `EC:4` 的 16 盘纠删集，大约可提供：

$$
160\ \text{TiB} \times \frac{16-4}{16} = 120\ \text{TiB}
$$

请为 XFS 文件系统、对象元数据、版本控制、未完成上传、修复以及日常运维预留额外空间。该结果仅用于规划估算，不代表保证可用的实际容量。

## 配置校验数

在 RustFS 服务使用的同一环境文件（例如 `/etc/default/rustfs`）中设置 EC 变量。

要使用推荐的自动 STANDARD 校验，请省略 `RUSTFS_STORAGE_CLASS_STANDARD` 或将其留空：

```ini title="/etc/default/rustfs"
RUSTFS_STORAGE_CLASS_STANDARD=
```

要显式固定校验数，请使用 `EC:<parity>` 格式：

```ini title="/etc/default/rustfs"
RUSTFS_STORAGE_CLASS_STANDARD=EC:4
RUSTFS_STORAGE_CLASS_RRS=EC:1
```

`RUSTFS_STORAGE_CLASS_STANDARD` 控制使用 `STANDARD` 存储类的写入；`RUSTFS_STORAGE_CLASS_RRS` 控制 `REDUCED_REDUNDANCY` 写入，在多盘纠删集中默认为 1 个校验分片。RustFS 支持这两种本地写入存储类。

显式设置必须同时满足以下规则：

- 校验数不得超过每个目标纠删集磁盘数的一半：`M <= N / 2`
- 当二者均非零时，STANDARD 校验数必须大于或等于 REDUCED_REDUNDANCY 校验数
- 所配校验数必须适用于所有存储池，包括最窄的存储池

RustFS 在启动时会针对每个存储池校验显式存储类配置。无效配置会导致启动失败，不会静默降级校验数。删除显式 STANDARD 配置即可恢复各存储池的自动校验，或改用所有存储池均能满足的校验值。

## 控制纠删集宽度

RustFS 通常会根据卷拓扑自动选择有效的纠删集宽度。多盘纠删集的宽度范围为 2 至 16。

如需固定为特定对称布局，可通过 `RUSTFS_ERASURE_SET_DRIVE_COUNT` 指定宽度：

```ini title="/etc/default/rustfs"
RUSTFS_ERASURE_SET_DRIVE_COUNT=16
```

该值必须能对称划分存储池拓扑，并适用于所有卷扩展模式。RustFS 会拒绝无法均匀划分已配置端点的宽度。除非已验证完整存储池布局，否则请勿设置此变量。

## 验证配置

启动或重启 RustFS 前：

1. 确定每个存储池中单个纠删集的磁盘数。
2. 确认显式校验数不超过最窄纠删集宽度的一半。
3. 估算可用容量并预留运维缓冲空间。
4. 在所有节点上保持一致的服务环境变量配置。

启动后，使用控制台的 **Status（状态）** 页面或 `rc admin info cluster` 确认后端布局、纠删码校验数、磁盘可用性及存储池成员关系。完整流程请参阅[状态检查](/operations/status-check)。

## 后续步骤

- [准备数据盘](./disk-preparation.md)
- [选择部署拓扑](/installation#deployment-mode-comparison)
- [查看所有存储环境变量](/reference/environment-variables#storage--erasure)
