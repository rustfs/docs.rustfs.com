---
title: "Dify"
description: "Stockez les fichiers chargés par Dify, les documents de bases de connaissances et l’état système dans un compartiment RustFS."
---

Ce guide connecte [Dify](https://github.com/langgenius/dify) — la plateforme open source d’applications LLM — à **RustFS** via son backend de stockage OpenDAL. Vous allez basculer le stockage de fichiers du disque local vers un compartiment (bucket) RustFS, démarrer la pile, charger (upload) un document dans une base de connaissances et confirmer la présence de l’objet dans le compartiment. Le flux a été vérifié avec Dify `1.18.0` sous Docker Compose.

Vous avez besoin de Docker Compose. Ce déploiement est destiné aux tests d’intégration locaux, pas à la production.

## Schéma d’architecture

```mermaid
flowchart LR
	Console["Console / API"] -->|"files/upload"| RustFS["RustFS :9000"]
	RustFS -->|"upload_files, secrets"| API["api / worker"]
```

Dify enregistre les documents chargés, les fichiers des bases de connaissances et son secret d’amorçage (`.dify_secret_key`, clés d’espace de travail) via le backend de stockage configuré. Lorsque ce backend est un compartiment, aucune de ces données ne réside sur les disques des conteneurs.

## 1. Configurer le stockage pour RustFS

Dans `docker/.env` (copié depuis `.env.example`), basculez OpenDAL sur le schéma S3 :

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

Créez le compartiment avant de démarrer la pile :

```bash
aws s3 mb s3://dify --endpoint-url http://<your-rustfs-endpoint>:9000
```

:::note[Rattacher RustFS au réseau Compose]

La pile Compose s’exécute dans son propre réseau bridge, et Docker isole les réseaux bridge entre eux — un point de terminaison comme `http://172.17.0.2:9000` expire depuis le conteneur `api`. Rattachez le conteneur RustFS au réseau Compose avec un alias et utilisez cet alias comme hôte du point de terminaison :

```bash
docker network connect --alias rustfs <compose-network> <rustfs-container>
```

Recréez la pile après avoir modifié `.env` — `docker compose restart` conserve les anciennes variables d’environnement.

:::

## 2. Démarrer la pile et l’initialiser

```bash
cd dify/docker
docker compose up -d
```

Attendez que le contrôle d’intégrité du service `api` réussisse, puis créez le compte administrateur dans l’interface web (`http://localhost:80`). Dify écrit immédiatement son état d’amorçage dans le compartiment :

```bash
aws s3 ls s3://dify/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 14:31:00         65 .dify_secret_key
2026-11-01 14:33:06       1674 privkeys/<tenant-id>/private.pem
```

La clé secrète et les clés de l’espace de travail résident désormais dans RustFS — les conteneurs ne conservent aucun état critique.

## 3. Charger un document dans une base de connaissances

Créez une base de connaissances dans l’interface, puis chargez un document. L’objet chargé est enregistré dans le compartiment sous `upload_files/<tenant-id>/` :

```bash
aws s3 ls s3://dify/upload_files/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 15:25:53        128 upload_files/<tenant-id>/0ae369a1-70ed-40e8-b3d9-0f12d0b7c699.txt
```

L’objet apparaît dès la fin du chargement — l’indexation s’exécute sur la copie stockée dans le compartiment.

![Fichiers chargés par Dify stockés dans la Console RustFS](./images/rustfs-dify-uploads.png)

## 4. Arrêter ou réinitialiser

Pour arrêter la pile tout en conservant les objets du compartiment :

```bash
docker compose down
```

Pour supprimer les données Dify :

```bash
aws s3 rm s3://dify --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

:::warning[Supprimer les montages liés lors d’une réinitialisation]

Le fichier Compose de Dify utilise des montages liés (bind mounts) pour sa base de données et son stockage sous `docker/volumes/`. `docker compose down -v` ne supprime pas ces montages — supprimez explicitement `docker/volumes/` pour repartir à zéro, sinon l’ancien compte administrateur et l’état de chiffrement persistent.

:::

## Dépannage

### Les journaux de démarrage affichent `tcp connect error: Connection timed out` vers le compartiment

La pile ne parvient pas à joindre l’adresse RustFS en raison de l’isolation entre réseaux bridge Docker. Rattachez RustFS au réseau Compose avec un alias comme indiqué à l’étape 1.

### La connexion échoue avec `Invalid encrypted data`

Le champ du mot de passe administrateur est encodé en Base64 par l’interface frontale ; un mot de passe brut envoyé via l’API de la console échoue. Utilisez l’interface web pour les opérations de compte, ou encodez le champ de la même manière que l’interface frontale.

### `Default model not found for text-embedding` à la création de documents

Le mode d’indexation `high-quality` exige un fournisseur de modèle d’embedding configuré dans Dify. Utilisez l’indexation `economy` pour un test portant uniquement sur le stockage, ou configurez d’abord un fournisseur de modèles.

### Les fichiers chargés arrivent toujours sur le disque local

Les conteneurs `api` et `worker` sont antérieurs à la modification de `.env`. Recréez toute la pile avec `docker compose up -d --force-recreate` afin que chaque service lise la nouvelle configuration de stockage.

## Étapes suivantes

- Consultez les [notes de compatibilité S3](/administration/protocols/s3) avant de déployer des bases de connaissances volumineuses.
- Créez des identifiants de production dédiés avec la [gestion des clés d’accès](/security-compliance/iam/access-token).
- Suivez la [référence des variables d’environnement Dify](https://docs.dify.ai/en/self-host/deploy/configuration/environments) pour les paramètres S3 distincts du démon de plugins et l’ajustement du chargement partitionné sur le même compartiment.
