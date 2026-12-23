---
title: "OLake"
description: "Écrivez des tables de base de données sous forme de tables Apache Iceberg dans un compartiment RustFS avec OLake Go et un catalogue REST Iceberg."
---

[OLake Go](https://olake.io/docs/) est une plateforme EL (Extract-Load) open source qui écrit des tables Apache Iceberg ou des fichiers Parquet dans un stockage objet. Elle prend en charge Incremental Sync, Change Data Capture (CDC) et des synchronisations avec état, qui peuvent reprendre après une interruption.

Ce guide écrit les tables d’une base de données sous forme de tables Iceberg dans un compartiment (bucket) RustFS. Un catalogue REST Iceberg conserve les métadonnées des tables. Ce déploiement est destiné aux tests d’intégration locaux, pas à la production.

## Prérequis

- Docker avec le plug-in Compose
- Un dossier de configuration avec un fichier `source.json` pour votre base de données. Pour PostgreSQL, consultez la [source PostgreSQL d’OLake Go](https://olake.io/docs/connectors/postgres/).

## Démarrer RustFS et le catalogue REST

Dans le dossier de configuration, créez `.env` et remplacez les deux espaces réservés :

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

Créez `compose.yaml`. Il exécute RustFS, un initialiseur de compartiment ponctuel et le catalogue REST Iceberg :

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

Démarrez les services :

```bash
docker compose up -d
```

## Configurer la destination

Dans le dossier de configuration, créez `destination.json` avec les clés de `.env` :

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

`rest` et `rustfs` sont les noms des services Compose. OLake Go les atteint, car les commandes ci-dessous l’exécutent sur le réseau `rustfs-olake_default`. `s3_path_style` place le nom du compartiment dans le chemin de l’URL plutôt que dans le nom d’hôte. Par défaut, RustFS utilise l’adressage de type chemin (path-style).

Vérifiez la destination. Remplacez `[SOURCE-TYPE]` par votre source, par exemple `postgres` :

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
check \
--destination /mnt/config/destination.json
```

Une vérification réussie affiche une ligne `connectionStatus` avec `"status":"SUCCEEDED"`.

## Lancer une synchronisation

Découvrez les tables de votre source :

```bash
docker run --pull=always --network rustfs-olake_default \
-v "[PATH_OF_CONFIG_FOLDER]:/mnt/config" \
olakego/source-[SOURCE-TYPE]:latest \
discover \
--config /mnt/config/source.json
```

Lancez la première synchronisation :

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

La première synchronisation écrit `state.json` dans le dossier de configuration. Pour les synchronisations CDC ou incrémentales suivantes, ajoutez `--state /mnt/config/state.json` à la même commande.

## Vérifier les fichiers

Ouvrez la Console RustFS à l’adresse `http://localhost:9001` et connectez-vous avec les clés de `.env`. Dans `my-bucket`, chaque table a un dossier sous `warehouse/`, par exemple `warehouse/postgres_shop_public/orders/`, qui contient les dossiers `data` et `metadata`.

## Étapes suivantes

- Pour les autres options du writer, consultez la [documentation OLake sur le catalogue REST](https://olake.io/docs/writers/iceberg/catalog/rest/).
- Créez des identifiants dédiés avec la [gestion des clés d’accès](/fr/security-compliance/iam/access-token).
