# Agaizer

App iPhone e demone Mac per seguire da remoto gli agenti AI che girano in tmux: stato, schermo, invio di testo e tasti,
approvazione delle richieste di permesso, dati del Mac (CPU, GPU, RAM, temperature, token/s).

Progetto per uso personale, non pensato per l'App Store.

| Agente | Stato e schermo | Approvazioni dall'app |
|---|---|---|
| Claude Code | sì | sì |
| Codex | sì | previste, non ancora provate |
| opencode | sì | solo con i tasti |
| pi | sì | non chiede permessi |

## Requisiti
macOS con tmux e Node 22, Xcode, iPhone con iOS 26 o successivo. Facoltativo: `brew install macmon` per i dati del Mac.

## Installazione
1. Mac: `node server/install.mjs install`. Aggiunge un servizio e gli hook di Claude Code e Codex; `uninstall` li toglie.
2. iPhone: aprire `ios/Agaizer.xcodeproj`, scegliere il proprio team e premere Run. Con un account Apple gratuito va ripetuto ogni 7 giorni.
3. Abbinamento: `node ~/.agaizer/app/main.mjs pair <ip-del-mac>` mostra il link da incollare nell'app e il canale per gli avvisi [ntfy](https://ntfy.sh).

## Sicurezza
Il link di abbinamento contiene un token che equivale a una shell sul Mac: non condividerlo.
Il demone ascolta sulla porta 8787 e accetta solo indirizzi privati: da fuori casa si usa una VPN, senza aprire porte sul router.

## Sviluppo
Regole e comandi in [AGENTS.md](AGENTS.md), contratto in [docs/API.md](docs/API.md), attività in [docs/TASKS.md](docs/TASKS.md).
