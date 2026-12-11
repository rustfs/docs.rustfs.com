---
title: "Helm"
description: "使用 helm-s3 插件将私有 Helm Chart 仓库托管在 RustFS 存储桶中。"
---

本指南通过 [helm-s3](https://github.com/hypnoglow/helm-s3) 插件，将 Kubernetes 的 CNCF 包管理器 [Helm](https://github.com/helm/helm) 连接到 **RustFS**，将 RustFS 存储桶用作私有 Chart 仓库。你将在存储桶中初始化仓库、推送打包好的 Chart，再将仓库添加进 Helm 并拉取 Chart。整个流程使用 `alpine/helm:3.16.4` 和 helm-s3 `v0.17.2` 对 RustFS 存储桶验证通过。

你需要 Docker。本部署用于本地集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	Dev["helm package"] -->|"helm s3 push"| Repo["s3://my-bucket/charts"]
	Repo -->|"index.yaml"| Helm["helm repo add"]
	Helm -->|"helm pull / install"| K8s["cluster"]
```

存储桶前缀中保存着 `index.yaml`，以及每个 Chart 版本对应的 `.tgz` 归档包。Helm 通过插件读写这些对象，因此任何能够访问 RustFS 的环境均可使用该仓库。

## 1. 安装插件并初始化仓库

`alpine/helm` 镜像未预装 `git`，因此需要从插件的 Release 压缩包安装，而非直接通过仓库 URL 安装：

```bash
cd /tmp
wget -q https://github.com/hypnoglow/helm-s3/releases/download/v0.17.2/helm-s3_0.17.2_linux_amd64.tar.gz
mkdir -p helm-s3 && tar -xzf helm-s3_0.17.2_linux_amd64.tar.gz -C helm-s3
helm plugin install helm-s3
```

通过插件专用的环境变量将其指向 RustFS，并初始化仓库前缀：

```bash
export AWS_ENDPOINT=<your-rustfs-endpoint>:9000
export AWS_DISABLE_SSL=true
export AWS_ACCESS_KEY_ID=<your-access-key>
export AWS_SECRET_ACCESS_KEY=<your-secret-key>
export AWS_DEFAULT_REGION=us-east-1

helm s3 init s3://my-bucket/charts
```

```text
Initialized empty repository at s3://my-bucket/charts
```

:::note[helm-s3 使用 AWS_ENDPOINT，而非 AWS_ENDPOINT_URL]

插件通过 `AWS_ENDPOINT`（主机与端口，不带协议）结合 `AWS_DISABLE_SSL=true` 构造明文 HTTP 请求 URL。标准的 `AWS_ENDPOINT_URL` 变量不会被识别，SDK 默认的虚拟主机式寻址在访问 RustFS 时会返回 `403 Forbidden` 错误。

:::

## 2. 推送 Chart

首次推送前需先注册仓库——插件会读取 Helm 的仓库配置文件，若该文件不存在则会报错：

```bash
helm repo add rustfs-charts s3://my-bucket/charts
```

创建并打包一个示例 Chart，然后推送。`helm s3 push` 接收的是**仓库名**，而非 `s3://` URI：

```bash
helm create demo
helm package demo
helm s3 push ./demo-0.1.0.tgz rustfs-charts
```

```text
Successfully uploaded the chart to the repository.
```

## 3. 从存储桶安装或拉取

刷新仓库索引，确认 Chart 可被发现：

```bash
helm repo update
helm search repo rustfs-charts/demo
```

```text
NAME              	CHART VERSION	APP VERSION	DESCRIPTION
rustfs-charts/demo	0.1.0        	1.16.0     	A Helm chart for Kubernetes
```

从 RustFS 拉取 Chart：

```bash
helm pull rustfs-charts/demo --destination ./pullback
tar -tzf ./pullback/demo-0.1.0.tgz | head -2
```

```text
demo/Chart.yaml
demo/values.yaml
```

![RustFS 控制台中的 Helm Chart 仓库对象](./images/rustfs-helm-charts.png)

## 4. 停止或重置

Chart 本质上是存储桶中的普通对象，删除对应前缀即可完成清理：

```bash
aws s3 rm s3://my-bucket/charts --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## 故障排查

### `helm s3 init` 报 `head s3 object: Forbidden`

插件正在使用虚拟主机式寻址——`AWS_ENDPOINT` 和 `AWS_DISABLE_SSL` 未正确设置。请按第 1 步原样导出这两个变量。

### `check if index exists in the storage` 报 git 相关错误

镜像中未安装 `git`，`helm plugin install <git-url>` 无法克隆。请按第 1 步从 Release 压缩包安装。

### `The index file already exists under the provided URI`

该仓库前缀此前已初始化。请改用 `helm s3 init --ignore-if-exists s3://my-bucket/charts` 重新执行，或加上 `--force` 覆盖现有索引。

### push 时报 `repo with name s3://... not found`

`helm s3 push` 需要的是通过 `helm repo add` 注册过的仓库名——请使用 `helm s3 push ./demo-0.1.0.tgz rustfs-charts`。

### push 时报 `couldn't load repositories file`

当前环境尚未生成 Helm 的 `repositories.yaml`。请先执行 `helm repo add rustfs-charts s3://my-bucket/charts` 再推送。

## 后续步骤

- 在托管包含大量 Chart 版本的大型仓库前，请先阅读 [S3 兼容性说明](/administration/protocols/s3)。
- 使用[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参阅 [helm-s3 文档](https://github.com/hypnoglow/helm-s3)，了解如何在同一存储桶中执行仓库索引重建、Chart 删除与 CI 集成。
