---
title: "RustFS 分布式存储架构"
description: "了解 RustFS 如何定位对象、分配分片，以及纠删集的读写条件。"
---

**RustFS** 集群将磁盘划分为一个或多个存储池，每个存储池包含一个或多个纠删集。RustFS 1.1.0 要求集群内每个纠删集的磁盘数一致。不同存储池的纠删集数量可以不同。

## 对象定位与分片

在存储池内，RustFS 将对象键映射到一个纠删集。Reed–Solomon 纠删码将每个数据块拆为数据分片，并生成校验分片。另一组映射决定各分片保存在哪块磁盘上。RustFS 将布局记录在 `xl.meta` 中，读取和修复时可据此重建缺失分片。

## 四块磁盘示例

四块磁盘采用 `EC:2` 时，每个数据块有两个数据分片和两个校验分片。同一数据块的任意两个有效分片即可重建数据。由于两类分片数量相等，正常写入至少需要三块磁盘确认。当两块磁盘不可用时，数据仍可能恢复，但新写入无法达到所需的确认数。

请逐个纠删集统计不可用的磁盘数。单个节点故障可能导致同一纠删集内的多块磁盘离线。选择拓扑前请核对[纠删集大小与校验分片数](../installation/requirement/ec-configuration.md)。

参阅 RustFS 1.1.0 的[对象放置规则](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/placement-repair-invariants.md)和[纠删码规范](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/erasure-coding.md)。

## 混合云与多云存储 [#hybrid-cloud]

连接本地集群与云端部署时，先确定两个站点之间的数据流向。使用[按需迁移](../administration/data/bucket/on-demand-migration.md)从远端拉取本地缺失的对象。如需持续保留指定版本的异地副本，请在两端启用版本控制并配置[存储桶复制](../administration/data/bucket/replication.md)。故障切换前检查复制延迟。如需在 RustFS 部署之间同步配置和身份，请评估[站点复制](../operations/high-availability/site-replication.md)。
