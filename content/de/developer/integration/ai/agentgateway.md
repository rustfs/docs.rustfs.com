---
title: "agentgateway"
description: "Stellen Sie RustFS-Speicheroperationen über das KI-Gateway agentgateway als entfernte MCP-Tools bereit."
---

[agentgateway](https://github.com/agentgateway/agentgateway) ist ein KI-nativer Proxy für MCP-, A2A- und LLM-Datenverkehr. Sein MCP-Gateway föderiert MCP-Server und stellt sie über das Netzwerk mit Authentifizierung, Richtlinien und OpenTelemetry-Observability bereit. [RustFS bringt einen eigenen MCP-Server mit](https://github.com/rustfs/mcp), der Speicheroperationen als Tools bereitstellt — jedoch nur über stdio, also als lokalen Subprozess ohne direkten Netzwerkzugriff. Diese Anleitung verbindet beide Komponenten: agentgateway startet den RustFS-MCP-Server als stdio-Ziel und stellt ihn als entfernten MCP-Endpunkt bereit, sodass jeder MCP-Client über das Gateway auf den RustFS-Speicher zugreifen kann. Der Ablauf wurde mit agentgateway `1.7.0`, dem `rustfs/mcp`-Server und RustFS `1.0.6` verifiziert.

Sie benötigen Docker auf dem Gateway-Host und einen erreichbaren RustFS-Server.

## Architektur

```mermaid
flowchart LR
	Client["MCP client<br>IDE / agent / inspector"] -->|"MCP over HTTP"| AGW["agentgateway :3000"]
	AGW -->|"stdio subprocess"| MCP["rustfs-mcp"]
	MCP -->|"S3 API"| RustFS["RustFS :9000"]
```

Das Gateway startet `rustfs-mcp` als Kindprozess und übersetzt zwischen dessen stdio-Transport und dem MCP-Streamable-HTTP-Listener auf Port 3000. Speicheroperationen laufen über das Gateway — dessen Richtlinien, Rate Limiting und Telemetrie gelten damit auch für Tool-Aufrufe auf den Objektspeicher.

:::note[Warum ein Gateway für einen stdio-Server]

Ein stdio-MCP-Server ist nur von dem Host aus erreichbar, der ihn startet. agentgateway ergänzt die fehlende Transportschicht — entfernte Clients verbinden sich über HTTP, während die S3-Zugangsdaten auf dem Gateway-Host verbleiben.

:::

## 1. Das RustFS-MCP-Server-Image bauen

Der MCP-Server liegt in einem eigenen Repository. Bauen Sie das Image aus dem Quellcode:

```bash
git clone https://github.com/rustfs/mcp.git rustfs-mcp
docker build -t rustfs/rustfs-mcp:latest rustfs-mcp
```

Beim Bauen entsteht ein Image, das den MCP-Server über stdio ausführt und über die Standard-`AWS_*`-Umgebungsvariablen mit jedem S3-kompatiblen Endpunkt kommuniziert.

## 2. agentgateway konfigurieren

Erstellen Sie die Gateway-Konfiguration. Das Ziel startet das MCP-Image als Subprozess; der Volume-Mount bindet ein Host-Verzeichnis für das Upload-Tool ein, und der Endpunkt verweist über die Docker-Bridge-Gateway-Adresse auf RustFS:

```yaml title="config.yaml"
mcp:
  port: 3000
  targets:
  - name: rustfs
    stdio:
      cmd: docker
      args:
      - run
      - --rm
      - -i
      - -v
      - /data/agentgateway/demo:/demo
      - -e
      - AWS_ACCESS_KEY_ID=<your-access-key>
      - -e
      - AWS_SECRET_ACCESS_KEY=<your-secret-key>
      - -e
      - AWS_REGION=us-east-1
      - -e
      - AWS_ENDPOINT_URL=http://172.17.0.1:9000
      - rustfs/rustfs-mcp:latest
```

:::note[Endpunkt-Adressierung aus dem MCP-Container]

Der MCP-Server läuft in einem Container — `127.0.0.1:9000` auf dem RustFS-Host ist für ihn nicht erreichbar. Verwenden Sie die Docker-Bridge-Gateway-Adresse `172.17.0.1:9000` (oder einen gemeinsamen Netzwerk-Alias). Läuft RustFS selbst in Docker in einem eigenen Bridge-Netzwerk, isoliert Docker die Bridges voneinander — verbinden Sie beide Container mit demselben Netzwerk und verwenden Sie den Containernamen.

:::

Starten Sie das Gateway mit dem Konfigurationsinhalt:

```bash
agentgateway -c "$(cat config.yaml)"
```

Das Protokoll bestätigt die Listener: die MCP-Bindung auf Port 3000, die Admin-Weboberfläche unter `http://localhost:15000/ui` und einen Statistik-Endpunkt auf Port 15020.

![agentgateway-UI-Startseite mit einem konfigurierten MCP-Server auf Port 3000](./images/agentgateway-ui.png)

## 3. RustFS-Tools über das Gateway aufrufen

Mit dem MCP-Inspector prüfen Sie das Gateway manuell:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --method tools/list
```

```json
"tools": ["create_bucket", "delete_bucket", "get_object", "list_buckets", "list_objects", "upload_file"]
```

Erstellen Sie einen Bucket und laden Sie eine Datei über das Gateway hoch:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name create_bucket \
  --tool-arg bucket_name=agw-demo

npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name upload_file \
  --tool-arg local_file_path=/demo/hello.txt \
  --tool-arg bucket_name=agw-demo --tool-arg object_key=hello.txt
```

```text
✅ **File uploaded successfully!**
```

:::note[Der Upload-Pfad liegt auf der MCP-Server-Seite]

`upload_file` liest `local_file_path` aus dem Dateisystem des Prozesses, der den MCP-Server ausführt — also innerhalb des Containers. Der Volume-Mount `-v /data/agentgateway/demo:/demo` aus Schritt 2 bindet ein Host-Verzeichnis als `/demo` in den Container ein, sodass das Tool die Datei lesen kann.

:::

## 4. Objekte in RustFS prüfen

Das über das Gateway geschriebene Objekt landet wie jeder S3-Schreibvorgang im Bucket. Prüfen Sie es über die S3-API und ersetzen Sie alle Verbindungsplatzhalter:

```bash
aws s3api list-objects --bucket agw-demo \
  --endpoint-url http://localhost:9000
```

```json
{
    "Contents": [
        {
            "Key": "hello.txt",
            "Size": 39,
            "StorageClass": "STANDARD"
        }
    ]
}
```

Lesen Sie das Objekt über das Gateway wieder aus, um den vollständigen Durchlauf abzuschließen:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
  --method tools/call --tool-name get_object \
  --tool-arg bucket_name=agw-demo --tool-arg object_key=hello.txt --tool-arg mode=read
```

    Content: hello from rustfs-mcp via agentgateway

![RustFS Console mit dem über agentgateway hochgeladenen Objekt hello.txt](./images/rustfs-agentgateway-bucket.png)

## Ergebnisse der Überprüfung

| Prüfung | Erwartetes Ergebnis |
| --- | --- |
| MCP-Handshake über das Gateway | `serverInfo.name` meldet `rustfs-mcp-server` mit Protokoll `2025-03-26` |
| `tools/list` | Alle sechs Speicher-Tools werden föderiert: `create_bucket`, `delete_bucket`, `get_object`, `list_buckets`, `list_objects`, `upload_file` |
| `create_bucket` über das Gateway | Bucket erscheint in RustFS |
| `upload_file` über das Gateway | Objekt landet im Bucket; sichtbar in der Console und über die S3-API |
| `get_object` über das Gateway | Inhalt stimmt byteweise mit der hochgeladenen Datei überein |
| Gateway-Admin-UI | Zeigt den konfigurierten MCP-Server und Port |

## Fehlerbehebung

### `Error: invalid config: invalid type: string "config.yaml"`

Der Konfigurationsparameter erwartet den Konfigurationsinhalt, nicht einen Dateipfad. Übergeben Sie den Dateiinhalt: `agentgateway -c "$(cat config.yaml)"`.

### MCP-Tools laufen in ein Timeout oder melden Verbindungsfehler

Der MCP-Container erreicht die RustFS-Adresse nicht. `127.0.0.1:9000` im Container ist der Container selbst — verwenden Sie `172.17.0.1:9000` (Docker-Bridge-Gateway) oder einen gemeinsamen Netzwerk-Alias (siehe Schritt 2).

### `upload_file` schlägt fehl, weil die lokale Datei nicht gefunden wird

Der Pfad wird im MCP-Server-Container aufgelöst. Binden Sie das Host-Verzeichnis mit `-v` in den Container ein und geben Sie den eingebundenen Pfad an (siehe Schritt 2).

### `GET /mcp` liefert `406 Not Acceptable`

Dieses Verhalten ist erwartet: Der Streamable-HTTP-Endpunkt akzeptiert nur `POST`-Anfragen mit dem Header `Accept: application/json, text/event-stream` — verwenden Sie einen MCP-Client wie den Inspector statt eines Browsers.

## Nächste Schritte

- Die Referenz des [RustFS-MCP-Servers](/developer/mcp) enthält das vollständige Tool-Set.
- Erstellen Sie dedizierte Zugangsdaten über die [Zugriffsschlüssel-Verwaltung](/security-compliance/iam/access-token) für die Gateway-Identität.
- Folgen Sie der [agentgateway-Dokumentation](https://agentgateway.dev/docs/) für Authentifizierungsrichtlinien, Rate Limiting und OpenTelemetry auf demselben Gateway.
