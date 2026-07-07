# ecoNET24 Heizungsregel

Die Regel liest die aktuellen ecoNET24-Werte und kann Zeitfenster fuer Mischer 1 und
Mischer 2 komfortabel setzen.

```text
Wenn um 12:00 Uhr:
mixerTemp1 <= mixerSetTemp1 - 1,0 C

dann:
Mischer-1-Zeitfenster 12:00-12:30 aktivieren
und um 12:30 wieder entfernen.
```

Der Automat veraendert nur Slots, die er selbst eingefuegt hat. Ein bereits manuell
aktiver Slot wird nicht uebernommen oder spaeter entfernt.

## Edge starten

Der alte Browser-Fallback braucht ein separates Edge-Fenster:

```powershell
Start-Process msedge -ArgumentList '--remote-debugging-port=9222','--user-data-dir=.browser-profile'
```

In diesem separaten Edge-Fenster einmal bei ecoNET24 anmelden. Das Fenster muss fuer
die Automatik geoeffnet bleiben. Im Docker-Betrieb ist dieser Schritt nicht noetig.

## Sicher testen

Ein sofortiger Dry-Run liest echte Werte, sendet aber keinen Save-Request:

```powershell
node tools/econet24-rule.mjs --force
```

Ohne `--force` wird nur im konfigurierten Zeitfenster entschieden:

```powershell
node tools/econet24-rule.mjs
```

## Live-Betrieb

```powershell
node tools/econet24-rule.mjs --daemon --live
```

Der Prozess prueft alle 30 Sekunden. Protokolle werden in
`logs/econet24-rule.jsonl` geschrieben. Der Zustand fuer das spaetere Entfernen des
Slots liegt in `state/econet24-rule-state.json`.

Die Einstellungen stehen in `config/econet24.json`.

## Web-Oberflaeche

```powershell
node server/server.mjs
```

Danach ist der Wochenplan unter `http://localhost:4173` erreichbar. Fuer andere
Geraete im selben Netzwerk kann statt `localhost` die IP-Adresse dieses Rechners
verwendet werden.

## Docker-Betrieb mit automatischem Login

Der Container meldet sich selbst bei ecoNET24 an. Ein offenes Browserfenster ist
dafuer nicht erforderlich. Die eigene Oberflaeche ist zusaetzlich per Basic Auth
geschuetzt.

1. Secret-Vorlagen kopieren:

```powershell
Copy-Item secrets\econet24_username.txt.example secrets\econet24_username.txt
Copy-Item secrets\econet24_password.txt.example secrets\econet24_password.txt
Copy-Item secrets\app_auth_username.txt.example secrets\app_auth_username.txt
Copy-Item secrets\app_auth_password.txt.example secrets\app_auth_password.txt
```

2. In die neuen Dateien die Zugangsdaten eintragen. `econet24_*` sind die Hersteller-
   Zugangsdaten, `app_auth_*` ist der Login fuer diese Web-Oberflaeche. Die Dateien
   enthalten nur den jeweiligen Wert, ohne Anfuehrungszeichen.

3. Container bauen und starten:

```powershell
docker compose up --build -d
```

4. Status pruefen:

```powershell
docker compose ps
docker compose logs --tail 100 web scheduler
```

Die Oberflaeche ist danach unter `http://localhost:4173` und im Heimnetz unter der
IP-Adresse des Docker-Rechners auf Port `4173` erreichbar. Der Browser fragt nach
dem Benutzernamen und Passwort aus `app_auth_*`.

Die Services:

```text
web        UI, API, automatischer ecoNET24-Login
scheduler  Temperaturregel um 12:00, automatischer ecoNET24-Login
```

Sitzungscookies werden nur im Arbeitsspeicher des jeweiligen Containers gehalten. Bei
einem Neustart oder Sitzungsablauf erfolgt automatisch ein neuer Login. Benutzername
und Passwort werden als Docker-Secrets unter `/run/secrets` eingebunden und weder in
das Image noch in Logs geschrieben.

## Public Hosting

Die App darf oeffentlich erreichbar sein, aber nur hinter HTTPS. Basic Auth ueber
reines HTTP ist unsicher, weil Benutzername und Passwort sonst unterwegs mitlesbar
waeren.

Empfohlene Varianten:

1. Cloudflare Tunnel mit Cloudflare Access: Der Container kann zu Hause, auf einem NAS
   oder auf einem kleinen Server laufen. Es braucht keine Portweiterleitung im Router,
   und Cloudflare Access kann zusaetzlich vor die App geschaltet werden.

2. VPS mit Caddy, Traefik oder Nginx Proxy Manager: Port `4173` nur lokal binden oder
   per Firewall schuetzen, davor einen Reverse Proxy mit Let's Encrypt TLS setzen.
   Beispiel mit Caddy:

```text
heizplan.example.com {
  reverse_proxy 127.0.0.1:4173
}
```

3. Docker-faehiger App-Hoster: Image aus diesem Repository bauen, vier Secrets setzen
   (`ECONET24_USERNAME`, `ECONET24_PASSWORD`, `APP_AUTH_USERNAME`, `APP_AUTH_PASSWORD`)
   und HTTPS des Hosters verwenden.

Keine direkte, unverschluesselte Portweiterleitung `http://...:4173` aus dem Internet
einrichten.
