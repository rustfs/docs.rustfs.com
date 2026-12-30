---
title: "Users, Groups, and Policies"
description: "Manage RustFS IAM users and groups, write JSON policy documents with condition operators, and use built-in policies."
---

This page covers day-to-day IAM administration: creating users and groups, attaching policies, and writing custom policy documents.

## Requirements

Sign in with an account that has permission to manage the relevant users, groups or policies. Grant only the permissions needed for each task.

On the RustFS host, create a local alias with [`rc`](/operations/rc). Enter your credentials at the prompts. For remote access, use the HTTPS addresses of your deployment and restrict the management listener to a trusted network.

```bash
rc alias set local http://localhost:9000 --admin-endpoint http://localhost:9001
```

## Managing users

Open **Users** in the Console to create a user or change an existing user’s status. To verify the result, list the users and inspect one account. Replace `alice` with the username you chose.

```bash
rc admin user ls local
rc admin user info local alice
```

:::note[Username and secret key rules]

A username (access key) must not contain spaces and cannot equal the root access key. A secret key is required when creating a user.

:::

## Managing groups

In **Groups**, create a group and select its members. Members share the policies attached to the group. Root and temporary STS identities cannot join groups. Remove all members before deleting a group.

```bash
rc admin group ls local
rc admin group info local developers
```

## Attaching policies

Inspect the policy before attaching it. This example adds `readonly` to `alice` and lists the resulting bindings. To grant a group access instead, replace `--user alice` with `--group developers`.

```bash
rc admin policy info local readonly
rc admin policy attach local readonly --user alice
rc admin policy entities local
```

## Managing policy documents

Open **Policies** in the Console to review a policy or create one from a JSON document. Review the actions and resources in the examples below before saving. To list policies and check how to load a local file, use `rc`.

```bash
rc admin policy ls local
rc admin policy create --help
```

## Policy document format [#policy-document-format]

A policy document is a JSON object with `Version` and `Statement` fields. The only accepted `Version` value is `2012-10-17`.

Each statement supports:

| Field | Required | Description |
| --- | --- | --- |
| `Sid` | No | Statement identifier. |
| `Effect` | Yes | `Allow` or `Deny`. |
| `Action` | Yes (or `NotAction`) | Action names, wildcards allowed (for example, `s3:Get*`). |
| `NotAction` | No | Matches every action except the listed ones. |
| `Resource` | Yes for S3 actions (or `NotResource`) | ARNs in the form `arn:aws:s3:::bucket` or `arn:aws:s3:::bucket/prefix/*`. |
| `NotResource` | No | Matches every resource except the listed ones. |
| `Condition` | No | Condition operators keyed by context values. |

Action names are namespaced: `s3:*` for object/bucket operations (for example, `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket`, `s3:GetBucketLocation`, `s3:ListAllMyBuckets`), `admin:*` for management operations, `sts:AssumeRole` for STS, and `kms:*` for key management.

Supported condition operators include: `StringEquals`, `StringNotEquals`, `StringEqualsIgnoreCase`, `StringNotEqualsIgnoreCase`, `StringLike`, `StringNotLike`, `ArnEquals`, `ArnNotEquals`, `ArnLike`, `ArnNotLike`, `BinaryEquals`, `IpAddress`, `NotIpAddress`, `Null`, `Bool`, `NumericEquals`, `NumericNotEquals`, `NumericLessThan`, `NumericLessThanEquals`, `NumericGreaterThan`, `NumericGreaterThanEquals`, `DateEquals`, `DateNotEquals`, `DateLessThan`, `DateLessThanEquals`, `DateGreaterThan`, and `DateGreaterThanEquals`. Any operator can be suffixed with `IfExists` (the condition passes when the referenced context key is absent).

### Example: read-only access to one bucket

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetBucketLocation", "s3:ListBucket"],
      "Resource": ["arn:aws:s3:::reports"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject"],
      "Resource": ["arn:aws:s3:::reports/*"]
    }
  ]
}
```

### Example: read/write access restricted to a prefix

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": ["arn:aws:s3:::app-data"],
      "Condition": {
        "StringLike": {
          "s3:prefix": ["tenant-42/*"]
        }
      }
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": ["arn:aws:s3:::app-data/tenant-42/*"]
    }
  ]
}
```

### Example: full access with deletion denied

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:*"],
      "Resource": ["arn:aws:s3:::archive", "arn:aws:s3:::archive/*"]
    },
    {
      "Effect": "Deny",
      "Action": ["s3:DeleteObject", "s3:DeleteObjectVersion", "s3:DeleteBucket"],
      "Resource": ["arn:aws:s3:::archive", "arn:aws:s3:::archive/*"]
    }
  ]
}
```

:::note[Explicit Deny precedence]

An explicit `Deny` always overrides `Allow`, so the second statement wins for delete operations even though `s3:*` matches them. See the [evaluation semantics](./index.md#policy-evaluation-semantics).

:::

## Built-in policies

RustFS defines five built-in policies that can be attached without creating them first:

| Policy | Grants |
| --- | --- |
| `readwrite` | All S3 actions (`s3:*`) on all resources, plus `sts:AssumeRole`. |
| `readonly` | `s3:GetBucketLocation`, `s3:GetObject`, and `s3:GetBucketQuota` on all resources, plus `sts:AssumeRole`. |
| `writeonly` | `s3:PutObject` on all resources, plus `sts:AssumeRole`. |
| `diagnostics` | Diagnostic admin actions (`admin:Profiling`, `admin:ServerTrace`, `admin:ConsoleLog`, `admin:ServerInfo`, `admin:TopLocksInfo`, `admin:OBDInfo`, `admin:Prometheus`, `admin:BandwidthMonitor`), plus `sts:AssumeRole`. |
| `consoleAdmin` | All admin actions (`admin:*`), all KMS actions (`kms:*`), all S3 actions (`s3:*`), plus `sts:AssumeRole`. |

:::warning[Built-in readonly policy scope]

The built-in `readonly` policy does not include `s3:ListBucket` or `s3:ListAllMyBuckets`. Its `s3:GetBucketLocation` permission allows you to see bucket names in RustFS, and `s3:GetObject` allows you to retrieve objects by a known key. To list objects within a bucket, add a custom policy granting `s3:ListBucket` on that bucket.

:::
