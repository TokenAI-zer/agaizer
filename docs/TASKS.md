# Task

Stati: da fare, in corso, da correggere, accettato.

| ID | Chi | Task | Verifica | Stato |
|---|---|---|---|---|
| C0 | coordinatore | Rimozione di Moshi dal Mac | nessun processo, hook o file residuo | accettato |
| C1 | coordinatore | Fattibilità, contratto API, AGENTS.md | documenti presenti | accettato |
| W1-A | worker 1 | Demone: tmux, stato, schermo, input, approvazioni, hook | `node --test server/*.test.mjs` | accettato |
| W2-A | worker 2 | App: modelli, client HTTPS con impronta, schermate | compila per simulatore | accettato con W2-B |
| W2-B | worker 2 | Correzioni dopo revisione | build per simulatore | accettato |
| W1-B | worker 1 | Ascolto su `0.0.0.0:8787`, configurazione, certificato, link di abbinamento con host a scelta, avviso ntfy | test e prova con `curl` | accettato |
| W2-C | worker 2 | Scheda "Mac" nell\'app (parte di T2) | build per simulatore | accettato |
| W2-D | worker 2 | Modulo `server/metrics.mjs` per `GET /metrics` (parte di T2); lo collega il coordinatore | test | accettato |
| C2 | coordinatore | Progetto Xcode | build per simulatore | accettato |
| C3 | coordinatore | Revisione di sicurezza e prova completa con agenti veri in tmux | approvazione dal simulatore | accettato |
| C4 | coordinatore | Installazione di hook e servizio sul Mac | approvazione reale | accettato per Claude; Codex aspetta l'autorizzazione degli hook |
| W1-C | worker 1 | Nome del Mac in `GET /state` | test | accettato |
| W2-E | worker 2 | Più Mac nell'app | build per simulatore | accettato |
| C5 | coordinatore | Revisione e prova con due demoni, uno isolato | approvazione sul Mac giusto | accettato |
| W1-D | worker 1 | Avviso di fine lavoro; `GET /folders` e `POST /agents` | test | accettato |
| W2-F | worker 2 | Schermata "Nuovo agente" | build per simulatore | accettato |
| W2-G | worker 2 | Face ID all'apertura e per approvare | build per simulatore | accettato |
| W2-H | worker 2 | Scheda Impostazioni e pulsante + unico (chiesto dall'utente) | build per simulatore | accettato |
| C7 | coordinatore | Prova di Face ID nel simulatore: riuscito, fallito, ritorno dal background | niente contenuto visibile da bloccata | accettato; ripiego sul codice da provare su iPhone |
| C6 | coordinatore | Prova con agenti veri avviati dall'app | agente visibile e avviso generato | accettato; Codex non provato |
| U2 | utente | Codex: al primo avvio autorizzare gli hook di `~/.agaizer/app/hook.sh` | approvazione reale | da fare |
| U1 | utente | iPhone collegato, firma, prova via OpenVPN | approvazione da rete mobile | da fare |

## Dopo la v1 (proposta, da confermare con l'utente)
- T1: terminale SSH dentro l'app. Servono due librerie: emulatore di terminale (candidata SwiftTerm) e client SSH
  (candidata Citadel o swift-nio-ssh); licenze e stato da verificare prima di sceglierle. È un'eccezione alla regola "niente dipendenze".
  Chiave creata sul telefono e tenuta nel portachiavi, impronta del Mac controllata, Face ID prima di aprire la sessione.
- T2 (fatto, tranne i token/s di Codex e opencode): pannello "Mac" (chiesto dall'utente il 26/12/2026). `GET /metrics`, letto solo con il pannello aperto.
  - Fonte unica per il sistema: `macmon pipe -s 1 -i 500` (0.12.3, Homebrew, MIT, senza sudo), installato con l'ok dell'utente.
    Campi: `cpu_active_ratio`, `gpu_active_ratio`, `memory.ram_usage`, `memory.ram_total`, `memory.swap_usage`,
    `temp.cpu_temp_avg`, `temp.gpu_temp_avg`, `fans[].rpm`, `sys_power`. Se `macmon` manca, il pannello lo dice e il resto funziona.
  - Token/s per agente: token in uscita diviso durata del turno, dai file di sessione. Provato con pi (circa 50 token/s a worker).
    È una media per turno, non un valore istantaneo. Claude Code, Codex e opencode da verificare.
  - Token/s del server locale omlx: `/api/status` esiste ma chiede la chiave; contenuto da verificare.
