---
title: "Automatio"
description: "Donnez à un agent Automatio l’accès à un seul compartiment RustFS afin qu’il puisse y charger, lister, lire et supprimer des objets."
---

[Automatio](https://automatio.ai) est un agent d’IA hébergé pour l’automatisation, le développement et la recherche, avec lequel vous travaillez dans un chat. Ce guide attribue à l’agent son propre utilisateur RustFS, limité à un seul compartiment (bucket), afin qu’il puisse y enregistrer ses résultats et travailler avec les objets qu’il contient. Vous allez créer la politique et l’utilisateur, enregistrer les identifiants dans Automatio, puis exécuter une première tâche. La procédure a été vérifiée avec RustFS `1.1.0` et `boto3` `1.45.11`.

Vous avez besoin d’un serveur RustFS en fonctionnement, d’un accès à sa Console, d’un compartiment nommé `my-bucket` et d’un compte Automatio. Automatio est gratuit pour commencer ; le travail de l’agent consomme des crédits.

## Architecture

```mermaid
flowchart LR
	Chat["Automatio chat"] --> Project["Project<br>boto3"]
	Project -->|"S3 API over HTTPS"| RustFS["RustFS :9000"]
```

L’agent travaille dans un projet, c’est-à-dire un petit ordinateur Linux qui lui est propre dans le cloud d’Automatio. Il y exécute un client S3 standard. Automatio n’a pas de connecteur RustFS intégré, et il ne s’agit pas d’un service de sauvegarde ou de synchronisation.

:::warning[L’API S3 doit être accessible depuis Internet]

Un projet ne peut atteindre ni `http://localhost:9000` ni un réseau privé. Publiez l’API S3 en HTTPS, par exemple [derrière Caddy](/developer/integration/reverse-proxy/caddy), et gardez la Console sur un réseau de confiance. Le proxy doit transmettre l’en-tête `Host` et le chemin de la requête sans les modifier, car tous deux font partie de la signature de la requête.

:::

## 1. Créer une politique pour un compartiment

Dans la Console RustFS, ouvrez **Policies** (politiques) et sélectionnez **New Policy**. Saisissez `automatio-my-bucket` dans **Policy Name**, collez ce document dans **Policy**, puis sélectionnez **Save** :

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": ["arn:aws:s3:::my-bucket"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::my-bucket/*"]
    }
  ]
}
```

Omettez `s3:PutObject` et `s3:DeleteObject` si l’agent doit seulement lire.

## 2. Créer un utilisateur pour l’agent

Ouvrez **Users** (utilisateurs) et sélectionnez **Add User**. Saisissez `automatio-agent` dans **User Name** et une longue valeur aléatoire dans **Password**, choisissez `automatio-my-bucket` sous **Policy**, puis sélectionnez **Submit**.

Le nom d’utilisateur est la clé d’accès et le mot de passe est la clé secrète. Ne donnez pas vos identifiants racine à l’agent.

## 3. Enregistrer les identifiants dans Automatio

1. Dans Automatio, ouvrez **Integrations**, puis l’onglet **API Keys**.
2. Sélectionnez **Add API Key**, nommez la clé `RUSTFS_AGENT_ACCESS_KEY` et collez le nom d’utilisateur.
3. Sélectionnez de nouveau **Add API Key**, nommez la clé `RUSTFS_AGENT_SECRET_KEY` et collez le mot de passe.

Ne collez pas les identifiants dans le chat, car tout ce qui s’y trouve est enregistré.

## 4. Exécuter une première tâche

Démarrez un nouveau chat et envoyez ce message avec votre propre point de terminaison :

```text
Make a small text file named hello.txt with three lines, upload it to my RustFS bucket
my-bucket (S3 endpoint https://<your-s3-hostname>, region us-east-1, path-style addressing),
list the bucket, then read the file back and show me its text. My keys are saved as
RUSTFS_AGENT_ACCESS_KEY and RUSTFS_AGENT_SECRET_KEY.
```

L’agent crée un projet et demande les deux clés :

1. Dans le panneau du projet, ouvrez **Project**, puis **Environment variables**.
2. Sélectionnez `RUSTFS_AGENT_ACCESS_KEY` et `RUSTFS_AGENT_SECRET_KEY`, puis **Save**.
3. Sélectionnez **Restart now**.
4. Écrivez `go on` dans le chat.

L’agent charge le fichier, liste le compartiment et affiche le texte qu’il a relu. Pour la tâche suivante avec ce compartiment, restez dans le même chat.

:::warning[Qui peut lire les identifiants]

Toutes les personnes que vous invitez dans le projet peuvent lire les identifiants qu’il contient. Lorsque vous demandez à l’agent de supprimer un objet, il le fait sans confirmation distincte.

:::

## 5. Vérifier l’objet

Listez le compartiment avec votre propre client S3 :

```bash
aws s3 ls s3://my-bucket/ --endpoint-url https://<your-s3-hostname>
```

Pour supprimer l’objet, écrivez `Delete hello.txt from the bucket and list it again.` dans le chat.

## Dépannage

### L’agent signale que les clés sont absentes

Un projet lit ses variables d’environnement au démarrage. Vérifiez que les deux clés sont sélectionnées sous **Environment variables**, sélectionnez **Restart now**, puis écrivez `go on`.

### Les requêtes échouent avec `AccessDenied`

La politique couvre uniquement `my-bucket`. La création ou la suppression de compartiments, ainsi que toute requête vers un autre compartiment, est refusée. Vérifiez le nom du compartiment dans la politique et dans votre message.

## Étapes suivantes

- Consultez [Utilisateurs, groupes et politiques](/security-compliance/iam/policies) pour limiter l’agent à un préfixe ou interdire la suppression.
- Pour révoquer l’accès, supprimez l’utilisateur sous **Users** dans la Console ainsi que les deux clés enregistrées dans Automatio. Les objets restent dans le compartiment.
- Consultez la [documentation d’Automatio](https://automatio.ai/docs) pour découvrir ce que l’agent peut faire d’autre.
