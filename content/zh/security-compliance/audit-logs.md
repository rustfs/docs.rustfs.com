---
title: "审计目标"
description: "配置 RustFS 审计目标，并将请求级审计记录投递到外部系统。"
---

RustFS 审计目标可将请求级活动记录发送至外部系统，用于安全监控、合规审计和事件排查。本指南介绍如何配置 Webhook 目标，并通过 S3 请求验证审计日志投递。

## 概述

审计目标与事件通知的用途各不相同：

| 功能 | 审计目标 | 事件通知 |
| --- | --- | --- |
| 范围 | 整个 RustFS 实例的请求和 API 活动 | 按存储桶配置筛选的对象事件 |
| 路由 | 每个已启用的审计目标都会收到审计记录 | 每条存储桶规则指向指定目标 |
| 筛选 | 不支持按目标配置事件筛选器 | 支持事件、前缀和后缀筛选器 |
| 典型用途 | 安全信息和事件管理（SIEM）、合规审计、安全排查 | 应用业务流程与数据流水线 |

RustFS 支持 Webhook、Kafka、MQTT、MySQL、PostgreSQL、NATS、Redis、AMQP 和 Pulsar 等审计目标类型，每个已启用的目标都会独立接收完整的审计日志流。

审计记录可能包含请求路径、查询参数、选定标头、身份声明、访问密钥 ID、远程主机、用户代理、响应状态和错误信息。请妥善保护审计目标位置，并按数据保留与合规要求限制访问权限。

## 配置

审计投递默认禁用。以下环境变量用于启用该模块，并创建名为 `primary` 的 Webhook 目标：

```bash
export RUSTFS_AUDIT_ENABLE="true"
export RUSTFS_AUDIT_WEBHOOK_ENABLE_PRIMARY="on"
export RUSTFS_AUDIT_WEBHOOK_ENDPOINT_PRIMARY="https://audit.example.com/rustfs"
export RUSTFS_AUDIT_WEBHOOK_AUTH_TOKEN_PRIMARY="<your-webhook-token>"
export RUSTFS_AUDIT_WEBHOOK_QUEUE_DIR_PRIMARY="/var/lib/rustfs/audit-primary"
export RUSTFS_OUTBOUND_ALLOW_ORIGINS="https://audit.example.com"
```

修改通过环境变量管理的目标后，请重启 RustFS。目标名称为环境变量后缀的小写形式，因此 `_PRIMARY` 对应目标 `primary`。

RustFS 会向目标源站根路径（例如 `https://audit.example.com/`）发送 `HEAD` 健康检查，并向配置的完整端点发送 JSON `POST` 请求。目标源站必须响应 `HEAD` 请求，投递请求必须返回表示成功的 HTTP 状态码。请确保 RustFS 服务账户对队列目录具备写入权限。

### Webhook 设置

该目标的所有配置均使用相同的 `_PRIMARY` 后缀：

| 变量 | 用途 |
| --- | --- |
| `RUSTFS_AUDIT_WEBHOOK_ENDPOINT_PRIMARY` | HTTP 或 HTTPS 投递端点 |
| `RUSTFS_AUDIT_WEBHOOK_AUTH_TOKEN_PRIMARY` | 在 `Authorization` 标头中发送的 Bearer 令牌 |
| `RUSTFS_AUDIT_WEBHOOK_QUEUE_DIR_PRIMARY` | 排队审计记录持久化目录 |
| `RUSTFS_AUDIT_WEBHOOK_QUEUE_LIMIT_PRIMARY` | 排队记录数量上限 |
| `RUSTFS_AUDIT_WEBHOOK_CLIENT_CERT_PRIMARY` | 双向 TLS（mTLS）客户端证书 |
| `RUSTFS_AUDIT_WEBHOOK_CLIENT_KEY_PRIMARY` | 与客户端证书配对的私钥 |
| `RUSTFS_AUDIT_WEBHOOK_CLIENT_CA_PRIMARY` | 用于验证接收方证书的 CA 证书 |
| `RUSTFS_AUDIT_WEBHOOK_SKIP_TLS_VERIFY_PRIMARY` | 禁用服务端证书验证 |

