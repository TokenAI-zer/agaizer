# AGAIZER

App iOS e demone Mac, per uso personale, per seguire dal telefono gli agenti che girano in tmux:
vederne lo stato, leggere lo schermo, scrivere e approvare o negare le richieste di permesso.

È un progetto originale, ispirato alle funzioni di Moshi: non si copiano codice, testi, grafica o icone di Moshi,
e non si decompila la sua app.

## Da leggere prima di lavorare
1. `docs/API.md`: contratto tra demone e app. Si cambia solo passando dal coordinatore.
2. `docs/TASKS.md`: task, assegnatari, stato, esito delle verifiche.
3. `docs/FATTIBILITA.md`: scelte, limiti, tempi.

## Struttura
- `server/`: demone, Node 22, nessuna dipendenza npm. Worker 1.
- `ios/Agaizer/`: app SwiftUI, nessuna dipendenza esterna. Worker 2.
- `docs/diario/`: un diario per ogni collaboratore. Resta in locale (`.gitignore`): può descrivere il Mac di chi lavora.

## Regole
- Si scrive solo nella propria cartella e nel proprio diario. Mai toccare file fuori da questo progetto
  (`~/.claude`, `~/.codex`, `~/.ssh`, LaunchAgents): l'installazione la fa il coordinatore.
- Il minimo codice che funziona. Niente funzioni non richieste, niente dipendenze.
- Il token dà di fatto accesso alla shell del Mac: mai nei log, nel codice, nei documenti.
- Mai comporre comandi come stringa di shell: `execFile` con array di argomenti.
- Un task è finito solo se il suo comando di verifica è stato eseguito. Se fallisce, si scrive che fallisce.
- Non terminare sessioni tmux o processi che non hai creato tu.
- Testi e documenti in italiano.

## Diario
A fine task aggiungere in `docs/diario/<nome>.md`: data, task, file toccati, comando di verifica con esito reale, problemi aperti.

## Comandi
- Test: `node --test --test-timeout=15000 server/*.test.mjs`
- Installare o aggiornare sul Mac: `node server/install.mjs install`. Rimuovere tutto: `node server/install.mjs uninstall`.
  Il servizio usa la copia in `~/.agaizer/app`: dopo una modifica al demone va rilanciato `install`.
- Link di abbinamento negli appunti (contiene il token): `node ~/.agaizer/app/main.mjs pair <ip-del-mac> | head -1 | pbcopy`
- Errori del demone: `~/.agaizer/errori.log`.
- App: aprire `ios/Agaizer.xcodeproj`, scegliere il proprio team e l'iPhone, poi Run. Con account gratuito va ripetuto ogni 7 giorni.
- I worker pi girano nelle sessioni tmux `worker-1` e `worker-2`, così si vedono anche dall'app: `tmux attach -t worker-1`.
