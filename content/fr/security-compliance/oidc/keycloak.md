---
title: "Keycloak"
description: "Configurez Keycloak comme fournisseur d’identité OpenID Connect pour l’authentification unique de la Console RustFS."
---

RustFS s’intègre à **Keycloak** via le flux Authorization Code d’OpenID Connect (OIDC). Les exemples de cette page utilisent l’identifiant de fournisseur RustFS par défaut, `default`.

## Vue d’ensemble

Le flux de connexion dans le navigateur est le suivant :

1. RustFS envoie une demande de code d’autorisation avec un défi Proof Key for Code Exchange (PKCE) S256.
2. Keycloak authentifie l’utilisateur et redirige le navigateur vers RustFS avec `code` et `state`.
3. RustFS échange le code auprès du point de terminaison de jeton de Keycloak.
4. RustFS vérifie la signature du jeton d’identité, l’émetteur, l’audience, l’expiration et le nonce.
5. RustFS associe les revendications (claims) du jeton d’identité à des politiques locales de gestion des identités et des accès (IAM) RustFS, puis émet des identifiants temporaires pour la session Console.

Keycloak authentifie l’utilisateur, tandis que les politiques RustFS autorisent les opérations S3 et d’administration. RustFS n’utilise pas les Authorization Services de Keycloak pour l’autorisation des objets ou de la Console.

Les exemples utilisent les valeurs suivantes. Remplacez les noms d’hôte et le secret client pour votre environnement :

| Réglage | Exemple |
| --- | --- |
| Domaine Keycloak (realm) | `rustfs` |
| Émetteur Keycloak (issuer) | `https://keycloak.example.com/realms/rustfs` |
| ID client Keycloak | `rustfs-console` |

## Configuration

### Configuration de Keycloak

#### Créer le domaine et le client

1. Ouvrez la console d’administration Keycloak, puis créez ou sélectionnez le domaine `rustfs`.
2. Ouvrez **Clients** et créez un client OpenID Connect dont l’ID client est `rustfs-console`.
3. Activez **Client authentication** et **Standard flow**.
4. Désactivez les flux inutilisés, notamment **Implicit flow**, **Direct access grants** et **Service accounts roles**.
5. **Valid redirect URIs** — Utilisez l’URI de redirection HTTPS exacte fournie par l’administrateur de cette Console. Le navigateur de l’utilisateur doit pouvoir y accéder. N’utilisez pas de caractère générique.
6. Dans **Web origins**, indiquez l’origine de confiance de la Console (protocole, hôte et port uniquement).
7. Réglez **Proof Key for Code Exchange Code Challenge Method** sur `S256`.
8. Enregistrez le client et copiez son secret depuis **Credentials**.

RustFS transmet le secret client dans le corps de la requête de jeton. N’appliquez pas une politique client Keycloak qui désactive `client_secret_post`.

#### Associer les groupes Keycloak aux politiques RustFS

RustFS associe les valeurs de la revendication `groups` du jeton d’identité aux noms de politiques RustFS. Créez des groupes Keycloak qui correspondent aux politiques requises par vos utilisateurs, par exemple `consoleAdmin`, `readwrite` ou `readonly`, puis affectez les utilisateurs à ces groupes.

Ajoutez un mapper **Group Membership** à un périmètre de client (client scope) dédié et attachez-le à `rustfs-console` :

| Champ du mapper | Valeur |
| --- | --- |
| Name | `rustfs-groups` |
| Token Claim Name | `groups` |
| Full group path | Off |
| Add to ID token | On |
| Add to access token | On |
| Add to userinfo | On |
| Multivalued | On |

Laissez **Full group path** désactivé. Une valeur telle que `/consoleAdmin` ne correspond pas à la politique RustFS nommée `consoleAdmin`.

:::note[Utiliser des rôles Keycloak]

Si vous utilisez des rôles de domaine ou de client plutôt que des groupes, ajoutez un mapper de rôles qui émet un tableau `roles` à plat à la racine du jeton. RustFS n’analyse pas la revendication imbriquée `realm_access.roles` de Keycloak.

