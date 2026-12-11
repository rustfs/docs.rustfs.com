---
title: "Dapr"
description: "让任意 Dapr 应用通过 AWS S3 binding 读写 RustFS 对象。"
---

本指南通过 AWS S3 binding 将 CNCF 分布式应用运行时 [Dapr](https://github.com/dapr/dapr) 接入 **RustFS**。你将声明一个以 RustFS 存储桶为后端的 binding 组件，启动 sidecar，并通过 binding HTTP API 创建对象、读回内容，再用独立客户端验证。整个流程已在 `daprio/dapr:1.19.0`（采用路径式寻址访问 RustFS 存储桶）环境下验证通过。

前置条件：已安装 Docker。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	App["Your app"] -->|"POST /v1.0/bindings/rustfs-s3"| Daprd["daprd sidecar :3500"]
	Daprd -->|"bindings.aws.s3"| RustFS["RustFS :9000"]
```

应用本身无需持有任何 S3 凭证或端点配置。sidecar 将存储桶封装为命名 binding，每次操作只需向 binding 端点发送携带 `operation` 与可选 `metadata` 的 POST 请求。

## 1. 声明 binding 组件

创建组件配置文件。`endpoint` 需包含协议前缀，`forcePathStyle` 用于启用 RustFS 所需的路径式寻址：

```yaml title="rustfs-s3.yaml"
apiVersion: dapr.io/v1alpha1
kind: Component
metadata:
  name: rustfs-s3
spec:
  type: bindings.aws.s3
  version: v1
  metadata:
  - name: bucket
    value: my-bucket
  - name: endpoint
    value: http://<your-rustfs-endpoint>:9000
  - name: accessKey
    value: <your-access-key>
  - name: secretKey
    value: <your-secret-key>
  - name: region
    value: us-east-1
  - name: forcePathStyle
    value: "true"
```

## 2. 启动 sidecar

挂载组件目录运行 `daprd`。`--resources-path` 取代了已弃用的 `--components-path`：

```bash
docker run -d --name dapr \
  -v "$PWD:/components" \
  daprio/dapr:1.19.0 /daprd \
  --app-id s3demo \
  --dapr-http-port 3500 \
  --resources-path /components
```

确认 binding 已初始化——日志出现：

```bash
docker logs dapr 2>&1 | grep "successful init"
```

```text
successful init for output binding (rustfs-s3 (bindings.aws.s3/v1))
```

## 3. 通过 binding 创建对象

从任意可访问 sidecar 的 HTTP 客户端调用该 binding。`key` 元数据字段决定写入的对象键：

```bash
curl -s -X POST http://localhost:3500/v1.0/bindings/rustfs-s3 \
  -H "Content-Type: application/json" \
  -d '{"operation":"create","data":"hello from dapr","metadata":{"key":"dapr/hello.txt"}}'
```

```json
{"location":"http://<your-rustfs-endpoint>:9000/my-bucket/dapr/hello.txt","versionID":null}
```

## 4. 读回对象

`get` 操作在响应体中返回对象内容：

```bash
curl -s -X POST http://localhost:3500/v1.0/bindings/rustfs-s3 \
  -H "Content-Type: application/json" \
  -d '{"operation":"get","metadata":{"key":"dapr/hello.txt"}}'
```

```text
hello from dapr
```

用独立客户端确认同一个对象：

```bash
aws s3 cp s3://my-bucket/dapr/hello.txt - \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
hello from dapr
```

![RustFS 控制台中的 Dapr binding 对象](./images/rustfs-dapr-binding.png)

## 5. 停止或重置

保留存储桶中的对象并停止 sidecar 容器：

```bash
docker rm -f dapr
```

删除演示对象：

```bash
aws s3 rm s3://my-bucket/dapr/hello.txt \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### binding 初始化失败并报错 S3 错误

请同时核对以下四项寻址配置：`endpoint` 必须带协议前缀，对接非 AWS 端点时 `region` 同样为必填项，且 `forcePathStyle` 必须设为 `"true"`。缺少 `forcePathStyle` 时，客户端会发出 RustFS 无法识别的虚拟主机式寻址请求。

### 调用时报错 `no such binding`

sidecar 未加载该组件——请确认配置文件以 `.yaml` 结尾、放置在传给 `--resources-path` 的目录中，并且日志中已输出第 2 步的初始化成功信息。

### `get` 返回空内容

`metadata.key` 与创建时指定的对象键不一致。对象键区分大小写，且必须包含完整前缀。

## 下一步

- 在使用 binding 的 `list`、`delete`、`presign` 等操作前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证，并结合 Dapr secret store 引用凭证，避免在组件清单中明文保存。
- 参考 [Dapr S3 binding 文档](https://docs.dapr.io/reference/components-reference/supported-bindings/s3/)了解完整操作列表与重试策略。
