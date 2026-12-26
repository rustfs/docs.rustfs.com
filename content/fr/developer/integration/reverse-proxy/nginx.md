---
title: "Nginx"
description: "Déployez RustFS derrière Nginx avec des points de terminaison HTTPS distincts pour l’API S3 et la Console."
---

Utilisez **Nginx** pour assurer la terminaison TLS et acheminer des noms d’hôte distincts vers l’API S3 et la Console de RustFS. Ce déploiement exécute Nginx et une instance RustFS à nœud unique avec Docker Compose. Vous avez besoin de Docker Engine, de Docker Compose, de deux enregistrements DNS et d’un certificat TLS qui couvre les deux noms d’hôte.

Ce guide utilise ces noms d’hôte d’exemple :

- `s3.example.com` pour l’API S3
- `console.example.com` pour la Console

Remplacez-les par des noms d’hôte qui pointent vers l’hôte Docker.

Réservez l’accès à `console.example.com` aux clients de confiance. Ces exemples supposent un contrôle de disponibilité propre à l’administration. Pour une ancienne installation, consultez les consignes de [routage TLS et de migration des contrôles](./index.md).

:::warning[Servir l’API S3 depuis le chemin racine]

Ne publiez pas l’API S3 sous un chemin tel que `/s3/`. AWS Signature Version 4 inclut le chemin et l’hôte de la requête, de sorte que la réécriture de l’une ou l’autre de ces valeurs peut invalider les requêtes signées.

:::

## 1. Créer les répertoires de déploiement

Créez les répertoires de la configuration Nginx et du certificat TLS :

```bash
mkdir -p rustfs-nginx/sites rustfs-nginx/certs
cd rustfs-nginx
```

Copiez votre chaîne de certificats et votre clé privée dans `certs/` :

```text
rustfs-nginx/
├── certs/
│   ├── fullchain.pem
│   └── privkey.pem
└── sites/
```

Restreignez l’accès à la clé privée :

```bash
chmod 600 certs/privkey.pem
```

## 2. Définir les identifiants RustFS

Créez un fichier d’environnement et remplacez les deux valeurs d’exemple par vos identifiants :

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

N’ajoutez pas ce fichier au dépôt.

## 3. Configurer Nginx

Signez les requêtes pour le point de terminaison HTTPS public. Le port `80` redirige uniquement les requêtes `GET` et `HEAD` sans paramètres de requête vers les chemins d’accès à la console `/` et `/rustfs/console/`. La table de correspondance n’accepte que les noms d’hôte et les ports indiqués. Si vous changez de port public, adaptez à la fois cette table et le port publié.

```nginx title="sites/rustfs.conf"
map "$scheme:$http_host" $rustfs_site {
    default                         "";
    http:console.example.com        console.example.com;
    http:console.example.com:80     console.example.com;
    https:console.example.com       console.example.com;
    https:console.example.com:443   console.example.com;
    https:s3.example.com            s3.example.com;
    https:s3.example.com:443        s3.example.com;
}

map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      '';
}

upstream rustfs_s3 {
    server rustfs:9000;
    keepalive 32;
}

upstream rustfs_console {
    server rustfs:9001;
    keepalive 16;
}

server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name console.example.com;

    if ($rustfs_site != $server_name) { return 400; }
    if ($request_method !~ ^(GET|HEAD)$) { return 400; }
    if ($request_uri !~ ^/(rustfs/console/)?$) { return 400; }
    return 301 https://console.example.com$request_uri;
}

server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    ssl_reject_handshake on;
    return 400;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name s3.example.com;

    ssl_certificate     /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;

    ignore_invalid_headers off;
    if ($rustfs_site != $server_name) { return 400; }

    client_max_body_size 0;
    proxy_buffering off;
    proxy_request_buffering off;

    location / {
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header Forwarded "";
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_set_header X-Forwarded-Port "";
        proxy_set_header X-Forwarded-Scheme "";
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection '';
        proxy_cache_convert_head off;
        proxy_next_upstream off;
        proxy_connect_timeout 5s;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
        chunked_transfer_encoding off;
        proxy_pass http://rustfs_s3;
    }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name console.example.com;

    ssl_certificate     /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;

    if ($rustfs_site != $server_name) { return 400; }

    client_max_body_size 0;
    proxy_buffering off;
    proxy_request_buffering off;

    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header Forwarded "";
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Port "";
    proxy_set_header X-Forwarded-Scheme "";
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_next_upstream off;
    proxy_connect_timeout 5s;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;

    location = /rustfs/admin/v5/uploads {
        client_max_body_size 16k;
        proxy_pass http://rustfs_console;
    }

    location / {
        proxy_pass http://rustfs_console;
    }
}
```

Par défaut, [Nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) affecte la valeur `$proxy_host` à `Host`. Ici, Nginx transmet la valeur validée de `$http_host`, y compris le port s’il est indiqué. Utilisez `proxy_pass` sans URI et évitez les réécritures pour préserver le chemin signé, les barres obliques consécutives et les paramètres encodés. Le proxy frontal reconstruit les en-têtes de transfert à partir de la connexion. Les clients ne peuvent pas choisir le serveur en amont au moyen de ces en-têtes.

Les deux points de terminaison transmettent les requêtes et les réponses en continu. La limite de `16k` s’applique uniquement à la requête JSON de `CreateUpload`. Pour les médias et S3, `client_max_body_size 0` laisse RustFS contrôler la taille. La directive `proxy_next_upstream off` empêche Nginx de renvoyer une requête à un autre nœud en cas d’échec. La console prend aussi en charge le passage au protocole WebSocket. Pour les événements envoyés par le serveur (SSE), fixez `proxy_read_timeout` au-delà du plus long intervalle prévu entre deux événements ou signaux de maintien de la connexion.

