---
title: "Keycloak"
description: "Konfigurieren Sie Keycloak als OpenID-Connect-Identitätsanbieter für das Single Sign-On der RustFS Console."
---

RustFS lässt sich über den OpenID-Connect-Ablauf Authorization Code Flow (OIDC) mit **Keycloak** verbinden. Die Beispiele auf dieser Seite verwenden die standardmäßige RustFS-Provider-ID `default`.

## Überblick

Der Anmeldeablauf im Browser ist:

1. RustFS sendet eine Authorization-Code-Anfrage mit einer S256-Challenge nach Proof Key for Code Exchange (PKCE).
2. Keycloak authentifiziert den Benutzer und leitet den Browser mit `code` und `state` zu RustFS zurück.
3. RustFS tauscht den Code am Token-Endpunkt von Keycloak ein.
4. RustFS prüft Signatur, Aussteller, Zielgruppe, Ablauf und Nonce des ID-Tokens.
5. RustFS ordnet Claim-Werte des ID-Tokens lokalen Richtlinien der Identitäts- und Zugriffsverwaltung (IAM) von RustFS zu und stellt temporäre Zugangsdaten für die Console-Sitzung aus.

Keycloak authentifiziert den Benutzer; die RustFS-Richtlinien autorisieren S3- und Verwaltungsoperationen. RustFS verwendet die Keycloak Authorization Services nicht für die Autorisierung von Objekten oder der Console.

Die Beispiele verwenden die folgenden Werte. Ersetzen Sie Hostnamen und Client-Secret für Ihre Umgebung:

| Einstellung | Beispiel |
| --- | --- |
| Keycloak-Realm | `rustfs` |
| Keycloak-Issuer | `https://keycloak.example.com/realms/rustfs` |
| Keycloak-Client-ID | `rustfs-console` |

## Konfiguration

### Keycloak konfigurieren

#### Realm und Client anlegen

1. Öffnen Sie die Keycloak Admin Console und legen Sie den Realm `rustfs` an oder wählen Sie ihn aus.
2. Öffnen Sie **Clients** und legen Sie einen OpenID-Connect-Client mit der Client-ID `rustfs-console` an.
3. Aktivieren Sie **Client authentication** und **Standard flow**.
4. Deaktivieren Sie nicht verwendete Flows, darunter **Implicit flow**, **Direct access grants** und **Service accounts roles**.
5. **Valid redirect URIs** — Verwenden Sie exakt die vom Betreiber dieser Console bereitgestellte HTTPS-Weiterleitungs-URI. Sie muss im Browser der Benutzer erreichbar sein. Verwenden Sie keine Platzhalter.
6. Geben Sie für **Web origins** den vertrauenswürdigen Ursprung der Console ein (nur Schema, Host und Port).
7. Setzen Sie **Proof Key for Code Exchange Code Challenge Method** auf `S256`.
8. Speichern Sie den Client und kopieren Sie sein Secret aus **Credentials**.

RustFS sendet das Client-Secret im Body der Token-Anfrage. Wenden Sie keine Keycloak-Client-Richtlinie an, die `client_secret_post` deaktiviert.

#### Keycloak-Gruppen auf RustFS-Richtlinien abbilden

RustFS ordnet Werte im Claim `groups` des ID-Tokens den Namen der RustFS-Richtlinien zu. Legen Sie Keycloak-Gruppen an, die zu den Richtlinien Ihrer Benutzer passen, etwa `consoleAdmin`, `readwrite` oder `readonly`, und weisen Sie den Benutzern diese Gruppen zu.

Fügen Sie einem eigenen Client-Scope einen Mapper **Group Membership** hinzu und hängen Sie ihn an `rustfs-console` an:

| Mapper-Feld | Wert |
| --- | --- |
| Name | `rustfs-groups` |
| Token Claim Name | `groups` |
| Full group path | Off |
| Add to ID token | On |
| Add to access token | On |
| Add to userinfo | On |
| Multivalued | On |

Lassen Sie **Full group path** deaktiviert. Ein Wert wie `/consoleAdmin` entspricht nicht der RustFS-Richtlinie `consoleAdmin`.

:::note[Keycloak-Rollen verwenden]

Wenn Sie Realm- oder Client-Rollen statt Gruppen verwenden, fügen Sie einen Rollen-Mapper hinzu, der ein flaches `roles`-Array auf oberster Ebene ausgibt. RustFS wertet den verschachtelten Claim `realm_access.roles` von Keycloak nicht aus.

:::

### RustFS konfigurieren

