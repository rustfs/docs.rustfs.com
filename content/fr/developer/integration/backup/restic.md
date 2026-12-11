---
title: "Restic"
description: "Sauvegardez des données locales vers RustFS avec Restic et restaurez des instantanés depuis un dépôt compatible avec S3."
---

Restic est un outil de sauvegarde en ligne de commande qui stocke des instantanés (snapshots) dans un dépôt. Cette page montre comment faire pointer Restic vers RustFS, sauvegarder un répertoire local, restaurer un instantané et vérifier les objets stockés dans RustFS.

Vous avez besoin d’une instance RustFS en cours d’exécution, d’un compartiment (bucket) tel que `my-bucket`, de Restic installé, de clés d’accès pour le compartiment et d’un mot de passe pour le dépôt Restic.

:::note[Adressage de type chemin (path-style)]

Le backend S3 de Restic doit utiliser l’adressage de type chemin (path-style) avec RustFS. Cette page définit `-o s3.bucket-lookup=path` et utilise le nom du compartiment dans l’URL du dépôt.

:::

## Schéma d’architecture

```mermaid
flowchart LR
	Files["Local files"] --> Restic["Restic"]
	Restic -->|S3 API| RustFS["RustFS"]
	RustFS --> Bucket["my-bucket/restic"]
```

Restic écrit les métadonnées du dépôt et les instantanés de sauvegarde dans RustFS via l’API S3. Le préfixe du dépôt dans cette page est `restic`, et le compartiment est `my-bucket`.

## 1. Préparer le compartiment

Ouvrez la Console RustFS à l’adresse `http://localhost:9001` et créez `my-bucket`, ou choisissez un compartiment existant dédié aux sauvegardes.

![Console RustFS affichant la liste des compartiments avec le compartiment de sauvegarde `my-bucket` sélectionné](./images/restic-console.png)

Utilisez un compartiment dédié pour chaque tâche de sauvegarde. La capture d’écran montre la Console en anglais et en thème clair.

## 2. Initialiser le dépôt Restic

Définissez les identifiants, la région, le mot de passe du dépôt et l’emplacement du dépôt :

```bash
export AWS_ACCESS_KEY_ID=<your-access-key>
export AWS_SECRET_ACCESS_KEY=<your-secret-key>
export AWS_DEFAULT_REGION=us-east-1
export RESTIC_PASSWORD=<your-restic-password>
export RESTIC_REPOSITORY=s3:http://localhost:9000/my-bucket/restic
```

Exécutez `restic init` avec la sélection de compartiment en mode chemin :

```bash
restic -o s3.bucket-lookup=path init
```

Le mot de passe du dépôt protège les données des instantanés. Conservez-le séparément des clés d’accès RustFS.

## 3. Sauvegarder des données

Créez un petit répertoire de test et sauvegardez-le :

```bash
mkdir -p ~/Documents/restic-demo
printf 'hello from RustFS\n' > ~/Documents/restic-demo/hello.txt
restic -o s3.bucket-lookup=path backup ~/Documents/restic-demo
```

Restic affiche l’ID de l’instantané une fois la sauvegarde terminée. Relancez la commande après avoir modifié un fichier pour créer un second instantané.

## 4. Restaurer un instantané

Restaurez l’instantané le plus récent dans un répertoire séparé :

```bash
mkdir -p ~/Documents/restic-restore
restic -o s3.bucket-lookup=path restore latest --target ~/Documents/restic-restore
```

Vous pouvez aussi restaurer un ID d’instantané précis si vous devez récupérer une version antérieure.

## 5. Vérifier le dépôt dans RustFS

Ouvrez `my-bucket` dans la Console RustFS et vérifiez que Restic a créé des objets de dépôt sous le préfixe `restic/`.

Vous pouvez aussi lancer une vérification du dépôt :

```bash
restic -o s3.bucket-lookup=path check
```

## Étapes suivantes

- [CLI Client (rc)](/fr/operations/rc) pour créer des compartiments et inspecter les objets depuis la ligne de commande.
- [Configuration TLS](/fr/integration/tls-configured) si vous exposez RustFS hors d’un réseau de confiance.