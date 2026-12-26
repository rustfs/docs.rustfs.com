---
title: "Envoy"
description: "Déployez RustFS derrière Envoy avec une terminaison TLS pour l’API S3 et la Console."
---

Utilisez **Envoy** pour assurer la terminaison TLS et acheminer des noms d’hôte distincts vers l’API S3 et la Console de RustFS. Ce déploiement exécute Envoy et une instance RustFS à nœud unique sur un même réseau Docker. Vous avez besoin de Docker Engine, de deux enregistrements DNS et d’un certificat TLS qui couvre les deux noms d’hôte (ce guide utilise un certificat auto-signé pour les tests).

Ce guide utilise ces noms d’hôte d’exemple :

- `s3.example.com` pour l’API S3
- `console.example.com` pour la Console

Remplacez-les par des noms d’hôte qui pointent vers l’hôte Docker.

Réservez l’accès à `console.example.com` aux clients de confiance. Ces exemples supposent un contrôle de disponibilité propre à l’administration. Pour une ancienne installation, consultez les consignes de [routage TLS et de migration des contrôles](./index.md).

:::warning[Servir l’API S3 depuis le chemin racine]

Ne publiez pas l’API S3 sous un chemin tel que `/s3/`. AWS Signature Version 4 inclut le chemin et l’hôte de la requête, de sorte que la réécriture de l’une ou l’autre de ces valeurs peut invalider les requêtes signées. Envoy transmet l’en-tête `Host` entrant sans le modifier, ce qui conserve la validité des signatures.

:::

## 1. Créer les répertoires de déploiement

Créez les répertoires de la configuration Envoy et du certificat TLS :

```bash
mkdir -p rustfs-envoy/certs
cd rustfs-envoy
```

Pour les tests locaux, générez un certificat auto-signé qui couvre les deux noms d’hôte :

```bash
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout certs/privkey.pem -out certs/fullchain.pem -days 30 \
  -subj "/CN=*.example.com" \
  -addext "subjectAltName=DNS:s3.example.com,DNS:console.example.com"
```

L’image exécute Envoy sous le compte `envoy`. Sur l’hôte Docker Linux, relevez l’UID de ce compte dans l’image et attribuez-lui la propriété de la clé privée. Avec les permissions `0600`, seul le propriétaire peut lire ou écrire la clé.

```bash
envoy_uid="$(docker run --rm --entrypoint id envoyproxy/envoy:v1.34-latest -u envoy)"
chmod a+x certs
chmod a+r certs/fullchain.pem
sudo chmod 600 certs/privkey.pem
sudo chown "$envoy_uid" certs/privkey.pem
```

## 2. Configurer Envoy

Créez la configuration avec un écouteur HTTPS et deux hôtes virtuels. Les délais d’expiration des routes sont désactivés (`timeout: 0s`) afin que les longs chargements S3 en flux ne soient pas interrompus :

```yaml title="envoy.yaml"
static_resources:
  listeners:
  - name: https
    address: {socket_address: {address: 0.0.0.0, port_value: 8443}}
    filter_chains:
    - transport_socket:
        name: envoy.transport_sockets.tls
        typed_config:
          "@type": type.googleapis.com/envoy.extensions.transport_sockets.tls.v3.DownstreamTlsContext
          common_tls_context:
            tls_certificates:
            - certificate_chain: {filename: /certs/fullchain.pem}
              private_key: {filename: /certs/privkey.pem}
      filters:
      - name: envoy.filters.network.http_connection_manager
        typed_config:
          "@type": type.googleapis.com/envoy.extensions.filters.network.http_connection_manager.v3.HttpConnectionManager
          stat_prefix: rustfs_https
          route_config:
            virtual_hosts:
            - name: s3
              domains: ["s3.example.com", "s3.example.com:*"]
              routes:
              - match: {prefix: "/"}
                route: {cluster: rustfs_s3, timeout: 0s}
            - name: console
              domains: ["console.example.com", "console.example.com:*"]
              routes:
              - match: {prefix: "/"}
                route: {cluster: rustfs_console, timeout: 0s}
          http_filters:
          - name: envoy.filters.http.router
            typed_config:
              "@type": type.googleapis.com/envoy.extensions.filters.http.router.v3.Router
  clusters:
  - name: rustfs_s3
    connect_timeout: 5s
    type: STRICT_DNS
    lb_policy: ROUND_ROBIN
    common_lb_config:
      healthy_panic_threshold: {value: 0}
    health_checks:
    - timeout: 5s
      interval: 10s
      unhealthy_threshold: 3
      healthy_threshold: 2
      http_health_check: {path: /health/ready}
    load_assignment:
      cluster_name: rustfs_s3
      endpoints:
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: rustfs, port_value: 9000}}}
  - name: rustfs_console
    connect_timeout: 5s
    type: STRICT_DNS
    lb_policy: ROUND_ROBIN
    common_lb_config:
      healthy_panic_threshold: {value: 0}
    health_checks:
    - timeout: 5s
      interval: 10s
      unhealthy_threshold: 3
      healthy_threshold: 2
      http_health_check: {path: /health/ready}
    load_assignment:
      cluster_name: rustfs_console
      endpoints:
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: rustfs, port_value: 9001}}}
```