:::warning[保护审计数据]

远程采集端请使用 HTTPS，保持证书验证开启，切勿将 Bearer 令牌提交至代码仓库；启用 mTLS 时，请同时提供客户端证书和私钥。审计负载可能包含安全敏感的请求与身份元数据。

:::

有关全部审计目标类型及各目标专属配置项，请参阅[环境变量](/reference/environment-variables#event--audit-targets)。

### 多个目标

添加不同的大写后缀即可定义另一个目标实例。例如，使用 `RUSTFS_AUDIT_WEBHOOK_ENABLE_ARCHIVE` 及对应的 `_ARCHIVE` 配置，可创建一个名为 `archive` 的 Webhook 目标，与 `primary` 并行运行。

RustFS 会将每条审计记录扇出到所有已启用的目标，单个目标故障不会阻塞向其他目标投递。

:::note[通过环境变量管理的目标]

通过环境变量定义的目标无法通过控制台或管理 API 编辑或移除，需修改对应环境变量并重启 RustFS。切勿同时通过环境变量和持久化配置定义同一个目标。

:::

## 使用

:::note[rc 命令行支持]

当前 `rc` 客户端不提供创建、列出或移除审计目标的命令，请通过环境变量或控制台配置。`rc bucket event` 命令仅用于管理存储桶通知规则，不管理审计投递。

:::

### 验证接收方

发起测试流量前，请验证 RustFS 主机可以访问采集端，且采集端接受配置的 Bearer 令牌：

```bash
curl --fail --head \
	https://audit.example.com/
```

健康检查仅用于探测目标源站的可达性，不会携带 Webhook 授权令牌。请另外确认配置的 `/rustfs` 投递路径支持带 `Authorization: Bearer <your-webhook-token>` 标头的 `POST` 请求。

如果目标持续离线，请依次排查 DNS、防火墙策略、`RUSTFS_OUTBOUND_ALLOW_ORIGINS`、证书信任配置以及源站对 `HEAD /` 请求的响应。

### 生成审计记录

对 RustFS 执行经身份认证的 S3 操作：

```bash
printf 'hello from RustFS\n' > hello.txt

aws --endpoint-url http://localhost:9000 \
	--region us-east-1 \
	s3 cp hello.txt s3://my-bucket/hello.txt
```

Webhook 会收到一个 JSON 审计条目。字段因操作而异，空的可选字段可能被省略。以下是一个有代表性的字段子集：

```json
{
	"version": "1",
	"time": 1719331200000,
	"event": "s3:ObjectCreated:Put",
	"trigger": "s3",
	"api": {
		"name": "PutObject",
		"bucket": "my-bucket",
		"object": "hello.txt",
		"status": "OK",
		"statusCode": 200
	},
	"remotehost": "192.0.2.10",
	"requestID": "<request-id>",
	"userAgent": "aws-cli",
	"requestPath": "/my-bucket/hello.txt",
	"accessKey": "<your-access-key>"
}
```

审计负载结构可能随版本扩展。解析端应只提取所需字段，并容忍新增或缺失字段，以保持与后续 RustFS 版本的兼容性。

### 投递行为

配置 `RUSTFS_AUDIT_WEBHOOK_QUEUE_DIR_PRIMARY` 后，RustFS 会将待投递记录持久化到磁盘，并在发生瞬时投递失败后重放。请根据预期的中断时长合理规划队列目录空间与 `RUSTFS_AUDIT_WEBHOOK_QUEUE_LIMIT_PRIMARY` 上限，并持续监控磁盘占用和目标健康状态。

Webhook 采用至少一次（at-least-once）投递语义。接收方完成处理后、RustFS 收到响应前可能发生超时，必要时请依据 `requestID` 等稳定字段去重。

接收方应仅在完成持久化后再返回成功确认。返回非成功状态码可让投递链路感知故障；若静默返回成功并丢弃记录，RustFS 将无法恢复该条日志。

## 后续步骤

如需面向存储桶范围的业务事件通知，请配置[事件通知](/operations/event-notifications)；如需监控服务健康状态，请参阅[可观测性](/operations/observability)；如需收紧管理访问权限，请参阅[凭证管理](/operations/credentials)。