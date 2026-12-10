---
title: "Delete a bucket"
description: "Delete a bucket in the Console, with rc, or with the S3 API."
---

This guide explains how to delete a bucket in the Console, with `rc`, or with the S3 API.

## Requirements

- Install and configure [`rc`](/operations/rc) before using the command-line workflow.
- Empty the target bucket before deleting it, or use `--force` only after reviewing the objects that will be removed.

:::warning[Deletion is permanent]

Deleting a bucket is irreversible and can break applications that depend on it. Back up any data you need before you continue.

:::

## Use the RustFS Console

1. Sign in to the RustFS Console.
2. On the **Buckets** page, locate the bucket you want to delete.
3. Select **Delete** on the right side of the row.
4. In the confirmation dialog, select **Confirm**.

![Delete Bucket confirmation in the RustFS Console](images/bucket-deletion-on-ui.png)

## Using `rc`

See the [`rc` guide](/operations/rc) for installation and alias configuration.

Delete a bucket:

```bash
rc bucket remove rustfs/my-bucket
```

```text
✓ Bucket 'rustfs/my-bucket' removed successfully.
```

## Using the API

Delete a bucket using the S3 API:

```http
DELETE /{bucketName} HTTP/1.1
```

S3 requests must be signed with AWS Signature Version 4, so use an S3 client rather than hand-crafting headers. With the [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) configured for your access keys:

```bash
aws s3api delete-bucket \
  --bucket bucket-creation-by-api \
  --endpoint-url http://localhost:9000
```

Confirm in the RustFS Console that the bucket has been removed.
