---
title: "存储池扩容"
description: "向 RustFS 集群新增存储池，并通过控制台或 rc 验证扩容后的拓扑。"
---

向由 systemd 管理的 Linux **RustFS** 集群添加存储池。允许短暂停机时，选择**冷扩容**，统一重启服务；需要在新池加入时继续处理 S3 请求，选择**热扩容（Beta）**。两种方式任选其一。

## 确保条带宽度与纠删码配置一致

**新旧池的以下三项配置必须完全一致。** 即使由 RustFS 自动选择，也要核对实际生效值。条带宽度是每个纠删集的磁盘数，不是整个池的磁盘总数。新池的磁盘必须能按原宽度组成完整的纠删集。

| 环境变量 | 必须一致的值 | 示例 |
| --- | --- | --- |
| `RUSTFS_ERASURE_SET_DRIVE_COUNT` | 每个纠删集的磁盘数 | `4` |
| `RUSTFS_STORAGE_CLASS_STANDARD` | `STANDARD` 的校验分片数 | `EC:2` |
| `RUSTFS_STORAGE_CLASS_RRS` | `REDUCED_REDUNDANCY` 的校验分片数 | `EC:1` |

在控制台查看运行中的布局，对照[纠删码（EC）配置](../../installation/requirement/ec-configuration.md)核查启动文件。不要为套用示例而修改已有布局。备份重要数据和配置，记录当前存储池和容量，确认集群健康、节点间域名解析正常、时钟同步且端口 `9000` 互通。

## 冷热扩容的共同准备：磁盘与服务安装

示例在 `rustfs-node1`（池 0）的基础上新增 `rustfs-node2`（池 1），每个节点有四块磁盘。无论选择哪种方式，都先**仅在新节点上**完成以下步骤。

### 准备四块空盘

用 `lsblk -o NAME,SERIAL,SIZE,FSTYPE,MOUNTPOINTS` 按序列号核对设备。按照 [Linux 磁盘准备指南](../../installation/linux/prerequisites-and-service.md)，**只将新空盘**格式化为 XFS，通过 `/etc/fstab` 持久挂载，每个目录挂载一块盘。确认以下命令列出四个不同的设备，而不是根文件系统上的普通目录：

```bash
for path in /data/rustfs{1..4}; do
  findmnt --mountpoint "$path" -o SOURCE,TARGET,FSTYPE,OPTIONS || break
done
```

### 安装服务，暂不启动

安装与池 0 相同版本的 RustFS，[配置 systemd 服务](../../installation/linux/prerequisites-and-service.md)，授予服务账户对四个挂载点的读写权限。执行 `sudo systemctl daemon-reload`，确认 `systemctl is-active rustfs` 返回 `inactive`。沿用集群凭证和 EC 配置，在新节点启动文件中填写以下**完整目标拓扑**：

```ini title="/etc/default/rustfs"
RUSTFS_VOLUMES="http://rustfs-node1:9000/data/rustfs{1...4}/mnmd http://rustfs-node2:9000/data/rustfs{1...4}/mnmd"
```

:::warning[不要初始化独立集群]

保留所有旧池表达式及其顺序，用空格分隔并在末尾追加新池。切勿只配置新节点自己的磁盘就启动服务，否则可能生成不同的部署 ID，导致新池无法加入。

:::

## 冷扩容

```mermaid
flowchart LR
  A["rustfs-node1: stop"] --> B["RUSTFS_VOLUMES: 0 + 1"]
  B --> C["rustfs-node1: start"]
  B --> D["rustfs-node2: start"]
  C --> E["Pools 0 and 1 online"]
  D --> E
```

