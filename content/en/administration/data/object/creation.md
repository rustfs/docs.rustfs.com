---
title: "Create an object"
description: "Upload an object in the Console, with rc, or with the S3 API."
---

An object is the data RustFS stores under a key, along with its metadata. This guide shows how to upload one.

## Requirements

- A running RustFS instance (see the [Installation Guide](../../../installation/index.md)).
- [`rc`](/operations/rc) installed and configured with an alias for the command-line workflow.
- A target bucket. Create one by following [Create a bucket](../bucket/creation.md).

## Create an object

### Use the RustFS Console

1. Sign in to the RustFS Console.
2. Select the target bucket.
3. On the bucket page, select **New Directory**, **New File**, or **Upload File/Folder** in the upper-right corner.
4. To upload from your local machine, select **Upload File/Folder**, choose the local files, and select **Start Upload**.

![Upload File/Folder dialog in the RustFS Console](images/upload_file_from_ui.png)

Select an object to view its details.

![Object details panel in the RustFS Console](images/object_details_info.png)

### Using `rc`

See the [`rc` guide](/operations/rc) for installation and alias configuration.

Upload an object:

```bash
rc object copy /path/to/hello.txt rustfs/my-bucket/hello.txt
rc object list rustfs/my-bucket
```

Verify the upload in the RustFS Console.

### Using the API

Upload an object using the S3 API:

```http
PUT /{bucketName}/{objectName} HTTP/1.1
```

S3 requests must be signed with AWS Signature Version 4, so use an S3 client rather than hand-crafting headers. With the [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) configured for your access keys:

```bash
aws s3api put-object \
  --bucket bucket-creation-by-api \
  --key hello.txt \
  --body /path/to/hello.txt \
  --endpoint-url http://localhost:9000
```

Verify the upload in the RustFS Console.

## Delete an object

See [Delete an object](./deletion.md).

To delete an object with the S3 API, use:

```http
DELETE /{bucketName}/{objectName} HTTP/1.1
```

Request example:

```bash
aws s3api delete-object \
  --bucket bucket-creation-by-api \
  --key hello.txt \
  --endpoint-url http://localhost:9000
```

Confirm in the RustFS Console that the object no longer appears.
