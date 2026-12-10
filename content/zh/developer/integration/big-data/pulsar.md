---
title: "Apache Pulsar"
description: "通过分层存储将 Pulsar 的冷 topic 积压消息从 BookKeeper 卸载至 RustFS 存储桶。"
---

本指南通过分层存储的 S3 offloader 将 [Apache Pulsar](https://github.com/apache/pulsar) 接入 **RustFS**。你将运行一个 standalone broker 并将卸载目标指向 RustFS 存储桶，生产消息、触发 ledger 卸载，随后从存储桶冷读已卸载的消息。整个流程已在 `apachepulsar/pulsar-all:4.0.4` 环境下验证通过。

前置条件：已安装 Docker。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Producer["pulsar-client produce"] --> Broker["Pulsar standalone"]
	Broker -->|"hot ledgers"| BK["BookKeeper"]
	Broker -->|"offload ledgers"| RustFS["RustFS :9000"]
	Consumer["pulsar-client consume"] -->|"cold reads"| Broker
```

历史 ledger 会以 `<offloader-id>-ledger-<n>` 数据块及一个小型 `-index` 对象的形式上传至存储桶。当消费者请求的消息已不在 BookKeeper 中时，broker 会透明地从存储桶中冷读返回。

## 1. 启动启用卸载功能的 standalone broker

基础镜像 `apachepulsar/pulsar` 未内置 offloader 依赖包，直接启动会报错 `No offloader found for driver 'S3'`——请使用内置完整卸载驱动的 `pulsar-all` 镜像。以下命令同时限制了 broker 的堆内存上限：

```bash
docker run -d --name pulsar -p 6650:6650 -p 8080:8080 \
  -e ACCESS_KEY_ID=<your-access-key> \
  -e ACCESS_KEY_SECRET=<your-secret-key> \
  -e PULSAR_MEM="-Xms512m -Xmx512m" \
  --entrypoint bash apachepulsar/pulsar-all:4.0.4 -c '
    sed -i -e "s|^managedLedgerMaxEntriesPerLedger=.*|managedLedgerMaxEntriesPerLedger=100|" \
           -e "s|^managedLedgerMinLedgerRolloverTimeMinutes=.*|managedLedgerMinLedgerRolloverTimeMinutes=1|" \
           /pulsar/conf/standalone.conf
    printf "\nmanagedLedgerOffloadDriver=S3\nmanagedLedgerOffloadBucket=my-bucket\nmanagedLedgerOffloadServiceEndpoint=http://<your-rustfs-endpoint>:9000\nmanagedLedgerOffloadRegion=us-east-1\n" >> /pulsar/conf/standalone.conf
    exec bin/pulsar standalone -nss
  '
```

两条 `managedLedger*` 配置调小了 ledger 阈值，便于在演示中快速触发滚动；追加的配置块则启用了 S3 分层卸载。

:::note[S3 驱动读取 managedLedgerOffload* 配置项，而非 s3ManagedLedgerOffload*]

使用 `S3` 驱动时，offloader 解析的是通用配置项 `managedLedgerOffloadBucket`、`managedLedgerOffloadServiceEndpoint` 和 `managedLedgerOffloadRegion`。`s3ManagedLedgerOffload*` 仅适用于 `aws-s3` 驱动，在当前驱动下会被忽略——误用会导致 offloader 抛出 `NullPointerException: endpoint` 崩溃。访问凭证同理：`S3` 驱动读取的是环境变量 `ACCESS_KEY_ID` 和 `ACCESS_KEY_SECRET`，而非 `AWS_*` 系列变量。

:::

等待 broker 就绪：

```bash
docker logs -f pulsar 2>&1 | grep -m1 "The ledger offloader was created"
```

## 2. 生产消息并保活 topic

没有订阅的 topic 会在数分钟内被 inactive-topic 机制自动清理，导致演示中途失败。先生产一批消息，再创建持久订阅以保活 topic：

```bash
docker exec pulsar bin/pulsar-client produce -m "hello rustfs offload" -n 300 \
  persistent://public/default/rustfs-test
```

```text
300 messages successfully produced
```

```bash
timeout 30 docker exec pulsar bin/pulsar-client consume -s keepalive -n 1 -p Earliest \
  persistent://public/default/rustfs-test
```

## 3. 滚动 ledger 并触发卸载

只有当 `managedLedgerMinLedgerRolloverTimeMinutes` 到期后仍有新写入时，ledger 才会触发滚动——该检查在写入路径上执行，而非后台定时触发。等待满一分钟后，再生产一批消息迫使 ledger 滚动，随后卸载最后 1 KB 之前的全部历史数据：

```bash
sleep 65
docker exec pulsar bin/pulsar-client produce -m "rollover" -n 120 \
  persistent://public/default/rustfs-test
docker exec pulsar bin/pulsar-admin topics offload -s 1K \
  persistent://public/default/rustfs-test
```

```text
Offload triggered for persistent://public/default/rustfs-test for messages before 11:0:-1
```

卸载需要一点时间——等待完成：

```bash
sleep 30
docker exec pulsar bin/pulsar-admin topics offload-status \
  persistent://public/default/rustfs-test
```

```text
Offload was a success
```

确认 ledger 对象已写入 RustFS（数据块与索引对象位于存储桶根目录）：

```bash
aws s3 ls s3://my-bucket/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000 | grep ledger
```

```text
2026-10-25 02:34:49      21057 7f9379cc-c21d-4829-a857-4c39ec02e391-ledger-9
2026-10-25 02:34:49        214 7f9379cc-c21d-4829-a857-4c39ec02e391-ledger-9-index
```

## 4. 冷读已卸载的消息

使用全新订阅从最早偏移量开始消费。首个 ledger 现已仅保存在 RustFS 中，broker 返回的每条历史消息都会触发一次针对存储桶的冷读：

```bash
timeout 90 docker exec pulsar bin/pulsar-client consume -s coldread -n 420 -p Earliest \
  persistent://public/default/rustfs-test 2>&1 | grep -c "^-----"
```

```text
420
```

全部 420 条消息（已卸载 ledger 中的 300 条加上活跃 ledger 中的 120 条）均完整读回。

![RustFS 控制台中存储的 Pulsar 卸载 ledger 对象](./images/rustfs-pulsar-offload.png)

## 5. 停止或重置

保留存储桶中的对象并停止 broker 容器：

```bash
docker rm -f pulsar
```

删除已卸载的 ledger：

```bash
aws s3 rm s3://my-bucket/ --recursive --exclude "*" --include "*ledger*" \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### `No offloader found for driver 'S3'. Please make sure you dropped the offloader nar packages`

镜像中缺少 offloader NAR 包。请按第 1 步改用 `apachepulsar/pulsar-all`。

### 卸载时报错 `NullPointerException: endpoint`

offloader 未读取到服务端点——可能是缺失了 `managedLedgerOffload*` 配置项，或误写成了 `aws-s3` 驱动专用的 `s3ManagedLedgerOffload*`。请按第 1 步追加正确配置块并重启容器。

### broker 日志报错 `Couldn't get the access key id.`

`S3` 驱动不会读取 `AWS_ACCESS_KEY_ID`。请在 broker 容器环境中导出 `ACCESS_KEY_ID` 与 `ACCESS_KEY_SECRET`。

### 演示中途报错 `Topic ... not found`

inactive-topic 机制自动清理了无订阅的 topic。请重新执行第 2 步，并确保 `keepalive` 订阅保持存在。

### 显示 `Offload was a success` 但存储桶中没有对象

系统仅会上传早于大小阈值且已关闭的 ledger，而 ledger 必须在超过最小滚动时长后的下一次写入时才会关闭滚动。请再生产一批消息后重新触发卸载。

## 下一步

- 在 namespace 上启用自动卸载阈值前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Pulsar 分层存储文档](https://pulsar.apache.org/docs/next/cookbooks-tiered-storage/)，在同一存储桶上配置 namespace 卸载阈值、保留策略与多节点 broker。
