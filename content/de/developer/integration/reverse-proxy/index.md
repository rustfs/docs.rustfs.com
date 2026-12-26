---
title: "Reverse-Proxy"
description: "Wählen und konfigurieren Sie einen Reverse-Proxy für die RustFS-S3-API und die Console."
---

Verwenden Sie einen Reverse-Proxy, um die **RustFS**-S3-API und die Console (Weboberfläche) über verwaltete Hostnamen und TLS-Endpunkte bereitzustellen.

Wir empfehlen getrennte Hostnamen für die S3-API auf Port `9000` und die Console auf Port `9001`. Stellen Sie die S3-API unter dem Wurzelpfad ihres Hostnamens bereit, weil S3-Clients den Anfragepfad signieren.

## TLS nach Servernamen weiterleiten

Bei TLS-Passthrough kann der Proxy keine HTTP-Pfade auswerten. Leiten Sie Verbindungen anhand der Server Name Indication (SNI) weiter. Jedes Backend benötigt ein Zertifikat für seinen öffentlichen Hostnamen. Das Nginx-Beispiel erfordert die Module Stream und SSL Preread und ersetzt den HTTPS-Listener auf demselben Port. Bei fehlender oder unbekannter SNI schließt Nginx die Verbindung, bevor sie RustFS erreicht.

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

Wenn Sie TLS am Proxy terminieren und die Backends über HTTPS ansprechen, prüfen Sie für jedes Backend die ausstellende Zertifizierungsstelle und den DNS-Namen im Zertifikat. Verwenden Sie diesen Namen für die SNI zum Backend und für die Integritätsprüfungen. Behalten Sie bei signierten Anfragen den ursprünglichen HTTP-Header `Host` einschließlich der Portangabe bei. Ersetzen Sie im Console-Block der [Nginx-Anleitung](./nginx.md) die Direktive `proxy_pass` durch die folgenden Direktiven. Verwenden Sie im S3-Block den Zertifikatsnamen und das Backend für S3.

```nginx
proxy_ssl_server_name on;
proxy_ssl_name management.internal.example.com;
proxy_ssl_verify on;
proxy_ssl_trusted_certificate /etc/nginx/certs/backend-ca.pem;
proxy_pass https://rustfs_console;
```

## Integritätsprüfungen schrittweise umstellen

Prüfen Sie beide Ports jedes Knotens direkt mit `GET /health/ready`. Erwarten Sie eine aktuelle JSON-Antwort mit HTTP `200`. Auf Port `9000` zeigen `status: ok` und `ready: true` die Speicherbereitschaft an. Bei Versionen mit eigener Bereitschaftsprüfung für die Verwaltung liefert Port `9001` nur `{"ready":true}` mit `Cache-Control: no-store`, auch bei deaktivierter Console. Weisen Sie Weiterleitungen, HTML und veraltete Antworten zurück. Entfernen Sie ein fehlerhaftes Ziel nur aus dem betroffenen Pool.

Belassen Sie ältere Knoten mit ihrer bisherigen Prüfung in einem eigenen Pool. Bei aktivierter Console prüft `/rustfs/console/health` in RustFS 1.1.0 die Erreichbarkeit des Prozesses. Unter `http://localhost:9001/health/ready` können Speicherdetails erscheinen. HTTP `200` allein kennzeichnet die neue Prüfung daher nicht. Prüfen Sie zunächst einen aktualisierten Knoten und stellen Sie die Pools einzeln um. Behalten Sie die alten Ziele bei, bis signierte Leseanfragen über beide Zugänge erfolgreich sind. Wechseln Sie bei fehlender Bereitschaft nicht automatisch zur Lebenszeichenprüfung.

## Unterstützte Anleitungen

- [Nginx](./nginx.md)
- [Traefik](./traefik.md)
- [Caddy](./caddy.md)
- [HAProxy](./haproxy.md)
- [Envoy](./envoy.md)
- [Apache HTTP Server](./httpd.md)

## Zugehörige Konfiguration

Siehe [Virtual-Host-Zugriff](/de/integration/virtual), wenn Clients Buckets über URLs mit Adressierung im Virtual-Hosted-Stil ansprechen.
