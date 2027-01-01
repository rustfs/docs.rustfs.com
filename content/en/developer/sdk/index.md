---
title: "SDKs"
description: "Choose and configure an S3-compatible SDK to build applications with RustFS."
---

RustFS is a distributed object storage system with an S3-compatible API. You can:

- Manage RustFS in the Console.
- Manage RustFS through S3 clients.
- Use an S3 SDK to manage buckets and objects from your application.

The following guides explain how to use S3 SDKs with RustFS:

- [Java SDK](./java.md)
- [JavaScript SDK](./javascript.md)
- [Python SDK](./python.md)
- [Rust SDK](./rust.md)
- [TypeScript SDK](./typescript.md)
- [Go SDK](./go.md)
- [Other SDKs](./other.md)

## Terminology

Amazon Simple Storage Service (Amazon S3) was the first widely adopted object storage service. Its API has become the de facto standard for object storage. In this documentation, "S3" refers to the protocol.

## SDK recommendations

We recommend using the official AWS S3 SDKs. They are mature and actively maintained.

You can also use a vendor SDK you know and trust, provided it supports the S3 operations you need.

Some third-party SDKs implement non-standard behavior. We recommend avoiding SDKs with incomplete or non-standard S3 implementations.

## Compatibility with MinIO SDKs

To test a MinIO SDK with RustFS, configure the RustFS endpoint, access key, and secret key. Check the [S3 compatibility matrix](../../reference/s3-compatibility.md) and test the operations your application uses with your SDK version.

## Handling incompatible SDKs

If an SDK does not work with standard S3, MinIO, or RustFS, we recommend switching to an official AWS SDK for S3.
