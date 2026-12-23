---
title: "OLake"
description: "Schreiben Sie Datenbanktabellen mit OLake Go und einem Iceberg-REST-Katalog als Apache-Iceberg-Tabellen in einen RustFS-Bucket."
---

[OLake Go](https://olake.io/docs/) ist eine Open-Source-EL-Plattform (Extract-Load), die Apache-Iceberg-Tabellen oder Parquet-Dateien in Objektspeicher schreibt. Sie unterstützt Incremental Sync, Change Data Capture (CDC) sowie zustandsbehaftete, fortsetzbare Synchronisierungen.

Diese Anleitung schreibt Tabellen aus einer Datenbank als Iceberg-Tabellen in einen RustFS-Bucket. Ein Iceberg-REST-Katalog verwaltet die Tabellenmetadaten. Diese Bereitstellung ist für lokale Integrationstests gedacht, nicht für die Produktion.

## Voraussetzungen

- Docker mit dem Compose-Plug-in
- Ein Konfigurationsordner mit einer `source.json` für Ihre Datenbank. Für PostgreSQL siehe die [OLake Go PostgreSQL-Quelle](https://olake.io/docs/connectors/postgres/).

## RustFS und den REST-Katalog starten

Erstellen Sie im Konfigurationsordner die Datei `.env` und ersetzen Sie beide Platzhalter:

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

Erstellen Sie `compose.yaml`. Die Datei startet RustFS, einen einmaligen Bucket-Initialisierer und den Iceberg-REST-Katalog:

```yaml title="compose.yaml"
name: rustfs-olake

services:
  rustfs:
    image: rustfs/rustfs:1.1.0
    environment:
      RUSTFS_ACCESS_KEY: ${RUSTFS_ACCESS_KEY}
      RUSTFS_SECRET_KEY: ${RUSTFS_SECRET_KEY}
      RUSTFS_VOLUMES: /data
      RUSTFS_ADDRESS: ":9000"
      RUSTFS_CONSOLE_ADDRESS: ":9001"
      RUSTFS_CONSOLE_ENABLE: "true"
    volumes:
      - rustfs-data:/data
    ports:
      - "9000:9000"
      - "9001:9001"

  create-bucket:
    image: rustfs/rc:v0.1.40
    depends_on:
      - rustfs
    environment:
      RUSTFS_ACCESS_KEY: ${RUSTFS_ACCESS_KEY}
      RUSTFS_SECRET_KEY: ${RUSTFS_SECRET_KEY}
    entrypoint:
      - /bin/sh
      - -c
      - |
        until /usr/bin/rc alias set rustfs http://rustfs:9000 "$${RUSTFS_ACCESS_KEY}" "$${RUSTFS_SECRET_KEY}"; do
          echo "Waiting for RustFS..."
          sleep 2
        done
        /usr/bin/rc ls rustfs/my-bucket >/dev/null 2>&1 || /usr/bin/rc mb rustfs/my-bucket

  rest:
    image: apache/iceberg-rest-fixture:1.10.1
    depends_on:
      create-bucket:
        condition: service_completed_successfully
    environment:
      AWS_ACCESS_KEY_ID: ${RUSTFS_ACCESS_KEY}
      AWS_SECRET_ACCESS_KEY: ${RUSTFS_SECRET_KEY}
      AWS_REGION: us-east-1
      CATALOG_WAREHOUSE: s3://my-bucket/warehouse
      CATALOG_IO__IMPL: org.apache.iceberg.aws.s3.S3FileIO
      CATALOG_S3_ENDPOINT: http://rustfs:9000
      CATALOG_S3_PATH__STYLE__ACCESS: "true"
    ports:
      - "8181:8181"

volumes:
  rustfs-data:
```

Starten Sie die Dienste:

```bash
docker compose up -d
```

## Das Ziel konfigurieren

Erstellen Sie im Konfigurationsordner die Datei `destination.json` mit den Schlüsseln aus `.env`:

```json title="destination.json"
{
  "type": "ICEBERG",
  "writer": {
    "catalog_type": "rest",
    "catalog_name": "olake_iceberg",
    "rest_catalog_url": "http://rest:8181",
    "iceberg_s3_path": "s3://my-bucket/warehouse",
    "s3_endpoint": "http://rustfs:9000",
    "s3_path_style": true,
    "aws_region": "us-east-1",
    "aws_access_key": "<your-access-key>",
    "aws_secret_key": "<your-secret-key>",
    "arrow_writes": false
  }
}
```

`rest` und `rustfs` sind die Namen der Compose-Dienste. OLake Go erreicht sie, weil die folgenden Befehle es im Netzwerk `rustfs-olake_default` ausführen. `s3_path_style` setzt den Bucket-Namen in den URL-Pfad statt in den Hostnamen. RustFS verwendet standardmäßig Path-Style-Adressierung.

Prüfen Sie das Ziel. Ersetzen Sie `[SOURCE-TYPE]` durch Ihre Quelle, zum Beispiel `postgres`:

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
check \
--destination /mnt/config/destination.json
```

Eine erfolgreiche Prüfung gibt eine `connectionStatus`-Zeile mit `"status":"SUCCEEDED"` aus.

## Eine Synchronisierung ausführen

Ermitteln Sie die Tabellen in Ihrer Quelle:

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
discover \
--config /mnt/config/source.json
```

Starten Sie die erste Synchronisierung:

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
sync \
--config /mnt/config/source.json \
--selected-streams /mnt/config/selected_streams.json \
--available-streams /mnt/config/available_streams.json \
--destination /mnt/config/destination.json
```

Die erste Synchronisierung schreibt `state.json` in den Konfigurationsordner. Für spätere CDC- oder inkrementelle Synchronisierungen fügen Sie demselben Befehl `--state /mnt/config/state.json` hinzu.

## Die Dateien prüfen

Öffnen Sie die RustFS-Console unter `http://localhost:9001` und melden Sie sich mit den Schlüsseln aus `.env` an. In `my-bucket` hat jede Tabelle einen Ordner unter `warehouse/`, zum Beispiel `warehouse/postgres_shop_public/orders/`, mit den Ordnern `data` und `metadata`.

## Nächste Schritte

- Weitere Writer-Optionen finden Sie in der [OLake-Dokumentation zum REST-Katalog](https://olake.io/docs/writers/iceberg/catalog/rest/).
- Erstellen Sie dedizierte Zugangsdaten über die [Zugriffsschlüssel-Verwaltung](/de/security-compliance/iam/access-token).
