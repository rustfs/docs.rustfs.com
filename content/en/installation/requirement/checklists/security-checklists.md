---
title: "Security Checklist"
description: "Review authentication, TLS, credentials, and network exposure before a production RustFS deployment."
---

Review this checklist during deployment so requests are signed, traffic is encrypted, and management ports are not exposed.

## Authentication and access control

- **Use S3-compatible key authentication:** RustFS uses AWS Signature Version 4. Make sure that all requests are signed with a valid access key and secret key.
- **Policy-based access control:** Define access policies based on the principle of least privilege. Explicitly define allowed operations; deny all others by default.

## Encryption (TLS)

- **Enable TLS:** Configure valid TLS certificates. We recommend using different certificates for external and internal access, and enforcing TLS 1.2 or later.
- **Certificate management:** Use certificates from trusted CAs. Protect private keys with strict file permissions.
- **Multi-domain certificates and key algorithms:** Use separate certificates for each domain, and use strong key algorithms (for example, RSA 2048-bit or ECDSA P-256).

## Credential protection

- **Change default credentials:** Never keep the example placeholders (`<your-access-key>` / `<your-secret-key>`) in production. Set a unique access key and a strong, random secret (for example, generated with `openssl rand -base64 24`) immediately after initialization.
- **Secure storage:** Do not hardcode credentials. Use environment variables or a secrets manager (for example, Kubernetes Secrets).

## Logging and auditing

- **Enable audit logs:** Export audit logs to external systems (HTTP Webhook, Kafka, ELK, or Splunk).
- **Log collection:** Collect logs with standard tools (journald, Docker, or Kubernetes) and analyze them with ELK or Grafana Loki.
- **Monitoring and alerts:** Set alerts for anomalous activity (failed sign-ins, unusual access patterns, or bulk deletions).
- **Observability:** Monitor request latency to identify performance issues.

## API security

- **Restrict network access:** Restrict access to the S3 API (port 9000) and Console (port 9001) using firewalls or security groups.
- **Network isolation:** Place a reverse proxy (for example, Nginx) in front of storage nodes instead of exposing them directly.
- **Close unnecessary ports:** Disable unused ports and do not expose management interfaces to the public internet.

## WORM compliance

- **Versioning and Object Lock:** Enable versioning and Object Lock to meet regulatory retention requirements.

## Updates

- **Apply patches:** Regularly check for and apply RustFS updates.
- **Non-disruptive upgrades:** Use a rolling restart so the cluster keeps serving requests during an upgrade. See [Upgrade](/operations/upgrade).
- **OS and dependencies:** Keep the operating system and system libraries (such as OpenSSL) up to date.

---

Review this checklist regularly to maintain a secure RustFS deployment.
