---
title: "InfluxDB"
description: "使用 Docker Compose 运行 InfluxDB 3 Core，将 RustFS 用作其 S3 对象存储后端。"
---

本指南部署基于 Rust 与 Parquet 存储引擎的时序数据库 [InfluxDB](https://github.com/influxdata/influxdb)（具体为 **InfluxDB 3 Core**），并将 **RustFS** 用作其对象存储后端。你将通过 Docker Compose 启动 InfluxDB，使用 HTTP API 写入行协议（Line Protocol）数据并通过 SQL 读回，在 RustFS 中验证持久化对象，并确认容器重启后数据完好无损。整个流程已在 `influxdb:3-core`（v3.11.5）和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：已安装带有 Compose 插件的 Docker。本部署方案仅用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Client["Instrumented app"] -->|"line protocol"| InfluxDB["InfluxDB 3 Core :8181"]
	InfluxDB -->|"catalog, WAL, Parquet"| RustFS["RustFS :9000"]
	Init["init-bucket job"] -->|"create my-bucket"| RustFS
```

InfluxDB 3 Core 将目录（catalog）、预写日志（WAL）和 Parquet 数据文件全部保存在配置的对象存储中。写入会先落入 WAL 并持久化至 RustFS，因此即使在压缩生成 Parquet 文件之前发生重启，已写入的数据也不会丢失。服务端默认对自定义端点采用路径式寻址。

## 1. 创建项目文件

创建工作目录：

```bash
mkdir rustfs-influxdb
cd rustfs-influxdb
```

创建环境变量文件，并替换两个凭证占位符：

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

请为存储桶配置专用访问凭证，不要将 `.env` 提交至版本控制。

创建 Compose 文件：

```yaml title="compose.yaml"
services:
  rustfs:
    image: rustfs/rustfs-x86-musl:v2.3.1
    environment:
      RUSTFS_ACCESS_KEY: ${RUSTFS_ACCESS_KEY}
      RUSTFS_SECRET_KEY: ${RUSTFS_SECRET_KEY}
      RUSTFS_VOLUMES: /data
      RUSTFS_ADDRESS: ":9000"
      RUSTFS_CONSOLE_ADDRESS: ":9001"
      RUSTFS_CONSOLE_ENABLE: "true"
    volumes:
      - rustfs-data:/data
    ports:
      - "9000:9000"
      - "9001:9001"
    healthcheck:
      test: ["CMD", "curl", "-sf", "http://127.0.0.1:9000/health"]
      interval: 10s
      timeout: 5s
      retries: 6
      start_period: 10s
    networks:
      - influxdb

  create-bucket:
    image: rustfs/rc:latest
    depends_on:
      rustfs:
        condition: service_healthy
    environment:
      RUSTFS_ACCESS_KEY: ${RUSTFS_ACCESS_KEY}
      RUSTFS_SECRET_KEY: ${RUSTFS_SECRET_KEY}
    entrypoint:
      - /bin/sh
      - -c
      - |
        until /usr/bin/rc alias set rustfs http://rustfs:9000 "$${RUSTFS_ACCESS_KEY}" "$${RUSTFS_SECRET_KEY}"; do
          echo "Waiting for RustFS..."
          sleep 2
        done
        /usr/bin/rc ls rustfs/my-bucket >/dev/null 2>&1 || /usr/bin/rc mb rustfs/my-bucket
    networks:
      - influxdb

  influxdb:
    image: influxdb:3-core
    command:
      - serve
      - --node-id
      - influxdb-demo
      - --object-store
      - s3
      - --bucket
      - my-bucket
      - --aws-endpoint
      - http://rustfs:9000
      - --aws-access-key-id
      - ${RUSTFS_ACCESS_KEY}
      - --aws-secret-access-key
      - ${RUSTFS_SECRET_KEY}
      - --aws-allow-http
    ports:
      - "8181:8181"
    depends_on:
      create-bucket:
        condition: service_completed_successfully
    networks:
      - influxdb

networks:
  influxdb:

volumes:
  rustfs-data:
```

`--object-store s3` 配合 `--aws-endpoint` 会将所有 catalog、WAL 和 Parquet 写入路由至 RustFS。InfluxDB 默认对该端点采用路径式寻址，`--aws-allow-http` 允许在 Compose 网络内使用明文 HTTP。

## 2. 启动部署

启动容器前先解析 Compose 文件：

```bash
docker compose config
```

启动服务并等待存储桶初始化任务完成：

```bash
docker compose up -d
docker compose ps -a
```

## 3. 创建管理员令牌

InfluxDB 3 Core 的所有 API 请求均需携带 Bearer 令牌。首次启动后创建一次管理员令牌，并妥善保存输出的令牌值：

```bash
docker compose exec influxdb3 influxdb3 create token --admin
```

```text
Token: <your-admin-token>
```

:::note[令牌创建]

令牌值仅会打印一次，之后无法找回。如果提示令牌名已存在（HTTP 409），说明该节点在对象存储中已有残留元数据——请更换新的存储桶前缀，或删除存储桶中的旧节点前缀后重试。

:::

## 4. 写入行协议（Line Protocol）数据

向 `rustfs_demo` 数据库发送一批 CPU 指标的行协议数据：

```bash
python3 - <<'PY'
import time, urllib.request

token = "<your-admin-token>"
now_ns = int(time.time() * 1e9)
lines = []
for i in range(30):
    ts = now_ns - i * 1_000_000_000
    lines.append(f"cpu_usage,host=az-server,region=us-east-1 usage={60 + i % 30}.{i % 10} {ts}")

req = urllib.request.Request(
    "http://localhost:8181/api/v3/write_lp?db=rustfs_demo",
    data="\n".join(lines).encode(),
    headers={"Content-Type": "text/plain", "Authorization": f"Bearer {token}"},
    method="POST",
)
with urllib.request.urlopen(req, timeout=30) as r:
    print("write:", r.status)
PY
```

```text
write: 204
```

## 5. 使用 SQL 查询

通过 SQL API 把刚才的测量数据查询回来：

```bash
curl -sG "http://localhost:8181/api/v3/query_sql" \
  --data-urlencode "db=rustfs_demo" \
  --data-urlencode "format=json" \
  --data-urlencode "q=SELECT count(*) AS cnt FROM cpu_usage" \
  -H "Authorization: Bearer <your-admin-token>"
```

```text
[{"cnt":30}]
```

## 6. 在 RustFS 中验证对象

通过存储桶初始化镜像列出节点前缀：

```bash
docker compose run --rm --entrypoint /bin/sh create-bucket -c \
  '/usr/bin/rc alias set rustfs http://rustfs:9000 "$RUSTFS_ACCESS_KEY" "$RUSTFS_SECRET_KEY" >/dev/null && /usr/bin/rc ls rustfs/my-bucket/influxdb-demo --recursive'
```

catalog、预写日志以及后续生成的 Parquet 数据文件都位于节点标识前缀之下：

```text
[2026-09-20 23:18:28]      105 B influxdb-demo/catalog/v3/snapshot
[2026-09-20 23:20:54]     1.45 KiB influxdb-demo/wal/00000000001.wal
[2026-09-20 23:20:19]       31 B influxdb-demo/table-index-conversion-completed
```

你也可以在 RustFS 控制台中浏览该前缀：

![RustFS 控制台中存储的 InfluxDB 节点前缀](./images/rustfs-influxdb-objects.png)

## 7. 确认重启后数据仍在

重启 InfluxDB 并重复 SQL 查询：

```bash
docker compose restart influxdb
curl -sG "http://localhost:8181/api/v3/query_sql" \
  --data-urlencode "db=rustfs_demo" \
  --data-urlencode "format=json" \
  --data-urlencode "q=SELECT count(*) AS cnt FROM cpu_usage" \
  -H "Authorization: Bearer <your-admin-token>"
```

```text
[{"cnt":30}]
```

计数保持不变，因为 catalog 和 WAL 是从 RustFS 重放的——对象存储就是持久层，与生产拓扑完全一致。

## 8. 停止或重置环境

停止容器并保留 RustFS 数据卷：

```bash
docker compose down
```

如需删除已存储的数据并从空的 RustFS 数据卷开始，请显式加上 `--volumes`：

```bash
docker compose down --volumes
```

## 故障排除

### 所有请求均报错 "the request was not authenticated"

InfluxDB 3 Core 的 API 请求要求携带管理员 Bearer 令牌。请先使用 `influxdb3 create token --admin` 创建令牌，并在请求头中以 `Authorization: Bearer <token>` 形式传递。

### 创建管理员令牌时报错 "token name already exists"

该节点已存在管理员令牌，且令牌值无法找回。请在容器停止后删除存储桶中对应的节点前缀（例如 `influxdb-demo/`），重新启动后再创建新令牌。

### 返回 AccessDenied 或 403 响应

确认 Compose 文件中的凭证与 RustFS 凭证一致，并确认 `create-bucket` 任务已成功完成：

```bash
docker compose logs create-bucket
```

### 连接或证书错误

`--aws-endpoint` 需传入完整 URL；`--aws-allow-http` 允许容器网络端点使用明文 HTTP。Compose 网络内请使用 `http://rustfs:9000` 作为端点，宿主机上则使用 `http://localhost:9000` 作为端点。

## 后续步骤

- 在使用其他 S3 操作前，请先查阅 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [InfluxDB 3 Core 文档](https://docs.influxdata.com/influxdb3/core/)接入 Telegraf 或通过写入 API 持续上报数据。
