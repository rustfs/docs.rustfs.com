---
title: "OLake"
description: "Replizieren Sie PostgreSQL-Tabellen mit Change Data Capture über OLake in Apache-Iceberg-Tabellen, die in RustFS gespeichert sind."
---

In dieser Anleitung verbinden Sie [OLake](https://olake.io/docs/), eine Open-Source-EL-Plattform (Extract-Load), die Apache-Iceberg-Tabellen oder Parquet-Dateien in Objektspeicher schreibt, mit **RustFS**. Sie replizieren eine PostgreSQL-Tabelle mit einem anfänglichen vollständigen Ladevorgang in eine Iceberg-Tabelle und erfassen anschließend Einfüge-, Aktualisierungs- und Löschvorgänge per Change Data Capture (CDC). Ein Iceberg-REST-Katalog verwaltet die Tabellenmetadaten, und RustFS speichert die Metadaten- und Datendateien. Der Ablauf wurde mit OLake `v1.3.1` (`olakego/source-postgres`), `apache/iceberg-rest-fixture:1.10.1` und PostgreSQL 17 mit `rustfs/rustfs:1.1.0` verifiziert.

Sie benötigen Docker mit dem Compose-Plug-in. Diese Bereitstellung ist für lokale Integrationstests gedacht, nicht für die Produktion.

## Architektur

```mermaid
flowchart LR
	Postgres["PostgreSQL"] -->|"full load and CDC"| OLake["OLake"]
	OLake -->|"REST catalog API"| Catalog["Iceberg REST catalog"]
	OLake -->|"S3 API"| RustFS["RustFS :9000"]
	Catalog -->|"S3FileIO"| RustFS
```


OLake liest die Tabelle und streamt danach Änderungen aus einem logischen Replikationsslot von PostgreSQL. OLake registriert die Iceberg-Tabelle im REST-Katalog und schreibt die Parquet-Datendateien und die Iceberg-Metadaten nach `s3://my-bucket/warehouse` in RustFS.

## 1. Die Projektdateien erstellen

Erstellen Sie ein Arbeitsverzeichnis:

```bash
mkdir rustfs-olake
cd rustfs-olake
```


Erstellen Sie eine Umgebungsdatei und ersetzen Sie die Platzhalter:

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
POSTGRES_PASSWORD=<your-postgres-password>
```


Committen Sie `.env` nicht in die Versionsverwaltung.

Erstellen Sie die Compose-Datei. Sie startet RustFS, einen einmaligen Bucket-Initialisierer, den Iceberg-REST-Katalog und eine PostgreSQL-Quelle mit aktivierter logischer Replikation:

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

  postgres:
    image: postgres:17
    command: ["postgres", "-c", "wal_level=logical", "-c", "wal_sender_timeout=0"]
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: shop
    volumes:
      - postgres-data:/var/lib/postgresql/data

volumes:
  rustfs-data:
  postgres-data:
```


Starten Sie die Dienste und prüfen Sie, dass der Dienst `create-bucket` mit dem Code `0` beendet wird:

```bash
docker compose up -d
docker compose ps -a
```


Durch den Compose-Projektnamen liegen alle Dienste im Netzwerk `rustfs-olake_default`. OLake tritt diesem Netzwerk in den folgenden Schritten bei und erreicht RustFS daher unter `http://rustfs:9000` und den Katalog unter `http://rest:8181`.

## 2. Die PostgreSQL-Quelle vorbereiten

Erstellen Sie einen Replikationsbenutzer für OLake, eine Beispieltabelle mit 100 Zeilen, eine Publication und einen logischen Replikationsslot:

```sql title="setup.sql"
CREATE USER olake_user WITH REPLICATION PASSWORD '<olake-user-password>';
GRANT USAGE ON SCHEMA public TO olake_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO olake_user;

CREATE TABLE public.orders (
  order_id   INT PRIMARY KEY,
  customer   TEXT NOT NULL,
  amount     NUMERIC(10,2) NOT NULL,
  status     TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.orders (order_id, customer, amount, status)
SELECT g, 'customer_' || g, round((g * 7.25)::numeric, 2), 'new'
FROM generate_series(1, 100) AS g;

CREATE PUBLICATION olake_pub FOR TABLE public.orders;
SELECT pg_create_logical_replication_slot('olake_slot', 'pgoutput');
```


Führen Sie das Skript aus:

```bash
docker compose exec -T postgres psql -U postgres -d shop -v ON_ERROR_STOP=1 < setup.sql
```


Der Replikationsslot behält WAL zurück, bis OLake es liest. Löschen Sie den Slot, wenn Sie die Pipeline entfernen, wie in Schritt 8 gezeigt.

## 3. OLake konfigurieren

Erstellen Sie die Quellkonfiguration. Verwenden Sie das Passwort von `olake_user` aus `setup.sql`:

```json title="source.json"
{
  "host": "postgres",
  "port": 5432,
  "database": "shop",
  "username": "olake_user",
  "password": "<olake-user-password>",
  "schemas": ["public"],
  "ssl": { "mode": "disable" },
  "update_method": {
    "type": "CDC",
    "replication_slot": "olake_slot",
    "publication": "olake_pub",
    "initial_wait_time": 120
  },
  "max_threads": 3
}
```


Erstellen Sie die Zielkonfiguration mit den RustFS-Zugangsdaten aus `.env`:

```json title="destination.json"
{
  "type": "ICEBERG",
  "writer": {
    "catalog_type": "rest",
    "rest_catalog_url": "http://rest:8181",
    "iceberg_s3_path": "s3://my-bucket/warehouse",
    "iceberg_db": "olake",
    "s3_endpoint": "http://rustfs:9000",
    "s3_path_style": true,
    "s3_use_ssl": false,
    "aws_region": "us-east-1",
    "aws_access_key": "<your-access-key>",
    "aws_secret_key": "<your-secret-key>"
  }
}
```


`s3_endpoint` leitet die Schreibvorgänge von OLake an RustFS, und `s3_path_style` aktiviert die pfadbasierte Adressierung, die RustFS standardmäßig verwendet. Die weiteren Writer-Optionen finden Sie in der [OLake-Referenz zum REST-Katalog](https://olake.io/docs/writers/iceberg/catalog/rest/).

## 4. Verbindungen prüfen und die Tabelle ermitteln

Prüfen Sie die Quelle. Der Befehl bestätigt die Verbindung und die CDC-Voraussetzungen, darunter `wal_level`, das Replikationsrecht, den Slot und die Publication:

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 check --config /mnt/config/source.json
```


Prüfen Sie das Ziel:

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 check --destination /mnt/config/destination.json
```


Jede Prüfung endet mit einer Zeile, die Folgendes enthält:

```text
"status":"SUCCEEDED"
```


Die Zielprüfung bestätigt nur die Verbindung zum Katalog. Schreibfehler in RustFS treten erst während einer Synchronisierung auf.

Ermitteln Sie die Tabellen im Schema `public`:

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 discover --config /mnt/config/source.json
```


Die Ermittlung schreibt `available_streams.json` und `selected_streams.json` in das Arbeitsverzeichnis. Der Stream `orders` ist mit dem Synchronisierungsmodus `cdc` ausgewählt, der zuerst einen vollständigen Ladevorgang ausführt und danach Änderungen aus dem Replikationsslot liest.

## 5. Die erste Synchronisierung ausführen

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 sync \
  --config /mnt/config/source.json \
  --available-streams /mnt/config/available_streams.json \
  --selected-streams /mnt/config/selected_streams.json \
  --destination /mnt/config/destination.json
```


Die Ausgabe enthält:

```text
Total records read: 100
```


OLake erstellt den Iceberg-Namespace `postgres_shop_public` und die Tabelle `orders` und schreibt die Replikationsposition in `state.json`.

## 6. Änderungen erfassen

Fügen Sie drei Zeilen ein, aktualisieren Sie zwei Zeilen und löschen Sie eine Zeile:

```sql title="changes.sql"
INSERT INTO public.orders (order_id, customer, amount, status)
VALUES (101, 'customer_101', 12.50, 'new'),
       (102, 'customer_102', 40.00, 'new'),
       (103, 'customer_103', 99.99, 'new');
UPDATE public.orders SET status = 'shipped', updated_at = now() WHERE order_id IN (1, 2);
DELETE FROM public.orders WHERE order_id = 3;
```


```bash
docker compose exec -T postgres psql -U postgres -d shop -v ON_ERROR_STOP=1 < changes.sql
```


Führen Sie die Synchronisierung mit dem gespeicherten Zustand erneut aus:

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 sync \
  --config /mnt/config/source.json \
  --available-streams /mnt/config/available_streams.json \
  --selected-streams /mnt/config/selected_streams.json \
  --destination /mnt/config/destination.json \
  --state /mnt/config/state.json
```


Die Ausgabe enthält die sechs Änderungen:

```text
Total records read: 6
```


OLake wendet Einfügungen und Aktualisierungen anhand des Primärschlüssels an. Eine gelöschte Zeile bleibt mit `_op_type` gleich `d` in der Tabelle, und eingefügte und aktualisierte Zeilen haben `_op_type` gleich `c` beziehungsweise `u`.

## 7. Objekte in RustFS prüfen

Listen Sie die Tabellendateien mit dem Container des Bucket-Initialisierers auf:

```bash
docker compose run --rm --entrypoint /bin/sh create-bucket -c \
  '/usr/bin/rc alias set rustfs http://rustfs:9000 "$RUSTFS_ACCESS_KEY" "$RUSTFS_SECRET_KEY" >/dev/null && /usr/bin/rc find rustfs/my-bucket/warehouse/postgres_shop_public'
```


Die Ausgabe enthält Parquet-Datendateien unter `warehouse/postgres_shop_public/orders/data/` und Iceberg-Metadatendateien unter `warehouse/postgres_shop_public/orders/metadata/`. Sie können `my-bucket` auch in der RustFS Console unter `http://localhost:9001` ansehen.

Um die Zeilen mit der Quelle zu vergleichen, fragen Sie die Tabelle vom Host aus mit [DuckDB](https://duckdb.org/docs/stable/core_extensions/iceberg/overview) und dessen Erweiterungen `iceberg` und `httpfs` ab. Speichern Sie das folgende Skript und ersetzen Sie die Platzhalter für die Zugangsdaten:

```sql title="verify.sql"
INSTALL iceberg;
LOAD iceberg;
INSTALL httpfs;
LOAD httpfs;

CREATE SECRET rustfs (
  TYPE s3,
  KEY_ID '<your-access-key>',
  SECRET '<your-secret-key>',
  ENDPOINT 'localhost:9000',
  URL_STYLE 'path',
  USE_SSL false,
  REGION 'us-east-1'
);

ATTACH 'my-bucket' AS lake (TYPE iceberg, ENDPOINT 'http://localhost:8181', AUTHORIZATION_TYPE 'none');

SELECT count(*) AS live_rows, sum(amount) AS total_amount
FROM lake.postgres_shop_public.orders
WHERE _op_type <> 'd';
```


```bash
duckdb -c ".read verify.sql"
```


Die Abfrage schließt die gelöschte Zeile aus und liefert dieselben Werte wie `SELECT count(*), sum(amount) FROM public.orders;` in PostgreSQL:

```text
┌───────────┬───────────────┐
│ live_rows │ total_amount  │
│   int64   │ decimal(38,2) │
├───────────┼───────────────┤
│       102 │      36743.24 │
└───────────┴───────────────┘
```


## 8. Stoppen oder zurücksetzen

Wenn Sie die PostgreSQL-Datenbank behalten, sie aber nicht mehr replizieren, löschen Sie zuerst den Replikationsslot, damit er kein WAL mehr zurückhält:

```bash
docker compose exec postgres psql -U postgres -d shop -c "SELECT pg_drop_replication_slot('olake_slot');"
```


Stoppen Sie die Container, ohne sie zu entfernen:

```bash
docker compose stop
```


Die REST-Katalog-Fixture speichert ihren Katalog im Container. `docker compose down` entfernt den Container und damit auch den Katalog, während die Tabellendateien in RustFS erhalten bleiben. Um die Container, die RustFS-Daten und die Quelldatenbank zu löschen, geben Sie ausdrücklich `--volumes` an:

```bash
docker compose down --volumes
```


## Fehlerbehebung

### Die Synchronisierung schlägt mit `Connect to localhost:9000` und `Connection refused` fehl

Im OLake-Container verweist `localhost` auf diesen Container selbst. Setzen Sie `s3_endpoint` auf `http://rustfs:9000` und führen Sie OLake mit `--network rustfs-olake_default` aus.

### Die Quellprüfung meldet `required CDC prerequisites not met`

Die Meldung nennt die nicht erfüllte Voraussetzung, und die Liste `prerequisites` in der Ausgabe kennzeichnet sie mit `"passed":false`. Prüfen Sie, dass PostgreSQL mit `wal_level=logical` läuft, dass `olake_user` das Attribut `REPLICATION` besitzt und dass `olake_slot` und `olake_pub` in der Datenbank `shop` vorhanden sind.

## Nächste Schritte

- Lesen Sie die [S3-Kompatibilitätshinweise](/de/administration/protocols/s3), bevor Sie weitere OLake-Funktionen einsetzen.
- Erstellen Sie dedizierte Produktions-Zugangsdaten über die [Zugriffsschlüssel-Verwaltung](/de/security-compliance/iam/access-token).
- In der [Dokumentation zum PostgreSQL-Connector von OLake](https://olake.io/docs/connectors/postgres/) finden Sie inkrementelle Synchronisierung, weitere Synchronisierungsmodi und verwaltete PostgreSQL-Dienste.
