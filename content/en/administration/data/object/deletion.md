---
title: "Delete an object"
description: "Delete an object in the Console, with rc, or with the S3 API."
---

This guide explains how to delete an object in the Console, with the RustFS CLI, or using the S3 API.

## Requirements

- Install and configure [`rc`](/operations/rc) before using the command-line workflow.
- Confirm the alias, bucket, and object key before deleting an object.

## Use the RustFS Console

1. Sign in to the RustFS Console.
2. Select the bucket that contains the object you want to delete.
3. On the bucket page, select the object you want to delete.
4. Select **Delete Selected Items** in the upper-right corner, then select **Confirm**.

![Delete Selected Items confirmation in the RustFS Console](images/delete_file_from_ui.png)

## Using `rc`

Delete an object:

```bash
rc object remove rustfs/my-bucket/hello.txt
rc object list rustfs/my-bucket
```

```text
Removed: rustfs/my-bucket/hello.txt
✓ Removed 1 object(s).
```

Verify the deletion in the RustFS Console.

## Using the API

Delete an object using the S3 API:

```http
DELETE /{bucketName}/{objectName} HTTP/1.1
```

S3 requests must be signed with AWS Signature Version 4, so use an S3 client rather than hand-crafting headers. With the [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) configured for your access keys:

```bash
aws s3api delete-object \
  --bucket bucket-creation-by-api \
  --key hello.txt \
  --endpoint-url http://localhost:9000
```

Verify the deletion in the RustFS Console.
