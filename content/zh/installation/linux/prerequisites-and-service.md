---
title: "Linux 前提条件与服务配置"
description: "所有 RustFS Linux 部署模式共用的前提条件、磁盘准备、二进制安装及 systemd 服务配置。"
---

本页涵盖三种 Linux 部署模式共用的前提条件与服务配置步骤：[SNSD](./single-node-single-disk.md)、[SNMD](./single-node-multiple-disk.md) 和 [MNMD](./multiple-node-multiple-disk.md)。请先完成以下步骤，再返回对应部署模式页面配置环境变量文件并启动服务。

## 操作系统版本

建议使用 Linux 内核 4.x 或更高版本；5.x/6.x 版本可获得更好的 I/O 吞吐量和网络性能。Ubuntu 22.04 和 RHEL 8.x 都适合安装 RustFS。

## 防火墙

保持主机防火墙开启。设置 `RUSTFS_ADMIN_LEGACY_ON_S3=false` 后，S3 默认监听 `9000`，仅向需要访问的 S3 客户端和集群节点开放。管理监听在 `9001` 提供 Admin API 和控制台。关闭控制台后，管理监听仍然运行。

本机客户端或反向代理使用环回管理地址。需要从其他主机直接管理时，将管理监听绑定到私网地址，仅允许受信管理网段访问。不要在 `public` 区域开放 `9001`。

使用 firewalld 时先核对活动区域。示例假设相关接口属于 `internal` 区域，并使用示例管理网段。请替换为实际区域和网段。管理监听绑定在环回地址时，省略管理规则。

```bash
sudo firewall-cmd --get-active-zones
```

```bash
sudo firewall-cmd --zone=internal --add-port=9000/tcp --permanent
sudo firewall-cmd --zone=internal --add-rich-rule='rule family="ipv4" source address="192.0.2.0/24" port port="9001" protocol="tcp" accept' --permanent
sudo firewall-cmd --reload
```

