---
title: "Automatio"
description: "让 Automatio 智能体访问一个 RustFS 存储桶，以便上传、列出、读取和删除其中的对象。"
---

[Automatio](https://automatio.ai) 是一个托管的 AI 智能体，用于自动化、编程和研究，你可以在聊天中使用它。本指南为智能体创建一个专用的 RustFS 用户，并将其权限限制在一个存储桶内，使它能够在其中保存结果并处理已有对象。你将创建策略和用户，在 Automatio 中保存凭证，然后运行第一个任务。该流程已使用 RustFS `1.1.0` 和 `boto3` `1.45.11` 验证。

你需要一台正在运行的 RustFS 服务器、其控制台的访问权限、一个名为 `my-bucket` 的存储桶，以及一个 Automatio 账户。Automatio 可以免费开始使用，智能体执行任务会消耗积分。

## 架构

```mermaid
flowchart LR
	Chat["Automatio chat"] --> Project["Project<br>boto3"]
	Project -->|"S3 API over HTTPS"| RustFS["RustFS :9000"]
```

智能体在项目中工作。项目是 Automatio 云端一台专用的小型 Linux 计算机，智能体在其中运行标准的 S3 客户端。Automatio 没有内置的 RustFS 连接器，也不是备份或同步服务。

:::warning[S3 API 必须能够从互联网访问]

项目无法访问 `http://localhost:9000` 或私有网络。请通过 HTTPS 发布 S3 API，例如[部署在 Caddy 之后](/developer/integration/reverse-proxy/caddy)，并将控制台保留在可信网络中。代理必须原样传递 `Host` 请求头和请求路径，因为两者都是请求签名的一部分。

:::

## 1. 为一个存储桶创建策略

在 RustFS 控制台中打开 **Policies（策略）**，选择 **New Policy**。在 **Policy Name** 中输入 `automatio-my-bucket`，将以下文档粘贴到 **Policy**，然后选择 **Save**：

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": ["arn:aws:s3:::my-bucket"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::my-bucket/*"]
    }
  ]
}
```

如果智能体只需要读取，请去掉 `s3:PutObject` 和 `s3:DeleteObject`。

## 2. 为智能体创建用户

打开 **Users（用户）**，选择 **Add User**。在 **User Name** 中输入 `automatio-agent`，在 **Password** 中输入一个较长的随机值，在 **Policy** 下选择 `automatio-my-bucket`，然后选择 **Submit**。

用户名即访问密钥，密码即秘密密钥。不要将根凭证提供给智能体。

## 3. 在 Automatio 中保存凭证

1. 在 Automatio 中打开 **Integrations**，然后打开 **API Keys** 标签页。
2. 选择 **Add API Key**，将名称设为 `RUSTFS_AGENT_ACCESS_KEY`，并粘贴用户名。
3. 再次选择 **Add API Key**，将名称设为 `RUSTFS_AGENT_SECRET_KEY`，并粘贴密码。

不要将凭证粘贴到聊天中，因为聊天中的所有内容都会被保存。

## 4. 运行第一个任务

新建一个聊天，将端点替换为你自己的端点，然后发送以下消息：

```text
Make a small text file named hello.txt with three lines, upload it to my RustFS bucket
my-bucket (S3 endpoint https://<your-s3-hostname>, region us-east-1, path-style addressing),
list the bucket, then read the file back and show me its text. My keys are saved as
RUSTFS_AGENT_ACCESS_KEY and RUSTFS_AGENT_SECRET_KEY.
```

智能体会创建一个项目，并请求这两个密钥：

1. 在项目面板中打开 **Project**，然后打开 **Environment variables**。
2. 选中 `RUSTFS_AGENT_ACCESS_KEY` 和 `RUSTFS_AGENT_SECRET_KEY`，然后选择 **Save**。
3. 选择 **Restart now**。
4. 在聊天中输入 `go on`。

智能体会上传文件、列出存储桶，并显示读回的文本。后续使用该存储桶的任务请继续在同一个聊天中进行。

:::warning[谁可以读取凭证]

你邀请到项目中的每个人都可以读取其中的凭证。当你要求智能体删除对象时，它会直接删除，不会另行确认。

:::

## 5. 验证对象

使用你自己的 S3 客户端列出存储桶：

```bash
aws s3 ls s3://my-bucket/ --endpoint-url https://<your-s3-hostname>
```

要删除该对象，请在聊天中输入 `Delete hello.txt from the bucket and list it again.`。

## 故障排查

### 智能体报告缺少密钥

项目在启动时读取环境变量。请确认 **Environment variables** 下已选中这两个密钥，选择 **Restart now**，然后输入 `go on`。

### 请求失败并返回 `AccessDenied`

该策略仅覆盖 `my-bucket`。创建或删除存储桶，以及对其他存储桶的任何请求都会被拒绝。请检查策略和消息中的存储桶名称。

## 下一步

- 参考[用户、组和策略](/security-compliance/iam/policies)，将智能体限制在某个前缀内，或禁止删除操作。
- 要撤销访问权限，请在控制台的 **Users** 中删除该用户，并删除 Automatio 中保存的两个密钥。对象会保留在存储桶中。
- 有关智能体的其他功能，请参阅 [Automatio 文档](https://automatio.ai/docs)。
