---
title: "バケットクォータ"
description: "個々の RustFS バケットにハードクォータを設定、確認、検証する方法を説明します。"
---

RustFS のバケットクォータは、個々のバケットに保存するオブジェクトデータの合計サイズを制限します。クォータを使うと、1 つのワークロードが割り当てられた容量を超えて消費するのを防ぎ、他のバケットが残りのストレージ容量を利用できるようになります。

## 概要

RustFS が現在サポートするのは、バイト単位のハードクォータです。書き込みを受け付ける前に、RustFS は、バケットの現在の使用量に要求されたオブジェクトサイズを加えた値と、設定された上限を比較します。上限を超える書き込みは、`InvalidRequest` とメッセージ `Bucket quota exceeded` で拒否されます。

クォータの確認は、次の操作を対象とします。

| 操作 | クォータの動作 |
| --- | --- |
| オブジェクトのアップロード | 現在の使用量にオブジェクトサイズを加えた値が上限を超える場合、アップロードを拒否します。 |
| マルチパートアップロードの完了 | アップロードを確定する前に、完了したオブジェクトのサイズを確認します。 |
| バケットへのオブジェクトのコピー | コピー元オブジェクトのサイズを、コピー先バケットのクォータと照合します。 |
| オブジェクトの削除 | 容量を回復できるよう、常に許可されます。 |

クォータの対象はオブジェクトデータです。オブジェクト数やリクエストレートは対象ではありません。上限を設定していないバケットは、無制限です。

:::note[置き換えアップロード]

クォータの確認では、受信するオブジェクトのサイズ全体をバケットの現在の使用量に加算して判定します。そのため、既存のキーを上書きするには、上書き後のオブジェクト全体が収まる空き容量が必要になることがあります。

:::

## Console で設定する

1. RustFS Console にサインインし、**S3 バケット** を開きます。
2. バケットを見つけ、**Settings**（設定）を選びます。
3. **Capacity & Metadata**（容量とメタデータ）で **Bucket Quota**（バケットクォータ）を見つけ、**Edit**（編集）を選びます。
4. **Bucket Quota** を有効にします。
5. クォータサイズを入力し、**MiB**、**GiB**、**TiB**、**PiB** のいずれかを選びます。
6. **Save Quota**（クォータを保存）を選びます。

![クォータサイズと単位のコントロールがある Set Bucket Quota ダイアログ](./images/bucket-quota-console.png)

上限を外すには、ダイアログを再び開き、**Bucket Quota** を無効にして、変更を保存します。

## rc を使う

RustFS ホスト上で [`rc`](/operations/rc) を使ってローカルのエイリアスを作成し、プロンプトに従って認証情報を入力します。リモートから接続する場合は環境に合わせて両方のアドレスを HTTPS に変更し、管理ポートへのアクセスを信頼できるネットワークに限定してください。

```bash
rc alias set rustfs http://localhost:9000 --admin-endpoint http://localhost:9001
```

### 権限

クォータの操作には、次のポリシーアクションが必要です。

| 操作 | 必要なアクション |
| --- | --- |
| クォータの設定または解除 | `admin:SetBucketQuota` |
| クォータの確認 | `s3:GetBucketQuota` |

ルート認証情報には、これらの権限があります。管理を委任する場合は、そのワークフローに必要なアクションだけを付与します。

### クォータを設定する

1 GiB のハードクォータを設定します。`rc` は、バイト値、または `1G`、`500M`、`10KB` のような単位を受け付けます。

```bash
rc bucket quota set rustfs/my-bucket 1G
```

上限とクォータの種類を確認します。新しいバケットの `Usage: unknown` は使用量の測定値がまだないことを示します。使用量がゼロとは限りません。

```text
Bucket: my-bucket
Quota: 1 GiB
Usage: unknown
Type:  HARD
```

### クォータを読み取る

```bash
rc bucket quota info rustfs/my-bucket
```

別のツールが結果を処理する必要がある場合は、`--json` を使います。

```bash
rc bucket quota info rustfs/my-bucket --json
```

上限が設定されていない場合、テキスト形式の出力では `Quota: unlimited` と表示されます。

:::note[設定の反映]

クォータを設定または解除した直後の照会は、短時間、以前の状態を返すことがあります。検証の手順を始める前に、クォータを再度照会し、想定した値であることを確認します。

:::

### クォータを解除する

オブジェクトを削除せずに、上限を外します。

```bash
rc bucket quota clear rustfs/my-bucket
rc bucket quota info rustfs/my-bucket
```

設定の変更が適用されると、バケットは無制限になります。

## 検証

小さなテスト用クォータを設定し、収まるオブジェクトをアップロードしたあと、残りの容量を超えるオブジェクトのアップロードを試みます。

```bash
rc bucket quota set rustfs/my-bucket 1M

dd if=/dev/zero of=/tmp/quota-small.bin bs=1024 count=256
dd if=/dev/zero of=/tmp/quota-large.bin bs=1048576 count=2

rc object copy /tmp/quota-small.bin rustfs/my-bucket/hello.bin
rc object copy /tmp/quota-large.bin rustfs/my-bucket/too-large.bin
```

256 KiB のオブジェクトは成功します。2 MiB のオブジェクトは 1 MiB のバケットクォータを超えるため、`rc` はエラーで終了し、RustFS は `too-large.bin` を作成しません。

最初のオブジェクトを削除し、テスト用クォータを解除します。

```bash
rc object remove rustfs/my-bucket/hello.bin --force
rc bucket quota clear rustfs/my-bucket
rc bucket quota info rustfs/my-bucket
```

最後の照会が `Quota: unlimited` と報告することを確認します。

クォータの適用処理が内部設定を読み取れない、または解析できない場合、RustFS は `Bucket quota check degraded to allow` をログに記録し、書き込みを許可します。この警告は、クォータの適用が一時的に利用できないことを意味するため、監視します。

## 次のステップ

- [バケットを作成する](./creation.md)
- [ライフサイクルルールを管理する](../lifecycle-management.md)
- [オブザーバビリティを設定する](/ja/operations/observability)
