---
title: "硬盘故障"
description: "更换故障磁盘，并让 RustFS 自动将缺失数据修复到替换磁盘。"
---

RustFS 通过纠删码机制，在部分磁盘故障时仍可保持数据可读写；更换故障磁盘后，RustFS 会自动将缺失数据修复到新磁盘上。如需查看修复状态或执行手动修复任务，请参阅[节点修复](/operations/high-availability/node-healing)。

操作前请将示例中的 `/data/rustfs0` 和 `/dev/sdb` 替换为故障磁盘对应的挂载路径与设备名。格式化前务必核对设备名，`mkfs.xfs` 会清空所选设备上的全部数据。

## 1. 停止 RustFS 并卸载故障磁盘

卸载故障磁盘的文件系统。若存在多个挂载点，请逐一卸载：

```bash
sudo umount /data/rustfs0
```

:::note[设备正忙]

如果 `umount` 提示设备正忙（device is busy），请先停止 RustFS 及其他占用该挂载点的进程，再重新执行 `umount`：

```bash
sudo systemctl stop rustfs
```

:::

## 2. 更换并初始化新磁盘

安装容量不小于原故障磁盘的替换磁盘，并使用与其他 RustFS 磁盘相同的 XFS 文件系统格式化。关于如何识别设备并设置唯一标签，请参阅[磁盘准备](/installation/requirement/disk-preparation)。

```bash
sudo mkfs.xfs -f -i size=512 -n ftype=1 -L RUSTFS0 /dev/sdb
```

## 3. 将新磁盘挂载到原路径

挂载点必须与 `/etc/default/rustfs` 中 `RUSTFS_VOLUMES` 列出的路径保持一致。建议按文件系统 UUID 挂载，避免系统重启后因设备名漂移而挂载错磁盘。

```ini title="/etc/fstab"
UUID=<filesystem-uuid> /data/rustfs0 xfs defaults,noatime,nodiratime 0 0
```

格式化完成后获取新磁盘的 UUID：

```bash
sudo blkid -s UUID -o value /dev/sdb
```

核对 `/etc/fstab` 后，挂载所有条目并验证挂载路径：

```bash
sudo mount -a
findmnt /data/rustfs0
```

确认替换磁盘已挂载后，启动 RustFS：

```bash
sudo systemctl start rustfs
```

确认文件系统存在可用空间：

```bash
df -hT /data/rustfs0
```

:::note[挂载失败]

如果挂载失败，请检查 `/etc/fstab` 中的 UUID 是否与新格式化的文件系统一致。

:::

## 4. 监控数据修复

```bash
journalctl -u rustfs -f
tail -f /var/log/rustfs/rustfs.log
```

当 RustFS 在已知挂载点检测到新格式化的磁盘时，会自动将缺失数据的修复任务加入队列。也可以在控制台中查看磁盘状态，或按[节点修复](/operations/high-availability/node-healing)中的说明通过 `rc` 跟踪修复队列。

修复过程会读取健康分片并写入重建数据，期间磁盘与网络利用率可能上升。修复周期完成后，日志会报告修复成功，或列出修复失败的对象。

## 5. 后续检查

- 如果同一生产批次的多块磁盘接连故障，请提高该批次其余磁盘的巡检频率。
- 定期演练换盘流程，确保团队在发生故障时能够熟练执行。
- 当多块磁盘同时故障时，建议安排维护窗口，避免换盘和修复流量与业务高峰争抢资源。

## 后续步骤

- [恢复故障节点](/troubleshooting/node)
- [监控数据修复](/operations/high-availability/node-healing)