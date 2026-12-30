---
title: "Users, Groups, and Policies"
description: "Manage RustFS IAM users and groups, write JSON policy documents with condition operators, and use built-in policies."
---

This page covers day-to-day IAM administration: creating users and groups, attaching policies, and writing custom policy documents.

## Requirements

- Install [`rc`](/operations/rc) before using RustFS administrative commands.
- Configure an alias with credentials that permit the corresponding `admin:*` actions.

## Managing users

You can manage users in the Console (under **Identity** in the left navigation), with `rc admin`, or through the admin REST API. The native admin endpoints live under the `/rustfs/admin/v5` prefix. Requests must be signed (AWS Signature V4) by a credential whose policies allow the corresponding `admin:*` action.

| Operation | Method and path | Notes |
| --- | --- | --- |
| Create/update user | `POST /rustfs/admin/v5/users?userId={user}` / `POST /rustfs/admin/v5/users/{user}:resetSecret` | `{"secretKey":"<secret>"}` / `{"newSecretKey":"<secret>","etag":"<etag>"}` |
| List users | `GET /rustfs/admin/v5/users` | Requires `admin:ListUsers`. |
| User details | `GET /rustfs/admin/v5/users/{user}` | Requires `admin:GetUser`. |
| Enable/disable user | `POST /rustfs/admin/v5/users/{user}:enable` / `POST /rustfs/admin/v5/users/{user}:disable` | `{"etag":"<etag>"}` · You cannot change the status of the credential making the call. |
| Delete user | `DELETE /rustfs/admin/v5/users/{user}?etag={etag}` | Requires `admin:DeleteUser`. |
| Export IAM data | `POST /rustfs/admin/v5/iamExports` | `include` → `Operation` |
| Import IAM data | `POST /rustfs/admin/v5/iamImports` | `upload`, `validateOnly`, `planId` → `Operation` |

:::note[Username and secret key rules]

A username (access key) must not contain spaces and cannot equal the root access key. A secret key is required when creating a user.

:::

## Managing groups

Groups collect users so a single policy binding covers all members. Manage group membership and status with these endpoints (Console equivalents are available under **Identity**):

| Operation | Method and path | Notes |
| --- | --- | --- |
| List groups | `GET /rustfs/admin/v5/groups` | Requires `admin:ListGroups`. |
| Group details | `GET /rustfs/admin/v5/groups/{group}` | Requires `admin:GetGroup`. |
| Add/remove members | `POST /rustfs/admin/v5/groups?groupId={group}` / `POST /rustfs/admin/v5/groups/{group}:addMembers` / `POST /rustfs/admin/v5/groups/{group}:removeMembers` | `members` · `etag` (`addMembers`, `removeMembers`) |
| Enable/disable group | `POST /rustfs/admin/v5/groups/{group}:enable` / `POST /rustfs/admin/v5/groups/{group}:disable` | `{"etag":"<etag>"}` · Requires `admin:EnableGroup` / `admin:DisableGroup`. |
| Delete group | `DELETE /rustfs/admin/v5/groups/{group}?etag={etag}` | Fails while the group still has members. |

Membership update body:

```json
{
  "etag": "<etag>",
  "members": ["users/alice", "users/bob"]
}
```

Read the current group `etag` before changing membership. Temporary users and the root account cannot join groups.

## Attaching policies

Policy bindings connect a named policy to a user or a group:

| Operation | Method and path | Notes |
| --- | --- | --- |
| Set policy for user or group | `POST /rustfs/admin/v5/policyBindings:replace` | `principal`, `policies`, `etag` |
| Attach policies | `POST /rustfs/admin/v5/policyBindings:attach` | `{"principal":"users/alice","policies":["policies/readonly"],"etag":"<etag>"}` |
| Detach policies | `POST /rustfs/admin/v5/policyBindings:detach` | `principal`, `policies`, `etag` |
| List policy bindings | `POST /rustfs/admin/v5/policyBindings:search` | Shows which users/groups have which policies. |

## Managing policy documents

| Operation | Method and path | Notes |
| --- | --- | --- |
| List policies | `GET /rustfs/admin/v5/policies` | Requires `admin:GetPolicy` scope for details. |
| Policy details | `GET /rustfs/admin/v5/policies/{policy}` | Returns the JSON document. |
| Create/replace policy | `POST /rustfs/admin/v5/policies?policyId={policy}` / `PATCH /rustfs/admin/v5/policies/{policy}?updateMask=document` | `document` · PATCH `name`, `etag`, `document` |
| Delete policy | `DELETE /rustfs/admin/v5/policies/{policy}?etag={etag}` | Requires `admin:DeletePolicy`. |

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
