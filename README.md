# Bilan-Dokumente: Einrichtung

Statische Web-App ohne eigenen Server. Dokumente gehen direkt vom iPhone nach OneDrive.
Welche Kacheln es gibt, steht in OneDrive in der Datei `Bilan/kacheln.json`.

## 1. App bei Microsoft registrieren (einmalig)

1. https://entra.microsoft.com öffnen, dann **App-Registrierungen** und **Neue Registrierung**.
2. Name: `Bilan-Dokumente`. Kontotyp: nur das eigene Verzeichnis (Single tenant). **Registrieren**.
3. **Authentifizierung**, **Umleitungs-URI hinzufügen**, **Single-Page-Anwendung**. Als Adresse genau die Adresse der App eintragen, mit Schrägstrich am Ende, z. B. `https://empyreum01kay-max.github.io/bilan-app/`.
4. **API-Berechtigungen**, **Berechtigung hinzufügen**, **Microsoft Graph**, **Delegierte Berechtigungen**, `Files.ReadWrite` und `Mail.Send` anhaken. Danach **Administratorzustimmung erteilen**.
5. Aus der **Übersicht** die Anwendungs-ID (Client) und die Verzeichnis-ID (Mandant) in `config.js` eintragen. Ein Geheimnis (Client Secret) wird nicht gebraucht.

## 2. Veröffentlichen

Alle Dateien dieses Ordners auf einen Webspace mit https legen. Bei jeder neuen Version `CACHE` in `sw.js`, `VERSION` in `app.js` und `?v=` in `index.html` und `sw.js` hochzählen.

## 3. Auf dem iPhone

Adresse in Safari öffnen, **Teilen**, **Zum Home-Bildschirm**. Beim Anmelden „Angemeldet bleiben“ wählen.

## Bibliotheken

MSAL Browser 5.32.0 (MIT, `lib/msal-LICENSE.txt`), Symbole von Lucide 0.460.0 (ISC, https://lucide.dev/license).
