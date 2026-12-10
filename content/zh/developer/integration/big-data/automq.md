---
title: "AutoMQ"
description: "将 RustFS 作为 AutoMQ 的 S3 日志存储运行。"
---

本指南将基于对象存储构建的云原生 Kafka 发行版 [AutoMQ](https://github.com/AutoMQ/automq) 接入 **RustFS**。你将在 KRaft 模式下启动单节点 AutoMQ broker，将 S3 日志存储桶指向 RustFS，然后完成消息生产与消费验证。整个流程已在 AutoMQ 1.3.0（Kafka 3.9.0 API）和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：已安装 Docker。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Producer["Console producer"] -->|"messages"| Broker["AutoMQ broker :9092"]
	Broker -->|"WAL uploads"| RustFS["RustFS :9000"]
	Broker -->|"log segments"| RustFS
	Consumer["Console consumer"] -->|"fetch"| Broker
```

AutoMQ 实现了计算与存储解耦：预写日志（WAL）先在本地缓冲，随后作为不可变流对象上传至存储桶。除 WAL 外，broker 不在本地保留数据目录。

## 1. 运行 broker

启动 AutoMQ 并将 S3 存储桶指向 RustFS。以下四点配置细节需要特别注意：启动脚本参数必须以空格分隔（`--key=value` 格式会导致脚本陷入死循环）；`JAVA_TOOL_OPTIONS` 需包含 `-XX:-UseContainerSupport`（镜像内置的 JDK 17 在 cgroup v2 探测时会崩溃）；合并角色名必须写作 `server`；访问凭证需通过 `KAFKA_S3_ACCESS_KEY`/`KAFKA_S3_SECRET_KEY` 环境变量传入（`--s3.access.key` 脚本参数会被忽略）：

```bash
docker run -d --name automq --hostname automq --network oo-rustfs_default -p 9092:9092 \
  -e JAVA_TOOL_OPTIONS="-XX:-UseContainerSupport" \
  -e KAFKA_HEAP_OPTS="-Xms512m -Xmx512m -XX:MetaspaceSize=96m -XX:MaxDirectMemorySize=512M" \
  -e KAFKA_S3_ACCESS_KEY=<your-access-key> \
  -e KAFKA_S3_SECRET_KEY=<your-secret-key> \
  -v /opt/automq-data:/data/kafka \
  automqinc/automq:1.3.0 /opt/automq/scripts/start.sh up \
  --process.roles server \
  --node.id 0 \
  --controller.quorum.voters 0@automq:9093 \
  --s3.region us-east-1 \
  --s3.bucket automq-demo \
  --s3.endpoint http://rustfs:9000
```

broker 的监听地址绑定至容器 IP。使用控制台工具连接时请填写该 IP（同一 Docker 网络内也可直接使用主机名 `automq`）。

## 2. 创建主题并生产消息

```bash
AIP=<automq-container-ip>
docker exec automq sh -c "cd /opt/automq/kafka && \
  ./bin/kafka-topics.sh --bootstrap-server $AIP:9092 --create --topic rustfs-automq --partitions 1 --replication-factor 1"

docker exec automq sh -c "cd /opt/automq/kafka && \
  printf 'mq-msg-one\nmq-msg-two\nmq-msg-three\n' | \
  ./bin/kafka-console-producer.sh --bootstrap-server $AIP:9092 --topic rustfs-automq"
```

## 3. 消费消息

```bash
docker exec automq sh -c "cd /opt/automq/kafka && \
  ./bin/kafka-console-consumer.sh --bootstrap-server $AIP:9092 \
  --topic rustfs-automq --from-beginning --max-messages 3 --timeout-ms 30000"
```

```text
mq-msg-one
mq-msg-two
mq-msg-three
Processed a total of 3 messages
```

## 4. 验证 RustFS 中的对象

列出存储桶内容——AutoMQ 会将日志流与监控指标作为对象写入：

```bash
rc ls rustfs/automq-demo/ -r
```

```text
automq/logs/rZdE0DjZSrqy96PXrMUZVw/0/2026100700/fcd3fc76-... 
automq/logs/rZdE0DjZSrqy96PXrMUZVw/0/2026100701/52877dc7-...
automq/metrics/rZdE0DjZSrqy96PXrMUZVw/0/2026100701/4733e680-...
```

主题数据持久保存在日志流对象中，broker 本地仅保留 WAL，因此扩缩容 broker 时无需迁移数据。

![RustFS 控制台中存储的 AutoMQ 日志流](./images/rustfs-automq-logs.png)

## 5. 停止或重置

```bash
docker rm -f automq
rc rm rustfs/automq-demo/ --recursive --force
```

## 故障排查

### 启动脚本不断打印 `setup_value:` 且 CPU 100%

参数解析器只接受空格分隔形式（`--s3.bucket x`，不是 `--s3.bucket=x`）。`=` 形式会让解析器死循环。

### `java.lang.NullPointerException ... CgroupInfo.getMountPoint()`

镜像内置的 JDK 17 在此环境下 cgroup v2 探测失败。设置 `JAVA_TOOL_OPTIONS="-XX:-UseContainerSupport"`。

### `unknown process role broker,controller`

AutoMQ 1.3.0 的脚本要求合并角色写作 `server`。

### broker 启动但客户端报 `Connection to node -1 could not be established`

监听绑定容器 IP（`hostname -I`）。请以该 IP 或主机名 `automq` 访问——`localhost` 只对 broker 容器内部的工具有效。

### `List objects failed, cost: 120000+ ms`

AutoMQ 默认使用虚拟主机式寻址，对接 IP 端点时会陷入重试循环。请通过 `KAFKA_CFG_S3_DATA_BUCKETS`/`KAFKA_CFG_S3_OPS_BUCKETS` 将存储桶 URL 强制设为 `0@s3://<bucket>?region=us-east-1&endpoint=http://rustfs:9000&pathStyle=true&authType=static` 传入（访问凭证仍通过 `KAFKA_S3_ACCESS_KEY`/`KAFKA_S3_SECRET_KEY` 传入）。

## 下一步

- 如果希望在原生 Kafka 上通过 Connect 方式集成 S3，请参考 [Kafka](/developer/integration/big-data/kafka) 指南。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [AutoMQ 文档](https://docs.automq.com/)，在同一存储桶之上部署多节点集群并进行 WAL 参数调优。
