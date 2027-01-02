---
title: "大数据"
description: "通过兼容 S3 的对象存储接口，将大数据系统接入 RustFS。"
---

**RustFS** 可作为大数据分析系统的对象存储层，适配支持兼容 S3 端点的各类计算与存储引擎。

## 系统

- [Airflow](./airflow.md)
- [Delta Lake](./delta-lake.md)
- [Flink](./flink.md)
- [Hudi](./hudi.md)
- [Iceberg](./iceberg.md)
- [Kafka](./kafka.md)
- [PyIceberg](./pyiceberg.md)
- [Spark](./spark.md)
- [SeaTunnel](./seatunnel.md)
- [OLake](./olake.md)
- [AutoMQ](./automq.md)
- [Paimon](./paimon.md)
- [DolphinScheduler](./dolphinscheduler.md)
- [Hive](./hive.md)
- [Zeppelin](./zeppelin.md)

请将大数据作业产生的数据存放在专用存储桶和独立前缀下，并为访问凭证仅授予必需的存储桶操作权限。
