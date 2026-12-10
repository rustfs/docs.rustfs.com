---
title: "Helm"
description: "Hébergez un dépôt privé de charts Helm dans un compartiment RustFS avec le plugin helm-s3."
---

Ce guide connecte [Helm](https://github.com/helm/helm) — le gestionnaire de paquets CNCF pour Kubernetes — à **RustFS** via le plugin [helm-s3](https://github.com/hypnoglow/helm-s3), afin qu’un compartiment (bucket) RustFS devienne un dépôt privé de charts. Vous allez initialiser le dépôt dans le compartiment, pousser un chart empaqueté, puis ajouter le dépôt à Helm et récupérer le chart. Le flux a été validé avec `alpine/helm:3.16.4` et helm-s3 `v0.17.2` sur un compartiment RustFS.

Vous avez besoin de Docker. Ce déploiement est destiné aux tests d’intégration locaux, pas à la production.

## Architecture

```mermaid
flowchart LR
	Dev["helm package"] -->|"helm s3 push"| Repo["s3://my-bucket/charts"]
	Repo -->|"index.yaml"| Helm["helm repo add"]
	Helm -->|"helm pull / install"| K8s["cluster"]
```

Le préfixe du compartiment contient `index.yaml` et un fichier `.tgz` par version de chart. Helm le lit et l’écrit via le plugin ; le dépôt est donc accessible partout où RustFS l’est.

## 1. Installer le plugin et initialiser le dépôt

L’image `alpine/helm` n’embarque pas `git` — installez donc le plugin depuis son archive de version plutôt que depuis l’URL du dépôt :

```bash
cd /tmp
wget -q https://github.com/hypnoglow/helm-s3/releases/download/v0.17.2/helm-s3_0.17.2_linux_amd64.tar.gz
mkdir -p helm-s3 && tar -xzf helm-s3_0.17.2_linux_amd64.tar.gz -C helm-s3
helm plugin install helm-s3
```

Pointez le plugin vers RustFS via ses propres variables d’environnement et initialisez le préfixe du dépôt :

```bash
export AWS_ENDPOINT=<your-rustfs-endpoint>:9000
export AWS_DISABLE_SSL=true
export AWS_ACCESS_KEY_ID=<your-access-key>
export AWS_SECRET_ACCESS_KEY=<your-secret-key>
export AWS_DEFAULT_REGION=us-east-1

helm s3 init s3://my-bucket/charts
```

```text
Initialized empty repository at s3://my-bucket/charts
```

:::note[helm-s3 utilise AWS_ENDPOINT, pas AWS_ENDPOINT_URL]

Le plugin construit ses URL de requête à partir de `AWS_ENDPOINT` (hôte et port, sans schéma) et de `AWS_DISABLE_SSL=true` pour le HTTP non chiffré. La variable standard `AWS_ENDPOINT_URL` n’est pas prise en compte, et l’adressage de type hôte virtuel (virtual-hosted) déclenché par défaut par le SDK échoue avec RustFS en renvoyant `403 Forbidden`.

:::

## 2. Pousser un chart

Enregistrez le dépôt avant le premier envoi — le plugin lit le fichier des dépôts de Helm et échoue s’il est absent :

```bash
helm repo add rustfs-charts s3://my-bucket/charts
```

Créez et empaquetez un chart de démonstration, puis poussez-le. `helm s3 push` accepte le **nom du dépôt**, pas l’URI `s3://` :

```bash
helm create demo
helm package demo
helm s3 push ./demo-0.1.0.tgz rustfs-charts
```

```text
Successfully uploaded the chart to the repository.
```

## 3. Installer ou récupérer depuis le compartiment

Actualisez l’index du dépôt et vérifiez que le chart est bien répertorié :

```bash
helm repo update
helm search repo rustfs-charts/demo
```

```text
NAME              	CHART VERSION	APP VERSION	DESCRIPTION
rustfs-charts/demo	0.1.0        	1.16.0     	A Helm chart for Kubernetes
```

Récupérez le chart depuis RustFS :

```bash
helm pull rustfs-charts/demo --destination ./pullback
tar -tzf ./pullback/demo-0.1.0.tgz | head -2
```

```text
demo/Chart.yaml
demo/values.yaml
```

![Objets du dépôt de charts Helm dans la Console RustFS](./images/rustfs-helm-charts.png)

## 4. Arrêter ou réinitialiser

Les charts sont de simples objets dans le compartiment ; le nettoyage consiste donc à supprimer le préfixe :

```bash
aws s3 rm s3://my-bucket/charts --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## Dépannage

### `head s3 object: Forbidden` sur `helm s3 init`

Le plugin utilise l’adressage de type hôte virtuel — `AWS_ENDPOINT` et `AWS_DISABLE_SSL` ne sont pas définis. Exportez-les exactement comme à l’étape 1.

### `check if index exists in the storage` échoue avec une erreur git

L’image ne contient pas `git`, donc `helm plugin install <git-url>` ne peut pas cloner le dépôt. Installez le plugin depuis l’archive de version comme à l’étape 1.

### `The index file already exists under the provided URI`

Le préfixe du dépôt a déjà été initialisé. Relancez avec `helm s3 init --ignore-if-exists s3://my-bucket/charts`, ou passez `--force` pour remplacer l’index.

### `repo with name s3://... not found` lors de l’envoi

`helm s3 push` attend le nom de dépôt enregistré via `helm repo add` — utilisez `helm s3 push ./demo-0.1.0.tgz rustfs-charts`.

### `couldn't load repositories file` lors de l’envoi

Le fichier `repositories.yaml` de Helm n’existe pas encore dans cet environnement. Exécutez `helm repo add rustfs-charts s3://my-bucket/charts` avant d’envoyer le chart.

## Étapes suivantes

- Consultez les [notes de compatibilité S3](/administration/protocols/s3) avant d’héberger des dépôts plus volumineux avec de nombreuses versions de charts.
- Créez des identifiants de production dédiés avec la [gestion des clés d’accès](/security-compliance/iam/access-token).
- Suivez la [documentation helm-s3](https://github.com/hypnoglow/helm-s3) pour la réindexation, la suppression de charts et l’utilisation en CI sur le même compartiment.
