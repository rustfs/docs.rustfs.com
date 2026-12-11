---
title: "RAGFlow"
description: "Betreiben Sie RAGFlow mit hochgeladenen Dokumenten und dem Workspace-Zustand in einem RustFS-Bucket."
---

In dieser Anleitung verbinden Sie [RAGFlow](https://github.com/infiniflow/ragflow) — die Open-Source-RAG-Engine — mit **RustFS** als Objektspeicher. RAGFlow legt jedes hochgeladene Dokument und jedes Parsing-Artefakt über seine MinIO-kompatible Client-Konfiguration in einem S3-kompatiblen Objektspeicher ab. Sie richten diese Konfiguration auf RustFS aus, starten den Stack, laden ein Dokument in eine Knowledge Base hoch und prüfen das Objekt im Bucket. Der Ablauf wurde mit `infiniflow/ragflow:v1.0.0-rc3` und der Infinity-Document-Engine verifiziert.

Sie benötigen Docker Compose. Dieses Setup ist für lokale Integrationstests gedacht, nicht für den Produktivbetrieb.

## Architektur

```mermaid
flowchart LR
	Upload["Knowledge base upload"] --> API["RAGFlow API :9380"]
	API -->|"documents"| RustFS["RustFS :9000"]
	API --> Doc["Infinity / Elasticsearch"]
```

Jeder Tenant erhält einen Bucket mit seiner Tenant-ID als Namen, und jede hochgeladene Datei wird zu einem Objekt in diesem Bucket. Das Parsing schreibt weitere Artefakte neben das Quelldokument.

## 1. Den Stack auf RustFS konfigurieren

Klonen Sie RAGFlow und bearbeiten Sie `docker/.env`. Wählen Sie die Infinity-Document-Engine und konfigurieren Sie den Speicher-Client für RustFS:

```ini title="docker/.env"
DOC_ENGINE=infinity
MINIO_HOST=<your-rustfs-endpoint>
MINIO_USER=<your-access-key>
MINIO_PASSWORD=<your-secret-key>
```

Der Abschnitt `minio:` in `docker/service_conf.yaml.template` wird aus diesen Variablen gerendert — dieselben Felder steuern jeden S3-kompatiblen Endpunkt. RAGFlow erzeugt automatisch einen Bucket pro Tenant; ein vorheriges Anlegen ist nicht erforderlich.

:::note[RustFS-Container mit Netzwerkalias versehen]

Der Compose-Stack läuft in seinem eigenen Bridge-Netzwerk, und Docker isoliert Bridges voneinander — die Adresse `172.17.0.x` des RustFS-Containers ist aus dem Stack nicht erreichbar. Verbinden Sie RustFS über einen Alias mit dem Compose-Netzwerk und verwenden Sie den Alias als `MINIO_HOST`:

```bash
docker network connect --alias rustfs ragflow_ragflow <rustfs-container>
```

Ersetzen Sie bei Bedarf auch das mitgelieferte MinIO-Image (von quay.io), falls Ihre Registry es blockiert — der Stack greift nicht darauf zu, wenn `MINIO_HOST` auf einen anderen Endpunkt verweist.

:::

## 2. Den Stack starten

```bash
cd ragflow/docker
docker compose -p ragflow up -d
```

Warten Sie auf die API und prüfen Sie die vom Server geladene Speicherkonfiguration:

```bash
docker logs ragflow-cpu 2>&1 | grep "minio:"
```

```text
minio: {'user': '...', 'password': '...', 'host': 'rustfs:9000', 'bucket': '', 'prefix_path': ''}
```

Ein leerer Wert für `bucket` ist erwartet: RAGFlow legt beim ersten Upload automatisch einen Bucket pro Tenant an.

## 3. Ein Dokument in eine Knowledge Base hochladen

Erstellen Sie Benutzer und API-Key (in der Web-UI unter `https://localhost:443` oder über die User-API) und nutzen Sie die HTTP-API:

```bash
curl -s -X POST http://localhost:9380/api/v1/datasets \
  -H "Authorization: Bearer <your-api-key>" -H "Content-Type: application/json" \
  -d '{"name":"rustfs-kb"}'

curl -s -X POST "http://localhost:9380/api/v1/datasets/<dataset-id>/documents" \
  -H "Authorization: Bearer <your-api-key>" \
  -F "file=@rustfs-overview.txt"
```

```json
{"code":0,"data":[{"chunk_method":"naive","location":"rustfs-overview.txt","name":"rustfs-overview.txt","run":"UNSTART"}]}
```

Prüfen Sie, ob das Objekt in RustFS gespeichert wurde — der Tenant-Bucket trägt die Tenant-ID:

```bash
aws s3 ls s3://<tenant-id>/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 16:02:41        204 rg-doc.txt
```

Lesen Sie das Objekt zurück und vergleichen Sie es mit der hochgeladenen Datei:

```bash
aws s3 cp s3://<tenant-id>/rg-doc.txt - \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

![Hochgeladene RAGFlow-Dokumente in der RustFS Console](./images/rustfs-ragflow-docs.png)

## 4. Parsen und abrufen

Das Dokument-Parsing (`PUT /api/v1/datasets/{id}/documents/{doc_id}` mit `{"run":"parse"}`) liest das gespeicherte Objekt aus RustFS und legt Chunk-Artefakte daneben ab. Das Parsing benötigt zusätzlich ein in RAGFlow konfiguriertes Embedding-Modell — dieser Schritt hängt von Ihrer Modellkonfiguration ab, nicht vom Objektspeicher.

## 5. Anhalten oder zurücksetzen

So halten Sie den Stack an und behalten die Objekte im Bucket:

```bash
docker compose -p ragflow stop
```

Tenant-Daten löschen:

```bash
aws s3 rm s3://<tenant-id> --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## Fehlerbehebung

### Upload erfolgreich, aber nichts in RustFS

Der Server greift noch auf das mitgelieferte MinIO zu. Prüfen Sie die `minio:`-Zeile im Startlog — zeigt der Host nicht auf Ihren RustFS-Alias, hat die `.env`-Änderung den Container nicht erreicht; erstellen Sie ihn neu mit `docker compose -p ragflow up -d --force-recreate ragflow-cpu`.

### `tcp connect error: Connection timed out` beim Start

Die RustFS-Containeradresse ist aus dem Compose-Netzwerk nicht routbar. Verbinden Sie RustFS wie in Schritt 1 über einen Alias mit dem Compose-Netzwerk und verwenden Sie den Alias in `MINIO_HOST`.

### `Authentication error: API key is invalid!` auf `/api/v1`

Die `/api/v1`-SDK-Routen erwarten einen RAGFlow-API-Key (in der Web-UI erstellt), nicht den Login-Access-Token. `/v1/*`-Routen nutzen die Login-Session.

### Passwortfehler bei Registrierung oder Login

RAGFlow erwartet, dass das Passwort vor dem API-Aufruf mit dem mitgelieferten öffentlichen RSA-Schlüssel verschlüsselt wird — die Web-UI erledigt das automatisch. Nutzen Sie die Web-UI zur Kontoerstellung, sofern Sie die clientseitige Verschlüsselung nicht nachbauen.

## Nächste Schritte

- Lesen Sie vor umfangreichen Datenimporten die [S3-Kompatibilitätshinweise](/administration/protocols/s3).
- Erstellen Sie dedizierte Produktions-Zugangsdaten über die [Zugriffsschlüssel-Verwaltung](/security-compliance/iam/access-token).
- Folgen Sie der [RAGFlow-Dokumentation](https://ragflow.io/docs/dev/) für Chunk-Templates, Embedding-Modelle und Agent-Workflows auf demselben Bucket.
