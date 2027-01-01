---
title: "RustFS Console | Login, Port 9001 and Server Setup"
description: "Enable the RustFS Console, connect it to a server, and sign in securely."
---

For a local server with default ports, open `http://localhost:9001` to [sign in](#sign-in). S3 clients connect to port `9000`. If the login page cannot reach the server, [check the server address](#open-the-console) and [Console settings](/en/reference/environment-variables#console).

## Enable the Console

The Console is enabled by default and listens on port `9001`, separately from the S3 API on port `9000`. You can configure this explicitly with the following environment variables:

```ini title="/etc/default/rustfs"
RUSTFS_ADDRESS=":9000"
RUSTFS_CONSOLE_ADDRESS=":9001"
RUSTFS_CONSOLE_ENABLE=true
RUSTFS_OBS_LOGGER_LEVEL=error
RUSTFS_OBS_LOG_DIRECTORY="/var/log/rustfs/"
```

Restart RustFS after changing these values. Set `RUSTFS_CONSOLE_ENABLE=false` to disable the Console.

The equivalent command-line options are `--console-enable` and `--console-address`. See the [CLI reference](/reference/cli) and [environment variable reference](/reference/environment-variables) for the complete server configuration.

## Open the Console [#open-the-console]

Open the following address, replacing `<server-ip>` with the RustFS server address:

```text
http://<server-ip>:9001
```

![RustFS Console login page with key, STS, and OIDC sign-in options](./images/rustfs-console-login.png)

If you use a desktop launcher, proxy or custom port mapping, open the Console address shown by that deployment.

If the login page cannot reach the target RustFS service, select **Server Configuration** or open `/config`. Enter the externally reachable RustFS service address and save it after the health check succeeds. **Reset** clears the saved address; **Skip** returns to login without changing it.

## Sign in [#sign-in]

The login methods shown depend on the deployment configuration:

- **Key Login** uses the access key and secret key configured for the RustFS deployment. This is the standard login method for a local administrator.
- **STS Login** uses temporary Security Token Service (STS) credentials. Use it only when your identity workflow has issued a valid session token.
- **OIDC Login** appears when an OpenID Connect (OIDC) provider is configured. Select the provider and complete authentication with the identity provider.

After signing in, the Console opens the first page your account has permission to access. Menus and actions vary by account policy and enabled platform capabilities; a missing menu does not necessarily indicate a Console error.

If login fails, verify the selected login method, credentials, target server address, and account status before retrying.

:::warning[Do not expose default credentials]

RustFS falls back to `rustfsadmin` / `rustfsadmin` when custom credentials are not configured. Use these defaults only for a throwaway local test. Configure a unique access key and a strong secret key before exposing the Console to other users.

:::

## Operational notes

- Use [TLS](/integration/tls-configured) before exposing the Console outside a trusted network.
- Restrict network access to the Console listener and configure [Console CORS](/administration/cors) only when cross-origin access is required.
- The Console session inherits the permissions of the signed-in identity. Use a least-privilege account for routine work.
- Signing out or letting a session expire returns you to the login page. Do not store administrator credentials in shared browsers.

## Management workflows

- [Create and manage buckets](/administration/data/bucket/creation)
- [Upload and manage objects](/administration/data/object/creation)
- [Manage access keys](/security-compliance/iam/access-token)
- [Configure identity and access management](/security-compliance/iam)

## Next steps

Review the [security checklist](/installation/requirement/checklists/security-checklists) before exposing the Console outside a trusted network. For OIDC-based login, continue with the [OIDC configuration guide](/security-compliance/oidc).
