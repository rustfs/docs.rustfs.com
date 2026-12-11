---
title: "Qdrant"
description: "Stockez les instantanés de collections Qdrant dans un compartiment RustFS via le stockage d’instantanés S3."
---

Ce guide connecte [Qdrant](https://github.com/qdrant/qdrant) — la base de données vectorielle open source pour la recherche IA et le RAG — à **RustFS** comme stockage d’instantanés (snapshots). Vous allez activer le stockage d’instantanés S3, créer une collection avec des vecteurs, charger (upload) un instantané dans le compartiment (bucket), puis le restaurer sur un nouveau nœud. Le flux a été vérifié avec `qdrant/qdrant:v1.20.0` écrivant ses instantanés dans un compartiment RustFS avec l’adressage de type chemin (path-style).

Vous avez besoin de Docker. Ce déploiement est destiné aux tests d’intégration locaux, pas à la production.

## Schéma d’architecture

```mermaid
flowchart LR
	API["Qdrant REST :6333"] -->|"snapshot"| S3["RustFS :9000"]
	S3 -->|"recover"| Fresh["Fresh Qdrant node"]
```

Avec `snapshots_storage: s3`, chaque instantané de collection est chargé dans le compartiment sous `<prefix>/snapshots/<collection>/` ; un nouveau nœud pointant vers le même compartiment peut reconstruire n’importe quelle collection sans fichiers locaux.

## 1. Faire pointer Qdrant vers RustFS

Configurez le stockage d’instantanés via des variables d’environnement — le préfixe `QDRANT__` correspond à l’arborescence de configuration, et `S3_CONFIG__ENDPOINT_URL` est le champ de point de terminaison personnalisé pour les stockages de type MinIO. Le compartiment doit exister au préalable ; le préfixe peut être vide.

```bash
docker run -d --name qdrant -p 6333:6333 \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__SNAPSHOTS_STORAGE=s3 \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__BUCKET=my-bucket \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__PREFIX=qdrant \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__REGION=us-east-1 \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__ACCESS_KEY=<your-access-key> \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__SECRET_KEY=<your-secret-key> \
  -e QDRANT__STORAGE__SNAPSHOTS_CONFIG__S3_CONFIG__ENDPOINT_URL=http://<your-rustfs-endpoint>:9000 \
  qdrant/qdrant:v1.20.0
```

:::note[Utiliser le chemin QDRANT__STORAGE__SNAPSHOTS_CONFIG]

Dans les versions publiées de Qdrant, les réglages se trouvent sous `storage.snapshots_config` (et non `storage.snapshots`), et la clé s3 du point de terminaison est `endpoint_url`. Un fichier `custom_config.yaml` monté avec d’anciens noms de clés est ignoré silencieusement — les instantanés continuent d’être écrits dans le répertoire local `./snapshots`. Vérifiez la bascule en constatant que le répertoire local reste vide après la création d’un instantané.

:::

## 2. Créer une collection et prendre un instantané

Créez une collection, insérez des points et demandez un instantané :

```bash
curl -s -X PUT http://localhost:6333/collections/demo \
  -H "Content-Type: application/json" \
  -d '{"vectors":{"size":4,"distance":"Dot"}}'

curl -s -X PUT "http://localhost:6333/collections/demo/points?wait=true" \
  -H "Content-Type: application/json" \
  -d '{"points":[{"id":1,"vector":[0.1,0.2,0.3,0.4],"payload":{"city":"Berlin"}},{"id":2,"vector":[0.9,0.8,0.7,0.6],"payload":{"city":"Tokyo"}}]}'

curl -s -X POST http://localhost:6333/collections/demo/snapshots
```

```json
{"result":{"name":"demo-8437507706552082-2026-11-01-13-31-15-0.snapshot","size":64512},"status":"ok"}
```

Confirmez que l’objet d’instantané est bien enregistré dans RustFS, en remplaçant tous les espaces réservés de connexion :

```bash
aws s3 ls s3://my-bucket/qdrant/ --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-11-01 13:31:15  64512 qdrant/snapshots/demo/demo-8437507706552082-2026-11-01-13-31-15-0.snapshot
```

![Objets d’instantané Qdrant dans la Console RustFS](./images/rustfs-qdrant-snapshots.png)

## 3. Restaurer sur un nouveau nœud

Un instantané se restaure dans une collection de même nom. Réinitialisez le nœud local (ou démarrez-en un second) pointant vers le même compartiment, téléchargez l’instantané depuis RustFS et transmettez-le à l’API de récupération :

```bash
aws s3 cp "s3://my-bucket/qdrant/snapshots/demo/demo-8437507706552082-2026-11-01-13-31-15-0.snapshot" . \
  --endpoint-url http://<your-rustfs-endpoint>:9000

curl -s -X POST "http://localhost:6333/collections/demo/snapshots/upload?priority=snapshot" \
  -F "snapshot=@demo-8437507706552082-2026-11-01-13-31-15-0.snapshot"
```

Vérifiez les données restaurées :

```bash
curl -s -X POST http://localhost:6333/collections/demo/points/scroll \
  -H "Content-Type: application/json" -d '{"limit":2,"with_payload":true}'
```

```json
{"result":{"points":[{"id":1,"payload":{"city":"Berlin"}},{"id":2,"payload":{"city":"Tokyo"}}]},"status":"ok"}
```

Les vecteurs et leurs métadonnées (payloads) sont intégralement restaurés depuis l’instantané stocké dans RustFS.

## 4. Arrêter ou réinitialiser

Pour arrêter la démonstration tout en conservant les objets du compartiment :

```bash
docker rm -f qdrant
```

Pour supprimer les instantanés stockés :

```bash
aws s3 rm s3://my-bucket/qdrant --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## Dépannage

### Les instantanés apparaissent toujours sous `/qdrant/snapshots` dans le conteneur

La bascule de stockage n’a pas été appliquée — chemin de variable erroné ou ancien fichier de configuration qui l’écrase. Utilisez exactement les variables `QDRANT__STORAGE__SNAPSHOTS_CONFIG__*` de l’étape 1 et redémarrez le conteneur ; vérifiez ensuite que le répertoire local des instantanés reste vide.

### `Wrong input: Snapshot is not compatible with existing collection`

La collection cible existe déjà avec un schéma différent. Supprimez la collection vide ou périmée avant de restaurer — l’API de chargement crée la collection à partir de l’instantané.

### Le compartiment reste vide après un instantané

Nom de compartiment ou point de terminaison erroné. Le point de terminaison doit inclure le schéma et le compartiment doit exister ; la clé d’objet est `<prefix>/snapshots/<collection>/<name>.snapshot` — listez récursivement.

## Étapes suivantes

- Consultez les [notes de compatibilité S3](/administration/protocols/s3) avant de planifier des sauvegardes par instantané.
- Créez des identifiants de production dédiés avec la [gestion des clés d’accès](/security-compliance/iam/access-token).
- Suivez la [documentation des instantanés Qdrant](https://qdrant.tech/documentation/snapshots/) pour les instantanés de stockage complet, les instantanés de shards et la compatibilité des versions sur le même compartiment.