Les entrées de domaine `host:*` sont importantes : sur les ports non standard, les clients envoient `Host: s3.example.com:8443`, et Envoy fait correspondre l’autorité en incluant le port.

## 3. Démarrer Envoy

Exécutez Envoy sur le même réseau Docker que RustFS, en ne publiant que le port du proxy :

```bash
docker run -d --name envoy --network oo-rustfs_default -p 8443:8443 \
  -v "$PWD/envoy.yaml":/envoy.yaml:ro \
  -v "$PWD/certs":/certs:ro \
  envoyproxy/envoy:v1.34-latest -c /envoy.yaml
```

## 4. Vérifier les deux points de terminaison

Vérifiez séparément la disponibilité de S3 et de l’administration avec curl et jq. Chaque commande doit afficher `true`.

```bash
curl -fsS --max-time 5 --cacert certs/fullchain.pem --resolve s3.example.com:8443:127.0.0.1 -H 'Cache-Control: no-cache' \
  -w '\n%{http_code}\n%{header_json}' https://s3.example.com:8443/health/ready |
  jq -se 'length == 3 and .[1] == 200 and (.[2].age // ["0"]) == ["0"] and
    (.[2]["content-type"][0] | split(";")[0] | ascii_downcase) == "application/json" and
    .[0].status == "ok" and .[0].ready == true'

curl -fsS --max-time 5 --cacert certs/fullchain.pem --resolve console.example.com:8443:127.0.0.1 -H 'Cache-Control: no-cache' \
  -w '\n%{http_code}\n%{header_json}' https://console.example.com:8443/health/ready |
  jq -se 'length == 3 and .[1] == 200 and (.[2].age // ["0"]) == ["0"] and
    (.[2]["content-type"][0] | split(";")[0] | ascii_downcase) == "application/json" and
    .[0] == {"ready":true} and .[2]["cache-control"][0] == "no-store"'
```

`-k` omet la validation du certificat, car le certificat est auto-signé ; avec un certificat de confiance, omettez cette option.

## 5. Envoyer des requêtes S3 signées via Envoy

Dirigez n’importe quel client S3 vers le proxy comme s’il s’agissait de RustFS. Configurez le client avec `https://s3.example.com:8443` comme point de terminaison et l’adressage de type chemin (path-style) ; lorsque le certificat du proxy est de confiance, les requêtes signées AWS Signature Version 4 passent sans modification. Pour un essai rapide en HTTP non chiffré, ajoutez un écouteur HTTP sur le port 8080 avec le même routage d’hôtes virtuels que l’écouteur HTTPS, puis utilisez le point de terminaison `http://s3.example.com:8080` :

```bash
rc alias set rustfs-envoy http://s3.example.com:8080 <your-access-key> <your-secret-key>
rc ls rustfs-envoy/rclone-demo/
```

```text
[                   ]         0B seed/
[2026-09-29 11:12:41]        5 B write-test.txt
```

Les signatures sont validées, car Envoy transmet l’en-tête `Host` d’origine à RustFS.

## Backends multi-nœuds

Pour un déploiement RustFS distribué, ajoutez chaque nœud au cluster S3 :

```yaml title="envoy.yaml"
  - name: rustfs_s3
    connect_timeout: 5s
    type: STRICT_DNS
    lb_policy: ROUND_ROBIN
    common_lb_config:
      healthy_panic_threshold: {value: 0}
    health_checks:
    - timeout: 5s
      interval: 10s
      unhealthy_threshold: 3
      healthy_threshold: 2
      http_health_check: {path: /health/ready}
    load_assignment:
      cluster_name: rustfs_s3
      endpoints:
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: node1, port_value: 9000}}}
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: node2, port_value: 9000}}}
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: node3, port_value: 9000}}}
      - lb_endpoints:
        - endpoint: {address: {socket_address: {address: node4, port_value: 9000}}}
```

Le cluster de la Console suit le même schéma sur le port `9001`.

## Dépannage

### `Failed to load incomplete private key from path`

Vérifiez que l’UID du propriétaire de `certs/privkey.pem` correspond à celui obtenu à l’étape 1 et que les permissions sont `0600`. Réexécutez les commandes de cette étape sur l’hôte Docker pour rétablir la propriété et les permissions.

### Les routes renvoient `404` avec les noms d’hôte corrects

Envoy fait correspondre l’autorité en incluant le port. Ajoutez les variantes `host:*` à la liste `domains` de chaque hôte virtuel, comme dans la configuration ci-dessus.

### `Access Denied` renvoyé par RustFS pour les requêtes transmises

Vérifiez que le proxy ne réécrit ni le chemin ni l’en-tête `Host`. Les requêtes signées doivent atteindre RustFS avec le nom d’hôte utilisé par le client pour la signature.

## Étapes suivantes

- [Configurer un client S3](/fr/developer/examples/aws-cli)
- [Activer les URL de compartiment (bucket) en adressage de type hôte virtuel](/fr/integration/virtual)
- [Consulter les points de terminaison de contrôle d’intégrité et d’état de préparation](/fr/operations/status-check)
