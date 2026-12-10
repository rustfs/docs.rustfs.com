---
title: "Apache Camel"
description: "使用 Apache Camel 集成路由在 RustFS 存储桶之间传输数据。"
---

本指南通过 S3 组件将通用集成框架 [Apache Camel](https://github.com/apache/camel) 接入 **RustFS**。你将使用 YAML 编写两条路由：一条定时向存储桶写入消息的生产者路由，另一条读取这些对象并输出日志的消费者路由。整个流程已在 Camel JBang（`eclipse-temurin:21-jdk` 镜像）和 `aws2-s3` 组件（自定义端点配合路径式寻址）环境下验证通过。

前置条件：已安装 Docker。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Timer["timer:tick"] -->|"CamelAwsS3Key header"| Producer["aws2-s3 producer"]
	Producer -->|"PutObject"| RustFS["RustFS :9000"]
	RustFS -->|"prefix=camel/ poll"| Consumer["aws2-s3 consumer"]
	Consumer --> Log["log:from-rustfs"]
```

Camel JBang 直接运行路由文件并自动解析 S3 组件依赖——无需项目脚手架、构建或部署步骤。

## 1. 编写集成路由

创建路由文件。凭证来自默认 AWS 凭证链（环境变量），URI 中只携带寻址信息：

```yaml title="route.yaml"
- from:
    uri: "timer:tick"
    parameters:
      period: "5000"
    steps:
      - setBody:
          simple: "Hello from Camel at ${date:now:yyyy-MM-dd HH:mm:ss}"
      - setHeader:
          name: "CamelAwsS3Key"
          simple: "camel/hello-${date:now:HHmmss}.txt"
      - to:
          uri: "aws2-s3://my-bucket?overrideEndpoint=true&uriEndpointOverride=http://<your-rustfs-endpoint>:9000&forcePathStyle=true&useDefaultCredentialsProvider=true"
- from:
    uri: "aws2-s3://my-bucket?prefix=camel/&deleteAfterRead=false&maxMessagesPerPoll=5&overrideEndpoint=true&uriEndpointOverride=http://<your-rustfs-endpoint>:9000&forcePathStyle=true&useDefaultCredentialsProvider=true"
    steps:
      - to:
          uri: "log:from-rustfs"
```

生产者通过 `CamelAwsS3Key` 请求头设置对象键——这里为每条消息附加时间戳，使每次触发均写入一个新对象。消费者配置 `deleteAfterRead=false` 轮询 `camel/` 前缀，确保对象在消费后仍保留在存储桶中。

:::note[组件名与端点参数]

本流程中 Camel JBang 解析使用的组件是 `aws2-s3`。其中 `overrideEndpoint=true` 用于启用自定义端点，`uriEndpointOverride` 指定端点 URL，`forcePathStyle=true` 启用 RustFS 所需的路径式寻址，`useDefaultCredentialsProvider=true` 则使组件从标准环境变量读取访问凭证。

:::

## 2. 使用 Camel JBang 运行路由

在已注入访问凭证的容器中运行集成路由。由于 JBang 首次运行会校验代码来源信任度，需先添加信任规则再启动：

```bash
docker run --rm --network bridge \
  -e AWS_ACCESS_KEY_ID=<your-access-key> \
  -e AWS_SECRET_ACCESS_KEY=<your-secret-key> \
  -e AWS_REGION=us-east-1 \
  -v "$PWD:/routes" \
  --entrypoint bash eclipse-temurin:21-jdk -c '
    export JBANG_DIR=/root/.jbang PATH=/root/.jbang/bin:$PATH
    curl -Ls https://sh.jbang.dev | bash >/dev/null 2>&1
    jbang trust add https://github.com/apache/ 2>/dev/null || true
    jbang trust add /routes 2>/dev/null || true
    cd /routes && jbang camel@apache/camel run route.yaml
  '
```

首次运行会下载 Camel 运行时与依赖，然后启动路由。消费者每读到一个对象就输出一条日志：

```text
2026-10-25 02:02:41.069  INFO 120 --- [-s3://my-bucket] from-rustfs : Exchange[ExchangePattern: InOnly, BodyType: byte[], Body: Hello from Camel at 2026-10-25 02:02:38]
```

## 3. 验证对象

确认生产者写入的对象已存入 RustFS（请替换所有连接占位符）：

```bash
aws s3 ls s3://my-bucket/camel/ \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-10-25 02:02:13         39 hello-020213.txt
2026-10-25 02:02:18         39 hello-020218.txt
2026-10-25 02:02:23         39 hello-020223.txt
```

![RustFS 控制台中的 Apache Camel 路由对象](./images/rustfs-camel-route.png)

## 4. 停止或重置

停止容器即结束路由。删除演示对象：

```bash
aws s3 rm s3://my-bucket/camel --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### `Cannot find component with name: aws-s3`

你的 Camel 版本可能使用不同名称解析该组件——本流程使用 `aws2-s3`。请以运行时提示列表（`Did you mean: ... aws2-s3 ...`）中给出的名称为准。

### `is not from a trusted source`

JBang 默认拒绝运行未受信任的代码源。请按第 2 步先执行 `jbang trust add https://github.com/apache/` 和 `jbang trust add /routes`，再执行 `jbang camel@apache/camel run`。

### `useDefaultCredentialsProvider is set to false`

组件未在 URI 中找到凭证配置。请添加 `useDefaultCredentialsProvider=true` 并导出 `AWS_ACCESS_KEY_ID` 和 `AWS_SECRET_ACCESS_KEY`，或直接在端点参数中配置 `accessKey` 与 `secretKey`。

### 消费者读不到数据

消费者仅轮询 `prefix=camel/` 指定的前缀。请确认生产者路由已运行（日志中出现 `timer` 输出），且 `CamelAwsS3Key` 请求头以 `camel/` 开头。

## 下一步

- 在该组件上使用分片上传或流式操作前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Camel S3 组件文档](https://camel.apache.org/components/latest/aws2-s3-component.html)，在同一路由上配置范围下载、存储桶操作与消费者调优。
