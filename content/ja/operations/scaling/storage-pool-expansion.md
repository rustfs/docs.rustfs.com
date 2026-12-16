---
title: "プールの拡張"
description: "RustFS クラスターにストレージプールを追加し、Console または rc で拡張後のトポロジを確認します。"
---

Linux で systemd が管理する **RustFS** クラスターにストレージプールを追加します。短時間の停止を伴う一斉再起動が可能なら**コールド拡張**、新しいプールの参加中も S3 リクエストを処理する場合は**ホット拡張（ベータ版）**を選びます。どちらか一方の手順を実行してください。

## 既存のストライプ幅とパリティに合わせる

**新旧すべてのプールで次の 3 項目が完全に一致している必要があります。** 自動設定の場合も実効値を比較してください。ストライプ幅はプール全体ではなく、イレイジャーセットごとのドライブ数です。新しいドライブを同じ幅のセットに余りなく分割できることを確認します。

| 環境変数 | 一致させる値 | 例 |
| --- | --- | --- |
| `RUSTFS_ERASURE_SET_DRIVE_COUNT` | セットあたりのドライブ数 | `4` |
| `RUSTFS_STORAGE_CLASS_STANDARD` | `STANDARD` のパリティシャード数 | `EC:2` |
| `RUSTFS_STORAGE_CLASS_RRS` | `REDUCED_REDUNDANCY` のパリティシャード数 | `EC:1` |

Console で稼働中の構成を確認し、[イレイジャーコーディング（EC）の設定](../../installation/requirement/ec-configuration.md)と起動設定を照合します。例に合わせて既存の構成を変更しないでください。重要なデータと設定をバックアップし、現在のプールと容量を記録します。クラスターの正常性、名前解決、時刻同期、ノード間のポート `9000` の疎通を確認します。

## 共通の準備：ディスクの準備と RustFS のインストール

この例では `rustfs-node1`（プール 0）に `rustfs-node2`（プール 1）を追加します。各ノードにはドライブが 4 台あります。どちらの方式でも、まず**新しいノードだけ**で以下の作業を行います。

### 空のドライブを 4 台準備する

`lsblk -o NAME,SERIAL,SIZE,FSTYPE,MOUNTPOINTS` でシリアル番号を照合します。[Linux の準備手順](../../installation/linux/prerequisites-and-service.md)に従って**新しい空のドライブだけ**を XFS で初期化し、`/etc/fstab` で各ドライブを別々のディレクトリに永続的にマウントします。ルートファイルシステム上の単なるディレクトリではなく、異なる 4 台のデバイスが表示されることを確認します。

```bash
for path in /data/rustfs{1..4}; do
  findmnt --mountpoint "$path" -o SOURCE,TARGET,FSTYPE,OPTIONS || break
done
```

### サービスを起動せずにインストールする

プール 0 と同じバージョンの RustFS をインストールし、[systemd ユニットを設定](../../installation/linux/prerequisites-and-service.md)します。サービスアカウントに 4 つのマウント先の読み書きを許可します。`sudo systemctl daemon-reload` を実行し、`systemctl is-active rustfs` が `inactive` を返すことを確認します。既存の認証情報と EC 設定を使い、新しいノードの起動ファイルに**拡張後のトポロジ全体**を指定します。

```ini title="/etc/default/rustfs"
RUSTFS_VOLUMES="http://rustfs-node1:9000/data/rustfs{1...4}/mnmd http://rustfs-node2:9000/data/rustfs{1...4}/mnmd"
```

:::warning[別のデプロイを初期化しない]

既存の式とその順序を変えず、末尾にスペースで区切って新しい式を追加します。新しいノード自身のドライブだけを指定して起動すると、別のデプロイ ID が生成され、参加できなくなることがあります。

:::

## コールド拡張

```mermaid
flowchart LR
  A["rustfs-node1: stop"] --> B["RUSTFS_VOLUMES: 0 + 1"]
  B --> C["rustfs-node1: start"]
  B --> D["rustfs-node2: start"]
  C --> E["Pools 0 and 1 online"]
  D --> E
```

