---
title: "agentgateway"
description: "通过 agentgateway AI 网关将 RustFS 存储操作暴露为远程 MCP 工具。"
---

[agentgateway](https://github.com/agentgateway/agentgateway) 是面向 MCP、A2A 和 LLM 流量的 AI 原生代理。其 MCP 网关支持聚合多个 MCP Server 并对外提供网络访问，同时内置认证、策略控制和 OpenTelemetry 可观测性能力。[RustFS 自带 MCP Server](https://github.com/rustfs/mcp)，可将存储操作封装为工具，但仅支持 stdio 传输——只能作为本地子进程运行，无法远程调用。本指南将两者衔接起来：由 agentgateway 以 stdio 目标方式拉起 RustFS MCP Server，并将其暴露为远程 MCP 端点，使任意 MCP 客户端都能通过网关操作 RustFS 存储。整个流程已在 agentgateway `1.7.0`、`rustfs/mcp` Server 与 RustFS `1.0.6` 环境中验证通过。

前置条件：网关宿主机已安装 Docker，且能访问一台正常运行的 RustFS 服务器。

## 架构

```mermaid
flowchart LR
	Client["MCP client<br>IDE / agent / inspector"] -->|"MCP over HTTP"| AGW["agentgateway :3000"]
	AGW -->|"stdio subprocess"| MCP["rustfs-mcp"]
	MCP -->|"S3 API"| RustFS["RustFS :9000"]
```

网关将 `rustfs-mcp` 作为子进程启动，并在其 stdio 传输与 3000 端口的 MCP Streamable HTTP 监听器之间完成协议转换。所有存储操作均流经网关，因此网关的策略、限流和遥测同样适用于对象存储工具调用。

:::note[为什么 stdio Server 需要网关]

stdio MCP Server 仅限启动它的本机访问。agentgateway 补齐了网络传输层——远程客户端通过 HTTP 接入，而 S3 访问凭证保留在网关宿主机上，无需外泄给客户端。

:::

## 1. 构建 RustFS MCP Server 镜像

MCP Server 位于独立仓库中。从源码构建镜像：

```bash
git clone https://github.com/rustfs/mcp.git rustfs-mcp
docker build -t rustfs/rustfs-mcp:latest rustfs-mcp
```

构建出的镜像以 stdio 模式运行 MCP Server，并通过标准 `AWS_*` 环境变量连接任意兼容 S3 的端点。

## 2. 配置 agentgateway

创建网关配置文件。目标配置将以子进程方式启动 MCP 镜像；卷挂载用于向文件上传工具暴露宿主机目录，S3 API 端点则通过 Docker bridge 网关地址指向 RustFS：

```yaml title="config.yaml"
mcp:
  port: 3000
  targets:
  - name: rustfs
    stdio:
      cmd: docker
      args:
      - run
      - --rm
      - -i
      - -v
      - /data/agentgateway/demo:/demo
      - -e
      - AWS_ACCESS_KEY_ID=<your-access-key>
      - -e
      - AWS_SECRET_ACCESS_KEY=<your-secret-key>
      - -e
      - AWS_REGION=us-east-1
      - -e
      - AWS_ENDPOINT_URL=http://172.17.0.1:9000
      - rustfs/rustfs-mcp:latest
```

:::note[MCP 容器内的端点寻址]

MCP Server 运行在容器内部，无法直接访问宿主机上的 `127.0.0.1:9000`。请使用 Docker bridge 网关地址 `172.17.0.1:9000`（或共享网络别名）。如果 RustFS 也运行在自定义 bridge 网络的 Docker 容器中，由于不同 bridge 之间默认隔离，请将两个容器加入同一网络并使用容器名称通信。

:::

传入配置文件内容启动网关：

```bash
agentgateway -c "$(cat config.yaml)"
```

日志将输出各监听端口信息：3000 端口的 MCP 监听、位于 `http://localhost:15000/ui` 的管理 UI，以及 15020 端口的统计（stats）端点。

![agentgateway UI 首页显示 3000 端口上已配置一个 MCP Server](./images/agentgateway-ui.png)

## 3. 通过网关调用 RustFS 工具

可使用 MCP Inspector 手动调用网关以完成验证：

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --method tools/list
```

```json
"tools": ["create_bucket", "delete_bucket", "get_object", "list_buckets", "list_objects", "upload_file"]
```

通过网关创建存储桶并上传文件：

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name create_bucket \
  --tool-arg bucket_name=agw-demo

npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name upload_file \
  --tool-arg local_file_path=/demo/hello.txt \
  --tool-arg bucket_name=agw-demo --tool-arg object_key=hello.txt
```

```text
✅ **File uploaded successfully!**
```

:::note[上传路径位于 MCP Server 一侧]

`upload_file` 读取的 `local_file_path` 位于运行 MCP Server 进程的文件系统中，即容器内部。第 2 步的卷挂载 `-v /data/agentgateway/demo:/demo` 将宿主机目录映射为容器内的 `/demo`，工具因此能够读取该文件。

:::

## 4. 在 RustFS 中确认对象

经网关写入的对象与常规 S3 写入完全一致，都会直接存入存储桶。使用 S3 API 验证（请先替换所有连接占位符）：

```bash
aws s3api list-objects --bucket agw-demo \
  --endpoint-url http://localhost:9000
```

```json
{
    "Contents": [
        {
            "Key": "hello.txt",
            "Size": 39,
            "StorageClass": "STANDARD"
        }
    ]
}
```

再通过网关读回对象，验证完整读写闭环：

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name get_object \
  --tool-arg bucket_name=agw-demo --tool-arg object_key=hello.txt --tool-arg mode=read
```

    Content: hello from rustfs-mcp via agentgateway

![RustFS 控制台显示经 agentgateway 上传的 hello.txt 对象](./images/rustfs-agentgateway-bucket.png)

## 验证结果

| 检查项 | 预期结果 |
| --- | --- |
| 经网关的 MCP 握手 | `serverInfo.name` 返回 `rustfs-mcp-server`，协议 `2025-03-26` |
| `tools/list` | 全部六个存储工具均已聚合暴露：`create_bucket`、`delete_bucket`、`get_object`、`list_buckets`、`list_objects`、`upload_file` |
| 经网关 `create_bucket` | RustFS 中成功创建对应存储桶 |
| 经网关 `upload_file` | 对象成功写入存储桶；控制台与 S3 API 均可见 |
| 经网关 `get_object` | 读取内容与上传文件逐字节一致 |
| 网关管理 UI | 正确显示已配置的 MCP Server 与监听端口 |

## 故障排查

### `Error: invalid config: invalid type: string "config.yaml"`

config 参数接收的是配置文本内容而非文件路径。请传入文件内容：`agentgateway -c "$(cat config.yaml)"`。

### MCP 工具超时或报连接错误

MCP 容器无法访问 RustFS 地址。容器内的 `127.0.0.1:9000` 指向容器自身——请改用 `172.17.0.1:9000`（Docker bridge 网关）或共享网络别名，参见第 2 步。

### `upload_file` 报本地文件不存在

文件路径在 MCP Server 容器内部解析。请通过 `-v` 将宿主机目录挂载到容器内，并在参数中引用容器内挂载路径，参见第 2 步。

### `GET /mcp` 返回 `406 Not Acceptable`

这是正常行为：Streamable HTTP 端点仅接受携带 `Accept: application/json, text/event-stream` 请求头的 `POST` 请求，请使用 Inspector 等 MCP 客户端调用，不要直接通过浏览器访问。

## 下一步

- 查阅 [RustFS MCP Server](/developer/mcp) 参考文档了解完整工具集。
- 通过[访问密钥管理](/security-compliance/iam/access-token)为网关身份创建专用凭证。
- 参考 [agentgateway 文档](https://agentgateway.dev/docs/)在同一网关上配置认证策略、限流与 OpenTelemetry 可观测性。
