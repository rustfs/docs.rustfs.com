---
title: "GitLab"
description: "Configure GitLab as an OpenID Connect identity provider for RustFS Console single sign-on."
---

RustFS integrates with **GitLab** through the OpenID Connect (OIDC) Authorization Code Flow. The examples on this page use the default RustFS provider ID, `default`.

## Requirements

Before you begin, prepare:

- A [GitLab instance](https://about.gitlab.com/install/) with access to its Admin area.
- A Console reachable over HTTPS from a trusted network.
- A RustFS policy granting only the permissions required by GitLab users.

## Overview

The browser login flow is:

1. RustFS sends an authorization-code request with a Proof Key for Code Exchange (PKCE) S256 challenge.
2. GitLab authenticates you and redirects your browser to RustFS with `code` and `state`.
3. RustFS exchanges the code at the GitLab token endpoint.
4. RustFS verifies the ID token signature, issuer, audience, expiration, and nonce.
5. RustFS assigns the configured local Identity and Access Management (IAM) policy and issues temporary credentials for the Console session.

GitLab handles authentication, while RustFS policies authorize S3 and administrative operations.

The examples use the following values. Replace the hostnames and client secret for your environment:

| Setting | Example |
| --- | --- |
| GitLab issuer | `https://gitlab.example.com` |
| GitLab application ID | `<gitlab-application-id>` |

## Configuration

### GitLab configuration

#### Create the OAuth application

1. Sign in to GitLab as an administrator.
2. Open **Admin Area**, select **Applications**, and select **New application**.
3. Enter `RustFS OIDC` as the application name.
4. **Redirect URI** — Use the exact HTTPS redirect URI supplied by the operator of this Console deployment. The user’s browser must be able to reach it. Do not use a wildcard.
5. Enable **Confidential**.
6. Leave **Trusted** off if users should confirm access.
7. Select the `openid`, `profile`, and `email` scopes.
8. Save the application, then copy the generated application ID and secret.

See the [GitLab OAuth provider documentation](https://docs.gitlab.com/integration/oauth_provider/) for details about administering applications.

### RustFS configuration

1. In the Console, open **OIDC Settings** and select **Add Provider**. If `default` already exists, select it instead. Providers managed through environment variables are read-only.
2. For a new provider, set **Provider ID** to `default`. Set **Display Name** to `GitLab` and turn on **Enabled**.
3. Enter the discovery URL in **Configuration URL** (for example, `https://gitlab.example.com/.well-known/openid-configuration`). Enter the **Client ID** and **Client Secret** from GitLab. Set **Scopes** to `openid,profile,email`.
4. Turn off **Use Dynamic Redirect URI** and paste the exact URI registered in GitLab into **Redirect URI**.
5. In **Role Policy**, enter the name of a policy appropriate for every user of this provider. All users signing in through it receive this policy.
6. Select **Validate**. Resolve any discovery or certificate errors, then select **Save**. Restart RustFS when prompted before testing sign-in.

For a reverse proxy or load balancer, preserve the callback query string and route the authorize and callback requests to the same RustFS node. The in-flight OIDC `state` is local to that node.

## Verification

In **OIDC Settings**, confirm that `default` is enabled and the issuer matches `https://gitlab.example.com`. You can also inspect the provider with `rc`.

The examples use an [`rc` alias](/operations/rc) named `local` with the management address set via `--admin-endpoint`.

```bash
rc admin idp openid list local
rc admin idp openid get local default
```

### Test Console login

On the Console sign-in page, select **GitLab**.

![RustFS Console login page showing the Login with GitLab option](./images/rustfs-console-gitlab-oidc.png)

Verify the complete flow:

1. The browser redirects to GitLab.
2. Sign in and authorize the application when prompted.
3. GitLab redirects to the RustFS callback URL with `code` and `state`.
4. RustFS validates the ID token and creates the Console session.
5. The Console opens with the configured RustFS policy.

For a redirect mismatch, compare the GitLab application’s **Redirect URI** with **Redirect URI** in the Console, including the scheme, hostname, port and path.

## Next steps

- Review [users, groups, and policies](../iam/policies.md) before selecting the policy assigned to GitLab users.
- Review [Console access controls](/administration/console) and restrict access to trusted networks.