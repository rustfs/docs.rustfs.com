---
title: "Automatio"
description: "Give an Automatio agent access to one RustFS bucket so that it can upload, list, read, and delete objects."
---

[Automatio](https://automatio.ai) is a hosted AI agent for automation, coding, and research that you work with in a chat. This guide gives the agent its own RustFS user, limited to one bucket, so that it can save its results there and work with the objects in it. You will create the policy and the user, save the credentials in Automatio, and run a first task. The workflow was verified with RustFS `1.1.0` and `boto3` `1.45.11`.

You need a running RustFS server, access to its Console, a bucket named `my-bucket`, and an Automatio account. Automatio is free to start, and the agent's work uses credits.

## Architecture

```mermaid
flowchart LR
	Chat["Automatio chat"] --> Project["Project<br>boto3"]
	Project -->|"S3 API over HTTPS"| RustFS["RustFS :9000"]
```

The agent works from a project, which is a small Linux computer of its own in Automatio's cloud. It runs a standard S3 client there. Automatio has no built-in RustFS connector, and this is not a backup or sync service.

:::warning[The S3 API must be reachable from the internet]

A project cannot reach `http://localhost:9000` or a private network. Publish the S3 API over HTTPS, for example [behind Caddy](/developer/integration/reverse-proxy/caddy), and keep the Console on a trusted network. The proxy must pass the `Host` header and the request path unchanged, because both are part of the request signature.

:::

## 1. Create a policy for one bucket

In the RustFS Console, open **Policies** and select **New Policy**. Enter `automatio-my-bucket` in **Policy Name**, paste this document into **Policy**, and then select **Save**:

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

Leave out `s3:PutObject` and `s3:DeleteObject` if the agent should only read.

## 2. Create a user for the agent

Open **Users** and select **Add User**. Enter `automatio-agent` in **User Name** and a long random value in **Password**, choose `automatio-my-bucket` under **Policy**, and then select **Submit**.

The user name is the access key and the password is the secret key. Do not give the agent your root credentials.

## 3. Save the credentials in Automatio

1. In Automatio, open **Integrations** and then the **API Keys** tab.
2. Select **Add API Key**, name it `RUSTFS_AGENT_ACCESS_KEY`, and paste the user name.
3. Select **Add API Key** again, name it `RUSTFS_AGENT_SECRET_KEY`, and paste the password.

Do not paste the credentials into the chat, because everything in a chat is saved.

## 4. Run a first task

Start a new chat and send this message with your own endpoint:

```text
Make a small text file named hello.txt with three lines, upload it to my RustFS bucket
my-bucket (S3 endpoint https://<your-s3-hostname>, region us-east-1, path-style addressing),
list the bucket, then read the file back and show me its text. My keys are saved as
RUSTFS_AGENT_ACCESS_KEY and RUSTFS_AGENT_SECRET_KEY.
```

The agent creates a project and asks for the two keys:

1. In the project panel, open **Project** and then **Environment variables**.
2. Select `RUSTFS_AGENT_ACCESS_KEY` and `RUSTFS_AGENT_SECRET_KEY`, and then select **Save**.
3. Select **Restart now**.
4. Write `go on` in the chat.

The agent uploads the file, lists the bucket, and shows the text that it read back. For the next task with this bucket, stay in the same chat.

:::warning[Who can read the credentials]

Everyone you invite to the project can read the credentials inside it. When you ask the agent to delete an object, it does so without a separate confirmation.

:::

## 5. Verify the object

List the bucket with your own S3 client:

```bash
aws s3 ls s3://my-bucket/ --endpoint-url https://<your-s3-hostname>
```

To remove the object, write `Delete hello.txt from the bucket and list it again.` in the chat.

## Troubleshooting

### The agent reports that the keys are missing

A project reads its environment variables when it starts. Check that both keys are selected under **Environment variables**, select **Restart now**, and then write `go on`.

### Requests fail with `AccessDenied`

The policy covers `my-bucket` only. Creating or deleting buckets, and every request to another bucket, is refused. Check the bucket name in the policy and in your message.

## Next steps

- Review [Users, Groups, and Policies](/security-compliance/iam/policies) to limit the agent to a prefix or to deny deletion.
- To revoke the access, delete the user under **Users** in the Console and the two saved keys in Automatio. The objects stay in the bucket.
- See the [Automatio documentation](https://automatio.ai/docs) for what else the agent can do.
