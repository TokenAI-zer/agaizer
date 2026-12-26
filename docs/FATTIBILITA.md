# Fattibilità (26/12/2026)

**Esito: fattibile per uso personale.** Limiti veri: installazione da rinnovare e notifiche.

| Funzione | Fattibile | Come |
|---|---|---|
| Elenco e stato agenti in tmux | sì | demone: `tmux list-panes` più hook |
| Leggere lo schermo e scrivere | sì | `capture-pane`, `send-keys` |
| Approvare Claude Code | sì, meccanismo provato dal vivo | hook `PermissionRequest`; la domanda resta attiva anche al terminale |
| Approvare Codex | sì, provato dal telefono | hook `PermissionRequest`, da autorizzare al primo avvio. Serve `approvals_reviewer = "user"`: con `auto_review` la richiesta non arriva. Mentre si aspetta, il terminale mostra solo "Running hook" |
| Approvare opencode | nella v1 solo con i tasti | schermo più invio tasti |
| Approvare pi | non applicabile | nessuna richiesta di permesso trovata nelle opzioni di pi |
| Accesso da fuori | sì | qualsiasi VPN che raggiunga il Mac: OpenVPN sul Raspberry, oppure Tailscale (IP 100.x, da provare con le regole di rete di iOS) |
| Push Apple | no | account gratuito (Personal Team) |
| Avvisi | sì | app ntfy, messaggio generico senza comandi né percorsi |

## Vincoli
- **Scadenza a 7 giorni**: con l'account gratuito l'app va reinstallata da Xcode ogni settimana. Con quello a pagamento
  dura un anno e si possono usare le push Apple.
- **Il Mac deve restare sveglio e raggiungibile**: se va in stop il telefono non lo raggiunge.
- **IP del Mac**: deve restare fisso. Serve una prenotazione DHCP sul router; la VPN deve dare accesso alla LAN.
- **Sicurezza**: il token equivale a una shell sul Mac. Per questo HTTPS con impronta fissata, token nel portachiavi
  iOS e nessuna porta aperta su Internet.

## Fuori dalla v1
Chat ricca, Apple Watch, Live Activity, widget, diff, dettatura, emulatore di terminale completo.

## Tempi
Consuntivo del 26/12/2026: v1 su Mac e simulatore, scheda "Mac" compresa, in circa 1 ora e 15 minuti (12:46-13:58).
Restano la prima installazione sull'iPhone e la prova da rete esterna, che richiedono l'utente.
