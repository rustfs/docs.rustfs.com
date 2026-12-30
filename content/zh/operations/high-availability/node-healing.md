---
title: "节点修复"
description: "恢复故障的 RustFS 节点和磁盘、监控自动修复，并使用 rc 运行可控范围的手动修复任务。"
---

RustFS 修复利用纠删码集合中剩余的健康分片，重建缺失或不一致的数据。在恢复不可用节点、更换故障磁盘，或排查扫描器与修复告警后，请按本流程操作。

修复是集群存储操作。它不同于[站点复制](/operations/high-availability/site-replication)，后者在独立的 RustFS 部署之间复制数据和身份配置。

:::warning[修复不是备份]

只有当受影响纠删码集合中保留足够的健康分片时，RustFS 才能重建数据。当故障超出集合的可用冗余时，修复无法恢复对象，也无法防范有意删除或应用级损坏。请根据恢复要求维护独立备份或复制。

:::

## 修复的工作方式

RustFS 通过集群修复队列协调多个修复来源：

- `autoHeal`：自动磁盘扫描器检测未格式化或中断后恢复的磁盘，并将纠删码集合修复加入队列。
- `scanner`：后台数据扫描器发现存储状态不一致时，可以将对象和存储桶修复加入队列。
- `readRepair`：读修复路径可在处理请求时将发现的异常加入修复队列。
- `internal`：内部恢复路径可提交由系统发起的修复任务。
- `admin`：管理员可使用 `rc admin heal start` 提交递归、存储桶或前缀修复任务。

自动磁盘修复以低优先级运行。`healOperations` 状态对象通过这些来源名称区分排队中、活跃和重试中的任务。

:::note[重建会消耗集群资源]

修复会读取健康分片并写入重建数据，深度扫描还会带来额外的磁盘读取和校验和计算开销。恢复期间，请监控客户端延迟、磁盘利用率、可用容量和修复队列。

:::

## 要求

恢复节点或磁盘前，请准备：

- 仍有足够健康分片来重建受影响数据的 RustFS 部署。
- 稳定的节点地址和最初配置的存储挂载路径。
- 容量适合受影响纠删码集合的替换存储。
- 安全管理主机上的 RustFS [`rc`](/operations/rc) 客户端。
- 允许执行集群信息、扫描器和修复操作的管理凭证。
- 更换硬件或运行深度递归扫描时的维护窗口。

更改硬件前，请记录故障节点、存储池、集合、磁盘端点、挂载路径和文件系统 UUID。恢复完成前，请勿从同一纠删码集合中移除其他磁盘。

## 1. 识别故障组件

如尚未配置，请使用 S3 地址和受信管理地址创建 [`rc` 别名](/operations/rc)，并按提示输入凭证。

```bash
rc alias set rustfs https://rustfs.example.com:9000 --admin-endpoint https://mgmt.internal.example.com:9001 --region us-east-1 --bucket-lookup path
```

检查集群就绪状态、拓扑、存储健康状态和修复活动：

```bash
rc ready rustfs
rc admin info cluster rustfs
rc admin info storage rustfs
rc admin scanner status rustfs
rc admin heal status rustfs
```

集群降级时，就绪检查可能失败。使用管理信息命令确定不可用的节点或磁盘，并记下其存储池和纠删码集合位置。

如需便于程序解析的输出，可指定 JSON 格式：

```bash
rc --json admin info storage rustfs
rc --json admin heal status rustfs
```

汇总修复状态会报告运行时状态、排队和活跃任务、重试中的任务、请求来源、优先级以及可用的进度计数器。队列长度为零并不能证明离线磁盘已更换或每个对象均可恢复，请结合存储拓扑和就绪状态综合判断。

## 2. 恢复节点或磁盘

启动手动修复前，请先排除底层故障。

对于节点中断：

1. 恢复节点配置的网络标识，以及它通过 S3 API 端口（通常为 `9000`）与其他所有 RustFS 节点的连接。
2. 将原始数据磁盘挂载到其配置路径。
3. 确认 RustFS 进程使用与集群其余部分相同的存储端点配置。
4. 启动 RustFS，并确认节点重新加入集群。

对于故障磁盘：

1. 移除或重新挂载存储前，停止受影响节点上的 RustFS 进程。
2. 更换故障设备，并按照[磁盘准备](/installation/requirement/disk-preparation)准备其文件系统。
3. 将替换设备挂载到故障磁盘使用的准确路径，并使用其文件系统 UUID 更新 `/etc/fstab`。
4. 启动 RustFS 前，验证挂载、文件系统类型、所有权和可用容量。
5. 启动 RustFS，并确认磁盘出现在预期的存储池和纠删码集合中。

```bash
findmnt /data/rustfs0
df -hT /data/rustfs0
rc admin info storage rustfs
```

:::warning[切勿盲目复用旧磁盘数据]

将设备挂载到 RustFS 数据路径前，请确认每块设备的标识和内容。切勿在磁盘之间复制内部元数据、将多个已配置端点合并到同一个替换文件系统中，或将替换设备挂载到仍包含有效数据的路径之上。

:::

## 3. 监控自动修复

节点或替换磁盘上线后，RustFS 会自动检测待恢复对象，并将纠删码集合修复任务加入队列。同时检查存储状态和汇总修复活动：

```bash
rc admin info storage rustfs
rc admin heal status rustfs
rc admin scanner status rustfs
```

在 JSON 输出中关注以下字段组：