## 4. Créer le fichier Compose

Créez la définition du déploiement :

```yaml title="compose.yaml"
services:
  nginx:
    image: nginx:1.25-alpine
    restart: unless-stopped
    depends_on:
      rustfs:
        condition: service_started
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./sites:/etc/nginx/conf.d:ro
      - ./certs:/etc/nginx/certs:ro
    networks:
      rustfs:
        ipv4_address: 172.28.0.2

  rustfs:
    image: rustfs/rustfs:latest
    restart: unless-stopped
    environment:
      RUSTFS_ACCESS_KEY: ${RUSTFS_ACCESS_KEY}
      RUSTFS_SECRET_KEY: ${RUSTFS_SECRET_KEY}
      RUSTFS_CONSOLE_ENABLE: "true"
      RUSTFS_ADMIN_LEGACY_ON_S3: "false"
      RUSTFS_ADDRESS: ":9000"
      RUSTFS_CONSOLE_ADDRESS: ":9001"
      RUSTFS_TRUSTED_PROXY_NETWORKS: "172.28.0.2"
      RUSTFS_BROWSER_REDIRECT_URL: "https://console.example.com"
      RUSTFS_OBS_LOGGER_LEVEL: error
      RUSTFS_OBS_LOG_DIRECTORY: /logs
    expose:
      - "9000"
      - "9001"
    volumes:
      - rustfs-data:/data
    networks:
      - rustfs

volumes:
  rustfs-data:

networks:
  rustfs:
    ipam:
      config:
        - subnet: 172.28.0.0/24
```

Seul Nginx publie des ports sur l’hôte. RustFS fait confiance aux adresses transmises par le conteneur Nginx à l’adresse `172.28.0.2`. Si le sous-réseau chevauche un autre réseau, modifiez ensemble le sous-réseau, `ipv4_address` et `RUSTFS_TRUSTED_PROXY_NETWORKS`. Réservez les ports `9000` et `9001` au réseau interne.

## 5. Valider et démarrer le déploiement

Validez les deux fichiers de configuration avant de démarrer les services :

```bash
docker compose config
docker compose up -d rustfs
docker compose run --rm --no-deps nginx nginx -t
```

Démarrez Nginx et vérifiez les deux services :

```bash
docker compose up -d nginx
docker compose ps
```

Compose lance le proxy dès le démarrage de RustFS. Surveillez les deux serveurs en amont séparément et consultez les journaux en cas d’échec.

```bash
docker compose logs nginx
docker compose logs rustfs
```

## 6. Vérifier les deux points de terminaison

Vérifiez séparément la disponibilité de S3 et de l’administration avec curl et jq. Chaque commande doit afficher `true`.

```bash
curl -fsS --max-time 5 -H 'Cache-Control: no-cache' \
  -w '\n%{http_code}\n%{header_json}' https://s3.example.com/health/ready |
  jq -se 'length == 3 and .[1] == 200 and (.[2].age // ["0"]) == ["0"] and
    (.[2]["content-type"][0] | split(";")[0] | ascii_downcase) == "application/json" and
    .[0].status == "ok" and .[0].ready == true'

curl -fsS --max-time 5 -H 'Cache-Control: no-cache' \
  -w '\n%{http_code}\n%{header_json}' https://console.example.com/health/ready |
  jq -se 'length == 3 and .[1] == 200 and (.[2].age // ["0"]) == ["0"] and
    (.[2]["content-type"][0] | split(";")[0] | ascii_downcase) == "application/json" and
    .[0] == {"ready":true} and .[2]["cache-control"][0] == "no-store"'
```

Configurez les clients S3 avec `https://s3.example.com` comme point de terminaison et activez l’adressage de type chemin (path-style). Ouvrez `https://console.example.com/rustfs/console/` pour vous connecter à la Console.

Après avoir remplacé le certificat, vérifiez la configuration et [rechargez Nginx](https://nginx.org/en/docs/control.html). Les anciens processus continuent de traiter les connexions actives. Attendez la fin des transferts longs et des flux SSE avant d’arrêter un serveur en amont.

```bash
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload
```

## Upstreams multi-nœuds

Pour un déploiement RustFS distribué, remplacez le serveur unique de chaque upstream par tous les nœuds RustFS :

```nginx title="sites/rustfs.conf"
upstream rustfs_s3 {
    least_conn;
    server node1.example.net:9000;
    server node2.example.net:9000;
    server node3.example.net:9000;
    server node4.example.net:9000;
  keepalive 32;
}

upstream rustfs_console {
    ip_hash;
    server node1.example.net:9001;
    server node2.example.net:9001;
    server node3.example.net:9001;
    server node4.example.net:9001;
  keepalive 16;
}
```

Lors d’une connexion par OpenID Connect (OIDC), le nœud qui a émis `state` doit aussi recevoir le rappel. Conservez la même adresse client et la même liste de serveurs en amont pour `ip_hash` jusqu’à la fin de l’authentification. Sur tous les nœuds, attribuez à `RUSTFS_BROWSER_REDIRECT_URL` la même URL publique de la console. Conservez l’URL de rappel exacte enregistrée auprès du fournisseur, y compris le port externe et le préfixe du chemin. Laissez le port `9000` ouvert entre les nœuds pour les appels RPC internes.

## Étapes suivantes

- [Configurer un client S3](/fr/developer/examples/aws-cli)
- [Activer les URL de compartiment (bucket) en adressage de type hôte virtuel](/fr/integration/virtual)
- [Consulter les points de terminaison de contrôle d’intégrité et d’état de préparation](/fr/operations/status-check)