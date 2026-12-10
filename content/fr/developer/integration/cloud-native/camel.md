---
title: "Apache Camel"
description: "Routez des données vers et depuis un compartiment RustFS à l’aide de routes d’intégration Apache Camel."
---

Ce guide connecte [Apache Camel](https://github.com/apache/camel) — le framework d’intégration polyvalent — à **RustFS** via son composant S3. Vous allez écrire une intégration à deux routes en YAML : une route productrice qui écrit un message dans un compartiment (bucket) à intervalle régulier, et une route consommatrice qui relit ces objets et les journalise. Le flux a été vérifié avec Camel JBang sur `eclipse-temurin:21-jdk`, en utilisant le composant `aws2-s3` avec un point de terminaison personnalisé et l’adressage de type chemin (path-style).

Vous avez besoin de Docker. Ce déploiement est destiné aux tests d’intégration locaux, pas à la production.

## Architecture

```mermaid
flowchart LR
	Timer["timer:tick"] -->|"CamelAwsS3Key header"| Producer["aws2-s3 producer"]
	Producer -->|"PutObject"| RustFS["RustFS :9000"]
	RustFS -->|"prefix=camel/ poll"| Consumer["aws2-s3 consumer"]
	Consumer --> Log["log:from-rustfs"]
```

Camel JBang exécute directement le fichier de routes et résout automatiquement les dépendances du composant S3 — aucune structure de projet préalable, aucune étape de compilation ni de déploiement.

## 1. Écrire la route d’intégration

Créez le fichier de routes. Les identifiants proviennent de la chaîne d’identifiants AWS par défaut (variables d’environnement) ; les URI ne contiennent donc que les paramètres d’adressage :

```yaml title="route.yaml"
- from:
    uri: "timer:tick"
    parameters:
      period: "5000"
    steps:
      - setBody:
          simple: "Hello from Camel at ${date:now:yyyy-MM-dd HH:mm:ss}"
      - setHeader:
          name: "CamelAwsS3Key"
          simple: "camel/hello-${date:now:HHmmss}.txt"
      - to:
          uri: "aws2-s3://my-bucket?overrideEndpoint=true&uriEndpointOverride=http://<your-rustfs-endpoint>:9000&forcePathStyle=true&useDefaultCredentialsProvider=true"
- from:
    uri: "aws2-s3://my-bucket?prefix=camel/&deleteAfterRead=false&maxMessagesPerPoll=5&overrideEndpoint=true&uriEndpointOverride=http://<your-rustfs-endpoint>:9000&forcePathStyle=true&useDefaultCredentialsProvider=true"
    steps:
      - to:
          uri: "log:from-rustfs"
```

Le producteur fixe la clé d’objet via l’en-tête `CamelAwsS3Key` — ici un horodatage par message, de sorte que chaque déclenchement écrit un nouvel objet. Le consommateur interroge le préfixe `camel/` avec `deleteAfterRead=false` : les objets restent dans le compartiment après consommation.

:::note[Nom du composant et options du point de terminaison]

Le composant résolu par Camel JBang dans ce flux est `aws2-s3`. `overrideEndpoint=true` active le point de terminaison personnalisé, `uriEndpointOverride` indique son URL, `forcePathStyle=true` sélectionne l’adressage de type chemin attendu par RustFS, et `useDefaultCredentialsProvider=true` indique de lire les identifiants depuis les variables d’environnement standard.

:::

## 2. Exécuter la route avec Camel JBang

Exécutez l’intégration dans un conteneur avec les identifiants exportés. JBang exige d’approuver les sources lors de la première utilisation — ajoutez donc les règles de confiance avant de démarrer :

```bash
docker run --rm --network bridge \
  -e AWS_ACCESS_KEY_ID=<your-access-key> \
  -e AWS_SECRET_ACCESS_KEY=<your-secret-key> \
  -e AWS_REGION=us-east-1 \
  -v "$PWD:/routes" \
  --entrypoint bash eclipse-temurin:21-jdk -c '
    export JBANG_DIR=/root/.jbang PATH=/root/.jbang/bin:$PATH
    curl -Ls https://sh.jbang.dev | bash >/dev/null 2>&1
    jbang trust add https://github.com/apache/ 2>/dev/null || true
    jbang trust add /routes 2>/dev/null || true
    cd /routes && jbang camel@apache/camel run route.yaml
  '
```

La première exécution télécharge le runtime Camel et ses dépendances, puis démarre les routes. Le consommateur journalise chaque objet lu :

```text
2026-10-25 02:02:41.069  INFO 120 --- [-s3://my-bucket] from-rustfs : Exchange[ExchangePattern: InOnly, BodyType: byte[], Body: Hello from Camel at 2026-10-25 02:02:38]
```

## 3. Vérifier les objets

Confirmez que les objets du producteur sont bien dans RustFS, en remplaçant tous les espaces réservés de connexion :

```bash
aws s3 ls s3://my-bucket/camel/ \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

```text
2026-10-25 02:02:13         39 hello-020213.txt
2026-10-25 02:02:18         39 hello-020218.txt
2026-10-25 02:02:23         39 hello-020223.txt
```

![Objets de route Apache Camel dans la Console RustFS](./images/rustfs-camel-route.png)

## 4. Arrêter ou réinitialiser

Arrêtez le conteneur pour terminer les routes. Supprimez les objets de démonstration :

```bash
aws s3 rm s3://my-bucket/camel --recursive \
  --endpoint-url http://<your-rustfs-endpoint>:9000
```

## Dépannage

### `Cannot find component with name: aws-s3`

Votre version de Camel résout le composant sous un autre nom — ce flux utilise `aws2-s3`. Utilisez le nom que votre runtime propose dans la liste de suggestions (`Did you mean: ... aws2-s3 ...`).

### `is not from a trusted source`

JBang refuse d’exécuter du code non fiable. Exécutez `jbang trust add https://github.com/apache/` et `jbang trust add /routes` avant `jbang camel@apache/camel run`, comme indiqué à l’étape 2.

### `useDefaultCredentialsProvider is set to false`

Le composant n’a trouvé aucune configuration d’identifiants dans l’URI. Ajoutez `useDefaultCredentialsProvider=true` et exportez `AWS_ACCESS_KEY_ID` et `AWS_SECRET_ACCESS_KEY`, ou configurez directement les options de point de terminaison `accessKey` et `secretKey`.

### Le consommateur ne lit rien

Le consommateur n’interroge que le préfixe défini par `prefix=camel/`. Confirmez que le producteur s’est exécuté (lignes de journal `timer` visibles) et que son en-tête `CamelAwsS3Key` commence par `camel/`.

## Étapes suivantes

- Consultez les [notes de compatibilité S3](/administration/protocols/s3) avant d’adopter des chargements partitionnés ou des opérations en flux continu sur ce composant.
- Créez des identifiants de production dédiés avec la [gestion des clés d’accès](/security-compliance/iam/access-token).
- Suivez la [documentation du composant S3 de Camel](https://camel.apache.org/components/latest/aws2-s3-component.html) pour les plages de téléchargement, les opérations sur compartiment et le réglage du consommateur sur les mêmes routes.
