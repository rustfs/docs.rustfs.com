---
title: "Apache Camel"
description: "Route data to and from a RustFS bucket with Apache Camel integration routes."
---

This guide connects [Apache Camel](https://github.com/apache/camel) — the open-source integration framework — to **RustFS** through its S3 component. You will write a two-route integration in YAML: a producer route that writes a message to a bucket on a timer, and a consumer route that reads those objects back and logs them. The workflow was verified with Camel JBang on `eclipse-temurin:21-jdk`, using the `aws2-s3` component with an overridden endpoint and path-style addressing.

You need Docker. This deployment is intended for local integration testing, not production.

## Architecture

```mermaid
flowchart LR
	Timer["timer:tick"] -->|"CamelAwsS3Key header"| Producer["aws2-s3 producer"]
	Producer -->|"PutObject"| RustFS["RustFS :9000"]
	RustFS -->|"prefix=camel/ poll"| Consumer["aws2-s3 consumer"]
	Consumer --> Log["log:from-rustfs"]
```

Camel JBang runs the route file directly and resolves the S3 component dependencies automatically, requiring no project scaffolding, build, or deployment step.

## 1. Write the integration route

Create the route file. Credentials come from the default AWS provider chain (environment variables), so the route URIs specify only the bucket and endpoint settings:

```yaml title="route.yaml"
- from:
    uri: "timer:tick"
    parameters:
      period: "5000"
    steps:
      - setBody:
          simple: "Hello from Camel at ${date:now:yyyy-MM-dd HH:mm:ss}"
      - setHeader:
          name: "CamelAwsS3Key"
          simple: "camel/hello-${date:now:HHmmss}.txt"
      - to:
          uri: "aws2-s3://my-bucket?overrideEndpoint=true&uriEndpointOverride=http://<your-rustfs-endpoint>:9000&forcePathStyle=true&useDefaultCredentialsProvider=true"
- from:
    uri: "aws2-s3://my-bucket?prefix=camel/&deleteAfterRead=false&maxMessagesPerPoll=5&overrideEndpoint=true&uriEndpointOverride=http://<your-rustfs-endpoint>:9000&forcePathStyle=true&useDefaultCredentialsProvider=true"
    steps:
      - to:
          uri: "log:from-rustfs"
```

The producer sets the object key through the `CamelAwsS3Key` header using a per-message timestamp, so every timer tick writes a new object. The consumer polls the `camel/` prefix with `deleteAfterRead=false`, leaving objects in the bucket after reading them.

:::note[Component name and endpoint options]

In this workflow, Camel JBang resolves the component as `aws2-s3`. Setting `overrideEndpoint=true` enables a custom endpoint, `uriEndpointOverride` sets its URL, `forcePathStyle=true` enables the path-style addressing RustFS expects, and `useDefaultCredentialsProvider=true` tells the component to read credentials from the standard AWS environment variables.

:::

## 2. Run the route with Camel JBang

Run the integration in a container with the credentials exported. JBang prompts you to trust remote sources on first use, so add the trust rules before starting:

```bash
docker run --rm --network bridge \
  -e AWS_ACCESS_KEY_ID=<your-access-key> \
  -e AWS_SECRET_ACCESS_KEY=<your-secret-key> \
  -e AWS_REGION=us-east-1 \
  -v "$PWD:/routes" \
  --entrypoint bash eclipse-temurin:21-jdk -c '
    export JBANG_DIR=/root/.jbang PATH=/root/.jbang/bin:$PATH
    curl -Ls https://sh.jbang.dev | bash >/dev/null 2>&1
    jbang trust add https://github.com/apache/ 2>/dev/null || true
    jbang trust add /routes 2>/dev/null || true
    cd /routes && jbang camel@apache/camel run route.yaml
  '
```

The first run downloads the Camel runtime and dependencies, then starts the routes. The consumer route logs each object it reads:

```text
2026-10-25 02:02:41.069  INFO 120 --- [-s3://my-bucket] from-rustfs : Exchange[ExchangePattern: InOnly, BodyType: byte[], Body: Hello from Camel at 2026-10-25 02:02:38]
```

## 3. Verify the objects

Verify that the producer's objects appear in RustFS, replacing the endpoint placeholder with your RustFS host:

```bash
aws s3 ls s3://my-bucket/camel/ \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-10-25 02:02:13         39 hello-020213.txt
2026-10-25 02:02:18         39 hello-020218.txt
2026-10-25 02:02:23         39 hello-020223.txt
```

![Apache Camel route objects in the RustFS Console](./images/rustfs-camel-route.png)

## 4. Stop or reset

Stop the container to end the routes. To delete the demo objects:

```bash
aws s3 rm s3://my-bucket/camel --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## Troubleshooting

### `Cannot find component with name: aws-s3`

Your Camel version resolves the component under a different name — this workflow runs against `aws2-s3`. Use the name your runtime reports in the suggestion list (`Did you mean: ... aws2-s3 ...`).

### `is not from a trusted source`

JBang refuses to run untrusted code. Run `jbang trust add https://github.com/apache/` and `jbang trust add /routes` before `jbang camel@apache/camel run`, as shown in step 2.

### `useDefaultCredentialsProvider is set to false`

The component found no credential configuration in the URI. Either add `useDefaultCredentialsProvider=true` and export `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, or configure the `accessKey` and `secretKey` endpoint options directly.

### Consumer reads nothing

The consumer only polls the prefix given by `prefix=camel/`. Confirm that the producer ran (`timer` log lines appear) and that its `CamelAwsS3Key` header starts with `camel/`.

## Next steps

- Review the [S3 compatibility notes](/administration/protocols/s3) before adopting multipart or streaming operations on this component.
- Create dedicated production credentials with [Access Key Management](/security-compliance/iam/access-token).
- See the [Camel S3 component documentation](https://camel.apache.org/components/latest/aws2-s3-component.html) for byte-range downloads, bucket operations, and consumer tuning on the same routes.
