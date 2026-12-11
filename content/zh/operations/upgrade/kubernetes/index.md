---
title: "Kubernetes 升级"
description: "升级由 Helm chart 或 RustFS Operator 管理的 RustFS 部署，并验证每次发布。"
---

请使用对应资源的管理工具升级 Kubernetes 部署：直接安装的 RustFS Helm chart 通过 Helm 升级；Operator 部署则分别使用各自的声明式配置升级 Operator 发行版和各个 Tenant。

## 升级前准备

阅读适用于当前部署的 RustFS、chart 和 Operator 发行说明。确认集群有足够容量替换 Pod，且当前所有工作负载均已就绪：

```bash
kubectl get nodes
kubectl -n <namespace> get pods,pvc
```

升级或回滚期间，切勿删除 PersistentVolumeClaim（PVC）。请将现有部署的 values 配置和清单文件纳入版本控制，包括所有镜像标签、存储拓扑、调度规则和 Secret 引用。

## 升级 Helm chart 部署

本流程适用于直接通过 [RustFS Helm chart](/installation/cloud-native/helm-chart/installation) 安装的 RustFS，不适用于由 RustFS Operator 创建的 Tenant。

记录当前发行版修订号、chart 版本、应用版本以及用户自定义的 values 配置：

```bash
helm status rustfs --namespace rustfs
helm history rustfs --namespace rustfs
helm get values rustfs --namespace rustfs -o yaml > rustfs-values.previous.yaml
```

按照安装时使用的方式准备目标 chart。如果使用 chart 仓库，请更新其索引并设置 chart 引用：

```bash
helm repo update rustfs
export RUSTFS_CHART=rustfs/rustfs
```

如果从源码仓库部署，请检出目标 RustFS 发行版，并让 `RUSTFS_CHART` 指向其 chart 目录：

```bash
export RUSTFS_CHART=./helm/rustfs
```

根据目标版本的变更说明更新 values 文件，将 `image.rustfs.tag` 设置为明确的 RustFS 版本号，然后应用升级：

```bash
helm upgrade rustfs "$RUSTFS_CHART" \
	--namespace rustfs \
	-f <values-file> \
	--set-string image.rustfs.tag=<target-version> \
	--wait \
	--timeout 10m
```

Helm 会执行滚动更新。监控发行版和 Pod，直到发布完成：

```bash
helm status rustfs --namespace rustfs
kubectl -n rustfs get pods,pvc,services
```

分布式模式会创建 StatefulSet：

```bash
kubectl -n rustfs rollout status statefulset/rustfs --timeout=10m
```

单机模式会创建 Deployment：

```bash
kubectl -n rustfs rollout status deployment/rustfs --timeout=10m
```

发布后验证 S3 API。如果该 API 未暴露到集群外部，请先启动安装指南中记录的端口转发：

```bash
curl -fsS http://localhost:9000/health/ready
```

### 回滚 Helm 发行版

列出发行版历史记录，确认上一个正常运行的修订版本，通过 Helm 恢复其 chart、values 配置和镜像设置：

```bash
helm history rustfs --namespace rustfs
helm rollback rustfs <previous-revision> \
	--namespace rustfs \
	--wait \
	--timeout 10m
```

回滚后再次检查工作负载和就绪端点。请勿卸载发行版或删除其 PVC。

## 升级 Operator 部署

Operator 部署包含两个独立的升级层面：

- RustFS Operator 和 Operator Console 通过 `rustfs-operator` Helm 发行版运行。
- 每个 Tenant 运行其 `spec.image` 字段声明的 RustFS 镜像。

修改 Tenant 镜像前，请先升级并验证 Operator 控制平面。切勿在单次维护窗口中同时升级 Operator 和多个 Tenant。

### 升级 Operator 发行版

记录当前发行版并保存其 values 配置：

```bash
helm status rustfs-operator --namespace rustfs-system
helm history rustfs-operator --namespace rustfs-system
helm get values rustfs-operator --namespace rustfs-system -o yaml \
	> rustfs-operator-values.previous.yaml
```

