---
title: "Hive"
description: "通过 S3A 文件系统将 Hive 表数据存放在 RustFS 中。"
---

本指南通过 S3A 文件系统将经典数据仓库 [Apache Hive](https://github.com/apache/hive) 接入 **RustFS**。你将运行 Hive 4.0.1 Docker 镜像（metastore + HiveServer2），在三个配置路径写入 S3A 参数，并在 RustFS 路径上创建外部表、加载数据与执行查询。整个流程已在 Hive 4.0.1 和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：已安装 Docker（需运行 metastore 与 hiveserver2 两个容器）。

## 架构

```mermaid
flowchart LR
	Beeline["beeline :10000"] --> HS2["HiveServer2"]
	HS2 --> Meta["metastore :9083"]
	HS2 -->|"Tez tasks: S3A"| RustFS["RustFS :9000"]
```

Hive 把表元数据存在 metastore（本测试用 Derby），表数据存放在表的 S3A 位置。查询执行由 hiveserver2 容器内的 Tez 完成。

## 1. 运行 metastore 与 HiveServer2

```bash
docker run -d --name hive-metastore --hostname hive-meta --network oo-rustfs_default \
  -e SERVICE_NAME=metastore -e DB_DRIVER=derby apache/hive:4.0.1

docker run -d --name hive-server --hostname hive-server --network oo-rustfs_default \
  -e SERVICE_NAME=hiveserver2 -e DB_DRIVER=derby apache/hive:4.0.1
```

metastore 初始化 Derby schema 需 1-2 分钟；HiveServer2 监听 10000，metastore 监听 9083。

## 2. 在三处配置 S3A

Tez 任务读取 Hadoop 配置目录，HiveServer2 读取 Hive 配置，metastore 同样需要 S3 API 端点配置。创建一份属性文件并复制到这三个路径：

```xml title="s3a-core-site.xml"
<?xml version="1.0"?>
<configuration>
  <property><name>fs.s3a.endpoint</name><value>http://<your-rustfs-endpoint>:9000</value></property>
  <property><name>fs.s3a.access.key</name><value><your-access-key></value></property>
  <property><name>fs.s3a.secret.key</name><value><your-secret-key></value></property>
  <property><name>fs.s3a.path.style.access</name><value>true</value></property>
  <property><name>fs.s3a.connection.ssl.enabled</name><value>false</value></property>
  <property><name>fs.s3a.aws.credentials.provider</name><value>org.apache.hadoop.fs.s3a.SimpleAWSCredentialsProvider</value></property>
  <property><name>fs.s3a.impl</name><value>org.apache.hadoop.fs.s3a.S3AFileSystem</value></property>
</configuration>
```

```bash
rc mb rustfs/hive-demo
docker cp s3a-core-site.xml hive-server:/opt/hive/conf/hive-site.xml
docker cp s3a-core-site.xml hive-server:/opt/hive/conf/core-site.xml
docker cp s3a-core-site.xml hive-server:/opt/hadoop/etc/hadoop/core-site.xml
docker exec -u root hive-server bash -c \
  "chown hive:hive /opt/hive/conf/hive-site.xml /opt/hive/conf/core-site.xml /opt/hadoop/etc/hadoop/core-site.xml; \
   mkdir -p /home/hive/.beeline; chmod 777 /home/hive/.beeline"
docker exec hive-server bash -c \
  "echo 'export HADOOP_CONF_DIR=/opt/hadoop/etc/hadoop' >> /opt/hive/conf/hive-env.sh; \
   echo 'export HADOOP_CLASSPATH=/opt/hadoop/share/hadoop/tools/lib/*:/opt/tez/*:/opt/tez/lib/*' >> /opt/hive/conf/hive-env.sh"
docker restart hive-server
```

`hadoop-aws` JAR 已内置于 `/opt/hadoop/share/hadoop/tools/lib`，导出 `HADOOP_CLASSPATH` 可将其纳入查询类路径；`mkdir /home/hive/.beeline` 则用于消除 beeline 退出时打印的无害主目录警告。

## 3. 创建外部表

```bash
docker exec hive-server bash -c "cd /opt/hive && beeline -u 'jdbc:hive2://localhost:10000' \
  -n hive -e \"CREATE EXTERNAL TABLE default.events (id INT, label STRING) \
  ROW FORMAT DELIMITED FIELDS TERMINATED BY ',' STORED AS TEXTFILE \
  LOCATION 's3a://hive-demo/warehouse/events';\""
```

带 S3A `LOCATION` 的 `EXTERNAL` 表将数据完整保存在 RustFS 中。Hive 4 的托管表规则不允许非默认数据库的托管表路径指向仓库根目录之外，因此使用 S3A 存储路径时，请采用外部表语句 `CREATE TABLE ... LOCATION`。

## 4. 加载并查询数据

`LOAD DATA INPATH` 会将本地文件移入表的 S3A 路径（由持有访问凭证的 HiveServer2 执行重命名）：

```bash
docker exec hive-server bash -c "printf '1,alpha\n2,beta\n3,gamma\n' > /tmp/hive-load.txt"
docker exec hive-server bash -c "cd /opt/hive && beeline -u 'jdbc:hive2://localhost:10000' \
  -n hive -e \"LOAD DATA INPATH 'file:///tmp/hive-load.txt' INTO TABLE default.events;\""
```

```text
INFO  : Loading data to table default.events from file:/tmp/hive-load.txt
```

## 5. 查询并在 RustFS 中验证

```bash
docker exec hive-server bash -c "cd /opt/hive && beeline -u 'jdbc:hive2://localhost:10000' \
  -n hive --outputformat=tsv2 -e 'SELECT * FROM default.events ORDER BY id;'"
```

```text
1	alpha
2	beta
3	gamma
```

列出表目录——加载的数据文件会以普通对象的形式存放在存储桶中：

```bash
rc ls rustfs/hive-demo/warehouse/events/
```

```text
warehouse/events/hive-load.txt
warehouse/events/hive-load_copy_1.txt
warehouse/events/hive-load_copy_2.txt
```

![RustFS 控制台中存储的 Hive 仓库文件](./images/rustfs-hive-warehouse.png)

## 6. 停止或重置

```bash
docker rm -f hive-server hive-metastore
rc rm rustfs/hive-demo/ --recursive --force
```

## 故障排查

### INSERT 报错 `NoClassDefFoundError: org.apache.tez.mapreduce.hadoop.InputSplitInfo`

查询类路径缺少 Tez JAR 包。请按第 2 步将 `HADOOP_CLASSPATH` 导出语句（包含 tools lib、tez 与 tez lib）追加到 `/opt/hive/conf/hive-env.sh`。

### `NoAwsCredentialsException: SimpleAWSCredentialsProvider: No AWS credentials in the Hadoop configuration`

Tez 任务进程读取的是 `/opt/hadoop/etc/hadoop/core-site.xml`，而非仅读取 Hive 配置目录。请按第 2 步将 S3A 配置复制到全部三个路径。

### 每条 beeline 命令后都打印 `Permission denied`

beeline 会尝试创建 `/home/hive/.beeline`。请在容器内以 root 身份执行一次 `mkdir -p /home/hive/.beeline && chmod 777`。

### `Unable to create database managed path file:/user/hive/warehouse/...`

Hive 4 要求托管数据库路径位于托管仓库根目录之内。使用 S3A 路径时，请通过 `CREATE EXTERNAL TABLE ... LOCATION 's3a://...'` 创建外部表。

## 下一步

- 如果希望在不依赖 metastore 的情况下直接对同一批对象执行交互式 SQL，可参考 [Trino](/developer/integration/database/trino) 指南。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Hive 文档](https://hive.apache.org/)接入 MySQL metastore，并让 Hive 与 Spark 共用同一存储桶中的数仓目录。
