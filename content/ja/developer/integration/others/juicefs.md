---
title: "JuiceFS"
description: "RustFS を S3 オブジェクトストレージバックエンドとして、JuiceFS で POSIX ファイルシステムを構築します。"
---

このガイドでは、クラウドネイティブな分散 POSIX ファイルシステムである [JuiceFS](https://github.com/juicedata/juicefs) を、オブジェクトストレージバックエンドとして **RustFS** に接続します。データチャンクを RustFS のバケットに保存するボリュームをフォーマットしてローカルにマウントし、マウント経由でファイルを読み書きします。この手順は `juicefs v1.3.1`（コミュニティ版、SQLite メタデータエンジン）と `rustfs/rustfs-x86-musl:v2.3.1` で検証済みです。

JuiceFS のバイナリ、メタデータエンジン、FUSE（Linux では `fuse3`）が必要です。このデプロイはローカルでの統合テストを目的としており、本番環境向けではありません。

## アーキテクチャ

```mermaid
flowchart LR
	Mount["/mnt/jfs"] -->|"POSIX"| JuiceFS["JuiceFS client"]
	JuiceFS -->|"metadata"| Meta["SQLite / Redis"]
	JuiceFS -->|"data chunks"| RustFS["RustFS :9000"]
```

JuiceFS は各ファイルをチャンクに分割し、バケット内の `chunks/` 配下にオブジェクトとして保存します。名前、inode、レイアウトはメタデータエンジンが追跡します。ファイルシステムはローカルディスクのように振る舞いますが、データ自体はローカルに持ちません。

## 1. ボリュームをフォーマットする

接続用のプレースホルダーをすべて置き換えてバケットを作成し、RustFS をバックエンドとする JuiceFS ボリュームをフォーマットします。バケット URL にエンドポイントを含めることで、パススタイルアクセスが使用されます。

```bash
rc mb rustfs/jfs-demo

juicefs format \
  --storage s3 \
  --bucket http://<your-rustfs-endpoint>:9000/jfs-demo \
  --access-key <your-access-key> \
  --secret-key <your-secret-key> \
  sqlite3:///opt/juicefs/jfs.db \
  rustfs-jfs
```

```text
Data use s3://<your-rustfs-endpoint>:9000/jfs-demo/rustfs-jfs/
<STATUS> OK, rustfs-jfs is ready
```

このテストのメタデータエンジンは `sqlite3:///opt/juicefs/jfs.db` です。本番では、複数のクライアントが同じボリュームをマウントできるよう、Redis、MySQL、または PostgreSQL を使います。

## 2. ボリュームをマウントする

同じメタデータ URL でファイルシステムをマウントします。

```bash
mkdir -p /mnt/jfs
juicefs mount -d sqlite3:///opt/juicefs/jfs.db /mnt/jfs
```

```text
OK, rustfs-jfs is ready at /mnt/jfs
```

`-d` フラグはマウントをバックグラウンドで実行します。これでボリュームは POSIX ファイルシステムになります。

## 3. ファイルを読み書きする

通常のディレクトリと同様に、マウントポイントを読み書きできます。

```bash
echo "hello rustfs jfs" > /mnt/jfs/hello.txt
dd if=/dev/urandom of=/mnt/jfs/blob.bin bs=1M count=3
mkdir -p /mnt/jfs/dir1 && echo nested > /mnt/jfs/dir1/nested.txt
cat /mnt/jfs/hello.txt
```

```text
hello rustfs jfs
```

`juicefs info` でボリュームを確認します。

```text
/mnt/jfs :
  inode: 1
  files: 2
   dirs: 2
 length: 3.00 MiB
```

## 4. RustFS でチャンクを確認する

バケットのプレフィックス配下を一覧表示します。

```bash
rc ls rustfs/jfs-demo/ -r
```

各ファイルは、コンテンツアドレス指定のチャンクオブジェクトに分割されています。

```text
rustfs-jfs/chunks/0/0/1_0_17
rustfs-jfs/chunks/0/0/3_0_3145728
rustfs-jfs/chunks/0/0/4_0_7
```

チャンク名には inode、チャンクインデックス、サイズがエンコードされています。たとえば `3_0_3145728` は、手順 3 で書き込んだ 3 MiB のファイルです。

![RustFS Console に保存された JuiceFS のデータチャンク](./images/rustfs-juicefs-chunks.png)

## 5. 停止またはリセットする

ボリュームをアンマウントし、必要に応じてボリュームのメタデータとバケットデータを消去します。

```bash
juicefs umount /mnt/jfs
juicefs destroy --force sqlite3:///opt/juicefs/jfs.db rustfs-jfs
rc rm rustfs/jfs-demo/ --recursive --force
```

## トラブルシューティング

### `unknown option: --daemon`

バックグラウンド用フラグはハイフン 1 つです。`juicefs mount -d` を使います。指定しない場合、マウントはフォアグラウンドで実行されます（デバッグ時に便利です）。

### `fusermount3: mount failed: Permission denied`

マウントには FUSE デバイスが必要です。コンテナ内では `--device /dev/fuse --cap-add SYS_ADMIN`（または `--privileged`）を追加します。ホストでは `fuse3` をインストールし、`/dev/fuse` が存在することを確認します。

### マウントがハングする、またはストレージに到達できない

クライアントは、メタデータエンジンとバケットのエンドポイントの両方に到達できる必要があります。バケット URL にはエンドポイントが埋め込まれているため、フォーマットの前にマウント元ホストから `curl` で確認します。

## 次のステップ

- ほかの JuiceFS ストレージバックエンドを採用する前に、[S3 互換性ノート](/ja/administration/protocols/s3)を確認します。
- 本番環境向けの専用認証情報は、[アクセスキー管理](/ja/security-compliance/iam/access-token)で作成します。
- メタデータエンジンを Redis に切り替えて複数クライアントからボリュームをマウントする方法は、[JuiceFS のドキュメント](https://juicefs.com/docs/community/quick_start_guide/)を参照してください。
