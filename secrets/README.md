# ecoNET24 Secrets

Vor dem ersten Container-Start zwei Dateien in diesem Ordner anlegen:

```text
econet24_username.txt
econet24_password.txt
```

Jede Datei enthält ausschließlich den jeweiligen Wert, ohne Anführungszeichen.
Die echten `.txt`-Dateien werden durch `.gitignore` ausgeschlossen und nicht in das
Docker-Image kopiert.

Die `.example`-Dateien können als Vorlage verwendet werden.
