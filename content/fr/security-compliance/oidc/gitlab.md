---
title: "GitLab"
description: "Configurez GitLab comme fournisseur d’identité OpenID Connect pour l’authentification unique de la Console RustFS."
---

RustFS s’intègre à **GitLab** via le flux Authorization Code d’OpenID Connect (OIDC). Les exemples de cette page utilisent l’identifiant de fournisseur RustFS par défaut, `default`.

## Prérequis

Avant de commencer, préparez :

- Une [instance GitLab installée](https://about.gitlab.com/install/) et un accès à sa zone d’administration.
- Une Console accessible en HTTPS depuis un réseau de confiance.
- Une stratégie RustFS limitée aux droits requis par les utilisateurs GitLab.

## Vue d’ensemble

Le flux de connexion dans le navigateur est le suivant :

1. RustFS envoie une demande de code d’autorisation avec un défi Proof Key for Code Exchange (PKCE) S256.
2. GitLab authentifie l’utilisateur et redirige le navigateur vers RustFS avec `code` et `state`.
3. RustFS échange le code auprès du point de terminaison de jeton de GitLab.
4. RustFS vérifie la signature du jeton d’identité, l’émetteur, l’audience, l’expiration et le nonce.
5. RustFS affecte la politique locale de gestion des identités et des accès (IAM) configurée et émet des identifiants temporaires pour la session Console.

GitLab authentifie l’utilisateur, tandis que les politiques RustFS autorisent les opérations S3 et d’administration.

Les exemples utilisent les valeurs suivantes. Remplacez les noms d’hôte et le secret client pour votre environnement :

| Réglage | Exemple |
| --- | --- |
| Émetteur GitLab (issuer) | `https://gitlab.example.com` |
| ID d’application GitLab | `<gitlab-application-id>` |

## Configuration

### Configuration de GitLab

#### Créer l’application OAuth

1. Connectez-vous à GitLab en tant qu’administrateur.
2. Ouvrez **Admin Area** (zone d’administration), sélectionnez **Applications**, puis **New application**.
3. Saisissez `RustFS OIDC` comme nom d’application.
4. **Redirect URI** — Utilisez l’URI de redirection HTTPS exacte fournie par l’administrateur de cette Console. Le navigateur de l’utilisateur doit pouvoir y accéder. N’utilisez pas de caractère générique.
5. Activez **Confidential**.
6. Laissez **Trusted** désactivé pour demander aux utilisateurs de confirmer l’accès.
7. Sélectionnez les portées `openid`, `profile` et `email`.
8. Enregistrez l’application, puis copiez l’ID et le secret d’application générés.

Consultez la [documentation du fournisseur OAuth GitLab](https://docs.gitlab.com/integration/oauth_provider/) pour les détails d’administration des applications.

### Configuration de RustFS

1. Ouvrez **Paramètres OIDC** dans la Console et sélectionnez **Ajouter un fournisseur**. Si `default` existe déjà, sélectionnez-le. Les fournisseurs gérés par des variables d’environnement sont en lecture seule.
2. Pour un nouveau fournisseur, saisissez `default` dans **ID du fournisseur**. Indiquez `GitLab` dans **Nom d'affichage** et cochez **Activé**.
3. Dans **URL de configuration**, indiquez l’URL du document de découverte, par exemple `https://gitlab.example.com/.well-known/openid-configuration`. Renseignez **ID client** et **Secret client** avec les valeurs de GitLab. Indiquez `openid,profile,email` dans **Portées**.
4. Désactivez **Utiliser l'URI de redirection dynamique** et copiez dans **URI de redirection** l’URI exacte enregistrée dans GitLab.
5. Dans **Politique de rôle**, saisissez le nom d’une stratégie adaptée à tous les utilisateurs de ce fournisseur. Elle s’applique à chaque utilisateur qui se connecte par son intermédiaire.
6. Sélectionnez **Valider**. Corrigez les erreurs de découverte ou de certificat, puis sélectionnez **Enregistrer**. Si la Console le demande, redémarrez RustFS avant de tester la connexion.

Avec un proxy inverse (reverse proxy) ou un répartiteur de charge, conservez la chaîne de requête du rappel et acheminez les requêtes d’autorisation et de rappel vers le même nœud RustFS. L’état OIDC en cours (`state`) est local à ce nœud.

## Vérification

Dans **Paramètres OIDC**, vérifiez que `default` est activé et que l’émetteur correspond à `https://gitlab.example.com`. Vous pouvez aussi consulter la configuration avec `rc`.

Les exemples utilisent l’[alias `rc`](/operations/rc) `local`. Indiquez l’adresse d’administration avec `--admin-endpoint`.

```bash
rc admin idp openid list local
rc admin idp openid get local default
```

### Tester la connexion à la Console

Sur la page de connexion de la Console, sélectionnez **GitLab**.

![Page de connexion de la Console RustFS montrant l’option Login with GitLab](./images/rustfs-console-gitlab-oidc.png)

Vérifiez le flux complet :

1. Le navigateur redirige vers GitLab.
2. L’utilisateur se connecte et autorise l’application lorsque l’invite s’affiche.
3. GitLab redirige vers l’URL de rappel RustFS avec `code` et `state`.
4. RustFS valide le jeton d’identité et crée la session Console.
5. La Console s’ouvre avec la politique RustFS configurée.

Si la redirection échoue, comparez **Redirect URI** dans GitLab et **URI de redirection** dans la Console, y compris le protocole, l’hôte, le port et le chemin.

## Étapes suivantes

- Consultez [Utilisateurs, groupes et politiques](../iam/policies.md) avant de choisir la politique affectée aux utilisateurs GitLab.
- Consultez les [consignes d’accès à la Console](/administration/console) et limitez cet accès aux réseaux de confiance.