| 字段 | 含义 |
| --- | --- |
| `state` | 修复运行时状态，例如 `active` 或 `idle`。 |
| `healQueueLength` | 修复队列中等待的任务总量。 |
| `healActiveTasks` | 当前运行的修复任务总数。 |
| `healOperations` | 按来源（`scanner`、`admin`、`autoHeal`、`internal` 和 `readRepair`）及优先级分组的队列、活跃和重试计数。 |
| `progress` | 已扫描、已修复、失败对象数及已处理字节数的统计总计。 |
| `clusterStatusComplete` | 响应是否完整涵盖所有预期节点。 |

切勿仅将 `idle` 视为恢复成功。请确认替换磁盘在线、无残留修复失败、集群已就绪，且抽样对象可正常读取。

## 4. 运行定向手动修复

当自动恢复未覆盖目标路径，或故障后需要主动触发扫描时，请运行手动修复任务，并从包含受影响数据的最小存储桶或前缀开始。

预览存储桶修复而不应用更改：

```bash
rc admin heal start rustfs \
	--bucket my-bucket \
	--scan-mode normal \
	--dry-run
```

查看预览后运行定向修复：

```bash
rc admin heal start rustfs \
	--bucket my-bucket \
	--scan-mode normal
```

已知受影响范围时，将任务限制为对象前缀：

```bash
rc admin heal start rustfs \
	--bucket my-bucket \
	--prefix archive/ \
	--scan-mode deep
```

`normal` 是默认扫描模式。当需要更深入的数据验证，并已为额外磁盘 I/O 做好规划时，请使用 `deep`。仅当必须递归扫描所有存储桶时，才省略 `--bucket`。

:::warning[单独审查修改选项]

`--remove` 选项会删除悬空对象或分片，`--recreate` 用于重新创建缺失数据。在检查受影响的存储状态、通过 `--dry-run` 预演并确认预期结果之前，切勿将任一选项加入故障处置命令中。

:::

## 5. 跟踪手动任务

每次手动修复都会返回 `clientToken`。请将其随故障记录一并留存，后续查询状态或停止该任务时均需提供此令牌。

对于存储桶或前缀任务，请传入原始目标和令牌：

```bash
rc admin heal status rustfs \
	--bucket my-bucket \
	--prefix archive/ \
	--client-token <client-token>
```

对于未使用 `--bucket` 启动的递归任务，请仅使用令牌：

```bash
rc admin heal status rustfs --client-token <client-token>
```

不带令牌的命令仍提供集群范围的后台摘要：

```bash
rc admin heal status rustfs
```

任务状态可能包含已扫描、已修复和失败条目总数、已处理字节数、当前条目、扫描模式、开始时间和最后更新时间。请逐一排查失败条目，切勿仅依赖任务的汇总状态。

## 6. 验证恢复

修复队列排空后，请验证集群和已恢复的数据路径：

```bash
rc ready rustfs
rc admin info cluster rustfs
rc admin info storage rustfs
rc admin heal status rustfs
```

从受影响的存储桶和版本中读取代表性对象。对于已知的测试对象：

```bash
rc object stat rustfs/my-bucket/hello.txt
rc object copy rustfs/my-bucket/hello.txt ./hello-recovered.txt
```

如果有独立校验和或可信来源，请将下载的对象与其比较。对象读取成功仅验证该请求，并不验证集群中的每个对象或每个分片。

集群就绪后，请继续监控存储健康状态和修复失败指标，并保留故障时间线、故障设备信息、任务令牌及最终状态输出以供复盘。

## 7. 停止手动修复

仅停止已识别的任务。对于存储桶或前缀任务，请包含原始目标和令牌：

```bash
rc admin heal stop rustfs \
	--bucket my-bucket \
	--prefix archive/ \
	--client-token <client-token>
```

使用以下命令停止递归的令牌范围任务：

```bash
rc admin heal stop rustfs --client-token <client-token>
```

不带令牌的停止命令会作用于全局后台修复任务：

```bash
rc admin heal stop rustfs
```

仅当继续执行后台修复会带来更高运维风险时，才使用全局停止。停止修复会使恢复处于未完成状态；结束故障处理前，请记录原因并明确后续如何恢复修复任务。

## 故障排除

### 替换磁盘后未触发修复

确认替换设备已挂载到配置的端点，并已出现在 `rc admin info storage` 输出中。检查 RustFS 日志中是否存在磁盘识别、格式化、权限或队列准入失败记录，并通过 `rc admin heal status` 确认修复服务已初始化。

### 修复状态不完整

如果 `clusterStatusComplete` 为 false，说明有一个或多个预期节点未返回汇总响应。请先恢复节点间连接，并逐一检查各节点的存储与进程健康状态，再采信集群统计总计。

### 队列持续活跃

按来源对比排队中、运行中和重试中的任务：持续增长的 `autoHeal` 计数表示正在执行磁盘或纠删码集合恢复；扫描器任务表示后台巡检发现的异常；管理任务则为手动提交的修复。启动其他任务前，请先检查磁盘延迟、可用容量、节点连接和重复失败条目。

### 对象无法重建

停止受影响纠删码集合上的其他维护。保留剩余磁盘和日志，然后确定是否仍有足够的健康分片。当可用冗余已经耗尽时，重复深度扫描无法重建数据。

### 无法查询手动任务

使用 `heal start` 返回的 `clientToken`。查询存储桶和前缀任务时，必须使用启动时相同的 `--bucket` 和 `--prefix` 目标；递归根任务使用令牌而不带存储桶。

## 后续步骤

- 查看[状态检查](/operations/status-check)，了解就绪状态、集群和容量检查。
- 配置[可观测性](/operations/observability)，针对磁盘健康状态和持续恢复工作发出告警。
- 当恢复需要独立的 RustFS 部署时，请查看[站点复制](/operations/high-availability/site-replication)。