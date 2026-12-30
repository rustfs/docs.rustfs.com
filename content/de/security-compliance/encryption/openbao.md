---
title: "OpenBao"
description: "OpenBao über das Vault-Transit-Backend als externen KMS für RustFS-SSE-KMS betreiben."
---

[OpenBao](https://github.com/openbao/openbao) ist der Open-Source-Fork von HashiCorp Vault. RustFS verwaltet SSE-KMS-Schlüssel über einen externen KMS mit seinem Vault-Transit-Backend, und OpenBao bietet dieselbe API-Oberfläche – daher ist keine Codeänderung an RustFS nötig; die Integration erfolgt rein über Konfiguration. Diese Anleitung stellt OpenBao bereit, richtet Secrets-Engines und ein Token mit minimalen Berechtigungen ein, konfiguriert RustFS und überprüft SSE-KMS Ende-zu-Ende. Der Ablauf wurde mit RustFS `1.0.5` und OpenBao `2.7.2` verifiziert.

Sie benötigen Docker auf dem OpenBao-Host und einen RustFS-Server ab 1.0.5. Diese Anleitung zeigt eine Single-Node-Bereitstellung für Integrationstests; Produktionsumgebungen benötigen zusätzlich einen OpenBao-Cluster mit verwaltetem Auto-Unseal (siehe Hinweise am Ende).

## Architektur

```mermaid
flowchart LR
	Console["Console / S3 API"] --> RustFS["RustFS"]
	RustFS -->|"wrap, unwrap, rewrap<br>Transit key ops"| OpenBao["OpenBao :8200"]
	RustFS -->|"key metadata<br>KV v2 CAS"| OpenBao
	OpenBao -->|"raft storage"| Disk["Sealed storage"]
```

RustFS erzeugt pro Objekt Datenschlüssel lokal und umhüllt (wrappt) sie über die OpenBao-Transit-Engine; die Schlüssel-Lebenszyklus-Metadaten liegen in einem KV-v2-Mount mit Compare-and-Set-Schreibvorgängen. OpenBao verwaltet die Versionen der Hauptschlüssel – ist OpenBao nicht erreichbar, pausieren neue SSE-KMS-Schreibvorgänge und Lesezugriffe auf verschlüsselte Objekte, bis OpenBao wieder erreichbar und entsiegelt ist.

## 1. OpenBao mit TLS und Raft-Speicher bereitstellen

RustFS lehnt Klartext-HTTP zum KMS ab: Der Start schlägt mit `Vault Transit requires HTTPS outside explicit development mode` fehl. Richten Sie OpenBao von Anfang an mit TLS ein. Erstellen Sie die Verzeichnisstruktur und eine Konfiguration mit integriertem Raft-Speicher:

```bash
mkdir -p /data/openbao/{data,config,tls}
openssl req -x509 -newkey rsa:4096 -sha256 -days 825 -nodes \
  -keyout /data/openbao/tls/ca-key.pem -out /data/openbao/tls/ca.pem \
  -subj "/CN=openbao-demo-ca"
openssl req -newkey rsa:2048 -nodes -keyout /data/openbao/tls/server-key.pem \
  -out /data/openbao/tls/server.csr -subj "/CN=openbao-host"
openssl x509 -req -in /data/openbao/tls/server.csr \
  -CA /data/openbao/tls/ca.pem -CAkey /data/openbao/tls/ca-key.pem \
  -CAcreateserial -out /data/openbao/tls/server-cert.pem -days 825 -sha256 \
  -extfile <(printf "subjectAltName=IP:127.0.0.1,DNS:localhost,DNS:openbao-host")
```

```hcl title="/data/openbao/config/config.hcl"
storage "raft" {
  path    = "/openbao/data"
  node_id = "openbao-1"
}
listener "tcp" {
  address         = "0.0.0.0:8200"
  cluster_address = "0.0.0.0:8201"
  tls_disable     = 0
  tls_cert_file   = "/openbao/tls/server-cert.pem"
  tls_key_file    = "/openbao/tls/server-key.pem"
}
api_addr      = "https://127.0.0.1:8200"
cluster_addr  = "https://127.0.0.1:8201"
disable_mlock = true
ui            = false
```

Starten Sie den Container mit eingebundenen Data-, Config- und TLS-Verzeichnissen. Die Bind-Mounts müssen für den Container-Prozess schreibbar sein:

```bash
chmod -R a+rX /data/openbao/tls
chmod 777 /data/openbao/data
docker run -d --name openbao --restart unless-stopped \
  -p 127.0.0.1:8200:8200 \
  -v /data/openbao/data:/openbao/data \
  -v /data/openbao/config:/openbao/config \
  -v /data/openbao/tls:/openbao/tls \
  openbao/openbao:2.7.2 server
```

Initialisieren Sie OpenBao mit einem einzelnen Schlüsselanteil und entsiegeln Sie die Instanz. Bewahren Sie den Unseal-Schlüssel und das Root-Token sicher auf – sie werden nur einmal angezeigt:

```bash
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  openbao bao operator init -key-shares=1 -key-threshold=1 -format=json
```

Nach jedem Container-Neustart müssen Sie OpenBao erneut entsiegeln:

```bash
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  openbao bao operator unseal <unseal-key>
```

## 2. Secrets-Engines aktivieren und ein minimal berechtigtes Token erstellen

RustFS benötigt zwei Engines: Transit für Schlüsseloperationen und KV v2 für die von ihm gepflegten Schlüssel-Metadaten. Legen Sie dedizierte Mounts an:

```bash
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  -e BAO_TOKEN=<root-token> openbao \
  bao secrets enable -path=rustfs-transit transit
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  -e BAO_TOKEN=<root-token> openbao \
  bao secrets enable -path=rustfs-meta -version=2 kv
```

Schreiben Sie eine Policy mit exakt den Rechten des RustFS-KMS-Clients – Transit-Schlüsselverwaltung inklusive LIST (für die Startprüfung), die kryptografischen Operationen sowie die KV-v2-Daten- und Metadatenpfade für das konfigurierte Präfix:

```hcl title="rustfs-kms.hcl"
path "rustfs-transit/keys" {
  capabilities = ["list"]
}
path "rustfs-transit/keys/*" {
  capabilities = ["create", "read", "update", "delete", "list"]
}
path "rustfs-transit/encrypt/*" {
  capabilities = ["create", "update"]
}
path "rustfs-transit/decrypt/*" {
  capabilities = ["create", "update"]
}
path "rustfs-transit/rewrap/*" {
  capabilities = ["create", "update"]
}
path "rustfs-transit/keys/*/rotate" {
  capabilities = ["update"]
}
path "rustfs-transit/keys/*/config" {
  capabilities = ["read", "update"]
}
path "rustfs-meta/data/rustfs/kms/keys/*" {
  capabilities = ["create", "update", "read"]
}
path "rustfs-meta/metadata/rustfs/kms/keys/*" {
  capabilities = ["read", "list", "delete"]
}
```

Laden Sie die Policy und stellen Sie ein Orphan-Token aus:

```bash
docker cp rustfs-kms.hcl openbao:/tmp/rustfs-kms.hcl
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  -e BAO_TOKEN=<root-token> openbao \
  bao policy write rustfs-kms /tmp/rustfs-kms.hcl
docker exec -e BAO_ADDR=https://127.0.0.1:8200 -e BAO_CACERT=/openbao/tls/ca.pem \
  -e BAO_TOKEN=<root-token> openbao \
  bao token create -policy=rustfs-kms -orphan -format=json
```

Legen Sie das Token auf dem RustFS-Host ab. Die Datei darf nur für den Eigentümer lesbar sein und muss dem `rustfs`-Dienstkonto gehören – RustFS lehnt Gruppen- und Other-Leserechte ab:

```bash
install -d -m 0755 -o rustfs -g rustfs /data/rustfs/kms
install -m 0600 -o rustfs -g rustfs /dev/null /data/rustfs/kms/openbao-token
# write the token into /data/rustfs/kms/openbao-token
cp /data/openbao/tls/ca.pem /data/rustfs/kms/openbao-ca.pem
```

## 3. RustFS konfigurieren

Ergänzen Sie die KMS-Einstellungen in der RustFS-Umgebungsdatei und starten Sie neu:

```ini title="/etc/default/rustfs"
RUSTFS_KMS_ENABLE=true
RUSTFS_KMS_BACKEND=vault-transit
RUSTFS_KMS_VAULT_ADDRESS=https://127.0.0.1:8200
RUSTFS_KMS_VAULT_MOUNT_PATH=rustfs-transit
RUSTFS_KMS_VAULT_TOKEN_FILE=/data/rustfs/kms/openbao-token
RUSTFS_KMS_VAULT_TRANSIT_METADATA_KV_MOUNT=rustfs-meta
RUSTFS_KMS_VAULT_TRANSIT_METADATA_PREFIX=rustfs/kms/keys
RUSTFS_KMS_VAULT_CA_CERT=/data/rustfs/kms/openbao-ca.pem
```

```bash
sudo systemctl restart rustfs
```

Schlägt die Backend-Validierung fehl, verweigert RustFS den Start und benennt das genaue Problem im Log – siehe [Fehlerbehebung](#fehlerbehebung). Läuft RustFS, prüfen Sie den KMS-Status in der Console unter **SSE Settings** (SSE-Einstellungen) oder über die Admin-API:

```bash
curl --fail-with-body --aws-sigv4 "aws:amz:us-east-1:s3" \
  --user "${RUSTFS_ACCESS_KEY}:${RUSTFS_SECRET_KEY}" \
  http://localhost:9001/rustfs/admin/v5/kms
```

Prüfen Sie `provider`, `state` und `healthy`. Ein laufendes Backend meldet `RUNNING`.

## 4. Schlüssel erstellen und als Standard wählen

Die Console stellt den vollständigen KMS-Lebenszyklus unter **SSE Settings** bereit: Statusübersicht, Schlüsselverwaltung (Erstellen, zweistufiges Löschen), Backend-Konfiguration und Re-Encrypt-Durchläufe für bestehende Objekte.

Erstellen Sie einen Schlüssel unter **KMS Keys Management** (KMS-Schlüsselverwaltung) – RustFS erzeugt den passenden Transit-Schlüssel in OpenBao und den zugehörigen Metadatensatz im KV-v2-Mount gemeinsam. Setzen Sie dann **Default SSE Key** (Standard-SSE-Schlüssel) in der Console oder über die Umgebungsvariable:

```ini title="/etc/default/rustfs"
RUSTFS_KMS_DEFAULT_KEY_ID=rustfs-e2e-key
```

Starten Sie RustFS nach der Änderung neu. Ein direkt in OpenBao angelegter Schlüssel ohne Umweg über RustFS erzeugt keinen KV-v2-Metadatensatz – legen Sie Schlüssel daher immer über RustFS an.

![RustFS Console, Seite SSE Settings mit VaultTransit-Backend, Schlüsselliste und KMS-Konfiguration](./images/rustfs-kms-console.png)

## 5. SSE-KMS Ende-zu-Ende überprüfen

Setzen Sie den Bucket-Standard oder übergeben Sie den Schlüssel pro Schreibvorgang. Die Upload-Antwort gibt Algorithmus und Schlüssel-ID zurück, und der Download liefert die ursprünglichen Bytes:

```bash
aws s3api put-object \
  --endpoint-url http://localhost:9000 \
  --bucket my-bucket --key docs/e2e-check.txt \
  --body ./e2e-check.txt \
  --server-side-encryption aws:kms \
  --ssekms-key-id rustfs-e2e-key
```

```json
{
    "ETag": "\"57a02aed...\"",
    "ServerSideEncryption": "aws:kms",
    "SSEKMSKeyId": "rustfs-e2e-key"
}
```

```bash
aws s3api get-object \
  --endpoint-url http://localhost:9000 \
  --bucket my-bucket --key docs/e2e-check.txt ./e2e-check-back.txt
```

## Überprüfungsergebnisse

Die folgenden Prüfungen wurden gegen eine laufende OpenBao-2.7.2-Bereitstellung ausgeführt und sollten in jeder intakten Umgebung bestehen:

| Prüfung | Erwartetes Ergebnis |
| --- | --- |
| SSE-KMS PUT/GET mit der Schlüssel-ID | Antwort gibt `aws:kms` und die Schlüssel-ID zurück; heruntergeladene Bytes stimmen überein |
| Range-GET auf einem verschlüsselten Objekt | Byte-Bereich wird korrekt geliefert |
| RustFS-Neustart | Schlüssel-Metadaten werden aus KV v2 wiederhergestellt; verschlüsselte Objekte bleiben lesbar |
| OpenBao-Neustart (sealed) | Verschlüsselte Lesezugriffe schlagen mit `ServiceUnavailable` fehl – kein Klartext-Fallback; nach dem Entsiegeln erholt sich das Lesen automatisch innerhalb des Prüfintervalls |
| Transit-Schlüsselrotation | `latest_version` steigt, ältere Versionen bleiben erhalten; vor der Rotation verschlüsselte Objekte bleiben lesbar |
| Ciphertext-Manipulation im Speicher | Lesezugriffe schlagen fehl, Löschung wird verweigert; kein Klartext-Fallback |
| Falscher Verschlüsselungskontext | Transit-Entschlüsselung schlägt mit Nachrichtenauthentifizierungsfehler fehl |

Hinweis zum Speicherlayout: Kleine Objekte legen ihre verschlüsselten Bytes inline in der je Datenträger vorhandenen `xl.meta`-Datei ab – ein Grep nach Klartext im Objektverzeichnis bleibt daher leer, obwohl die Daten dort gespeichert sind.

## Fehlerbehebung

### Start schlägt fehl mit `Vault Transit requires HTTPS outside explicit development mode`

Die KMS-Adresse verwendet kein HTTPS. Konfigurieren Sie TLS auf OpenBao und vertrauen Sie seiner CA über `RUSTFS_KMS_VAULT_CA_CERT`. Die Option `RUSTFS_KMS_ALLOW_INSECURE_DEV_DEFAULTS=true` ist ausschließlich für die Entwicklung gedacht.

### Start schlägt fehl mit `Vault token file ... has insecure permissions 0o644`

Die Token-Datei benötigt die Berechtigungen `0600` (ohne Gruppen- und Other-Rechte) und muss dem RustFS-Dienstkonto gehören:

```bash
chown rustfs:rustfs /data/rustfs/kms/openbao-token
chmod 600 /data/rustfs/kms/openbao-token
```

### Lesezugriffe schlagen mit `ServiceUnavailable` fehl, während OpenBao versiegelt ist

Erwartetes Verhalten: Verschlüsselte Lesezugriffe benötigen den externen KMS. Entsiegeln Sie OpenBao; RustFS erholt sich automatisch bei der nächsten KMS-Prüfung – Schreib- und Lesevorgänge laufen ohne RustFS-Neustart weiter.

### OpenBao-Transit entschlüsselt mit falschem `context`-Parameter

Für nicht abgeleitete Schlüssel ignoriert Transit `context` und bindet den S3-Verschlüsselungskontext als `associated_data`. Ein falscher Wert für `associated_data` schlägt mit `cipher: message authentication failed` fehl. Beim manuellen Test über `bao` übergeben Sie `associated_data`, nicht `context`.

### Ein manipuliertes verschlüsseltes Objekt kann weder gelesen noch gelöscht werden

Beide Pfade schlagen konzeptbedingt fehl – auch die Löschung prüft die gespeicherten Metadaten. Entfernen Sie die Objektverzeichnisse auf jedem Datenträger bei gestopptem RustFS und starten Sie RustFS neu.

## Produktion

Die obige Single-Node-OpenBao-Bereitstellung wird manuell entsiegelt und speichert lokal. Für die Produktion: Betreiben Sie OpenBao als Cluster mit integrierter Speicherreplikation oder einem Auto-Unseal-Mechanismus, schützen Sie Unseal-Zugangsdaten und Raft-Datenbackups unabhängig von RustFS-Backups und legen Sie die OpenBao-Version fest – prüfen Sie den vaultrs-Client vor jedem OpenBao-Upgrade gegen die neue Version.

## Nächste Schritte

- Backend-Übersicht und Bucket-Standardverschlüsselung finden Sie unter [SSE-KMS](./kms.md).
- Lesen Sie vor weiteren SSE-Funktionen die [S3-Kompatibilitätshinweise](/administration/protocols/s3).
- Erstellen Sie dedizierte Produktionszugangsdaten über die [Zugriffsschlüssel-Verwaltung](/security-compliance/iam/access-token).