将本地 Operator 源码仓库更新到目标发行版，并核对其 chart values 和 CustomResourceDefinition（CRD）的变更。Helm 不会自动升级 chart 的 `crds/` 目录下的 CRD，因此请在升级控制器前先应用两个目标 CRD：

```bash
kubectl apply --server-side --force-conflicts \
	--field-manager=rustfs-operator-crd-upgrade \
	-f deploy/rustfs-operator/crds/tenant.yaml
kubectl apply --server-side --force-conflicts \
	--field-manager=rustfs-operator-crd-upgrade \
	-f deploy/rustfs-operator/crds/policybinding-crd.yaml
```

CRD 为集群级资源，由所有 Tenant 命名空间共享。先应用 CRD，Kubernetes API Server 才能识别新版控制器引入的字段。上述两个命令均执行成功后，使用维护的 values 文件升级 Operator：

```bash
helm upgrade rustfs-operator deploy/rustfs-operator/ \
	--namespace rustfs-system \
	-f <operator-values-file> \
	--set-string operator.image.tag=<target-operator-version> \
	--set-string console.image.tag=<target-operator-version> \
	--wait \
	--timeout 10m
```

升级 Tenant 前，请验证 CRD 和所有控制平面组件：

```bash
kubectl get crd tenants.rustfs.com
kubectl -n rustfs-system rollout status deployment/rustfs-operator --timeout=10m
kubectl -n rustfs-system rollout status deployment/rustfs-operator-console --timeout=10m
kubectl get tenants --all-namespaces
```

CRD 变更不属于 Helm 发行版历史记录，`helm rollback` 不会恢复它们。在考虑回滚控制器之前，请查看目标发行版的兼容性和迁移说明。如果该发行版明确支持降级，请恢复到之前的 Helm 修订版本，而不要应用旧的 CRD 文件：

```bash
helm history rustfs-operator --namespace rustfs-system
helm rollback rustfs-operator <previous-revision> \
	--namespace rustfs-system \
	--wait \
	--timeout 10m
```

若版本说明中存在单向工作负载或安全迁移，切勿跨版本降级，而应向前升级至包含修复的 Operator 发行版。

### 升级 Tenant

每个 Tenant 的 StatefulSet 均由 Operator 托管。切勿直接修改其容器镜像，否则控制器的调谐循环会将其还原回 Tenant 清单中声明的镜像。

记录当前 Tenant 镜像并确认其 `Ready` 状态：

```bash
kubectl -n storage-a get tenant tenant-a \
	-o jsonpath='{.spec.image}{"\n"}'
kubectl -n storage-a get tenant tenant-a
kubectl -n storage-a get pods,pvc -l rustfs.tenant=tenant-a
```

在用于安装 Tenant 的完整 `tenant.yaml` 中，仅将 `spec.image` 修改为 `rustfs/rustfs:<target-version>`，保持存储池、PVC 模板、凭证及其他配置不变。应用完整清单，并等待 Operator 完成新版资源调谐：

```bash
kubectl apply -f tenant.yaml
kubectl -n storage-a wait tenant/tenant-a \
	--for=condition=Ready \
	--timeout=10m
kubectl -n storage-a get pods -l rustfs.tenant=tenant-a
```

一次升级一个 Tenant。更新其他 Tenant 前，请确认其 S3 API 和[集群状态](/operations/status-check)。

### 回滚 Tenant

在 `spec.image` 中恢复之前记录的镜像，应用完整 Tenant 清单，然后再次等待 `Ready`：

```bash
kubectl apply -f tenant.yaml
kubectl -n storage-a wait tenant/tenant-a \
	--for=condition=Ready \
	--timeout=10m
```

Operator 会复用 Tenant 现有的 PVC。回滚期间，切勿删除 Tenant、其 StatefulSet 或 PVC。

## 后续步骤

查看[状态检查](/operations/status-check)和[可观测性](/operations/observability)，在发布后验证部署。