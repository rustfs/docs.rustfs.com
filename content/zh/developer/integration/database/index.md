---
title: "数据库"
description: "将 RustFS 用作数据库的对象存储层，适配支持兼容 S3 端点的各类数据库系统。"
---

**RustFS** 可作为数据库的对象存储层，适配支持兼容 S3 端点的各类分析型、时序与向量数据库。

## 数据库

- [ClickHouse](./clickhouse.md)
- [Doris](./doris.md)
- [DuckDB](./duckdb.md)
- [InfluxDB](./influxdb.md)
- [LanceDB](./lancedb.md)
- [Milvus](./milvus.md)
- [Trino](./trino.md)
- [Databend](./databend.md)
- [Vitess](./vitess.md)

请将数据库数据与备份存放在专用存储桶和独立前缀下，并为访问凭证仅授予必需的存储桶操作权限。
