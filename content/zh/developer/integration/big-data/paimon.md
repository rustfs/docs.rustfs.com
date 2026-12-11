---
title: "Paimon"
description: "使用 Spark 在 RustFS 上运行 Apache Paimon 湖仓表。"
---

本指南将流式湖仓表格式 [Apache Paimon](https://github.com/apache/paimon) 接入 **RustFS** 作为其 catalog 仓库存储后端。你将通过 Spark 在 RustFS 存储桶中创建 Paimon catalog、写入主键表并读回验证。整个流程已在 Paimon 1.2.0、Spark 3.5.6 和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：已安装 Docker 和 `rc` 客户端。

## 架构

```mermaid
flowchart LR
	Spark["Spark SQL"] -->|"Paimon catalog"| Paimon["Paimon"]
	Paimon -->|"schemas, snapshots, data files"| RustFS["RustFS :9000"]
```

Paimon 将每张表存放在 catalog warehouse 的 `*.db` 目录下，内含 `schema/`、`snapshot/` 与数据文件。所有对象存储 I/O 均由 Paimon 内置的 S3 FileIO（`paimon-s3`）处理，不经过 Hadoop S3A。

## 1. 运行 Spark

```bash
docker run -d --name spark-paimon --hostname spark --network oo-rustfs_default \
  spark:3.5.6-scala2.12-java17-python3-ubuntu sleep infinity
docker cp paimon_test.sql spark-paimon:/tmp/paimon_test.sql
```

创建 SQL 文件（catalog 选项在下方 CLI 传入，不写在文件里）：

```sql title="paimon_test.sql"
CREATE TABLE paimon.default.events (id INT, label STRING) TBLPROPERTIES ("primary-key"="id");
INSERT INTO paimon.default.events VALUES (1,'alpha'),(2,'beta'),(3,'gamma');
SELECT * FROM paimon.default.events ORDER BY id;
```

## 2. 执行 SQL 脚本

以下三项配置缺一不可：Spark extensions、Paimon 自带的 S3 FileIO（`paimon-s3`，Paimon 读取时不依赖 Hadoop S3A JAR），以及 catalog 级的 `s3.*` 参数：

```bash
docker exec -u root spark-paimon bash -c "cd /opt/spark && \
  ./bin/spark-sql \
  --packages org.apache.paimon:paimon-spark-3.5:1.2.0,org.apache.paimon:paimon-s3:1.2.0,org.apache.hadoop:hadoop-aws:3.3.4 \
  --conf spark.sql.extensions=org.apache.paimon.spark.extensions.PaimonSparkSessionExtensions \
  --conf spark.sql.catalog.paimon=org.apache.paimon.spark.SparkCatalog \
  --conf spark.sql.catalog.paimon.warehouse=s3://paimon-demo/warehouse \
  --conf spark.sql.catalog.paimon.s3.endpoint=http://rustfs:9000 \
  --conf spark.sql.catalog.paimon.s3.access-key=<your-access-key> \
  --conf spark.sql.catalog.paimon.s3.secret-key=<your-secret-key> \
  --conf spark.sql.catalog.paimon.s3.path-style-access=true \
  -f /tmp/paimon_test.sql"
```

```text
Time taken: 9.447 seconds
1	alpha
2	beta
3	gamma
Time taken: 1.257 seconds, Fetched 3 row(s)
```

缺少 extensions 配置时，Paimon 会在 `requiredSparkConfsCheck` 阶段快速失败；缺少 `paimon-s3` 时，catalog 会报错 `UnsupportedSchemeException: Could not find a file io implementation for scheme 's3'`。

## 3. 验证 RustFS 中的对象

```bash
rc ls rustfs/paimon-demo/warehouse/ -r | head -6
```

```text
warehouse/default.db/events/schema/schema-0
warehouse/default.db/events/snapshot/snapshot-1
warehouse/default.db/events/bucket-0/data-...
warehouse/default.db/events/manifest/...
```

存储桶内保存了完整的湖仓目录布局：schema、快照、manifest 以及按分桶（bucket）组织的数据文件。

![RustFS 控制台中存储的 Paimon 仓库](./images/rustfs-paimon-warehouse.png)

## 4. 停止或重置

```bash
docker rm -f spark-paimon
rc rm rustfs/paimon-demo/ --recursive --force
```

## 故障排查

### `UnsupportedSchemeException: Could not find a file io implementation for scheme 's3'`

Paimon 自带的 FileIO 需要将对应 S3 插件纳入类路径。请按第 2 步将 `org.apache.paimon:paimon-s3:1.2.0` 与 Spark 连接器一并添加到 `--packages`。

### `When using Paimon, it is necessary to configure spark.sql.extensions...`

请添加 `--conf spark.sql.extensions=org.apache.paimon.spark.extensions.PaimonSparkSessionExtensions`，缺少该项时 Paimon 会快速失败。

### `SCHEMA_NOT_FOUND: The schema paimon cannot be found`

catalog 尚未注册。请注册 `spark.sql.catalog.paimon`，并使用 `paimon.` 前缀限定表名。

### 执行侧写入报 S3 错误

Paimon 的 FileIO 读取的是 catalog 级 `s3.*` 参数（`s3.endpoint`、`s3.access-key`、`s3.secret-key`、`s3.path-style-access`），执行侧文件操作不会读取 Hadoop 的 `fs.s3a.*` 配置。

## 下一步

- 若需在同一存储桶上使用其他湖仓表格式，请参考 [Iceberg](/developer/integration/big-data/iceberg)、[Hudi](/developer/integration/big-data/hudi) 与 [Delta Lake](/developer/integration/big-data/delta-lake) 指南。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Paimon 文档](https://paimon.apache.org/docs/master/)，在同一存储桶上配置后台文件合并（compaction）、changelog 生成器与 Flink 流式写入。
