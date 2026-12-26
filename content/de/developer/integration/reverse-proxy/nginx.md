---
title: "Nginx"
description: "Stellen Sie RustFS hinter Nginx mit getrennten HTTPS-Endpunkten für die S3-API und die Console bereit."
---

Verwenden Sie **Nginx**, um TLS zu terminieren und getrennte Hostnamen zur RustFS-S3-API und zur Console (Weboberfläche) zu leiten. In dieser Bereitstellung betreiben Sie Nginx und eine RustFS-Instanz mit einem Knoten unter Docker Compose. Sie benötigen Docker Engine, Docker Compose, zwei DNS-Einträge und ein TLS-Zertifikat, das beide Hostnamen abdeckt.

Diese Anleitung verwendet die folgenden Beispiel-Hostnamen:

- `s3.example.com` für die S3-API
- `console.example.com` für die Console

Ersetzen Sie sie durch Hostnamen, die auf den Docker-Host zeigen.

Beschränken Sie den Zugriff auf `console.example.com` auf vertrauenswürdige Clients. Die Beispiele setzen eine eigene Bereitschaftsprüfung für die Verwaltung voraus. Beachten Sie bei älteren Installationen die Hinweise zu [TLS-Routing und Umstellung der Prüfungen](./index.md).

:::warning[S3 unter dem Wurzelpfad bereitstellen]

Veröffentlichen Sie die S3-API nicht unter einem Pfad wie `/s3/`. AWS Signature Version 4 enthält den Anfragepfad und den Host, daher kann das Umschreiben eines der beiden Werte signierte Anfragen ungültig machen.

:::

## 1. Die Bereitstellungsverzeichnisse anlegen

Legen Sie Verzeichnisse für die Nginx-Konfiguration und das TLS-Zertifikat an:

```bash
mkdir -p rustfs-nginx/sites rustfs-nginx/certs
cd rustfs-nginx
```

Kopieren Sie Ihre Zertifikatskette und den privaten Schlüssel nach `certs/`:

```text
rustfs-nginx/
├── certs/
│   ├── fullchain.pem
│   └── privkey.pem
└── sites/
```

Schränken Sie den Zugriff auf den privaten Schlüssel ein:

```bash
chmod 600 certs/privkey.pem
```

## 2. RustFS-Zugangsdaten setzen

Legen Sie eine Umgebungsdatei an und ersetzen Sie beide Platzhalter für die Zugangsdaten:

```ini title=".env"
RUSTFS_ACCESS_KEY=<your-access-key>
RUSTFS_SECRET_KEY=<your-secret-key>
```

Nehmen Sie diese Datei nicht in die Versionsverwaltung auf.

## 3. Nginx konfigurieren

Signieren Sie Anfragen für den öffentlichen HTTPS-Endpunkt. Port `80` leitet nur `GET` und `HEAD` für die Konsoleneinstiege `/` und `/rustfs/console/` ohne Abfrageparameter um. Die Zuordnung lässt nur die aufgeführten Hostnamen und Ports zu. Wenn Sie einen anderen öffentlichen Port nutzen, ändern Sie die Zuordnung und den veröffentlichten Port gemeinsam.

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

[Nginx](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) setzt `Host` standardmäßig auf `$proxy_host`. Hier leitet Nginx den geprüften Wert von `$http_host` einschließlich eines explizit angegebenen Ports weiter. Verwenden Sie `proxy_pass` ohne URI und verzichten Sie auf Umschreibungen. So erreichen der signierte Pfad, aufeinanderfolgende Schrägstriche und die kodierten Abfrageparameter RustFS unverändert. Der vorgeschaltete Proxy erstellt die Weiterleitungsheader anhand der Verbindung neu. Clients können damit keinen Upstream auswählen.

Beide Endpunkte übertragen Anfragen und Antworten als Datenstrom. Die Grenze von `16k` gilt nur für die JSON-Anfrage von `CreateUpload`. Für Medien und S3 überlässt `client_max_body_size 0` die Größenprüfung RustFS. Mit `proxy_next_upstream off` sendet Nginx die Anfrage bei einem Fehler nicht erneut an einen anderen Knoten. Die Konsole unterstützt auch WebSocket-Upgrades. Stellen Sie für Server-Sent Events (SSE) `proxy_read_timeout` auf einen Wert über dem längsten erwarteten Abstand zwischen Ereignissen oder Heartbeats ein.

## 4. Die Compose-Datei anlegen

Legen Sie die Bereitstellungsdefinition an:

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

Nur Nginx veröffentlicht Host-Ports. RustFS vertraut den vom Nginx-Container unter `172.28.0.2` weitergeleiteten Adressen. Bei einer Überschneidung mit einem anderen Netz ändern Sie das Subnetz, `ipv4_address` und `RUSTFS_TRUSTED_PROXY_NETWORKS` gemeinsam. Lassen Sie die Ports `9000` und `9001` nur intern erreichbar.

## 5. Die Bereitstellung prüfen und starten

Prüfen Sie beide Konfigurationsdateien, bevor Sie die Dienste starten:

```bash
docker compose config
docker compose up -d rustfs
docker compose run --rm --no-deps nginx nginx -t
```

Starten Sie Nginx und prüfen Sie beide Dienste:

```bash
docker compose up -d nginx
docker compose ps
```

Compose startet den Proxy, sobald RustFS gestartet ist. Überwachen Sie die Backends getrennt und prüfen Sie bei Fehlern die Protokolle.

```bash
docker compose logs nginx
docker compose logs rustfs
```

## 6. Beide Endpunkte prüfen

Prüfen Sie die Bereitschaft von S3 und Verwaltung getrennt mit curl und jq. Beide Befehle müssen `true` ausgeben.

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

Konfigurieren Sie S3-Clients mit `https://s3.example.com` als Endpunkt und aktivieren Sie pfadbasierte Adressierung (Path-Style). Öffnen Sie `https://console.example.com/rustfs/console/`, um sich an der Console anzumelden.

Prüfen Sie nach einem Zertifikatswechsel die Konfiguration und [laden Sie Nginx neu](https://nginx.org/en/docs/control.html). Die bisherigen Worker-Prozesse bedienen bestehende Verbindungen weiter. Warten Sie vor dem Abschalten eines Upstreams, bis lange Übertragungen und SSE-Verbindungen beendet sind.

```bash
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload
```

## Upstreams mit mehreren Knoten

Ersetzen Sie für eine verteilte RustFS-Bereitstellung den einzelnen Server in jedem Upstream durch alle RustFS-Knoten:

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

Bei der Anmeldung über OpenID Connect (OIDC) muss der Knoten, der `state` ausgegeben hat, auch den Callback erhalten. Behalten Sie die Clientadresse und die Upstream-Liste für `ip_hash` bis zum Abschluss der Anmeldung bei. Setzen Sie `RUSTFS_BROWSER_REDIRECT_URL` auf allen Knoten auf dieselbe öffentliche URL der Konsole. Behalten Sie die beim Anbieter registrierte Callback-URL einschließlich des externen Ports und des Pfadpräfixes bei. Halten Sie Port `9000` zwischen den Knoten für interne RPC-Aufrufe offen.

## Nächste Schritte

- [Einen S3-Client konfigurieren](/de/developer/examples/aws-cli)
- [Bucket-URLs mit Adressierung im Virtual-Hosted-Stil aktivieren](/de/integration/virtual)
- [Endpunkte für Integritätsprüfung und Bereitschaft prüfen](/de/operations/status-check)
