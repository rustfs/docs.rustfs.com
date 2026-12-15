---
title: "Anfragen im Virtual-Hosted-Stil"
description: "Konfigurieren Sie die pfadbasierte Adressierung (Path-Style) und die Adressierung im Virtual-Hosted-Stil für S3-URLs in RustFS."
---

RustFS unterstützt beide Adressierungsarten für S3-URLs:

1. Adressierung im Virtual-Hosted-Stil
2. Pfadbasierte Adressierung (Path-Style)

Der Unterschied liegt darin, wo der Bucket-Name in der URL steht.

## Pfadbasierte Adressierung

Die pfadbasierte Adressierung ist der Standard. In einer pfadbasierten URL folgt der Bucket-Name auf den Endpunkt.

Beispiel (Bucket: `my-bucket`, Host: `rustfs.example.com`):

```text
http://rustfs.example.com/my-bucket
```

:::note[Keine zusätzliche Konfiguration erforderlich]

Die pfadbasierte Adressierung funktioniert ohne `RUSTFS_SERVER_DOMAINS`.

:::

## Adressierung im Virtual-Hosted-Stil

Bei der Adressierung im Virtual-Hosted-Stil ist der Bucket-Name Teil des Hostnamens.

Beispiel (Bucket: `my-bucket`, Host: `rustfs.example.com`):

```text
http://my-bucket.rustfs.example.com/
```

### Domain konfigurieren

1. Legen Sie einen Wildcard-DNS-Eintrag an (zum Beispiel `*.rustfs.example.com` → IP-Adresse Ihres Servers).
2. Setzen Sie `RUSTFS_SERVER_DOMAINS=rustfs.example.com` in der Serverkonfiguration (Linux: `/etc/default/rustfs`; Docker oder Kubernetes: dieselbe Umgebungsvariable). Geben Sie keinen Port an, wenn Clients den eigenen Port des S3-API-Listeners verwenden.
3. Starten Sie RustFS neu (`sudo systemctl restart rustfs` bei einer systemd-Installation).

Das Routing im Virtual-Hosted-Stil gilt für den Listener der S3-API (standardmäßig Port `9000`). RustFS erkennt `Host`-Header, die den Port dieses Listeners verwenden. `RUSTFS_SERVER_DOMAINS` gilt nicht für den Console-Listener (standardmäßig Port `9001`), der die Console statt der S3-API bedient. Geben Sie in `RUSTFS_SERVER_DOMAINS` nur dann einen Port an, wenn Clients RustFS über einen anderen Port erreichen, zum Beispiel über einen Proxy auf Port `8000`.

```ini title="/etc/default/rustfs"
RUSTFS_SERVER_DOMAINS=rustfs.example.com:8000
```

Anfragen wie die folgende werden dann mit der Adressierung im Virtual-Hosted-Stil weitergeleitet:

```text
http://my-bucket.rustfs.example.com:8000/
```

:::warning[Host-Header abgleichen]

Der Wert von `RUSTFS_SERVER_DOMAINS` muss exakt dem `Host`-Header (einschließlich des Ports, falls vorhanden) entsprechen, den Clients senden.

:::

## Nächste Schritte

- [Übersicht zur S3-API](/de/administration/protocols/s3)
- [Umgebungsvariablen](/de/reference/environment-variables)
