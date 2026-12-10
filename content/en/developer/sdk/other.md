---
title: "Other SDKs"
description: "Learn how to connect to RustFS from languages without an official AWS SDK."
---

If AWS does not provide an official SDK for your language, you can use one of the following approaches to integrate with RustFS:

## Call the S3 REST API directly

The S3 protocol is a standard RESTful API. You can implement the client logic yourself in any language that can send HTTP requests (such as C, Rust, Lua, or Erlang).

### Key steps

* **Request signing**: Implement AWS Signature Version 4 (the most complex part).
* **Headers and canonical request**: Build the canonical request and the required headers.
* **HTTP client**: Send the signed request with an HTTP or HTTPS client.

We recommend reviewing the official AWS SigV4 signing reference and examples:

* [https://docs.aws.amazon.com/general/latest/gr/sigv4-signed-request-examples.html](https://docs.aws.amazon.com/general/latest/gr/sigv4-signed-request-examples.html)

---

## Use the AWS CLI or a service built on an existing SDK

If you prefer not to implement SigV4 signing yourself, you have two alternatives:

### Call the AWS CLI

For example, invoke the AWS CLI from your application shell:

```bash
aws s3 cp /path/to/hello.txt s3://my-bucket/hello.txt --endpoint-url http://localhost:9000
```

Alternatively, build a small relay service with an SDK for Node.js or Python, then call it from your application to upload or download objects.

### Run a proxy service

Run a small HTTP service (for example, Flask, FastAPI, or Express) and expose an API that clients without S3 support can call:

```http
POST /upload -> Service internally calls SDK to upload objects to RustFS
GET /presigned-url -> Generate presigned URL for frontend/client use
```

---

## Find a community SDK

For languages without an official AWS SDK, look for community-maintained S3 clients. For example:

* Haskell: `amazonka-s3`
* Rust: `rusoto` (deprecated) or `aws-sdk-rust`
* OCaml: Build your own client on top of `cohttp`
* Delphi: Commercial libraries with S3 support are available

Community SDKs vary widely in maturity, so evaluate maintenance activity, documentation, and S3 compatibility before adopting one.

---

## Upload directly with presigned URLs

For example:

* Generate presigned URLs in a backend service (for example, in Node.js, Python, or Go).
* Upload objects directly from a browser or mobile app using those presigned URLs.

---

## Choose an approach

| Situation | Recommended approach |
| ------------- | ---------------------------------- |
| You need full control or are targeting an embedded environment | Implement SigV4 signing yourself |
| Limited SDK support, but a shell is available | Upload with the AWS CLI |
| You can deploy a relay service | Build a small S3 gateway with Python or Node.js |
| Frontend upload | Use presigned URLs |
