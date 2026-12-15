---
title: "Requêtes en adressage de type hôte virtuel"
description: "Configurez les URL S3 en adressage de type chemin (path-style) et en adressage de type hôte virtuel pour RustFS."
---

RustFS prend en charge les deux modes d’adressage des URL S3 :

1. Adressage de type hôte virtuel
2. Adressage de type chemin (path-style)

Les deux modes diffèrent selon l’emplacement du nom du compartiment (bucket) dans l’URL.

## Adressage de type chemin

L’adressage de type chemin est le mode par défaut. Dans une URL de ce type, le nom du compartiment suit le point de terminaison.

Exemple (compartiment : `my-bucket`, hôte : `rustfs.example.com`) :

```text
http://rustfs.example.com/my-bucket
```

:::note[Aucune configuration supplémentaire]

L’adressage de type chemin fonctionne sans définir `RUSTFS_SERVER_DOMAINS`.

:::

## Adressage de type hôte virtuel

En adressage de type hôte virtuel, le nom du compartiment fait partie du nom d’hôte.

Exemple (compartiment : `my-bucket`, hôte : `rustfs.example.com`) :

```text
http://my-bucket.rustfs.example.com/
```

### Configurer le domaine

1. Créez un enregistrement DNS générique (par exemple, `*.rustfs.example.com` → l’adresse IP de votre serveur).
2. Définissez `RUSTFS_SERVER_DOMAINS=rustfs.example.com` dans la configuration du serveur (Linux : `/etc/default/rustfs` ; Docker ou Kubernetes : la même variable d’environnement). N’incluez pas de port lorsque les clients utilisent le port propre au point d’écoute de l’API S3.
3. Redémarrez RustFS (`sudo systemctl restart rustfs` sur une installation systemd).

Le routage en adressage de type hôte virtuel s’applique au point d’écoute de l’API S3 (port `9000` par défaut). RustFS fait correspondre les en-têtes `Host` qui utilisent le port de ce point d’écoute. `RUSTFS_SERVER_DOMAINS` ne s’applique pas au point d’écoute de la Console (port `9001` par défaut), qui sert la Console plutôt que l’API S3. N’incluez un port dans `RUSTFS_SERVER_DOMAINS` que lorsque les clients joignent RustFS par un autre port, par exemple via un proxy sur le port `8000`.

```ini title="/etc/default/rustfs"
RUSTFS_SERVER_DOMAINS=rustfs.example.com:8000
```

Les requêtes comme celle-ci sont alors acheminées en adressage de type hôte virtuel :

```text
http://my-bucket.rustfs.example.com:8000/
```

:::warning[Faites correspondre l’en-tête Host]

La valeur de `RUSTFS_SERVER_DOMAINS` doit correspondre exactement à l’en-tête `Host` (y compris le port, s’il est présent) envoyé par les clients.

:::

## Étapes suivantes

- [Présentation de l’API S3](/fr/administration/protocols/s3)
- [Variables d’environnement](/fr/reference/environment-variables)
