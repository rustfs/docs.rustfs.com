---
title: "celld"
description: "将 RustFS 作为 Denoland celld（自托管 Durable Objects 运行时）的集群状态存储桶。"
---

本指南将 Denoland 出品的自托管分布式 Durable Objects 运行时 [celld](https://github.com/denoland/celld) 接入 **RustFS** 作为集群共享存储桶（fleet bucket）。你将先对 RustFS 存储桶执行 `celld diagnose`（含条件写探测），再部署一个 Counter Worker，通过 HTTP 修改 Durable Object 状态，最后重启 celld 验证状态持久保留。整个流程已在 celld v0.6.2 和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：已准备 `celld` 二进制文件、`esbuild`（用于打包 Worker）以及用于调用已部署 Worker 的 Node.js。

## 架构

```mermaid
flowchart LR
	Client["HTTP client"] -->|"Worker fetch :8080"| celld["celld node"]
	celld -->|"LTX replicas + ownership + deploy"| RustFS["RustFS :9000"]
```

celld 本地仅保留 WAL。每笔已提交的 SQLite 写入都会以 LTX 格式捕获并上传至集群存储桶；存储桶上的条件写（put-if-not-exists）则用于节点所有权（ownership）分配。存储桶作为唯一数据源，节点崩溃或重启均不会丢失 Durable Object 状态。

## 1. 安装 celld

```bash
curl -sLo /tmp/celld.gz \
  https://github.com/denoland/celld/releases/download/v0.6.2/celld-x86_64-unknown-linux-gnu.gz
gunzip /tmp/celld.gz && chmod +x /tmp/celld
mv /tmp/celld /usr/local/bin/celld
celld --version
```

```text
celld 0.6.2
```

同时安装 esbuild，供 `celld deploy` 打包 Worker 代码：

```bash
npm install -g esbuild
```

## 2. 诊断存储桶

`celld diagnose` 会对存储桶执行连通性与能力探测，包括 celld 分配所有权所需的条件写检测：

```bash
export S3_ENDPOINT=http://<your-rustfs-endpoint>:9000
export AWS_REGION=us-east-1
export AWS_ACCESS_KEY_ID=<your-access-key>
export AWS_SECRET_ACCESS_KEY=<your-secret-key>

rc mb rustfs/celld-demo
celld diagnose --bucket s3://celld-demo
```

```text
ok listen 127.0.0.1:18080: bind check; diagnose does not serve
ok bucket s3://celld-demo
ok bucket conditional write: create, reject-create, update, reject-stale
ok fleet: 0 node lease(s) enumerated
```

`ok bucket conditional write` 是关键输出——这表明 RustFS 原生支持 put-if-not-exists 条件写，无需额外的外部协调存储。

## 3. 启动节点

指定非环回地址的 `--listen` 时，必须同时显式配置 `--internal-listen`：

```bash
nohup celld --bucket s3://celld-demo \
  --listen 0.0.0.0:18080 \
  --internal-listen 0.0.0.0:9099 \
  --advertise 127.0.0.1:9099 > /opt/celld/celld.out 2>&1 &
```

```text
INFO celld: host runtime initialized event="host_runtime" worker_count=4
INFO celld::fleet: no deployment yet; run `celld deploy` ...
```

## 4. 部署 Counter Worker

使用 celld 仓库里的 counter 示例——一个 Durable Object，每次请求都从 SQLite 存储读 `n`、加一并写回：

```bash
curl -sLo /tmp/celld.zip https://codeload.github.com/denoland/celld/zip/refs/tags/v0.6.2
unzip /tmp/celld.zip -d /opt/celld
cd /opt/celld/celld-0.6.2/examples/counter
celld deploy . --bucket s3://celld-demo
```

```text
Uploaded counter (0.02 sec)
  s3://celld-demo/deploy/counter/bf5806589892a6cc
Current Version ID: bf5806589892a6cc
```

## 5. 修改 Durable Object 状态

每个请求都会路由到 `Counter` Durable Object：从存储读 `n`、自增、写回：

```bash
curl -s "http://127.0.0.1:18080/?name=rustfs"
curl -s "http://127.0.0.1:18080/?name=rustfs"
curl -s "http://127.0.0.1:18080/?name=rustfs"
```

```json
{"n":1,"url":"http://127.0.0.1:18080/?name=rustfs"}
{"n":2,"url":"http://127.0.0.1:18080/?name=rustfs"}
{"n":3,"url":"http://127.0.0.1:18080/?name=rustfs"}
```

## 6. 重启 celld 验证持久化

终止节点进程、重新启动后再次请求同一 URL——由于状态始终持久化在 RustFS 中，计数器会接着上次的值继续递增：

```bash
pkill -f "celld --bucket"
nohup celld --bucket s3://celld-demo \
  --listen 0.0.0.0:18080 --internal-listen 0.0.0.0:9099 \
  --advertise 127.0.0.1:9099 > /opt/celld/celld2.out 2>&1 &
sleep 8
curl -s "http://127.0.0.1:18080/?name=rustfs"
```

```json
{"n":4,"url":"http://127.0.0.1:18080/?name=rustfs"}
```

列出存储桶内容——集群状态与部署产物均保存在其中：

```bash
rc ls rustfs/celld-demo/ -r | head -5
```

```text
cells/Counter:f2806128.../ltx/e1/0000/0000000000000001-0000000000000001.ltx
cells/Counter:f2806128.../own.json
deploy/counter/bf5806589892a6cc/index.js
deploy/counter/current.json
```

![RustFS 控制台中存储的 celld 状态](./images/rustfs-celld-state.png)

## 7. 停止或重置

```bash
pkill -f "celld --bucket"
rc rm rustfs/celld-demo/ --recursive --force
```

## 故障排查

### `bind --listen 127.0.0.0.1:8080 ... Address already in use`

8080 端口经常被占用（例如本地 GitLab registry 或开发服务器）。请调整 Worker 监听端口：`--listen 0.0.0.0:18080`。

### `a non-loopback --listen requires an explicit --internal-listen`

绑定非环回接口时，必须单独配置节点间通信监听地址：附加 `--internal-listen 0.0.0.0:9099 --advertise 127.0.0.1:9099`。

### `esbuild not found`

`celld deploy` 依赖 esbuild 打包 Worker。请全局安装（`npm install -g esbuild`），或通过 `CELLD_ESBUILD` 指定可执行文件路径。

### `celld deploy` 部署的示例运行时输出 `unknown command init for argo`

这说明执行器容器/Pod 中运行的是 `argo` CLI 而非 argoexec——通常是集群环境中将错误镜像标记为执行器镜像所致，与 celld 本身无关。纯主机（无集群）部署不会出现该问题。

## 下一步

- 参考 [Cloudflare Durable Objects 文档](https://developers.cloudflare.com/durable-objects/)对比概念——celld 在你自己的存储桶上运行相同的编程模型。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [celld README](https://github.com/denoland/celld) 搭建多节点集群：将第二个节点指向同一存储桶，由对象存储的条件写机制选举所有权（owner）。