1. Öffnen Sie in der Console **OIDC-Einstellungen** und wählen Sie **Anbieter hinzufügen**. Ist `default` bereits vorhanden, wählen Sie diesen Eintrag aus. Über Umgebungsvariablen verwaltete Anbieter sind schreibgeschützt.
2. Geben Sie bei einem neuen Anbieter für **Anbieter-ID** den Wert `default` ein. Setzen Sie **Anzeigename** auf `Keycloak` und schalten Sie **Aktiviert** ein.
3. Tragen Sie unter **Konfigurations-URL** die Discovery-URL ein, etwa `https://keycloak.example.com/realms/rustfs/.well-known/openid-configuration`. Übernehmen Sie **Client-ID** und **Client-Secret** aus Keycloak. Setzen Sie **Scopes** auf `openid,profile,email`.
4. Deaktivieren Sie **Dynamische Redirect-URI verwenden**. Tragen Sie unter **Redirect-URI** genau die in Keycloak registrierte URI ein.
5. Setzen Sie **Gruppen-Claim** passend zum Mapper auf `groups`. Beim Rollen-Mapper setzen Sie **Rollen-Claim** auf `roles`. Lassen Sie **Rollenrichtlinie** für individuelle Zuordnungen leer.
6. Wählen Sie **Validieren**. Beheben Sie Fehler bei der Erkennung oder der Zertifikatsprüfung und wählen Sie **Speichern**. Starten Sie RustFS bei entsprechender Aufforderung vor dem Anmeldetest neu.

:::note[Keycloak in einem privaten Netzwerk]

Wenn Keycloak zu einer privaten oder Loopback-IP-Adresse aufgelöst wird, fügen Sie dessen Origin zu `RUSTFS_OUTBOUND_ALLOW_ORIGINS` in der Dienstumgebung von RustFS hinzu. Beispiel für einen Docker-Dienst namens `kc` auf Port `8080`:

```ini
RUSTFS_OUTBOUND_ALLOW_ORIGINS="http://kc:8080"
```

Verwenden Sie `scheme://host:port` ohne einen Pfad wie `/realms/rustfs`. Trennen Sie mehrere Origins durch Kommas. Nehmen Sie auch andere private Origins auf, die `jwks_uri` oder `token_endpoint` im Discovery-Dokument verwenden. Starten Sie RustFS nach der Änderung neu. Öffentliche Endpunkte, die zu öffentlichen IP-Adressen aufgelöst werden, benötigen diese Freigabeliste nicht.

Ohne die erforderliche Freigabeliste schlägt die Discovery beim Start fehl. Der Provider ist dann für die Console-Anmeldung und für STS nicht verfügbar, auch wenn seine Konfiguration `enabled: true` anzeigt.

:::

Hinter einem Reverse-Proxy oder Load Balancer müssen Sie die Query-Parameter des Callbacks beibehalten und die Autorisierungs- und Callback-Anfragen an denselben RustFS-Knoten leiten. Der laufende OIDC-`state` gilt nur für diesen Knoten.

## Überprüfung

Prüfen Sie unter **OIDC-Einstellungen**, ob `default` aktiviert ist und der Aussteller mit `https://keycloak.example.com/realms/rustfs` übereinstimmt. Die Konfiguration lässt sich auch mit `rc` prüfen.

Die Beispiele verwenden den [`rc`-Alias](/operations/rc) `local`. Geben Sie die Verwaltungsadresse mit `--admin-endpoint` an.

```bash
rc admin idp openid list local
rc admin idp openid get local default
```

### Console-Anmeldung testen

Wählen Sie auf der Anmeldeseite der Console **Keycloak** aus.

Prüfen Sie den vollständigen Ablauf:

1. Der Browser wird zu Keycloak weitergeleitet.
2. Der Benutzer meldet sich an.
3. Keycloak leitet zur RustFS-Callback-URL weiter und übergibt `code` und `state`.
4. RustFS prüft das ID-Token und legt die Console-Sitzung an.
5. Die Console öffnet sich mit den Berechtigungen, die aus dem Claim `groups` oder `roles` des Benutzers zugeordnet wurden.

Wenn die Authentifizierung gelingt, der Zugriff aber verweigert wird, prüfen Sie, ob das ID-Token einen flachen Claim `groups` oder `roles` enthält und ob jeder Wert genau dem Namen einer vorhandenen RustFS-Richtlinie entspricht.

## Nächste Schritte

- Lesen Sie [Benutzer, Gruppen und Richtlinien](../iam/policies.md), bevor Sie Keycloak-Gruppen zuweisen.
- Beachten Sie die [Zugriffshinweise für die Console](/administration/console) und beschränken Sie den Zugriff auf vertrauenswürdige Netzwerke.
