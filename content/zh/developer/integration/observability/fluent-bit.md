---
title: "Fluent Bit"
description: "通过 S3 输出插件将 Fluent Bit 的日志与事件投递到 RustFS 存储桶。"
---

本指南将 CNCF 的日志处理器与转发器 [Fluent Bit](https://github.com/fluent/fluent-bit) 连接到 **RustFS** 作为日志目的地。你将运行带 `s3` 输出的 Fluent Bit，将记录缓冲到磁盘、上传至 RustFS 存储桶，并读回已投递的日志文件。整个流程使用 `fluent/fluent-bit:3.2.10` 以路径式寻址写入 RustFS 存储桶验证通过。

你需要 Docker。本部署用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Input["Inputs: tail, dummy, http"] -->|"tagged records"| FB["Fluent Bit"]
	FB -->|"buffer (store_dir)"| Disk["Local buffer"]
	Disk -->|"PutObject"| RustFS["RustFS :9000"]
	Reader["aws cli / Console"] -->|"JSON lines"| RustFS
```

S3 输出插件将带标签的记录缓冲在 `store_dir` 中，在文件达到 `total_file_size` 或 `upload_timeout` 到期时触发上传——以先满足者为准。每个上传的对象均为 JSON Lines 文件。

## 1. 创建存储桶

S3 输出插件不会自动创建存储桶，若存储桶不存在，上传将返回 `NoSuchBucket` 错误。请先创建存储桶，并替换所有连接占位符：

```bash
aws s3 mb s3://my-bucket \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 2. 配置 S3 输出

创建 Fluent Bit 配置：

```text title="fluent-bit.conf"
[SERVICE]
    Flush 2
    Log_Level info

[INPUT]
    Name dummy
    Tag rustfs.test
    Rate 200

[OUTPUT]
    Name s3
    Match *
    endpoint http://<your-rustfs-endpoint>:9000
    region us-east-1
    bucket my-bucket
    total_file_size 1M
    use_put_object On
    upload_timeout 30s
    store_dir /tmp/flb-store
    json_date_key date
    json_date_format iso8601
```

`use_put_object On` 指定通过单次 `PutObject` 调用上传每个缓冲文件。即使缓冲尚未达到 `total_file_size`，`upload_timeout` 也会在 30 秒后强制触发上传——低流量输入必须配置该项，否则记录将滞留在本地磁盘。

:::note[自定义端点默认采用路径式寻址]

Fluent Bit 3.2 没有 `s3_force_path_style` 选项——插件会将其作为未知属性拒绝。当 `endpoint` 指向自定义 S3 服务时，请求默认通过路径式寻址访问存储桶，与 RustFS 默认行为一致，无需任何额外开关。

:::

## 3. 运行 Fluent Bit

启动容器并通过标准 AWS 环境变量传入凭证：

```bash
docker run -d --name fluent-bit \
  -e AWS_ACCESS_KEY_ID=<your-access-key> \
  -e AWS_SECRET_ACCESS_KEY=<your-secret-key> \
  -v "$PWD/fluent-bit.conf:/fluent-bit/etc/fluent-bit.conf:ro" \
  fluent/fluent-bit:3.2.10
```

等待首次上传完成，并确认 worker 正常启动：

```bash
docker logs fluent-bit 2>&1 | grep "worker #0 started"
```

```text
[output:s3:s3.0] worker #0 started
```

## 4. 验证上传的对象

列出存储桶内容——默认对象键布局为 `fluent-bit-logs/<tag>/YYYY/MM/DD/HH/MM/`：

```bash
aws s3 ls s3://my-bucket/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-10-25 01:13:28  1021326 fluent-bit-logs/rustfs.test/2026/10/25/01/13/59-objectbmjH9744
2026-10-25 01:16:05   333735 fluent-bit-logs/rustfs.test/2026/10/25/01/15/34-objectKfCq13io
```

读回一个对象——每一行都是一条 JSON 记录：

```bash
aws s3 cp s3://my-bucket/fluent-bit-logs/rustfs.test/2026/10/25/01/13/59-objectbmjH9744 - \
  --endpoint-url http://<your-rustfs-endpoint>:9000 | head -2
```

```json
{"date":"2026-10-25T01:13:59.204844Z","message":"dummy"}
{"date":"2026-10-25T01:13:59.206396Z","message":"dummy"}
```

![Fluent Bit 日志投递到 RustFS 控制台](./images/rustfs-fluentbit-logs.png)

## 5. 停止或重置

仅移除演示容器、保留存储桶内对象：

```bash
docker rm -f fluent-bit
```

删除已上传的日志：

```bash
aws s3 rm s3://my-bucket/fluent-bit-logs --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### `PutObject request failed` 且报 `NoSuchBucket`

输出存储桶不存在。请按第 1 步创建存储桶——该插件不会自动创建存储桶。

### `[config] s3: unknown configuration property 's3_force_path_style'`

Fluent Bit 3.2 不支持该选项，将其删除即可；自定义端点默认即采用路径式寻址。

### 对象一直不出现且日志无报错

缓冲未达到 `total_file_size`，且未设置 `upload_timeout`。添加 `upload_timeout 30s` 后，低流量输入即可定期刷写上传。

### Fluent Bit 日志中出现 `InvalidAccessKeyId`

容器的凭证环境变量缺失或值有误。S3 输出插件读取 `AWS_ACCESS_KEY_ID` 和 `AWS_SECRET_ACCESS_KEY`。

## 后续步骤

- 在启用分片上传或压缩前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 使用[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参阅 [Fluent Bit S3 输出文档](https://docs.fluentbit.io/manual/pipeline/outputs/s3)，了解在同一存储桶中配置 `s3_key_format`、压缩与 `tail` 输入调优的方法。