:::

### Configuration de RustFS

1. Ouvrez **Paramètres OIDC** dans la Console et sélectionnez **Ajouter un fournisseur**. Si `default` existe déjà, sélectionnez-le. Les fournisseurs gérés par des variables d’environnement sont en lecture seule.
2. Pour un nouveau fournisseur, saisissez `default` dans **ID du fournisseur**. Indiquez `Keycloak` dans **Nom d'affichage** et cochez **Activé**.
3. Dans **URL de configuration**, indiquez l’URL du document de découverte, par exemple `https://keycloak.example.com/realms/rustfs/.well-known/openid-configuration`. Renseignez **ID client** et **Secret client** avec les valeurs de Keycloak. Indiquez `openid,profile,email` dans **Portées**.
4. Désactivez **Utiliser l'URI de redirection dynamique** et copiez dans **URI de redirection** l’URI exacte enregistrée dans Keycloak.
5. Saisissez `groups` dans **Claim des groupes** pour correspondre au mappage précédent. Pour les rôles, indiquez `roles` dans **Claim de rôles**. Laissez **Politique de rôle** vide pour utiliser les associations individuelles.
6. Sélectionnez **Valider**. Corrigez les erreurs de découverte ou de certificat, puis sélectionnez **Enregistrer**. Si la Console le demande, redémarrez RustFS avant de tester la connexion.

:::note[Keycloak sur un réseau privé]

Si Keycloak se résout en une adresse IP privée ou de boucle locale, ajoutez son origine à `RUSTFS_OUTBOUND_ALLOW_ORIGINS` dans l’environnement du service RustFS. Par exemple, pour un service Docker nommé `kc` sur le port `8080` :

```ini
RUSTFS_OUTBOUND_ALLOW_ORIGINS="http://kc:8080"
```

Utilisez le format `scheme://host:port`, sans chemin tel que `/realms/rustfs`. Séparez les origines par des virgules et ajoutez toute autre origine privée utilisée par `jwks_uri` ou `token_endpoint` dans le document de découverte. Redémarrez RustFS après cette modification. Les points de terminaison publics qui se résolvent en adresses IP publiques ne nécessitent pas cette liste d’autorisation.

Sans l’autorisation requise, la découverte échoue au démarrage et le fournisseur reste indisponible pour la connexion à la Console et pour STS, même si sa configuration indique `enabled: true`.

:::

Avec un proxy inverse (reverse proxy) ou un répartiteur de charge, conservez la chaîne de requête du rappel et acheminez les requêtes d’autorisation et de rappel vers le même nœud RustFS. L’état OIDC en cours (`state`) est local à ce nœud.

## Vérification

Dans **Paramètres OIDC**, vérifiez que `default` est activé et que l’émetteur correspond à `https://keycloak.example.com/realms/rustfs`. Vous pouvez aussi consulter la configuration avec `rc`.

Les exemples utilisent l’[alias `rc`](/operations/rc) `local`. Indiquez l’adresse d’administration avec `--admin-endpoint`.

```bash
rc admin idp openid list local
rc admin idp openid get local default
```

### Tester la connexion à la Console

Sur la page de connexion de la Console, sélectionnez **Keycloak**.

Vérifiez le flux complet :

1. Le navigateur redirige vers Keycloak.
2. L’utilisateur se connecte.
3. Keycloak redirige vers l’URL de rappel RustFS avec `code` et `state`.
4. RustFS valide le jeton d’identité et crée la session Console.
5. La Console s’ouvre avec les autorisations associées à la revendication `groups` ou `roles` de l’utilisateur.

Si l’authentification réussit mais que l’accès est refusé, confirmez que le jeton d’identité contient une revendication `groups` ou `roles` à plat et que chaque valeur correspond exactement au nom d’une politique RustFS existante.

## Étapes suivantes

- Consultez [Utilisateurs, groupes et politiques](../iam/policies.md) avant d’affecter des groupes Keycloak.
- Consultez les [consignes d’accès à la Console](/administration/console) et limitez cet accès aux réseaux de confiance.
