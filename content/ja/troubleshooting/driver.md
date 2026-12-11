---
title: "ドライブ障害"
description: "RustFS のデプロイで障害が発生したドライブを交換し、欠落データを新しいドライブへ自動的に修復する方法を説明します。"
---

RustFS はイレイジャーコーディングにより、一部のドライブが故障してもデータの読み書きを継続します。障害が発生したドライブを交換すると、RustFS は欠落したデータを新しいドライブへ自動的に修復します。データ修復の状態確認や手動修復タスクの実行については、[ノードのデータ修復](/ja/operations/high-availability/node-healing)を参照してください。

以下のコマンド例にある `/data/rustfs0` と `/dev/sdb` は、障害が発生したドライブのマウントポイントとデバイス名に置き換えてください。フォーマット前に必ずデバイス名を確認してください。`mkfs.xfs` は指定したデバイスのデータをすべて消去します。

## 1. RustFS を停止して障害ドライブをアンマウントする

障害が発生したファイルシステムをアンマウントします。複数のマウントポイントがある場合は、すべてアンマウントします。

```bash
sudo umount /data/rustfs0
```

:::note[デバイスが使用中（Device is busy）の場合]

`umount` でデバイスが使用中であると報告された場合は、RustFS およびそのマウントを開いている他のプロセスを停止してから、再度 `umount` を実行します。

```bash
sudo systemctl stop rustfs
```

:::

## 2. ドライブを交換して準備する

障害が発生したドライブ以上の容量を持つ交換用ドライブを取り付け、他の RustFS ドライブと同じ XFS ファイルシステムでフォーマットします。デバイスの特定方法や一意なラベルの付け方は、[ディスクの準備](/ja/installation/requirement/disk-preparation)を参照してください。

```bash
sudo mkfs.xfs -f -i size=512 -n ftype=1 -L RUSTFS0 /dev/sdb
```

## 3. 元のパスに交換用ドライブをマウントする

マウントポイントは `/etc/default/rustfs` の `RUSTFS_VOLUMES` に記載されたパスと同じにする必要があります。再起動後にデバイス名が変わっても誤ったドライブがマウントされないよう、ファイルシステムの UUID でマウントします。

```ini title="/etc/fstab"
UUID=<filesystem-uuid> /data/rustfs0 xfs defaults,noatime,nodiratime 0 0
```

フォーマット後に UUID を確認します。

```bash
sudo blkid -s UUID -o value /dev/sdb
```

`/etc/fstab` の内容を確認したうえで全エントリをマウントし、パスを検証します。

```bash
sudo mount -a
findmnt /data/rustfs0
```

交換用ドライブのマウント完了後、RustFS を起動します。

```bash
sudo systemctl start rustfs
```

ファイルシステムに空き容量があることを確認します。

```bash
df -hT /data/rustfs0
```

:::note[マウントに失敗した場合]

マウントに失敗する場合は、`/etc/fstab` に記載した UUID が新しいファイルシステムのものと一致しているか確認してください。

:::

## 4. データ修復を監視する

```bash
journalctl -u rustfs -f
tail -f /var/log/rustfs/rustfs.log
```

RustFS は既知のマウントポイントでフォーマット直後のドライブを検出すると、欠落データの修復を自動的にキューへ登録します。ドライブの状態は Console でも確認できるほか、[ノードのデータ修復](/ja/operations/high-availability/node-healing)に記載のとおり `rc` でデータ修復キューを追跡することもできます。

データ修復では正常なシャードを読み取って再構築データを書き込むため、実行中はディスクおよびネットワークの使用率が上昇することがあります。サイクルが完了すると、ログに成功が記録されるか、修復に失敗したオブジェクトの一覧が出力されます。

## 5. 事後確認

- 同じ製造ロットのドライブで複数の障害が発生した場合は、同一ロットに残っているドライブの点検頻度を上げます。
- インシデント発生時に確実に実行できるよう、この復旧手順を定期的に訓練しておきます。
- 複数のドライブが同時に故障した場合は、交換とデータ修復がピークトラフィックと競合しないよう、メンテナンスウィンドウを設けます。

## 次のステップ

- [障害ノードの復旧](/ja/troubleshooting/node)
- [データ修復の監視](/ja/operations/high-availability/node-healing)
