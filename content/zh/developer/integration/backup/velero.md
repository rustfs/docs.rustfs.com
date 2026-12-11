---
title: "Velero"
description: "通过 Velero 的 AWS 对象存储插件将 Kubernetes 集群资源备份至 RustFS。"
---

本指南将 Kubernetes 备份恢复工具 [Velero](https://github.com/vmware-tanzu/velero) 接入 **RustFS** 作为对象存储后端。你将在 Kubernetes 集群中安装指向 RustFS 备份存储位置的 Velero，备份集群资源，删除后从存储桶恢复，并验证恢复结果。整个流程已在 Velero CLI 1.16.2、`velero-plugin-for-aws:v1.12.2`（k3s，Kubernetes 1.30）和 `rustfs/rustfs-x86-musl:v2.3.1` 环境下验证通过。

前置条件：可通过 `kubectl` 访问的 Kubernetes 集群以及已安装的 Velero CLI。本指南仅用于集成测试，不适用于生产环境。

## 架构

```mermaid
flowchart LR
	K8s["Kubernetes cluster"] -->|"resources"| V["Velero"]
	V -->|"backups + logs"| RustFS["RustFS :9000"]
```

Velero 会将 Kubernetes 资源（及可选的 Pod 卷数据）序列化为 gzip 归档，存入存储桶的 `backups/<name>/` 前缀下。恢复时再下载对应归档并在集群中重建资源。

## 1. 创建备份存储桶

先创建专用存储桶——Velero 不会自动创建存储桶：

```bash
rc alias set rustfs http://<your-rustfs-endpoint>:9000 <your-access-key> <your-secret-key>
rc mb rustfs/velero-backups
```

## 2. 安装 Velero

将凭证写入文件并安装 Velero 服务端。`s3Url` 必须是集群内 Pod 能直接访问的 S3 API 端点——请填写节点 IP 或内部服务地址，不要使用本地工作站的端口转发地址：

```bash
cat > velero-creds <<EOF
[default]
aws_access_key_id=<your-access-key>
aws_secret_access_key=<your-secret-key>
EOF

kubectl create namespace velero
kubectl create secret generic cloud-credentials \
  --namespace velero --from-file=cloud=velero-creds

velero install \
  --provider aws \
  --plugins velero/velero-plugin-for-aws:v1.12.2 \
  --bucket velero-backups \
  --backup-location-config region=us-east-1,s3ForcePathStyle="true",s3Url=http://<your-rustfs-endpoint>:9000 \
  --secret-file velero-creds \
  --use-volume-snapshots=false
```

等待部署就绪、备份位置变为 `Available`：

```bash
kubectl -n velero get pods
velero backup-location get
```

```text
NAME      PROVIDER   BUCKET/PREFIX    PHASE      LAST VALIDATED   ACCESS MODE   DEFAULT
default   aws        velero-backups   Available  2026-09-22 ...   ReadWrite     true
```

## 3. 备份集群资源

创建两个演示资源并备份整个默认作用域：

```bash
kubectl create configmap demo-cm --from-literal=key=rustfs-velero-demo
kubectl create deployment nginx --image=nginx:1.27

velero backup create demo-backup --wait
velero backup get
```

备份会将资源归档与操作日志上传至 RustFS。

## 4. 在 RustFS 中验证备份

列出存储桶：

```bash
rc ls rustfs/velero-backups/ -r
```

备份归档集存放在 `backups/` 前缀下：

```text
backups/demo-backup/demo-backup-resources.json.gz
backups/demo-backup/demo-backup-logs.gz
backups/demo-backup/demo-backup-itemoperations.json.gz
```

![RustFS 控制台中存储的 Velero 备份](./images/rustfs-velero-backups.png)

## 5. 恢复并验证

删除演示资源后从备份恢复。恢复过程从 RustFS 读取归档并重建资源：

```bash
kubectl delete configmap demo-cm
kubectl delete deployment nginx

velero restore create --from-backup demo-backup --wait
```

确认资源已按原内容恢复：

```bash
kubectl get configmap demo-cm -o jsonpath="{.data.key}"
kubectl get deployment nginx
```

```text
rustfs-velero-demo
NAME    READY   UP-TO-DATE   AVAILABLE   AGE
nginx   1/1     1            1           10s
```

## 6. 停止或重置

备份文件持久保留在 `velero-backups` 存储桶中，任何指向同一存储桶的 Velero 集群均可执行恢复。如需从 RustFS 删除演示备份：

```bash
velero backup delete demo-backup --confirm
rc rm rustfs/velero-backups/backups/ --recursive --force
```

## 故障排查

### 备份位置始终处于 `Unavailable` 状态

Velero Pod 无法访问 `s3Url`。Docker 自定义网桥网段对 Kubernetes Pod 通常不可路由——请改用 Docker 宿主机网桥 IP（单机集群一般为 `http://172.17.0.1:9000`）或节点地址。更新备份存储位置后，Velero 会自动重新校验：

```bash
kubectl -n velero patch backupstoragelocation default --type merge -p \
  '{"spec":{"config":{"s3Url":"http://172.17.0.1:9000"}}}'
```

### 备份处于 `PartiallyFailed` 状态并提示 daemonset 错误

出现 `daemonset pod not found in running state` 报错表示 node-agent Pod（用于 Pod 卷文件系统备份）尚未运行。该问题不影响集群资源归档。请等待 node-agent 就绪，或仅在 node-agent 运行时启用 `--default-volumes-to-fs-backup`。

### 安装后立即出现 `FailedValidation`

首次备份可能在备份存储位置完成连通性校验前即已发起。请待 `velero backup-location get` 显示 `Available` 后再执行备份。

## 后续步骤

- 在使用更多 Velero 功能之前，请先查阅 [S3 兼容性说明](/administration/protocols/s3)。
- 通过[访问密钥管理](/security-compliance/iam/access-token)创建专用的生产凭证。
- 参考 [Velero 文档](https://velero.io/docs/main/)配置定时备份、卷快照与集群迁移流程。
