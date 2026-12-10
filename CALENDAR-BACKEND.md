# Lettura privata dei calendari My Cockpit

Le tre Edge Function già usate dal Cockpit (`cockpit-calendar`, `cockpit-google-calendar`, `cockpit-icloud-calendar`) accettano lo stesso POST autenticato, ora anche con corpo JSON `{"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD"}`. Il primo giorno è incluso, l'ultimo è escluso, con confini locali in `Europe/Rome`. L'intervallo deve cadere tra oggi e i 14 prossimi giorni (estremo finale escluso). Senza corpo o con `{}` rimane la lettura del giorno corrente. Una risposta deve riportare entrambi gli estremi in `range` per essere riconosciuta come lettura dell'intervallo: una vecchia funzione potrebbe rispondere solo con `date` e l'agenda di oggi.

Gli eventi hanno `dueDate`, `time`, `endTime`, `start`, `end`, `allDay` e i campi già esistenti. Gli eventi di più giorni sono ripartiti per giorno, con orari ed istanti limitati ai margini di quel giorno. La copertura è separata dai dati: solo `ok` indica una lettura completa. Google e iCloud aggiungono esiti per singolo calendario in `calendars`; uno stato parziale o assente non rende una finestra libera. L'integrazione rimane limitata ai calendari ed account già autorizzati. Non occorre riallacciare account o cambiare permessi; Vallina resta esclusa.

## Rilascio

1. Confermare i tre slug nel progetto Supabase esistente e la modalità di verifica JWT attuale. Conservare quella modalità e i controlli del proprietario, senza modifiche a credenziali, segreti o regole RLS.
2. Distribuire i tre slug da questo checkout con un operatore Supabase già autorizzato, includendo il modulo `supabase/functions/_shared/calendar-range.ts`. Dal CLI: `supabase functions deploy <slug> --project-ref <ref> --use-api`, conservando l'impostazione di verifica JWT del progetto per ciascuna funzione. Il deploy di GitHub Pages da solo non aggiorna Supabase.
3. Verificare che un POST anonimo sia negato. Dalla sessione privata del proprietario, provare oggi + prossimi giorni; verificare eco del periodo, almeno un evento futuro noto, calendario nominato, stato delle fonti e la compatibilità della chiamata senza corpo. Non stampare token o eventi in log pubblici.
4. Se qualcosa non torna, ridistribuire le versioni precedenti dei tre slug, poi verificare il caricamento legacy. Il client può riconoscere una versione vecchia e mantenere il backup quale snapshot, non come disponibilità verificata.

Test locali, senza contatti con fornitori né token reali: `node --test supabase/tests/calendar-backend.test.cjs` (Node 24; il test iCloud richiede anche `ical.js@2.2.1` e `fast-xml-parser@4.5.3` installati in locale). Il collaudo con i calendari reali richiede una sessione privata dopo il rilascio.