1. 上記のディスク準備とサービスのインストールを済ませます。クライアントからの通信を止め、**すべての既存ノード**で `sudo systemctl stop rustfs` を実行します。ここからサービスが停止します。
2. 各既存ノードの `/etc/default/rustfs` を更新します。`RUSTFS_VOLUMES` の全体と 3 つの構成値が新しいノードと一致することを確認します。
3. **新旧すべてのノード**で `sudo systemctl start rustfs` を並行して実行します。先に起動したノードが準備完了になるのを待たずに、ほかのノードも起動します。
4. 全ノードで `systemctl is-active rustfs` が `active` を返すことを確認します。後述のプールと S3 の検証を済ませてからクライアント通信を再開します。

## ホット拡張（ベータ版）

同じ手順でディスクとサービスを準備し、**既存ノードは稼働させたまま**にします。Console に **Cluster Management > Pool Management > Expansion** があるバージョンを使用します。Console に直接入力する場合、変更を永続化するために、RustFS が起動ファイル（`/etc/default/rustfs` または `RUSTFS_CONFIG_FILE` の指定先）に書き込める必要があります。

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

1. 既存クラスターで **Enter Maintenance Mode** を選びます。S3 の読み書きは継続しますが、トポロジがロックされ、リバランスやデコミッションは開始できません。
2. 拡張後の構成全体を指定した**新しいノードだけ**で `sudo systemctl start --no-block rustfs` を実行します。新しいノードは有効化されるまで待機します。`sudo journalctl -u rustfs -f` で起動ログを確認し、まだクライアント用ロードバランサーには追加しないでください。
3. **Target Storage Pool Configuration** の **Target RUSTFS_VOLUMES** に、スペース区切りのリスト全体を入力します。例の引用符の内側だけをコピーしてください。変数名や引用符は含めず、新しいプールだけを入力しないでください。
4. **Check Configuration**、**Run Preflight Check** の順に選びます。失敗した場合は、指摘された不一致を修正するか、ディスクの初期化を待って両方のチェックを再実行します。全ノードでホットリロードの準備が整うまで適用しないでください。
5. **Exit Maintenance & Hot-Reload** を選びます。メンテナンスモードが終了し、全ノードの起動ファイルに拡張後の `RUSTFS_VOLUMES` が保存されたことを確認します。次の検証を済ませてから新しいノードにトラフィックを送ります。

## 両方式に共通の検証

**Pool Management** で両方のプールがアクティブかつオンラインであり、8 台のドライブがすべてオンラインで、容量が予定どおり増えたことを確認します。旧版の Console では **Rebalance** でもプール数と容量を確認できます。

![Rebalance 画面に表示された 2 つのプールと合計容量](./images/pool-expansion-console.png)

[`rc`](../rc.mdx) で通常の S3 エンドポイントに `rustfs` というエイリアスを設定します。拡張前の一覧と比較し、0 から始まる ID（ここでは `1`）で新しいプールを確認します。

```bash
rc admin pool list rustfs
rc admin pool status rustfs 1 --by-id
```

拡張前から存在する既知のオブジェクトを読み取ります。次に、読み書きできる既存のテスト用バケットを使い、空の作業ディレクトリで新しいオブジェクトのアップロードとダウンロードを試します。

```bash
key="rustfs/my-bucket/expansion-$(date +%s)/hello.txt"
printf 'RustFS pool expansion\n' > hello.txt
rc cp ./hello.txt "$key" &&
  rc cp "$key" ./downloaded.txt &&
  cmp hello.txt downloaded.txt
```

内容が一致すると、`cmp` は何も出力せず終了コード `0` を返します。このテストで確認できるのは S3 の読み書きであり、保存先のプールではありません。

## 次のステップ

既存のオブジェクトは[データのリバランス](./data-rebalancing.md)を行うまで元のプールに残ります。`rc admin expand` はリバランスを管理するコマンドであり、プールを追加しません。Kubernetes では systemd ファイルの代わりに [Helm のプール設定](../../installation/cloud-native/index.md)を使用します。Console の画面は[図解付きの拡張手順](https://rustfs.com/blog/pool-expansion-cold-and-hot-expansion/)を参照してください。
