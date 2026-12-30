---
title: "集群生命周期运维"
description: "安全规划、启动、扩容、再平衡、退役、修复和重启纠删码 RustFS 集群，文中法定数量与存储类行为均经源码验证。"
---

本运维手册是纠删码 RustFS 部署的操作入口，涵盖布局边界、存储类与法定数量、零冗余模式、扩容、数据再平衡、退役、修复、磁盘更换与重启。文中所有行为均已对照 RustFS 源码验证；引入该内容的上游手册见 [rustfs/rustfs#7998](https://github.com/rustfs/rustfs/pull/7998)。

相关任务页面：[存储池扩容](./scaling/storage-pool-expansion.md)、[数据再平衡](./scaling/data-rebalancing.md)、[存储池退役](./scaling/storage-pool-decommission.md) 和 [节点修复](./high-availability/node-healing.md)。

## 布局边界

存储池的端点数量、集合数量、每集合磁盘数以及在存储池列表中的位置均属于持久化布局。启动时，RustFS 会将磁盘上持久化的格式与配置的磁盘数和集合宽度比对；若不匹配，则会以 `PoolTopologyMismatch`（单磁盘部署为 `UnsupportedSnsdExpansion`）永久启动失败，而不会自动迁移。此时请恢复原始端点和集合宽度，切勿通过删除 `format.json` 绕过该错误。

:::warning[切勿执行以下操作]

- 用更多或更少的端点覆盖已有存储池，或对已初始化的存储池修改 `RUSTFS_ERASURE_SET_DRIVE_COUNT`。
- 重新排列卷参数顺序，或将磁盘目录移动到其他槽位。
- 手工删除、复制或重命名对象分片、`xl.meta` 或 `.rustfs.sys` 下的任何内容。
- 把手工文件复制当作数据迁移。只有再平衡和退役会在对象锁保护下移动对象，并带版本复核与源端清理。

:::

运行时角色：

- **存储池（Pool）** —— 一份具有持久化布局的端点列表。多磁盘集合包含 2 到 16 块磁盘；单个本地路径是唯一的单磁盘布局。
- **存储池主节点（Pool leader）** —— 存储池的第一个端点。退役的启动、取消和清除请求可发送到任意节点，请求会通过经身份认证的节点间 RPC 转发给存储池主节点。
- **集群级状态** —— 再平衡与根修复会向对等节点传播，并在重启后从持久化元数据中恢复。

## 规划与首次启动

1. 按节点、机柜、电源和网络故障域规划端点。拓扑准入不是高可用保证：单节点存储池会随宿主机丢失全部分片，启动时会对每个多磁盘存储池记录 `host_failure_data_unavailable` 警告。
2. 为每个存储池选择集合宽度。各存储池宽度可以不同，但每个池必须均匀切分为同一宽度的集合（宽度取 2 到 16）；`RUSTFS_ERASURE_SET_DRIVE_COUNT` 仅用于锁定一个合法的集合宽度，没有其他作用。
3. 按[存储类](#存储类奇偶校验与法定数量)一节的规则选择 STANDARD 和 RRS 校验数，并按最窄的存储池校验，因为显式配置的校验数必须适配每一个存储池。
4. 记录完整的启动命令、端点顺序、存储池顺序、集合宽度和存储类变量。它们在每个节点上、每次重启时都必须完全一致。
5. 让 RustFS 独占使用每个端点路径。

卷来自位置参数或 `RUSTFS_VOLUMES`；不带参数的 `rustfs` 等价于使用环境变量卷的 `rustfs server`。省略号展开遵循 MinIO 模式：

```bash
# one pool, four nodes, four drives each: sixteen endpoints
rustfs server http://node{1...4}:9000/data{1...4}

# two pools; every argument must carry an ellipsis once there is more than one
rustfs server http://node{1...4}:9000/data{1...4} http://node{5...8}:9000/data{1...4}
```

参数多于一个时，每个参数都必须带省略号；每个存储池必须展开为至少两个不同的磁盘端点；单磁盘存储池不能加入多存储池部署；`{3...3}` 这类单元素区间不能绕过最小值要求。

存储类错误会在触碰任何磁盘之前终止启动。随后启动流程依次初始化本地磁盘、锁客户端和格式法定数量。

## 启动配置

| 变量 | 作用 | 边界 |
|---|---|---|
| `RUSTFS_ERASURE_SET_DRIVE_COUNT` | 固定集合宽度 | 必须是存储池的有效对称因数，最大 16；不能更改已初始化的存储池 |
| `RUSTFS_STORAGE_CLASS_STANDARD` | STANDARD 奇偶校验，格式 `EC:<n>` | 按存储池验证；只影响新写入 |
| `RUSTFS_STORAGE_CLASS_RRS` | RRS 奇偶校验，格式 `EC:<n>` | 按存储池验证；显式值在单磁盘上会失败，持久化的默认值 `EC:1` 在单磁盘上解析为 `0` |
| `RUSTFS_STORAGE_CLASS_OPTIMIZE` | 为兼容 MinIO 而接受 | 仅保存配置、当前未使用：运行时不生效 |
| `RUSTFS_STORAGE_CLASS_INLINE_BLOCK` | 固定的每分片内联上限（字节大小语法，如 `128KiB`） | 替代[内联对象](#内联对象)中的按比例默认值；超过 128 KiB 会记录警告 |

空的 `RUSTFS_STORAGE_CLASS_STANDARD` 或 `RUSTFS_STORAGE_CLASS_RRS` 会恢复自动策略并覆盖持久化的值。当对应的 `RUSTFS_` 变量未设置时，这些配置项以及 `ERASURE_SET_DRIVE_COUNT`、`VOLUMES` 的 `MINIO_` 前缀别名会自动映射到 `RUSTFS_` 变量；若两者同时设置，以 `RUSTFS_` 值为准，并在启动时报告冲突。

其他与数据迁移和列举相关的配置项：`RUSTFS_REBALANCE_MAX_ATTEMPTS`（默认 3）、`RUSTFS_DECOMMISSION_BUCKET_CONCURRENCY`（默认上限 4）、`RUSTFS_DECOMMISSION_ENTRY_CONCURRENCY`（默认上限 8，硬上限 64）、`RUSTFS_LIST_OBJECTS_QUORUM`（默认 `optimal`；接受 `disk`、`reduced`、`optimal`、`auto`，其他取值一律视为 `strict`）。这些配置均不会放宽对象法定数量、对象锁或版本检查。

## 存储类、奇偶校验与法定数量

### 几何结构

每个对象在一个集合的 `N` 块磁盘上做 Reed-Solomon 编码，得到 `K` 个数据分片和 `M` 个校验分片，`N = K + M`；任意 `K` 个分片即可重建对象。几何结构按对象存储在 `xl.meta` 中，因此之后修改默认值不会重写任何已有对象。对象哈希到某个集合，分片在集合内轮转；集合之间不共享故障预算。

各集合宽度的默认 STANDARD 校验数：1 块磁盘为 0，2 到 3 块为 1，4 到 5 块为 2，6 到 7 块为 3，8 到 16 块为 4。默认 RRS 校验数为 1（单磁盘为 0）。

校验规则：每个存储池的校验数上限为 `N/2`；仅当两者均非零时，要求 STANDARD 校验数不小于 RRS 校验数。校验数没有下限，因此 `EC:0` 在任何宽度上均合法。PUT、CopyObject 和 CreateMultipartUpload 仅接受 `STANDARD` 和 `REDUCED_REDUNDANCY`；其他 AWS 存储类会返回 `InvalidStorageClass`。

### 法定数量与容量

```text
usable capacity  ≈ raw × K / N
read quorum      = K            (metadata vote and shard decode)
write quorum     = K, or K + 1 when K == M
delete markers   = N/2 + 1      (majority, both write and vote)
```

16 块磁盘、`EC:4`：`K = 12`，可用容量约 75%，可容忍 4 块磁盘故障，读取需至少 12 个有效分片。2 块磁盘、`EC:1`：`K = M = 1`，单盘离线时仍可读，但无法继续写入。`.rustfs.sys` 下的内部元数据始终以 `N/2` 的校验数写入，不受所配置存储类的影响。

### 内联对象

当每个分片均不超过每分片预算时，对象会内联存储在 `xl.meta` 中。默认预算为 `256 KiB / K`，上限为每分片 128 KiB，因此增大集合宽度不会提高最大内联对象大小；在启用了版本控制的存储桶上，预算还会再除以 8。`RUSTFS_STORAGE_CLASS_INLINE_BLOCK` 可用固定的每分片上限替代按比例计算的默认值。每块磁盘只内联自身的分片，因此内联数据与外部分片具有相同的丢失语义。压缩或加密流仅在存储大小已知且位于预算内时才会内联。

### 写入与读取路径

写入路径按存储池解析布局，以 1 MiB 块执行 Reed-Solomon 编码，写入带 bitrot 校验的分片，只有在达到写入法定数量后才提交。未达到法定数量的写请求绝不会被报告为成功。读取路径在读取法定数量下选出权威元数据，校验 bitrot，并从至少 `K` 个分片解码，不足则直接失败；若在缺少分片的情况下读取成功，会将对象加入读修复队列。分片上传的各个分片沿用对象的几何结构与写入法定数量；`CompleteMultipartUpload` 会复核元数据与提交法定数量，因此已上传的分片并不等同于已提交的对象。

## 零冗余模式（EC:0）

`EC:0` 可用于 STANDARD、RRS 或两者，适用于任意集合宽度。它提供全部原始容量，不提供数据冗余。

:::danger[EC:0 意味着丢失单块磁盘即损失整个集合的数据]

除非集合之外另存有副本，否则一旦更换或清空磁盘，凡是分片落在该盘上的零冗余对象都将永久丢失。修复操作无法重建零冗余对象，并会对其报告 `no-parity object is unrecoverable`。生产部署应使用 `EC:1` 或更高配置；一旦集合跨多个节点，通常应以每集合 `EC:2` 或更高为底线。仅当外部层（RAID、复制、备份或可重建数据源）负责保障持久性与可用性且经过明确审批时，才可使用 `EC:0`。

:::

行为细节：

- **配置**：显式 `EC:0` 不会触发启动警告——零冗余警告仅针对自动零校验（即单磁盘存储池）触发。`STANDARD=EC:2` 搭配 `RRS=EC:0` 合法，因为任一侧为零时会跳过大小顺序校验；此时只有以 `x-amz-storage-class: REDUCED_REDUNDANCY` 写入的对象具备零冗余语义。
- **写入**：写入法定数量为 `N`：集合中任意一块磁盘不可写，写入即以 `ErasureWriteQuorum` 失败且不提交任何内容。由于零冗余分片事后无法重建，写入路径会在提交前将刚写入的每个分片与其 bitrot 哈希比对，拒绝提交已损坏的分片。
- **读取**：读取法定数量为 `N`。集合中任意一块磁盘离线时，该集合内所有零冗余对象的 HEAD 和 GET 都会以 `ErasureReadQuorum` 失败，不存在降级读取。
- **删除**：删除标记和版本删除采用多数派法定数量（`N/2 + 1`），因此在读写均失败的集合上删除仍可能成功。删除成功不代表集合健康。
- **单盘离线时仍可用的功能**：存储桶操作、`.rustfs.sys` 元数据、删除标记以及满足列举法定数量的列举。集合中的其余操作均不可用，包括涉及这些对象的再平衡与退役——它们必须读取全部 `N` 个分片。
- **事后提高校验数不会重写已有对象**：修改配置后，必须重新上传或服务端复制各个对象，才能重新获得冗余保护。

## 启动后验证

只读管理检查：

```text
GET /rustfs/admin/v5/pools?view=OPERATIONS
GET /rustfs/admin/v5/pools/{pool}
GET /rustfs/admin/v5/decommissions?pool=pools%2F{pool}
GET /rustfs/admin/v5/clusterSnapshot
GET /rustfs/admin/v5/runtimeCapabilities
```

使用管理端口。从 `pools[].name` 取得存储池资源名，作为查询参数时需做 URL 编码。保留 `snapshotEtag` 供退役请求使用。

确认项：存储池数量、每池端点数、每池集合数量与宽度、本地与远端端点，以及不存在拓扑不匹配。

数据面检查：分别写入一个 STANDARD 对象和一个 RRS 对象；验证 GET、HEAD、范围 GET、CopyObject 和一次分片上传；在容错范围内让一块磁盘或一个节点离线，确认读取不受影响、写入符合法定数量规则；随后恢复该磁盘或节点，确认修复队列排空且不再出现 bitrot 错误；确认每个节点上报的存储池元数据和集群快照一致。

## 扩容

已有存储池无法原地增长，只能新增存储池：

1. 规划新池的节点、磁盘和故障域；每个新存储池需要至少两个磁盘端点和自己的有效集合布局。
2. 在每个节点上准备好空的、由 RustFS 独占的路径。
3. 在**每个**节点上把新池追加到启动参数末尾，保持已有存储池及其顺序、端点和集合宽度不变。单节点单磁盘部署无法扩容，请改用 S3 迁移。
4. 重启并按前述检查验证。
5. 新写入会分布在可用存储池上；旧对象留在原处。要移动它们，请启动再平衡。重启永远不会触发再平衡。

新增存储池不会为已有对象增加校验冗余，也不会复制任何数据。跨池迁移只有再平衡和退役两种途径。完整操作示例参见[存储池扩容](./scaling/storage-pool-expansion.md)。

## 数据再平衡

再平衡按使用率在存储池之间重新分布对象。前置条件：多于一个存储池（单池返回 `NotImplemented`）、没有正在运行或冲突的退役，且 `start` 或 `stop` 不带查询字符串。

```text
POST /rustfs/admin/v5/cluster:startRebalance
GET /rustfs/admin/v5/rebalance
POST /rustfs/admin/v5/operations/{operation}:cancel
```

启动时提交 JSON 请求体，例如 `{"requestId":"<uuid>"}`。在 `rebalance` 中观察 `state` 和 `pools`，取消时使用返回的 `operation` 资源名。

启动时会向对等节点传播准入围栏和工作线程状态；若传播失败，会回滚到终态并报告未完成回滚的对等节点。停止操作会关闭准入、终止本地与远端工作线程，并持久化停止状态。仅当没有任何存储池处于 active 或 stopping 状态、`lastError` 为空或已查明原因、`cleanupWarnings` 已确认无碍、停止状态已同步至所有对等节点，且已迁移对象可从新存储池正常读取时，才可视为再平衡完成。每池状态保存在 `rebalance.bin` 中，切勿通过删除该文件来解除阻塞。完整操作参见[数据再平衡](./scaling/data-rebalancing.md)。

## 退役

运维摘要——仅支持非旧式（省略号展开语法）的多存储池部署；其他部署一律返回 `NotImplemented`。再平衡运行期间会阻止启动退役。

```text
GET /rustfs/admin/v5/pools?view=OPERATIONS
POST /rustfs/admin/v5/decommissions?requestId={uuid}
GET /rustfs/admin/v5/decommissions
POST /rustfs/admin/v5/decommissions/{decommission}:cancel
POST /rustfs/admin/v5/decommissions/{decommission}:clear
```

启动时提交 `{"pools":["pools/<id>"],"etag":"<snapshotEtag>"}`。取消或清除时使用退役任务资源名，在 JSON 请求体中传递该任务最新的 `etag`。

- 目标在持久化任何状态之前批量验证：未知、重复、active、queued 或 completed 的目标会被拒绝；failed 或 canceled 的目标必须先清除，除非其中还有未解决的列举条目——此时重新发起 start 就是重试路径。
- 条目状态：`queued` → `active` → `completed`、`failed` 或 `canceled`，持久化在 `pool.bin` 中。启动时会恢复尚未进入终态的条目，并跳过已处于终态的历史条目。
- 处于任何退役状态的源池都会拒绝新的普通 PUT 和新的分片上传（暂存的 PUT 会收到 `SlowDown`）；源池处于非终态期间，已发起的分片上传仍可继续完成并排空。
- `clear` 仅删除 failed 或 canceled 的元数据，绝不会把数据迁回源池。
- 仅当条目状态为 `completed`、待释放版本与分层归属已收敛，且每个节点显示状态一致后，才可将源池从启动参数中移除。在此之前切勿拔出源盘，也不要用删除目录代替修改配置。

完整操作参见[存储池退役](./scaling/storage-pool-decommission.md)。

## 修复与磁盘更换

### 管理修复

```text
POST /rustfs/admin/v5/healJobs?requestId={uuid}
GET /rustfs/admin/v5/healJobs/{job}
POST /rustfs/admin/v5/healJobs/{job}:cancel
GET /rustfs/admin/v5/backgroundHeal
GET /rustfs/admin/v5/replacementRecovery
```

使用 `bucket`、`prefix` 选择范围，扫描选项放在 `options` 中，例如 `{"bucket":"photos","prefix":"2026/","options":{"recursive":true,"dryRun":true}}`。

- 根修复必须设置 `recursive=true` 或同时指定 `pool` 和 `set`；不带前缀的存储桶修复默认为递归执行，带前缀的修复则遵循 `recursive` 设置；
- `readRepair=true` 会以 `InvalidArgument` 被拒绝；
- 省略 `nolock` 或将其设为 `false`。
- 使用返回的 `name` 查询任务，取消时传入任务当前的 `etag`。启动响应丢失后，使用原 `requestId` 重发相同请求。

修复会从满足法定数量的元数据中选出权威版本；当缺失分片数超过校验容忍上限，或持久化几何结构与集合不匹配时，拒绝修复。修复与 PUT、删除、分片上传完成及数据迁移共享 `(bucket, object)` 对象锁。

### 磁盘更换

1. 确认受影响集合的对象仍满足读取法定数量（`EC:0` 下无法满足），并从存储池状态中记录存储池索引、集合索引、槽位及故障磁盘的 UUID。
2. 在**相同**的端点和挂载路径上更换为归属 RustFS 的空文件系统。切勿复制旧盘目录；复制来的 `format.json` 会声明集合已在追踪的旧盘身份。
3. 将节点重新上线。空磁盘不属于格式法定数量成员，其槽位会保持离线，直到纠删码集合修复任务将格式写回原槽位并重建分片——该任务会在启动或磁盘扫描器检测到挂载标识变化时自动记录换盘意图并触发，也可通过带 `options.pool` 和 `options.set` 参数的 `POST /rustfs/admin/v5/healJobs` 手动触发管理纠删码集合修复。
4. 观察 `GET /rustfs/admin/v5/replacementRecovery`、后台修复状态、磁盘健康与 bitrot 计数。队列显示 `idle` 或抽样对象可读均不能作为更换完成的依据。
5. 当恢复接口对该实例报告 `completed`，且抽样对象的 `xl.meta` 和分片均已出现在新磁盘上时，更换才算完成。

如果集合丢失的磁盘数超过其校验容忍上限，修复将无法重建数据，请从复制目标、远程分层或备份恢复。更完整的修复机制参见[节点修复](./high-availability/node-healing.md)。

## 重启与恢复

- **普通重启**：无进行中的拓扑变更、所有节点启动参数一致、逐个节点重启。启动时会重新加载存储池元数据、`rebalance.bin`、退役队列和修复恢复记录，并按主节点与归属规则恢复工作线程。
- **再平衡**：先查看 `/rustfs/admin/v5/rebalance`。在决定停止或重启之前，先处理好处于 active 或 stopping 状态的存储池、`lastError`、清理警告和停止传播状态。切勿删除 `rebalance.bin`。
- **退役**：非终态条目会在重启后自动恢复；failed 和 canceled 条目同样保留，直至按允许路径清除或重试。
- **根修复**：优雅关机会将未完成的集群修复持久化为 `.rustfs.sys` 下的 `root-heal-<task-id>.json`，并在重启后以相同任务 id 重放。无效、超大或不受支持的记录会被移至隔离前缀并记日志跳过，等待运维人员处理。切勿删除隔离标记，也不要复用任务 id。
- **非正常关机**：若上次运行遗留了异常退出标记，修复管理器会为每个本地集合排队一次完整的纠删码集合修复；优雅关机会自动清除该标记。

## 互斥与禁止操作

| 操作 | 与再平衡并行 | 与退役并行 | 说明 |
|---|---|---|---|
| PUT、DELETE、分片上传完成 | 对象锁 | 源池拒绝新的对象写入与提交 | 切勿绕过存储池围栏 |
| 退役 | 再平衡运行期间被拒绝 | 串行队列 | 仅主节点可执行变更 |
| 再平衡 | 仅多存储池 | 退役运行或冲突期间被拒绝 | 不接受查询参数 |
| 管理修复 | 对象锁 | 仅修复数据，不改变退役状态 | `nolock=false` |
| 磁盘更换 | 不可改变布局 | 避免对退役中的源池执行 | 相同槽位、空磁盘 |

:::warning[禁止事项]

切勿在再平衡或退役运行期间修改启动端点；切勿删除 `.rustfs.sys`、`rebalance.bin`、`pool.bin` 或根修复记录；切勿在同一存储池上并发执行手工修复、文件复制和磁盘更换；切勿将 start 请求返回的 HTTP 200 当作任务完成。

:::

## 检查清单

- **启动或扩容后**：每个节点的端点与存储池顺序一致；拓扑与持久化格式一致；对等节点就绪；新端点唯一且由 RustFS 独占；GET、HEAD、范围 GET 和分片上传均已验证。
- **再平衡后**：无存储池处于 active 或 stopping 状态；`lastError` 为空或已查明原因；`cleanupWarnings` 已处理；停止状态已同步完成；已迁移对象可读。
- **退役后**：状态为 `completed`；其余条目已按策略处理；源池拒绝新写入；待释放版本、分层归属和列举条目已收敛；拔盘前已更新所有节点的启动参数。
- **修复或更换后**：更换恢复状态为 `completed`；槽位与 UUID 正确；修复队列已排空；bitrot 计数不再增长；抽样的当前与历史版本可读；无遗留临时目录。

## rc 命令映射

`rc` 是 RustFS 命令行客户端（参见[命令行客户端（rc）](./rc.mdx)）；其 `expand` 命令组是 `rebalance` 的别名——服务端没有独立的 expand API。以下列出常用参数，其余请运行 `rc admin <group> --help` 查看已安装版本的帮助。

```bash
rc alias set local http://localhost:9000 <your-access-key> <your-secret-key>
rc ping local
rc ready local --timeout 2
rc admin info cluster local
rc admin info disk local --offline
rc admin pool list local
rc admin pool status local 0 --by-id
rc admin rebalance start local
rc admin rebalance status local
rc admin rebalance stop local
rc admin decommission start local '/data/pool1/disk{1...4}'
rc admin decommission status local 1 --by-id
rc admin decommission cancel local 1 --by-id
rc admin decommission clear local 1 --by-id
rc admin heal start local --scan-mode deep
rc admin heal start local --bucket logs --prefix 2026/ --scan-mode deep
rc admin heal status local --client-token <TOKEN_FROM_START>
rc admin heal stop local --client-token <TOKEN_FROM_START>
```

| `rc` 命令 | 服务端路由 |
|---|---|
| `rc ping` / `rc ready` | `GET /health` / `GET /health/ready` |
| `rc admin pool list` / `status` | `GET /rustfs/admin/v5/pools` / `GET /rustfs/admin/v5/pools/{pool}` |
| `rc admin rebalance …`（别名 `expand`） | `POST /rustfs/admin/v5/cluster:startRebalance` / `GET /rustfs/admin/v5/rebalance` / `POST /rustfs/admin/v5/operations/{operation}:cancel` |
| `rc admin decommission start` / `cancel` / `clear` | `POST /rustfs/admin/v5/decommissions` / `POST /rustfs/admin/v5/decommissions/{decommission}:cancel` / `POST /rustfs/admin/v5/decommissions/{decommission}:clear` |
| `rc admin decommission status` | `GET /rustfs/admin/v5/decommissions` |
| `rc admin heal start` / `status` / `stop` | `POST /rustfs/admin/v5/healJobs` / `GET /rustfs/admin/v5/healJobs/{job}` / `POST /rustfs/admin/v5/healJobs/{job}:cancel` / `GET /rustfs/admin/v5/backgroundHeal` |

`rc admin heal start` 支持 `--bucket`、`--prefix`、`--scan-mode`、`--remove`、`--recreate` 和 `--dry-run`，不支持 `nolock`、`forceStart`、`forceStop`、`pool` 或 `set`。更换恢复暂无对应的 `rc` 命令，请直接调用 `GET /rustfs/admin/v5/replacementRecovery`。

## 参考资料

- 上游运维手册：[rustfs/rustfs#7998](https://github.com/rustfs/rustfs/pull/7998) 中的 `docs/operations/cluster-lifecycle-operations.md` —— 本页即据此改编，文中所有论断均已逐条对照 RustFS 源码验证。
- [存储池扩容](./scaling/storage-pool-expansion.md) · [数据再平衡](./scaling/data-rebalancing.md) · [存储池退役](./scaling/storage-pool-decommission.md) · [节点修复](./high-availability/node-healing.md) · [命令行客户端（rc）](./rc.mdx)
