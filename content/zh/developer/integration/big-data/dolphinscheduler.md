---
title: "DolphinScheduler"
description: "通过 S3 接口将 DolphinScheduler 资源中心数据存放在 RustFS 中。"
---

本指南将分布式工作流调度系统 [Apache DolphinScheduler](https://github.com/apache/dolphinscheduler) 接入 **RustFS** 作为其资源中心存储后端。你将运行 standalone 服务器，将资源存储切换至 S3，通过 API 上传资源文件，并验证存储桶中的对象。整个流程已在 DolphinScheduler 3.2.1（standalone 模式）和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：已安装 Docker。

## 架构

```mermaid
flowchart LR
	UI["DS UI / API :12345"] -->|"resource files"| DS["DolphinScheduler"]
	DS -->|"S3 API"| RustFS["RustFS :9000"]
```

资源中心用于保存工作流脚本、依赖 JAR 包等文件。切换至 S3 存储后，每个上传文件都会成为存储桶内 `dolphinscheduler/<tenant>/resources/` 前缀下的对象。

## 1. 运行 standalone 服务器

```bash
docker run -d --name dolphinscheduler --hostname dolphinscheduler \
  --network oo-rustfs_default -p 12345:12345 \
  apache/dolphinscheduler-standalone-server:3.2.1
```

单个容器内集成了 master、worker、API、alert 服务及内置 ZooKeeper。Web UI 默认运行在 `http://localhost:12345/dolphinscheduler/ui` 地址（默认登录账号 `admin` / `dolphinscheduler123`）。

## 2. 将资源中心切换至 RustFS

存储后端配置位于 `/opt/dolphinscheduler/conf/common.properties`。请将 S3 配置项追加至现有文件末尾——切勿覆盖原文件，其中还包含大量其他关键配置：

```bash
docker exec dolphinscheduler bash -c "cat >> /opt/dolphinscheduler/conf/common.properties << 'EOF'

resource.storage.type=S3
resource.storage.base.dir=/ds-resources
resource.aws.s3.bucket.name=ds-demo
resource.aws.s3.endpoint=http://<your-rustfs-endpoint>:9000
resource.aws.access.key.id=<your-access-key>
resource.aws.secret.access.key=<your-secret-key>
resource.aws.region=us-east-1
EOF"
docker restart dolphinscheduler
```

等待 API 服务就绪（约需一分钟），随后创建存储桶：

```bash
rc mb rustfs/ds-demo
```

## 3. 上传资源文件

通过 API 登录获取 session ID，然后上传资源文件。该接口要求同时提供 `name` 与 `fullName` 两个参数：

```bash
printf "ds resource file stored in rustfs" > /tmp/ds-file.txt
TOKEN=$(curl -s -m 10 -X POST http://localhost:12345/dolphinscheduler/login \
  -d "userName=admin&userPassword=dolphinscheduler123" \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['data']['sessionId'])")

curl -s -m 30 -X POST "http://localhost:12345/dolphinscheduler/resources" \
  -H "session-id: $TOKEN" -H "Cookie: sessionId=$TOKEN" \
  -F "file=@/tmp/ds-file.txt" -F "type=FILE" -F "currentDir=/" \
  -F "name=ds-file.txt" -F "fullName=/ds-file.txt" -F "description=demo"
```

```json
{"code":0,"msg":"success","data":null,"failed":false,"success":true}
```

## 4. 在 DolphinScheduler 与 RustFS 中验证

通过 API 读回文件内容：

```bash
curl -s -m 30 "http://localhost:12345/dolphinscheduler/resources/view-ui?fullName=/ds-file.txt&skipLineNum=100&limit=100" \
  -H "session-id: $TOKEN" -H "Cookie: sessionId=$TOKEN" | grep "ds resource"
```

```text
ds resource file stored in rustfs
```

列出存储桶内容——上传文件位于对应租户的 resources 前缀下：

```bash
rc ls rustfs/ds-demo/ -r
```

```text
dolphinscheduler/default/resources/ds-file.txt
dolphinscheduler/default/udfs/
```

![RustFS 控制台中存储的 DolphinScheduler 资源](./images/rustfs-ds-resources.png)

## 5. 停止或重置

```bash
docker rm -f dolphinscheduler
rc rm rustfs/ds-demo/ --recursive --force
```

## 故障排查

### 服务器启动失败并报错 Azure `clientId/tenantId/clientSecret`

原配置文件被整体覆盖而非追加写入，导致 `resource.storage.type=S3` 缺失并回退为默认的 Azure 配置。请按第 2 步将配置追加到现有 `common.properties` 末尾。

### `Required request parameter 'name'/'fullName' is not present`

资源创建接口除 `file`、`type`、`currentDir` 外，还要求显式提供 `name` 与 `fullName` 两个表单字段。

### API 调用 token 接口返回 405

登录/token 接口使用 POST 请求，但不同版本对 `/api/v2/token` 的路由支持有所差异——请使用第 3 步的登录接口，并在后续请求中同时携带 `session-id` 请求头与 `Cookie: sessionId=...`。

## 下一步

- 若需要不带内置资源中心的轻量编排方案，可参考 [Airflow](/developer/integration/big-data/airflow) 指南。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [DolphinScheduler 文档](https://dolphinscheduler.apache.org/en-us/docs/latest/user_doc/common/resource-management.html)，将同一 S3 资源中心接入 worker 任务执行流程。
