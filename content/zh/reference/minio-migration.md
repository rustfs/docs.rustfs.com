---
title: "从 MinIO 迁移到 RustFS 的决策表"
description: "按源数据、目标构建和回滚需求，选择适用于 RustFS 1.1.0 的迁移方式。"
---

迁移到 **RustFS 1.1.0** 时，如果需要回滚，建议通过 S3 将对象复制到独立存储。先记录 MinIO 的确切版本、目标镜像摘要或二进制构建、存储池布局、加密方式和对象版本历史。

## 选择迁移方式 [#decision-table]

| 源数据与需求 | RustFS 1.1.0 迁移方式 | 验证事项 |
| --- | --- | --- |
| 可通过 MinIO 的 S3 接口读取所需对象 | 通过 [S3 API](./s3-compatibility.md) 复制到独立集群 | 对比对象键、大小、校验和及应用读取结果。历史版本、删除标记、保留规则、策略和身份需单独规划。 |
| 首次读取时拉取对象，或批量回填 | 向空存储桶执行[按需迁移](../administration/data/bucket/on-demand-migration.md) | 暂停源端写入或核对增量变更。对象在本地存储后不再跟随源端更新，RustFS 写入也不会回传。 |
| 未加密的 MinIO 磁盘，`xl.meta` 元数据版本为 1–3 | `default` 和 `full` 构建可读取这些元数据 | 用隔离副本测试，核对各[纠删集](./distributed-architecture.md)的磁盘数。[RustFS 1.1.0](https://github.com/rustfs/rustfs/releases/tag/1.1.0) 要求各存储池的纠删集宽度一致。 |
| MinIO 服务端加密对象，或由内置静态 KMS 加密的 IAM 记录 | 标准构建无法直接导入这些加密对象或身份记录 | 优先通过获授权的 S3 接口复制。验证源端读取权限和目标端加密设置。 |
| 分层存储对象、未知构建或未经测试的源版本 | 尚未验证能否直接复用磁盘 | 保留源端，切换前测试读取和恢复。 |

## 构建与验证范围

[1.1.0 磁盘格式兼容性说明](https://github.com/rustfs/rustfs/blob/1.1.0/docs/architecture/minio-file-format-compat.md)列出了专用的 `m-compatible` 构建。正式发布的二进制文件和镜像均不含该功能。此构建读取 SSE-S3 和 SSE-KMS 对象需要 MinIO 的静态主密钥。SSE-C 需要客户提供密钥，目前只有单元测试覆盖。两类构建都不支持直接导入通过 KES、KMS 插件或 MinKMS 加密的对象。

[测试环境](https://github.com/rustfs/rustfs/blob/1.1.0/crates/rio-v2/tests/minio_fixture_lab/README.md)固定使用 MinIO `RELEASE.2025-09-07T16-13-09Z`。样本测试结果仅适用于受测数据和构建。请独立验证自己的拓扑、凭证和工作负载。

## 切换与回滚

暂停写入，核对最后一批变更，验证备份可恢复并完成应用测试后再切换端点。保留原 MinIO 部署。RustFS 接收新写入后，如需切回，请先核对新增、变更及删除的数据。切勿将 MinIO 指向 RustFS 已修改的磁盘并重启来回滚。
