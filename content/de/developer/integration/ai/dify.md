---
title: "Dify"
description: "Speichern Sie Dify-Uploads, Knowledge-Base-Dateien und den Systemzustand in einem RustFS-Bucket."
---

In dieser Anleitung verbinden Sie [Dify](https://github.com/langgenius/dify) — die Open-Source-Plattform für LLM-Anwendungen — über sein OpenDAL-Speicher-Backend mit **RustFS**. Sie stellen die Dateispeicherung von lokalen Datenträgern auf einen RustFS-Bucket um, starten den Stack, laden ein Dokument in eine Knowledge Base hoch und prüfen das Objekt im Bucket. Der Ablauf wurde mit Dify `1.18.0` in Docker Compose verifiziert.

Sie benötigen Docker Compose. Dieses Setup ist für lokale Integrationstests gedacht, nicht für den Produktivbetrieb.

## Architektur

```mermaid
flowchart LR
	Console["Console / API"] -->|"files/upload"| RustFS["RustFS :9000"]
	RustFS -->|"upload_files, secrets"| API["api / worker"]
```

Dify persistiert hochgeladene Dokumente, Knowledge-Base-Dateien und das Bootstrap-Secret (`.dify_secret_key`, Workspace-Schlüssel) über das konfigurierte Speicher-Backend. Ist das Backend ein Bucket, liegt nichts davon auf lokalen Container-Datenträgern.

## 1. Speicher für RustFS konfigurieren

Schalten Sie in `docker/.env` (kopiert aus `.env.example`) OpenDAL auf das S3-Schema um:

```ini title="docker/.env"
STORAGE_TYPE=opendal
OPENDAL_SCHEME=s3
OPENDAL_S3_ENDPOINT=http://<your-rustfs-endpoint>:9000
OPENDAL_S3_BUCKET=dify
OPENDAL_S3_ACCESS_KEY_ID=<your-access-key>
OPENDAL_S3_SECRET_ACCESS_KEY=<your-secret-key>
OPENDAL_S3_REGION=us-east-1
OPENDAL_S3_ENABLE_PATH_STYLE=true
OPENDAL_S3_ROOT=/
```

Legen Sie den Bucket an, bevor Sie den Stack starten:

```bash
aws s3 mb s3://dify --endpoint-url http://<your-rustfs-endpoint>:9000
```

:::note[RustFS an das Compose-Netzwerk anbinden]

Der Compose-Stack läuft in seinem eigenen Bridge-Netzwerk, und Docker isoliert Bridges voneinander — ein Endpunkt wie `http://172.17.0.2:9000` läuft im `api`-Container in ein Timeout. Verbinden Sie den RustFS-Container über einen Alias mit dem Compose-Netzwerk und verwenden Sie diesen Alias als Endpunkt-Host:

```bash
docker network connect --alias rustfs <compose-network> <rustfs-container>
```

Erstellen Sie den Stack nach der `.env`-Änderung neu — `docker compose restart` behält die alten Umgebungsvariablen bei.

:::

## 2. Stack starten und einrichten

```bash
cd dify/docker
docker compose up -d
```

Warten Sie auf die Integritätsprüfung des `api`-Dienstes und legen Sie das Admin-Konto in der Web-UI an (`http://localhost:80`). Dify schreibt sofort seinen Bootstrap-Zustand in den Bucket:

```bash
aws s3 ls s3://dify/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 14:31:00         65 .dify_secret_key
2026-11-01 14:33:06       1674 privkeys/<tenant-id>/private.pem
```

Der geheime Schlüssel und die Workspace-Schlüssel liegen jetzt in RustFS — in den Containern verbleibt kein relevanter Zustand.

## 3. Knowledge-Base-Dokument hochladen

Erstellen Sie eine Knowledge Base in der Web-UI und laden Sie ein Dokument hoch. Der Upload landet im Bucket unter `upload_files/<tenant-id>/`:

```bash
aws s3 ls s3://dify/upload_files/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 15:25:53        128 upload_files/<tenant-id>/0ae369a1-70ed-40e8-b3d9-0f12d0b7c699.txt
```

Das Objekt erscheint, sobald der Upload abgeschlossen ist — die Indexierung greift direkt auf die Kopie im Bucket zu.

![Dify-Uploads in der RustFS Console](./images/rustfs-dify-uploads.png)

## 4. Anhalten oder zurücksetzen

So fahren Sie den Stack herunter und behalten die Objekte im Bucket:

```bash
docker compose down
```

Dify-Daten löschen:

```bash
aws s3 rm s3://dify --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

:::warning[Beim Zurücksetzen Bind-Mounts leeren]

Die Compose-Datei von Dify bindet Datenbank und Speicher per Bind-Mount unter `docker/volumes/` ein. `docker compose down -v` entfernt Bind-Mounts nicht — löschen Sie `docker/volumes/` explizit, wenn Sie einen sauberen Ausgangszustand benötigen, da andernfalls das alte Admin-Konto und der Verschlüsselungszustand erhalten bleiben.

:::

## Fehlerbehebung

### Startup-Logs zeigen `tcp connect error: Connection timed out` beim Zugriff auf den Bucket

Der Stack erreicht die RustFS-Adresse nicht — Netzwerkisolation zwischen Docker-Bridges. Verbinden Sie RustFS wie in Schritt 1 über einen Alias mit dem Compose-Netzwerk.

### Login schlägt mit `Invalid encrypted data` fehl

Das Admin-Passwortfeld wird vom Frontend Base64-kodiert; ein Klartext-Passwort über die Console-API schlägt fehl. Nutzen Sie die Web-UI für Konto- und Passwortoperationen oder kodieren Sie das Feld wie das Frontend.

### `Default model not found for text-embedding` beim Anlegen von Dokumenten

Der `high-quality`-Indexierungsmodus benötigt einen in Dify konfigurierten Embedding-Modell-Provider. Verwenden Sie für einen reinen Speichertest die `economy`-Indexierung oder konfigurieren Sie zuerst einen Modell-Provider.

### Uploads landen weiterhin auf lokaler Festplatte

Die Container `api` und `worker` stammen aus der Zeit vor der `.env`-Änderung. Erstellen Sie den gesamten Stack mit `docker compose up -d --force-recreate` neu, damit jeder Dienst die neue Speicherkonfiguration liest.

## Nächste Schritte

- Lesen Sie vor großen Knowledge Bases die [S3-Kompatibilitätshinweise](/administration/protocols/s3).
- Erstellen Sie dedizierte Produktions-Zugangsdaten über die [Zugriffsschlüssel-Verwaltung](/security-compliance/iam/access-token).
- Folgen Sie der [Dify-Umgebungsvariablen-Referenz](https://docs.dify.ai/en/self-host/deploy/configuration/environments) für die separaten S3-Einstellungen des Plugin-Daemons und die Optimierung mehrteiliger Uploads auf demselben Bucket.
