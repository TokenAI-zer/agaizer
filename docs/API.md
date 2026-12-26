# Contratto API v1

Il demone ascolta su `0.0.0.0:8787` e non dipende dal tipo di rete: LAN, OpenVPN o Tailscale cambiano solo
l'`host` nel link di abbinamento. Solo HTTPS con certificato
autofirmato: l'app accetta solo il certificato con l'impronta SHA-256 (DER, hex minuscolo) ricevuta all'abbinamento.
Ogni richiesta HTTPS ha `Authorization: Bearer <token>`; altrimenti 401. Corpi e risposte JSON UTF-8.
Errori: `{"error":"testo"}` con 400, 401, 404, 409 (richiesta già decisa o scaduta), 413 (corpo oltre 64 KiB; 4 MiB per `/hook`).

Abbinamento: `agaizer://pair?host=<ip>&port=8787&token=<token>&fp=<impronta>`

## GET /state
```json
{"agents":[{"pane":"%3","session":"lavoro","window":"1","title":"titolo","cwd":"/Users/x/progetto",
  "agent":"claude","status":"waiting"}],
 "approvals":[{"id":"uuid","pane":"%3","agent":"claude","tool":"Bash","detail":"rm -rf build",
  "cwd":"/Users/x/progetto","createdAt":1798285627000}]}
```
- `agent`: `claude` | `codex` | `opencode` | `pi`. I pane senza agente non compaiono.
- `name` (in cima alla risposta, accanto ad `agents`): nome del Mac, per esempio `"Mac Studio"`. L'app lo considera facoltativo: un demone vecchio non lo manda.
- `status`: `waiting` (ha un'approvazione pendente) | `working` | `idle` | `unknown` (non più usato dal demone).
  Senza eventi dagli hook (pi, opencode, sessioni già aperte) lo stato si ricava da tmux: `working` se la finestra ha prodotto output negli ultimi 5 secondi, altrimenti `idle`.
- `approvals[].pane` è `null` se l'agente non gira in tmux. `createdAt` in millisecondi.

## GET /panes/{pane}/screen
`{"text":"..."}`: ultime 200 righe, testo semplice. `{pane}` è l'id senza `%`, per esempio `/panes/3/screen`.

## POST /panes/{pane}/input
`{"text":"ciao","enter":true}` oppure `{"key":"Escape"}`. Risposta `{"ok":true}`.
Chiavi ammesse: `Enter`, `Escape`, `Up`, `Down`, `Tab`, `C-c`. Solo pane presenti in `/state`.

## GET /folders
`{"folders":["/Users/x/progetto"]}`: cartelle proposte per avviare un agente, al massimo 50, senza doppioni, solo se esistono.
Prima quelle degli agenti aperti, poi i progetti conosciuti da Claude Code.

## POST /agents
`{"agent":"claude","cwd":"/Users/x/progetto"}`. Apre una nuova sessione tmux nella cartella e vi avvia l'agente. Risposta `{"pane":"%5"}`.
`agent`: `claude` | `codex` | `opencode` | `pi`, altrimenti 400. `cwd`: percorso assoluto di una cartella esistente, altrimenti 400.
L'agente compare in `/state` dopo qualche secondo.

## POST /approvals/{id}
`{"decision":"allow"}` o `{"decision":"deny"}`. Risposta `{"ok":true}`. Una decisione vale una volta sola.

## Hook locali: socket Unix `~/.agaizer/hook.sock` (permessi 0600)
Nessun token: protegge il permesso del file.
`POST /hook?agent=claude|codex&pane=%253` con il JSON che l'agente passa all'hook su stdin.
- `PermissionRequest`: la connessione resta aperta fino alla decisione o a 600 s. Con decisione risponde
  `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}`
  (per il rifiuto `"behavior":"deny","message":"Negato dal telefono"`). Alla scadenza risponde con corpo vuoto:
  decide l'utente al terminale. Se l'agente chiude la connessione, la richiesta sparisce da `/state`.
- `UserPromptSubmit` mette `working`; `Stop` e `SessionStart` mettono `idle`; `SessionEnd` cancella lo stato. Corpo vuoto.
- Se il demone è spento lo script di hook esce con 0 e senza output: l'agente si comporta come senza AGAIZER.

## GET /metrics (T2)
Chiamata solo con la scheda "Mac" aperta. Frazioni tra 0 e 1, memoria in byte, temperature in °C, potenza in watt.
```json
{"system":{"cpu":0.14,"gpu":0.99,"ramUsed":110115782656,"ramTotal":137438953472,"swapUsed":685768704,
  "cpuTemp":75.8,"gpuTemp":76.2,"fans":[3458,3728],"power":107.8},
 "tokens":[{"pane":"%3","agent":"pi","tokensPerSecond":51.9,"at":1798285627000}]}
```
- `system` è `null` se `macmon` manca o non risponde. Ogni valore interno può essere `null`.
- `tokensPerSecond`: media dell'ultima risposta conclusa dell'agente, non istantanea; `at` è quando è finita.
  Gli agenti senza dato non compaiono in `tokens`.

## Avviso di fine lavoro
Quando un agente passa da `working` a `idle` dopo circa 30 secondi di lavoro (senza hook la fine si riconosce 5 secondi dopo, che contano nel totale), il demone manda su ntfy il testo fisso "Un agente ha finito".
Nessun nome, percorso o contenuto. Vale per tutti gli agenti, anche senza hook.