同一部署中的所有 RustFS 节点**必须**使用同一个 S3 监听端口。参阅 [firewalld 命令参考](https://firewalld.org/documentation/man-pages/firewall-cmd.html)。

## 内存要求

测试环境中 RustFS 至少需要 2 GB 内存；生产环境至少需要 128 GB 内存。

## 时间同步

RustFS 分布式部署中的所有节点**必须**保持时钟同步。RustFS 依赖时间戳进行请求签名、对象版本控制、分布式锁和复制。节点间的时钟漂移可能导致：

- **请求签名失败** — S3 签名验证依赖准确的时间戳。
- **复制和一致性问题** — 时钟偏移可能导致对象版本过时或冲突。
- **锁竞争问题** — 分布式锁依赖时间戳判断租约过期。
- **服务启动失败** — 如果节点间时钟偏移超过安全阈值，RustFS 将拒绝启动。

:::warning

任意两个节点之间的时钟漂移不应超过 **15 分钟**。对于生产环境，建议将漂移控制在 **1 秒**以内。

:::

### 推荐的 NTP 工具

在**每个**节点上使用以下任一时间同步服务。请选择一种工具并在整个部署中统一配置。

#### chrony（推荐）

`chrony` 是现代 Linux 发行版首选的 NTP 实现。与传统的 `ntpd` 相比，它同步速度更快，能更好地处理间歇性网络连接。

安装 chrony：

```bash
# RHEL / CentOS / Rocky Linux
sudo dnf install chrony -y

# Ubuntu / Debian
sudo apt install chrony -y
```

编辑配置文件 `/etc/chrony.conf`（RHEL）或 `/etc/chrony/chrony.conf`（Debian/Ubuntu），配置为首选的 NTP 服务器：

```ini
server time1.google.com iburst
server time2.google.com iburst
server time3.google.com iburst
server time4.google.com iburst
```

> 如有内部 NTP 服务器，请将上述地址替换为内网 NTP 服务器地址。使用 `iburst` 参数可加速初始同步。

启用并启动服务：

```bash
sudo systemctl enable chronyd
sudo systemctl start chronyd
```

#### systemd-timesyncd

`systemd-timesyncd` 是 systemd 发行版内置的轻量级 SNTP 客户端，适用于不需要完整 NTP 守护进程的环境。

编辑 `/etc/systemd/timesyncd.conf` 配置 NTP 服务器：

```ini
[Time]
NTP=time1.google.com time2.google.com time3.google.com time4.google.com
FallbackNTP=0.pool.ntp.org 1.pool.ntp.org
```

启用并启动服务：

```bash
sudo timedatectl set-ntp true
sudo systemctl enable systemd-timesyncd
sudo systemctl start systemd-timesyncd
```

#### ntpd（传统方式）

经典的 `ntpd` 源自 NTP 参考实现，目前仍广泛可用。除非环境明确要求使用 `ntpd`，否则建议使用 `chrony`。

```bash
# RHEL / CentOS / Rocky Linux
sudo dnf install ntp -y

# Ubuntu / Debian
sudo apt install ntp -y
```

编辑 `/etc/ntp.conf` 设置 NTP 服务器，然后启用并启动：

```bash
sudo systemctl enable ntpd
sudo systemctl start ntpd
```

### 验证时间同步

配置 NTP 服务后，请在每个节点上验证同步状态。

检查系统时钟状态：

```bash
timedatectl status
```

输出应显示 `System clock synchronized: yes` 和 `NTP service: active`。

对于 `chrony`，使用以下命令查看详细的同步状态：

```bash
chronyc tracking
```

关键字段说明：

- **Leap status** — 应为 `Normal`（而非 `Not synchronised`）。
- **System time** — 与参考服务器的偏移量，应接近 `0.000000000 seconds`。
- **Root delay** — 到参考服务器的往返时间。

列出当前 NTP 源及其状态：

```bash
chronyc sources -v
```

需关注的列：

- **`*`** — 当前选定的同步源。
- **`+`** — 其他可接受的源。
- **`-`** — 被选择算法拒绝的源。
- **`?`** — 连接状态存疑的源。

对于 `ntpd`，使用：

```bash
ntpq -p
```

### 验证跨节点时钟一致性

所有节点同步后，请验证集群中时钟是否一致。在每个节点上比较时间戳：

```bash
# Run on each node and compare the output
date -u '+%Y-%m-%d %H:%M:%S'
```

如需通过 SSH 在各节点间进行更精确的比对（需预先配置基于密钥的身份验证），可运行：

```bash
for host in node1 node2 node3 node4; do
  echo -n "$host: "
  ssh "$host" date -u '+%Y-%m-%d %H:%M:%S.%N'
done
```

在配置正常的环境中，任意两个节点间的时间偏差应可忽略不计（小于 1 毫秒）。

## 容量规划

规划对象存储容量时，建议考虑：

- 初始数据量：计划一次迁移或存储多少数据？（例如 500 TB）
- 数据增长量：每日/每周/每月的数据增长容量
- 规划周期：本次硬件规划应覆盖多长时间？（建议：3 年）
- 公司的硬件迭代和更新周期。

部署前请查看 [EC 配置](../requirement/ec-configuration.md)，计算可用容量、了解自动校验默认值，并验证任何显式校验数或纠删集宽度。

## 磁盘规划

由于 NFS 在高 I/O 负载下可能引发虚假写入和锁问题，**禁止使用 NFS** 作为 RustFS 的底层存储介质。强烈建议采用 **JBOD（Just a Bunch of Disks）** 模式：将物理磁盘直接、独立地暴露给操作系统，由 RustFS 软件层负责数据冗余与保护。

该方式具备以下优势：

- **直连单盘访问**：RustFS 会并发读写纠删集内的多块磁盘。硬件 RAID 卷会屏蔽底层单盘，导致 RustFS 无法针对单块故障盘执行修复。
- **高效修复机制**：RustFS 可直接将缺失分片重建到替换盘上，无需执行硬件 RAID 重建。
- **简化运维管理**：RustFS 通过 `RUSTFS_VOLUMES` 中的挂载路径直接管理各块磁盘。

若工作负载对延迟要求高于机械硬盘的能力范围，建议使用 NVMe SSD。

## 文件系统选择

强烈建议使用 XFS 文件系统格式化所有数据盘。RustFS 的开发与测试均基于 XFS。请避免使用 ext4、Btrfs 或 ZFS 等其他文件系统，以免引发性能下降或不可预测的问题。

XFS 适合 RustFS 工作负载的原因主要有三点：

- **高并发 I/O**：XFS 的日志机制与 B+ 树索引能高效处理大量并行读写，与 RustFS 将大对象分片并在纠删集多块磁盘上并行读写的访问模式高度契合。
- **海量文件与超大文件支持**：XFS 是支持超大文件（最高 8 EB）的 64 位文件系统。即使单目录下存放数百万个文件，其元数据管理仍保持高效——鉴于 RustFS 将每个对象（或对象版本）存为独立文件，这一点尤为关键。
- **空间预分配**：XFS 提供高效的 `fallocate` API。RustFS 借此在写入对象前预留连续磁盘空间，避免写入期间动态扩容及元数据更新的开销，并尽量减少文件碎片。

为便于识别与挂载磁盘，建议在格式化磁盘时通过 `-L` 参数指定文件系统标签。

首先检查磁盘布局：

```bash
sudo lsblk

NAME        MAJ:MIN RM   SIZE RO TYPE MOUNTPOINT
sda           8:0    0 465.7G  0 disk
├─sda1        8:1    0   512M  0 part /boot/efi
└─sda2        8:2    0 465.2G  0 part /
nvme0n1           8:16   0   3.7T  0 disk  <-- if this is our format new disk
nvme1n1           8:32   0   3.7T  0 disk  <-- if this is our format new disk
nvme2n1          8:48   0   3.7T   0  disk
```

格式化每块数据盘：

```bash
sudo mkfs.xfs  -i size=512 -n ftype=1 -L RUSTFS0 /dev/sdb
```

格式化选项：

- `-L <label>`：为文件系统设置标签，便于识别和挂载。
- `-i size=512`：建议 inode 大小为 512 字节，有利于存储大量小对象（元数据）的场景。
- `-n ftype=1`：启用 ftype，使文件系统在目录结构中记录文件类型，从而提升 readdir、unlink 等目录操作性能。

挂载：

```bash
# write new line
vim /etc/fstab
LABEL=RUSTFS0 /data/rustfs0   xfs   defaults,noatime,nodiratime   0   0

#save & exit

# mount disk
sudo mount -a
```

## 配置服务用户

建议使用禁止登录的专用用户运行 RustFS。

1. **保留默认账户：** 服务单元中的默认用户和组为 `root` 和 `root`；使用它们时无需更改。
2. **使用专用账户**：创建用户和用户组，然后同步更新服务单元配置。

以下示例创建用户和组，并授予对 RustFS 数据目录的访问权限（可选）：

```bash
groupadd -r rustfs-user
useradd -M -r -g rustfs-user rustfs-user
chown rustfs-user:rustfs-user  /data/rustfs*
```

:::note

- 如果创建了 rustfs-user 用户和组，请将 `/etc/systemd/system/rustfs.service` 中的 `User` 和 `Group` 更改为 `rustfs-user`。
- 根据实际挂载目录调整 `/data/rustfs*`。

:::

## 下载安装包

首先安装 wget 或 curl，然后下载并安装 RustFS 二进制文件：

```bash
# Download address
wget https://dl.rustfs.com/artifacts/rustfs/release/rustfs-linux-x86_64-musl-latest.zip
unzip rustfs-linux-x86_64-musl-latest.zip
chmod +x rustfs
mv rustfs /usr/local/bin/
```

## 配置 systemd 服务

1. 创建 systemd 服务文件

```bash
sudo tee /etc/systemd/system/rustfs.service <<EOF
[Unit]
Description=RustFS Object Storage Server
Documentation=https://rustfs.com/docs/
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
NotifyAccess=main
User=root
Group=root

WorkingDirectory=/usr/local
EnvironmentFile=-/etc/default/rustfs
ExecStart=/usr/local/bin/rustfs \$RUSTFS_VOLUMES

LimitNOFILE=1048576
LimitNPROC=32768
TasksMax=infinity

Restart=always
RestartSec=10s

OOMScoreAdjust=-1000
SendSIGKILL=no

TimeoutStartSec=120s
TimeoutStopSec=30s

NoNewPrivileges=true
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectClock=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictRealtime=true

# service log configuration
StandardOutput=append:/var/log/rustfs/rustfs.log
StandardError=append:/var/log/rustfs/rustfs-err.log

[Install]
WantedBy=multi-user.target
EOF
```

该服务从 `/etc/default/rustfs` 读取 `RUSTFS_VOLUMES` 及其他配置项。文件内容因部署模式而异，具体配置请参阅对应部署模式页面。

2. 重新加载服务配置

```bash
sudo systemctl daemon-reload
```

## 后续步骤

返回部署模式页面，配置环境文件并启动服务：

- [单节点单磁盘模式（SNSD）](./single-node-single-disk.md)
- [单节点多磁盘模式（SNMD）](./single-node-multiple-disk.md)
- [多节点多磁盘模式（MNMD）](./multiple-node-multiple-disk.md)
