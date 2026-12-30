---
title: "GitLab"
description: "Konfigurieren Sie GitLab als OpenID-Connect-Identitätsanbieter für das Single Sign-On der RustFS Console."
---

RustFS lässt sich über den OpenID-Connect-Ablauf Authorization Code Flow (OIDC) mit **GitLab** verbinden. Die Beispiele auf dieser Seite verwenden die standardmäßige RustFS-Provider-ID `default`.

## Anforderungen

Bereiten Sie vor dem Beginn Folgendes vor:

- Eine [installierte GitLab-Instanz](https://about.gitlab.com/install/) und Zugriff auf ihren Administrationsbereich.
- Eine per HTTPS aus einem vertrauenswürdigen Netzwerk erreichbare Console.
- Eine RustFS-Richtlinie mit den für GitLab-Benutzer erforderlichen Rechten.

## Überblick

Der Anmeldeablauf im Browser ist:

1. RustFS sendet eine Authorization-Code-Anfrage mit einer S256-Challenge nach Proof Key for Code Exchange (PKCE).
2. GitLab authentifiziert den Benutzer und leitet den Browser mit `code` und `state` zu RustFS zurück.
3. RustFS tauscht den Code am Token-Endpunkt von GitLab ein.
4. RustFS prüft Signatur, Aussteller, Zielgruppe, Ablauf und Nonce des ID-Tokens.
5. RustFS weist die konfigurierte lokale Richtlinie der Identitäts- und Zugriffsverwaltung (IAM) zu und stellt temporäre Zugangsdaten für die Console-Sitzung aus.

GitLab authentifiziert den Benutzer; die RustFS-Richtlinien autorisieren S3- und Verwaltungsoperationen.

Die Beispiele verwenden die folgenden Werte. Ersetzen Sie Hostnamen und Client-Secret für Ihre Umgebung:

| Einstellung | Beispiel |
| --- | --- |
| GitLab-Issuer | `https://gitlab.example.com` |
| GitLab-Anwendungs-ID | `<gitlab-application-id>` |

## Konfiguration

### GitLab konfigurieren

#### OAuth-Anwendung anlegen

1. Melden Sie sich bei GitLab als Administrator an.
2. Öffnen Sie **Admin Area** (Administrationsbereich), wählen Sie **Applications** (Anwendungen) und wählen Sie **New application** (Neue Anwendung).
3. Geben Sie `RustFS OIDC` als Anwendungsnamen ein.
4. **Redirect URI** — Verwenden Sie exakt die vom Betreiber dieser Console bereitgestellte HTTPS-Weiterleitungs-URI. Sie muss im Browser der Benutzer erreichbar sein. Verwenden Sie keine Platzhalter.
5. Aktivieren Sie **Confidential** (Vertraulich).
6. Lassen Sie **Trusted** deaktiviert, wenn Benutzer den Zugriff bestätigen sollen.
7. Wählen Sie die Scopes `openid`, `profile` und `email`.
8. Speichern Sie die Anwendung und kopieren Sie die erzeugte Anwendungs-ID und das Secret.

Einzelheiten zur Verwaltung von Anwendungen finden Sie in der [GitLab-Dokumentation zum OAuth-Provider](https://docs.gitlab.com/integration/oauth_provider/).

### RustFS konfigurieren

1. Öffnen Sie in der Console **OIDC-Einstellungen** und wählen Sie **Anbieter hinzufügen**. Ist `default` bereits vorhanden, wählen Sie diesen Eintrag aus. Über Umgebungsvariablen verwaltete Anbieter sind schreibgeschützt.
2. Geben Sie bei einem neuen Anbieter für **Anbieter-ID** den Wert `default` ein. Setzen Sie **Anzeigename** auf `GitLab` und schalten Sie **Aktiviert** ein.
3. Tragen Sie unter **Konfigurations-URL** die Discovery-URL ein, etwa `https://gitlab.example.com/.well-known/openid-configuration`. Übernehmen Sie **Client-ID** und **Client-Secret** aus GitLab. Setzen Sie **Scopes** auf `openid,profile,email`.
4. Deaktivieren Sie **Dynamische Redirect-URI verwenden**. Tragen Sie unter **Redirect-URI** genau die in GitLab registrierte URI ein.
5. Geben Sie unter **Rollenrichtlinie** den Namen einer geeigneten Richtlinie ein. Sie gilt für alle Benutzer, die sich über diesen Anbieter anmelden.
6. Wählen Sie **Validieren**. Beheben Sie Fehler bei der Erkennung oder der Zertifikatsprüfung und wählen Sie **Speichern**. Starten Sie RustFS bei entsprechender Aufforderung vor dem Anmeldetest neu.

Bewahren Sie bei einem Reverse-Proxy oder Load Balancer die Query-Parameter des Callbacks auf und leiten Sie Autorisierungs- und Callback-Anfragen an denselben RustFS-Knoten. Der laufende OIDC-`state` gilt nur auf diesem Knoten.

## Überprüfung

Prüfen Sie unter **OIDC-Einstellungen**, ob `default` aktiviert ist und der Aussteller mit `https://gitlab.example.com` übereinstimmt. Die Konfiguration lässt sich auch mit `rc` prüfen.

Die Beispiele verwenden den [`rc`-Alias](/operations/rc) `local`. Geben Sie die Verwaltungsadresse mit `--admin-endpoint` an.

```bash
rc admin idp openid list local
rc admin idp openid get local default
```

### Console-Anmeldung testen

Wählen Sie auf der Anmeldeseite der Console **GitLab** aus.

![Anmeldeseite der RustFS Console mit der Option Login with GitLab](./images/rustfs-console-gitlab-oidc.png)

Prüfen Sie den vollständigen Ablauf:

1. Der Browser wird zu GitLab weitergeleitet.
2. Der Benutzer meldet sich an und autorisiert die Anwendung, wenn er dazu aufgefordert wird.
3. GitLab leitet zur RustFS-Callback-URL weiter und übergibt `code` und `state`.
4. RustFS prüft das ID-Token und legt die Console-Sitzung an.
5. Die Console öffnet sich mit der konfigurierten RustFS-Richtlinie.

Vergleichen Sie bei einem Umleitungsfehler die **Redirect URI** in GitLab und **Redirect-URI** in der Console einschließlich Schema, Hostname, Port und Pfad.

## Nächste Schritte

- Lesen Sie [Benutzer, Gruppen und Richtlinien](../iam/policies.md), bevor Sie die Richtlinie auswählen, die GitLab-Benutzern zugewiesen wird.
- Beachten Sie die [Zugriffshinweise für die Console](/administration/console) und beschränken Sie den Zugriff auf vertrauenswürdige Netzwerke.
