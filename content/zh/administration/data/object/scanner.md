---
title: "对象扫描"
description: "控制 RustFS 后台扫描器、位腐烂深度检查周期，以及用于确认扫描持续运行的监控指标。"
---

后台扫描器会遍历存储桶与磁盘，更新容量用量统计，并在必要时将受损对象加入修复队列；同时还有独立的周期执行更深层次的位腐烂检查。本页介绍扫描器的工作机制、降速限流方法，以及如何通过指标确认扫描仍在正常运行。

## 扫描器的职责

每次扫描周期中，扫描器会遍历对象和目录并更新用量数据。当发现需要修复的存储数据时，扫描器会将对应对象加入修复队列。修复任务按其自身调度计划执行，关于重建数据的写回机制请参阅[节点修复](/operations/high-availability/node-healing)。

深度位腐烂扫描采用独立的周期控制。`RUSTFS_SCANNER_BITROT_CYCLE_SECS` 默认值为 `2592000`（30 天）。将其设为 `0`、`true` 或 `on` 可使每个扫描周期都执行深度扫描；设为 `false` 或 `off` 则关闭深度扫描。

客户端读取请求同样可能发现数据损坏并提交修复任务，该路径独立于后台扫描周期。

## 控制扫描速率

通过 `RUSTFS_SCANNER_SPEED` 可选择速率预设：`fastest`、`fast`、`default`、`slow` 或 `slowest`。预设决定了扫描器在对象之间的休眠时长、最大休眠时间以及周期时间间隔。也可逐项覆盖以下参数：

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `RUSTFS_SCANNER_DELAY` | 随预设 | 休眠倍数，例如 `30.0` |
| `RUSTFS_SCANNER_MAX_WAIT_SECS` | 随预设 | 最大休眠时间（秒） |
| `RUSTFS_SCANNER_CYCLE` | 随预设 | 扫描周期时间间隔（秒），覆盖示例为 `3600` |
| `RUSTFS_SCANNER_IDLE_MODE` | `true` | 设为 `true` 时，扫描器会自动限速降载 |

关于周期预算、启动延迟和并发上限的完整配置，请参阅[环境变量参考](/reference/environment-variables)。

## 监控扫描状态

启用 OpenTelemetry 导出后，可使用[可观测性](/operations/observability)文档中列出的扫描器指标序列：

- `rustfs_scanner_cycles_total`：统计已完成的扫描周期总数，并按结果打标签。
- `rustfs_scanner_objects_scanned_total`：统计已遍历的对象总数。
- `rustfs_scanner_inline_heal_total`：统计扫描器提交至修复队列的对象总数。
- `rustfs_scanner_cycle_duration_seconds`：最近一次已完成扫描周期的耗时。

若 `rustfs_scanner_cycles_total` 长时间不再增长，应视作扫描器停滞，并按该页面中的告警提示排查。单块磁盘的在线状态通过控制台和 `rc admin info disk local` 展示，不提供单独的扫描器指标。

## 后续步骤

- [更换故障磁盘](/troubleshooting/driver)
- [恢复故障节点](/troubleshooting/node)
- [监控修复状态](/operations/high-availability/node-healing)
