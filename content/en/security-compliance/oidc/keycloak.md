---
title: "Keycloak"
description: "Configure Keycloak as an OpenID Connect identity provider for RustFS Console single sign-on."
---

RustFS integrates with **Keycloak** through the OpenID Connect (OIDC) Authorization Code Flow. The examples on this page use the default RustFS provider ID, `default`.

## Overview

The browser login flow is:

1. RustFS sends an authorization-code request with a Proof Key for Code Exchange (PKCE) S256 challenge.
2. Keycloak authenticates you and redirects your browser to RustFS with `code` and `state`.
3. RustFS exchanges the code at the Keycloak token endpoint.
4. RustFS verifies the ID token signature, issuer, audience, expiration, and nonce.
5. RustFS maps ID token claim values to local RustFS Identity and Access Management (IAM) policies and issues temporary credentials for the Console session.

Keycloak handles authentication, while RustFS policies authorize S3 and administrative operations. RustFS does not use Keycloak Authorization Services for object or Console authorization.

The examples use the following values. Replace the hostnames and client secret for your environment:

| Setting | Example |
| --- | --- |
| Keycloak realm | `rustfs` |
| Keycloak issuer | `https://keycloak.example.com/realms/rustfs` |
| Keycloak client ID | `rustfs-console` |

## Configuration

### Keycloak configuration

#### Create the realm and client

1. Open the Keycloak Admin Console and create or select the `rustfs` realm.
2. Open **Clients** and create an OpenID Connect client with the client ID `rustfs-console`.
3. Enable **Client authentication** and **Standard flow**.
4. Disable unused flows, including **Implicit flow**, **Direct access grants**, and **Service accounts roles**.
5. **Valid redirect URIs** — Use the exact HTTPS redirect URI supplied by the operator of this Console deployment. The user’s browser must be able to reach it. Do not use a wildcard.
6. Set **Web origins** to the trusted Console origin (scheme, host and port only).
7. Set **Proof Key for Code Exchange Code Challenge Method** to `S256`.
8. Save the client and copy its secret from **Credentials**.

RustFS submits the client secret in the token request body. Do not apply a Keycloak client policy that disables `client_secret_post`.

#### Map Keycloak groups to RustFS policies

RustFS maps values in the ID token `groups` claim to RustFS policy names. Create Keycloak groups that match the policies required by your users, such as `consoleAdmin`, `readwrite`, or `readonly`, then assign users to those groups.

Add a **Group Membership** mapper to a dedicated client scope and attach it to `rustfs-console`:

| Mapper field | Value |
| --- | --- |
| Name | `rustfs-groups` |
| Token Claim Name | `groups` |
| Full group path | Off |
| Add to ID token | On |
| Add to access token | On |
| Add to userinfo | On |
| Multivalued | On |

Keep **Full group path** disabled. A value such as `/consoleAdmin` does not match the RustFS policy named `consoleAdmin`.

:::note[Using Keycloak roles]

If you use realm or client roles instead of groups, add a role mapper that emits a flat top-level `roles` array. RustFS does not parse Keycloak's nested `realm_access.roles` claim.

:::

### RustFS configuration

1. In the Console, open **OIDC Settings** and select **Add Provider**. If `default` already exists, select it instead. Providers managed through environment variables are read-only.
2. For a new provider, set **Provider ID** to `default`. Set **Display Name** to `Keycloak` and turn on **Enabled**.
3. Enter the discovery URL in **Configuration URL** (for example, `https://keycloak.example.com/realms/rustfs/.well-known/openid-configuration`). Enter the **Client ID** and **Client Secret** from Keycloak. Set **Scopes** to `openid,profile,email`.
4. Turn off **Use Dynamic Redirect URI** and paste the exact URI registered in Keycloak into **Redirect URI**.
5. Set **Groups Claim** to `groups` to match the mapper above. For the role mapper, set **Roles Claim** to `roles`. Leave **Role Policy** empty to use individual mappings.
6. Select **Validate**. Resolve any discovery or certificate errors, then select **Save**. Restart RustFS when prompted before testing sign-in.

:::note[Keycloak on a private network]

If Keycloak resolves to a private or loopback IP address, add its origin to `RUSTFS_OUTBOUND_ALLOW_ORIGINS` in the RustFS service environment. For example, for a Docker service named `kc` on port `8080`:

```ini
RUSTFS_OUTBOUND_ALLOW_ORIGINS="http://kc:8080"
```

Use `scheme://host:port` without a path such as `/realms/rustfs`. Separate multiple origins with commas, including any other private origins used by the discovery document's `jwks_uri` or `token_endpoint`. Restart RustFS after changing this setting. Public endpoints that resolve to public IP addresses do not need this allowlist.

Without the required allowlist, startup discovery fails and the provider is unavailable for Console login and STS, even if its configuration shows `enabled: true`.

:::

For a reverse proxy or load balancer, preserve the callback query string and route the authorize and callback requests to the same RustFS node. The in-flight OIDC `state` is local to that node.

## Verification

In **OIDC Settings**, confirm that `default` is enabled and the issuer matches `https://keycloak.example.com/realms/rustfs`. You can also inspect the provider with `rc`.

The examples use an [`rc` alias](/operations/rc) named `local` with the management address set via `--admin-endpoint`.

```bash
rc admin idp openid list local
rc admin idp openid get local default
```

### Test Console login

On the Console sign-in page, select **Keycloak**.

Verify the complete flow:

1. The browser redirects to Keycloak.
2. Sign in with your Keycloak account.
3. Keycloak redirects to the RustFS callback URL with `code` and `state`.
4. RustFS validates the ID token and creates the Console session.
5. The Console opens with the permissions mapped from your `groups` or `roles` claim.

If authentication succeeds but access is denied, confirm that the ID token contains a flat `groups` or `roles` claim and that each value exactly matches an existing RustFS policy name.

## Next steps

- Review [users, groups, and policies](../iam/policies.md) before assigning Keycloak groups.
- Review [Console access controls](/administration/console) and restrict access to trusted networks.