1. 完成上述磁盘准备和服务安装。暂停客户端流量，在**所有旧节点**执行 `sudo systemctl stop rustfs`。从此时开始停机。
2. 修改每个旧节点的 `/etc/default/rustfs`。逐一核对完整的 `RUSTFS_VOLUMES` 和上述三项布局配置，确保与新节点一致。
3. 在**所有新旧节点**并行执行 `sudo systemctl start rustfs`，不要等一个节点就绪后再启动下一个。
4. 确认各节点的 `systemctl is-active rustfs` 均返回 `active`。完成下方的存储池及 S3 验证后再恢复客户端流量。

## 热扩容（Beta）

完成相同的磁盘准备和服务安装，**保持旧节点运行**。使用控制台提供 **Cluster Management > Pool Management > Expansion** 入口的版本。直接在控制台输入配置时，RustFS 必须能写入启动文件（默认 `/etc/default/rustfs`，或由 `RUSTFS_CONFIG_FILE` 指定），以便持久化变更。

```mermaid
sequenceDiagram
    participant C as Console
    participant A as rustfs-node1
    participant B as rustfs-node2
    C->>A: Enter Maintenance Mode
    B->>A: Join (0 + 1)
    Note over B: Standby
    C->>A: Check Configuration
    C->>A: Run Preflight Check
    A->>B: Preflight
    B-->>A: Ready for hot reload
    C->>A: Exit Maintenance & Hot-Reload
    A->>B: Activate
    A-->>C: Pools 0 and 1 online
```

1. 在旧集群选择 **Enter Maintenance Mode**（进入维护模式）。S3 读写继续，拓扑被锁定，不能启动再平衡或存储池退役。
2. 使用完整目标配置，**仅在新节点**执行 `sudo systemctl start --no-block rustfs`。新节点进入待命状态，等待激活。用 `sudo journalctl -u rustfs -f` 查看启动日志，暂不将其加入客户端负载均衡。
3. 在 **Target Storage Pool Configuration** 的 **Target RUSTFS_VOLUMES** 中输入空格分隔的完整列表。只复制示例中双引号内的内容，不带变量名和引号，也不能只填新池。
4. 依次选择 **Check Configuration** 和 **Run Preflight Check**。若检查失败，按提示修正配置差异或等待磁盘初始化完成，再重新执行两项检查。所有节点都可热重载后才能应用。
5. 选择 **Exit Maintenance & Hot-Reload**。确认已退出维护模式，且每个节点的启动文件都已保存扩容后的 `RUSTFS_VOLUMES`。完成下方验证后再向新节点分发流量。

## 验证冷扩容或热扩容结果

在 **Pool Management** 中确认两个池均处于活动且在线状态，八块磁盘全部在线，新增容量符合预期。旧版控制台也可在 **Rebalance** 查看池数量和容量。

![Rebalance 页面显示两个存储池和总容量](./images/pool-expansion-console.png)

用 [`rc`](../rc.mdx) 为日常使用的 S3 端点配置别名 `rustfs`。对比扩容前后的列表，按从零开始的 ID 查看新池（此处为 `1`）：

```bash
rc admin pool list rustfs
rc admin pool status rustfs 1 --by-id
```

读取扩容前已存在的已知对象。然后在空工作目录执行以下命令，使用有读写权限的现有测试桶上传并回读新对象：

```bash
key="rustfs/my-bucket/expansion-$(date +%s)/hello.txt"
printf 'RustFS pool expansion\n' > hello.txt
rc cp ./hello.txt "$key" &&
  rc cp "$key" ./downloaded.txt &&
  cmp hello.txt downloaded.txt
```

`cmp` 无输出且退出码为 `0` 表示内容一致。此测试验证 S3 读写，不代表对象一定写入了新池。

## 后续步骤

扩容不会自动迁移已有对象。如需重新分配，请参阅[数据再平衡](./data-rebalancing.md)。`rc admin expand` 管理再平衡，不会新增池。Kubernetes 部署请使用 [Helm 存储池配置](../../installation/cloud-native/index.md)，不要修改 systemd 文件。控制台截图见[冷热扩容图解](https://rustfs.com/blog/pool-expansion-cold-and-hot-expansion/)。
