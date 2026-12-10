---
title: "agentgateway"
description: "Expose RustFS storage operations as remote MCP tools through the agentgateway AI gateway."
---

[agentgateway](https://github.com/agentgateway/agentgateway) is an AI-native proxy for MCP, A2A, and LLM traffic. Its MCP gateway federates MCP servers and exposes them over the network with authentication, policies, and OpenTelemetry observability. The [RustFS MCP server](https://github.com/rustfs/mcp) exposes storage operations as MCP tools, but only over stdio — meaning it runs as a local subprocess rather than a remote service. This guide connects the two: agentgateway launches the RustFS MCP server as a stdio target and exposes it as a remote MCP endpoint, so any MCP client can perform RustFS storage operations through the gateway. The workflow was verified with agentgateway `1.7.0`, the `rustfs/mcp` server, and RustFS `1.0.6`.

You need Docker on the gateway host and a reachable RustFS server.

## Architecture

```mermaid
flowchart LR
	Client["MCP client<br>IDE / agent / inspector"] -->|"MCP over HTTP"| AGW["agentgateway :3000"]
	AGW -->|"stdio subprocess"| MCP["rustfs-mcp"]
	MCP -->|"S3 API"| RustFS["RustFS :9000"]
```

The gateway spawns `rustfs-mcp` as a child process and translates between its stdio transport and the MCP Streamable HTTP listener on port 3000. Storage operations flow through the gateway, so its policies, rate limiting, and telemetry apply to object-storage tool calls as well.

:::note[Why use a gateway for a stdio server]

A stdio MCP server is only reachable from the machine that launches it. agentgateway adds the missing transport — remote clients connect over HTTP while the S3 credentials stay on the gateway host.

:::

## 1. Build the RustFS MCP server image

The MCP server lives in its own repository. Build the image from source:

```bash
git clone https://github.com/rustfs/mcp.git rustfs-mcp
docker build -t rustfs/rustfs-mcp:latest rustfs-mcp
```

The build produces an image that runs the MCP server over stdio and connects to any S3-compatible endpoint configured through the standard `AWS_*` environment variables.

## 2. Configure agentgateway

Create the gateway configuration. The target launches the MCP image as a subprocess; the volume mount exposes a host directory for the upload tool, and the endpoint points to RustFS through the Docker bridge gateway address:

```yaml title="config.yaml"
mcp:
  port: 3000
  targets:
  - name: rustfs
    stdio:
      cmd: docker
      args:
      - run
      - --rm
      - -i
      - -v
      - /data/agentgateway/demo:/demo
      - -e
      - AWS_ACCESS_KEY_ID=<your-access-key>
      - -e
      - AWS_SECRET_ACCESS_KEY=<your-secret-key>
      - -e
      - AWS_REGION=us-east-1
      - -e
      - AWS_ENDPOINT_URL=http://172.17.0.1:9000
      - rustfs/rustfs-mcp:latest
```

:::note[Endpoint addressing from the MCP container]

Because the MCP server runs in a container, `127.0.0.1:9000` resolves to the container itself rather than the RustFS host. Use the Docker bridge gateway address `172.17.0.1:9000` (or a shared network alias). If RustFS also runs in Docker on a custom bridge network, attach both containers to the same network and use the container name instead, because Docker isolates separate bridge networks.

:::

Start the gateway by passing the configuration file's contents:

```bash
agentgateway -c "$(cat config.yaml)"
```

The startup log confirms the active listeners: the MCP endpoint on port 3000, the admin UI at `http://localhost:15000/ui`, and the stats endpoint on port 15020.

![agentgateway UI home showing one configured MCP server on port 3000](./images/agentgateway-ui.png)

## 3. Call RustFS tools through the gateway

Use the MCP Inspector to verify the gateway manually:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --method tools/list
```

```json
"tools": ["create_bucket", "delete_bucket", "get_object", "list_buckets", "list_objects", "upload_file"]
```

Create a bucket and upload a file through the gateway:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name create_bucket \
  --tool-arg bucket_name=agw-demo

npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name upload_file \
  --tool-arg local_file_path=/demo/hello.txt \
  --tool-arg bucket_name=agw-demo --tool-arg object_key=hello.txt
```

```text
✅ **File uploaded successfully!**
```

:::note[Upload paths resolve inside the MCP container]

`upload_file` reads `local_file_path` from the MCP server container's filesystem, not the client host. The `-v /data/agentgateway/demo:/demo` volume mount in step 2 maps the host directory to `/demo` inside the container so the tool can access the file.

:::

## 4. Confirm the objects in RustFS

Objects written through the gateway are stored in the bucket like any standard S3 upload. Verify the object with the S3 API (update the endpoint URL if RustFS is not running locally):

```bash
aws s3api list-objects --bucket agw-demo \
  --endpoint-url http://localhost:9000
```

```json
{
    "Contents": [
        {
            "Key": "hello.txt",
            "Size": 39,
            "StorageClass": "STANDARD"
        }
    ]
}
```

Read the object back through the gateway to verify end-to-end access:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name get_object \
  --tool-arg bucket_name=agw-demo --tool-arg object_key=hello.txt --tool-arg mode=read
```

    Content: hello from rustfs-mcp via agentgateway

![RustFS Console showing the hello.txt object uploaded through agentgateway](./images/rustfs-agentgateway-bucket.png)

## Validation results

| Check | Expected result |
| --- | --- |
| MCP handshake through the gateway | `serverInfo.name` reports `rustfs-mcp-server` with protocol `2025-03-26` |
| `tools/list` | All six storage tools are exposed: `create_bucket`, `delete_bucket`, `get_object`, `list_buckets`, `list_objects`, `upload_file` |
| `create_bucket` through the gateway | Bucket appears in RustFS |
| `upload_file` through the gateway | Object is written to the bucket and visible in the RustFS Console and via the S3 API |
| `get_object` through the gateway | Content matches the uploaded file byte for byte |
| Gateway admin UI | Reports the configured MCP server and port |

## Troubleshooting

### `Error: invalid config: invalid type: string "config.yaml"`

The config flag expects inline configuration content rather than a file path. Pass the file contents directly: `agentgateway -c "$(cat config.yaml)"`.

### MCP tools time out or report connection errors

The MCP container cannot reach RustFS. Inside a container, `127.0.0.1:9000` resolves to the container itself — use `172.17.0.1:9000` (the Docker bridge gateway) or a shared network alias, as shown in step 2.

### `upload_file` fails with a missing local file

The path is resolved inside the MCP server container. Mount the host directory into the container with `-v` and reference the mounted path, as shown in step 2.

### `GET /mcp` returns `406 Not Acceptable`

This is expected behavior. The Streamable HTTP endpoint only accepts `POST` requests with the `Accept: application/json, text/event-stream` header; use an MCP client such as the MCP Inspector instead of a web browser.

## Next steps

- Review the [RustFS MCP server](/developer/mcp) reference for the full tool set.
- Create dedicated credentials for the gateway using [Access Key Management](/security-compliance/iam/access-token).
- See the [agentgateway documentation](https://agentgateway.dev/docs/) to configure authentication policies, rate limiting, and OpenTelemetry observability.
