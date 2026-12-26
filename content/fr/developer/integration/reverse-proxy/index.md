---
title: "Proxy inverse"
description: "Choisissez et configurez un proxy inverse pour l’API S3 et la Console de RustFS."
---

Utilisez un proxy inverse pour exposer l’API S3 et la Console de **RustFS** au moyen de noms d’hôte gérés et de points de terminaison TLS.

Nous recommandons d’utiliser des noms d’hôte distincts pour l’API S3 sur le port `9000` et pour la Console sur le port `9001`. Servez l’API S3 depuis la racine de son nom d’hôte, car les clients S3 signent le chemin de la requête.

## Router les connexions TLS par nom de serveur

En mode TLS passthrough, le proxy ne peut pas lire le chemin HTTP. Utilisez l’indication du nom de serveur (SNI) pour router les connexions. Le certificat de chaque serveur doit couvrir son nom d’hôte public. Cet exemple Nginx utilise les modules stream et SSL preread et remplace l’écoute HTTPS sur le même port. Si le nom SNI manque ou est inconnu, Nginx ferme la connexion avant tout accès à RustFS.

```nginx
stream {
    upstream rustfs_s3_tls { server rustfs:9000; }
    upstream rustfs_management_tls { server rustfs:9001; }

    map $ssl_preread_server_name $rustfs_origin {
        s3.example.com      rustfs_s3_tls;
        console.example.com rustfs_management_tls;
        default             "";
    }

    server {
        listen 443;
        ssl_preread on;
        proxy_next_upstream off;
        proxy_pass $rustfs_origin;
    }
}
```

Si le proxy termine TLS et se connecte aux serveurs en HTTPS, vérifiez pour chacun l’autorité de certification émettrice et le nom DNS du certificat. Utilisez ce nom pour le SNI vers le serveur et pour les contrôles d’intégrité. Pour les requêtes signées, conservez l’en-tête HTTP `Host` d’origine, y compris le port. Dans le bloc de la Console du [guide Nginx](./nginx.md), remplacez `proxy_pass` par les directives suivantes. Dans le bloc S3, utilisez le nom du certificat et le serveur en amont de S3.

```nginx
proxy_ssl_server_name on;
proxy_ssl_name management.internal.example.com;
proxy_ssl_verify on;
proxy_ssl_trusted_certificate /etc/nginx/certs/backend-ca.pem;
proxy_pass https://rustfs_console;
```

## Migrer les contrôles d’intégrité serveur par serveur

Interrogez directement les deux ports de chaque nœud avec `GET /health/ready`. Exigez une réponse JSON récente avec le code HTTP `200`. Sur le port `9000`, `status: ok` et `ready: true` indiquent que le stockage est prêt. Dans les versions qui vérifient séparément la disponibilité de l’administration, le port `9001` renvoie uniquement `{"ready":true}` avec `Cache-Control: no-store`, même si la Console est désactivée. Refusez les redirections, le HTML et les réponses périmées. Retirez la cible défaillante du seul groupe concerné.

Conservez les anciens nœuds dans un groupe distinct avec leur contrôle habituel. Avec la Console activée, RustFS 1.1.0 expose `/rustfs/console/health` pour vérifier que le processus fonctionne. Le chemin `http://localhost:9001/health/ready` peut renvoyer les détails du stockage. Le seul code HTTP `200` ne permet donc pas de reconnaître le nouveau contrôle. Vérifiez un premier nœud mis à niveau, puis basculez un groupe à la fois. Gardez les anciennes cibles jusqu’à ce que les lectures signées aboutissent sur les deux accès. En cas d’échec du contrôle de disponibilité, ne le remplacez pas automatiquement par un contrôle de vie.

## Guides pris en charge

- [Nginx](./nginx.md)
- [Traefik](./traefik.md)
- [Caddy](./caddy.md)
- [HAProxy](./haproxy.md)
- [Envoy](./envoy.md)
- [Apache HTTP Server](./httpd.md)

## Configuration associée

Consultez [Accès par hôte virtuel](/fr/integration/virtual) lorsque les clients accèdent aux compartiments (buckets) par des URL en adressage de type hôte virtuel.