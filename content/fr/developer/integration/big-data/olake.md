---
title: "OLake"
description: "Répliquez des tables PostgreSQL avec la capture des données modifiées dans des tables Apache Iceberg stockées dans RustFS à l’aide d’OLake."
---

Ce guide connecte [OLake](https://olake.io/docs/), une plateforme EL (Extract-Load) open source qui écrit des tables Apache Iceberg ou des fichiers Parquet dans un stockage objet, à **RustFS**. Vous allez répliquer une table PostgreSQL dans une table Iceberg avec un chargement complet initial, puis capturer les insertions, les mises à jour et les suppressions avec la capture des données modifiées (CDC). Un catalogue REST Iceberg conserve les métadonnées de la table, et RustFS stocke les fichiers de métadonnées et de données. Le flux a été vérifié avec OLake `v1.3.1` (`olakego/source-postgres`), `apache/iceberg-rest-fixture:1.10.1` et PostgreSQL 17 avec `rustfs/rustfs:1.1.0`.

Vous avez besoin de Docker avec le plug-in Compose. Ce déploiement est destiné aux tests d’intégration locaux, pas à la production.

## Schéma d’architecture

```mermaid
flowchart LR
	Postgres["PostgreSQL"] -->|"full load and CDC"| OLake["OLake"]
	OLake -->|"REST catalog API"| Catalog["Iceberg REST catalog"]
	OLake -->|"S3 API"| RustFS["RustFS :9000"]
	Catalog -->|"S3FileIO"| RustFS
```


OLake lit la table, puis diffuse les modifications depuis un slot de réplication logique PostgreSQL. OLake enregistre la table Iceberg dans le catalogue REST et écrit les fichiers de données Parquet et les métadonnées Iceberg dans `s3://my-bucket/warehouse` sur RustFS.

## 1. Créer les fichiers du projet

Créez un répertoire de travail :

```bash
mkdir rustfs-olake
cd rustfs-olake
```


Créez un fichier d’environnement et remplacez les espaces réservés :

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
POSTGRES_PASSWORD=<your-postgres-password>
```


Ne validez pas `.env` dans le contrôle de version.

Créez le fichier Compose. Il exécute RustFS, un initialisateur de compartiment ponctuel, le catalogue REST Iceberg et une source PostgreSQL avec la réplication logique activée :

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


Démarrez les services et vérifiez que le service `create-bucket` se termine avec le code `0` :

```bash
docker compose up -d
docker compose ps -a
```


Le nom du projet Compose place tous les services sur le réseau `rustfs-olake_default`. OLake rejoint ce réseau dans les étapes suivantes : il atteint donc RustFS à l’adresse `http://rustfs:9000` et le catalogue à l’adresse `http://rest:8181`.

## 2. Préparer la source PostgreSQL

Créez un utilisateur de réplication pour OLake, une table d’exemple de 100 lignes, une publication et un slot de réplication logique :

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


Exécutez le script :

```bash
docker compose exec -T postgres psql -U postgres -d shop -v ON_ERROR_STOP=1 < setup.sql
```


Le slot de réplication conserve les WAL jusqu’à ce qu’OLake les lise. Supprimez le slot lorsque vous retirez le pipeline, comme indiqué à l’étape 8.

## 3. Configurer OLake

Créez la configuration de la source. Utilisez le mot de passe de `olake_user` défini dans `setup.sql` :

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


Créez la configuration de la destination avec les identifiants RustFS de `.env` :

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


`s3_endpoint` dirige les écritures d’OLake vers RustFS, et `s3_path_style` active l’adressage de type chemin que RustFS utilise par défaut. Consultez la [référence du catalogue REST d’OLake](https://olake.io/docs/writers/iceberg/catalog/rest/) pour les autres options du writer.

## 4. Vérifier les connexions et découvrir la table

Vérifiez la source. La commande confirme la connexion et les prérequis CDC, notamment `wal_level`, le privilège de réplication, le slot et la publication :

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 check --config /mnt/config/source.json
```


Vérifiez la destination :

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 check --destination /mnt/config/destination.json
```


Chaque vérification se termine par une ligne qui contient :

```text
"status":"SUCCEEDED"
```


La vérification de la destination confirme uniquement la connexion au catalogue. Les erreurs d’écriture dans RustFS n’apparaissent que pendant une synchronisation.

Découvrez les tables du schéma `public` :

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 discover --config /mnt/config/source.json
```


La découverte écrit `available_streams.json` et `selected_streams.json` dans le répertoire de travail. Le flux `orders` est sélectionné avec le mode de synchronisation `cdc`, qui exécute d’abord un chargement complet, puis lit les modifications depuis le slot de réplication.

## 5. Lancer la synchronisation initiale

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 sync \
  --config /mnt/config/source.json \
  --available-streams /mnt/config/available_streams.json \
  --selected-streams /mnt/config/selected_streams.json \
  --destination /mnt/config/destination.json
```


La sortie contient :

```text
Total records read: 100
```


OLake crée l’espace de noms Iceberg `postgres_shop_public` et la table `orders`, et écrit la position de réplication dans `state.json`.

## 6. Capturer les modifications

Insérez trois lignes, mettez à jour deux lignes et supprimez une ligne :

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


Relancez la synchronisation avec l’état enregistré :

```bash
docker run --rm --network rustfs-olake_default -v "$PWD:/mnt/config" \
  olakego/source-postgres:v1.3.1 sync \
  --config /mnt/config/source.json \
  --available-streams /mnt/config/available_streams.json \
  --selected-streams /mnt/config/selected_streams.json \
  --destination /mnt/config/destination.json \
  --state /mnt/config/state.json
```


La sortie contient les six modifications :

```text
Total records read: 6
```


OLake applique les insertions et les mises à jour selon la clé primaire. Une ligne supprimée reste dans la table avec `_op_type` égal à `d`, et les lignes insérées et mises à jour ont `_op_type` égal à `c` et `u`.

## 7. Vérifier les objets dans RustFS

Listez les fichiers de la table avec le conteneur de l’initialisateur de compartiment :

```bash
docker compose run --rm --entrypoint /bin/sh create-bucket -c \
  '/usr/bin/rc alias set rustfs http://rustfs:9000 "$RUSTFS_ACCESS_KEY" "$RUSTFS_SECRET_KEY" >/dev/null && /usr/bin/rc find rustfs/my-bucket/warehouse/postgres_shop_public'
```


La sortie contient des fichiers de données Parquet sous `warehouse/postgres_shop_public/orders/data/` et des fichiers de métadonnées Iceberg sous `warehouse/postgres_shop_public/orders/metadata/`. Vous pouvez aussi inspecter `my-bucket` dans la console RustFS à l’adresse `http://localhost:9001`.

Pour comparer les lignes avec la source, interrogez la table depuis l’hôte avec [DuckDB](https://duckdb.org/docs/stable/core_extensions/iceberg/overview) et ses extensions `iceberg` et `httpfs`. Enregistrez le script suivant et remplacez les espaces réservés des identifiants :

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


La requête exclut la ligne supprimée et renvoie les mêmes valeurs que `SELECT count(*), sum(amount) FROM public.orders;` dans PostgreSQL :

```text
┌───────────┬───────────────┐
│ live_rows │ total_amount  │
│   int64   │ decimal(38,2) │
├───────────┼───────────────┤
│       102 │      36743.24 │
└───────────┴───────────────┘
```


## 8. Arrêter ou réinitialiser

Si vous conservez la base PostgreSQL mais cessez de la répliquer, supprimez d’abord le slot de réplication afin qu’il ne conserve plus de WAL :

```bash
docker compose exec postgres psql -U postgres -d shop -c "SELECT pg_drop_replication_slot('olake_slot');"
```


Arrêtez les conteneurs sans les supprimer :

```bash
docker compose stop
```


La fixture du catalogue REST conserve son catalogue dans le conteneur. `docker compose down` supprime le conteneur, et le catalogue avec lui, tandis que les fichiers de la table restent dans RustFS. Pour supprimer les conteneurs, les données RustFS et la base source, ajoutez explicitement `--volumes` :

```bash
docker compose down --volumes
```


## Dépannage

### La synchronisation échoue avec `Connect to localhost:9000` et `Connection refused`

Dans le conteneur OLake, `localhost` désigne ce conteneur lui-même. Définissez `s3_endpoint` sur `http://rustfs:9000` et exécutez OLake avec `--network rustfs-olake_default`.

### La vérification de la source signale `required CDC prerequisites not met`

Le message nomme le prérequis non satisfait, et la liste `prerequisites` de la sortie le marque avec `"passed":false`. Vérifiez que PostgreSQL s’exécute avec `wal_level=logical`, que `olake_user` possède l’attribut `REPLICATION` et que `olake_slot` et `olake_pub` existent dans la base `shop`.

## Étapes suivantes

- Consultez les [notes de compatibilité S3](/fr/administration/protocols/s3) avant d’adopter d’autres fonctionnalités d’OLake.
- Créez des identifiants de production dédiés avec la [gestion des clés d’accès](/fr/security-compliance/iam/access-token).
- Consultez la [documentation du connecteur PostgreSQL d’OLake](https://olake.io/docs/connectors/postgres/) pour la synchronisation incrémentale, les autres modes de synchronisation et les services PostgreSQL gérés.
