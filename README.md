# ecoNET24 Heizungsregel

Die Regel liest die aktuellen ecoNET24-Werte aus einer eingeloggten, separaten
Edge-Sitzung:

```text
Wenn um 12:00 Uhr:
mixerTemp1 <= mixerSetTemp1 - 1,0 C

dann:
Mischer-1-Zeitfenster 12:00-12:30 aktivieren
und um 12:30 wieder entfernen.
```

Der Automat verändert nur Slots, die er selbst eingefügt hat. Ein bereits manuell
aktiver Slot wird nicht übernommen oder später entfernt.

## Edge starten

```powershell
Start-Process msedge -ArgumentList '--remote-debugging-port=9222','--user-data-dir=.browser-profile'
```

In diesem separaten Edge-Fenster einmal bei ecoNET24 anmelden. Das Fenster muss für
die Automatik geöffnet bleiben.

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

Der Prozess prüft alle 30 Sekunden. Protokolle werden in
`logs/econet24-rule.jsonl` geschrieben. Der Zustand für das spätere Entfernen des
Slots liegt in `state/econet24-rule-state.json`.

Die Einstellungen stehen in `config/econet24.json`.

## Web-Oberfläche

```powershell
node server/server.mjs
```

Danach ist der Wochenplan unter `http://localhost:4173` erreichbar. Für andere Geräte
im selben Netzwerk kann statt `localhost` die IP-Adresse dieses Rechners verwendet werden.

## Docker-Betrieb mit automatischem Login

Der Container meldet sich selbst bei ecoNET24 an. Ein offenes Browserfenster ist dafür
nicht erforderlich.

1. Secret-Vorlagen kopieren:

```powershell
Copy-Item secrets\econet24_username.txt.example secrets\econet24_username.txt
Copy-Item secrets\econet24_password.txt.example secrets\econet24_password.txt
```

2. In die beiden neuen Dateien den ecoNET24-Benutzernamen beziehungsweise das Passwort
   eintragen. Die Dateien enthalten nur den Wert, ohne Anführungszeichen.

3. Container bauen und starten:

```powershell
docker compose up --build -d
```

4. Status prüfen:

```powershell
docker compose ps
docker compose logs --tail 100 web scheduler
```

Die Oberfläche ist danach unter `http://localhost:4173` und im Heimnetz unter der
IP-Adresse des Docker-Rechners auf Port `4173` erreichbar.

Die Services:

```text
web        UI, API, automatischer ecoNET24-Login
scheduler  Temperaturregel um 12:00, automatischer ecoNET24-Login
```

Sitzungscookies werden nur im Arbeitsspeicher des jeweiligen Containers gehalten. Bei
einem Neustart oder Sitzungsablauf erfolgt automatisch ein neuer Login. Benutzername und
Passwort werden als Docker-Secrets unter `/run/secrets` eingebunden und weder in das Image
noch in Logs geschrieben.

Wichtig: Port 4173 nur im vertrauenswürdigen Heimnetz oder über ein VPN verwenden. Keine
direkte Portweiterleitung aus dem Internet einrichten.
