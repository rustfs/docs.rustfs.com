---
title: "capo (Python)"
description: "capo を RustFS に接続し、同期または非同期クライアントを使って Python から基本的なオブジェクト操作を行います。"
---

[capo](https://github.com/kap-sh/capo) は、同期・非同期の両方に対応し、型付きクライアントを提供するコミュニティ製の Python 向け AWS SDK です。S3 クライアントは [`capo-s3`](https://pypi.org/project/capo-s3/) パッケージとして提供され、カスタムエンドポイント経由で RustFS に接続します。

## インストール

capo には Python 3.10 以降が必要です。

```bash
pip install capo-s3
```

## 設定

クライアントの接続先に RustFS エンドポイントを指定します。`http://localhost:9000` を実際のサーバーアドレスに置き換え、ご自身の[アクセスキー](../../../security-compliance/iam/access-token.md)を使用してください。RustFS ではパススタイルアクセスが必要であり、capo では `force_path_style` で有効にできます。

```python
from capo_s3 import Credentials, S3Client

s3 = S3Client(
    region="us-east-1",
    endpoint="http://localhost:9000",
    credentials=Credentials(
        access_key="<your-access-key>",
        secret_key="<your-secret-key>",
    ),
    force_path_style=True,
)
```

## 検証

バケットを作成し、オブジェクトをアップロードして、バケットの内容を一覧表示します。

```python
s3.create_bucket(bucket="my-bucket")

s3.put_object(bucket="my-bucket", key="hello.txt", body=b"hello RustFS\n")

for obj in s3.list_objects_v2(bucket="my-bucket").get("contents", []):
    print(obj["key"], obj["size"])
```

期待される出力は次のとおりです。

```text
hello.txt 13
```

オブジェクトを読み込むには、`get_object` が返すストリーミングレスポンスをコンテキストマネージャーとして使用します。

```python
with s3.get_object(bucket="my-bucket", key="hello.txt") as response:
    content = b"".join(response["body"])

print(content.decode())
```

認証情報なしで、期限付きのアクセスを許可する署名付き URL も生成できます。

```python
url = s3.presigned_get_object(bucket="my-bucket", key="hello.txt", expire_in=3600)
print(url)
```

## 非同期クライアント

非同期クライアントは同じ引数を受け取り、すべての操作に対応します。各呼び出しには await を使い、クライアントとストリーミングレスポンスには非同期コンテキストマネージャーを使います。

```python
import asyncio

from capo_s3 import AsyncS3Client, Body, Credentials


async def main() -> None:
    async with AsyncS3Client(
        region="us-east-1",
        endpoint="http://localhost:9000",
        credentials=Credentials(
            access_key="<your-access-key>",
            secret_key="<your-secret-key>",
        ),
        force_path_style=True,
    ) as s3:
        await s3.create_bucket(bucket="my-bucket")

        await s3.put_object(
            bucket="my-bucket",
            key="hello.txt",
            body=Body.async_from_path("/path/to/hello.txt"),
        )

        async with s3.get_object(bucket="my-bucket", key="hello.txt") as response:
            content = b"".join([chunk async for chunk in response["body"]])

        print(content.decode())


asyncio.run(main())
```

## 次のステップ

ページネーション付きの一覧表示も同じ規則に従います。`iter_list_objects_v2` が結果を反復処理します。公式の AWS SDK による代替としては [boto3 (Python)](../../examples/boto3.md) を、他の言語については [S3 SDK の概要](../../sdk/index.md) を参照してください。
