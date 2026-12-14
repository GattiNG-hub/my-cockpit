# My Cockpit Zero v1.0

[Cockpit](https://gatting-hub.github.io/my-cockpit/) · GitHub Pages per l’interfaccia, Supabase per accesso, dati privati e funzioni server.

## Interfaccia

- **Oggi**: prossimo appuntamento, agenda di oggi, attività con scadenza, e attese registrate nei progetti quando disponibili.
- **Agenda**: vista settimanale con lettura delle istantanee private esistenti. I giorni futuri non caricati e i giorni senza istantanea non sono considerati liberi.
- **Briefing**: sintesi, notizie, meteo e outfit, NIS2, revisione e archivio. I briefing storici sono datati e non spacciati per quello di oggi.
- **Impostazioni → Diagnostica**: connessioni, sincronizzazione e strumenti di verifica. Il riepilogo copiabile comprende solo nomi delle fonti e stati; non include eventi, indirizzi, errori grezzi, token o credenziali.

## My Projects Zero

Accedi al Cockpit e apri **My Projects Zero**. Puoi creare, aggiornare e archiviare progetti, aggiungere attività e aggiornare stato e scadenza. Le voci migrate mostrano i dati di origine, inclusi identificativi, relazioni e metadati disponibili. Progetti e attività sono visibili solo al loro proprietario.

La struttura **WBS** usa codici gerarchici come `1.2`, univoci nel progetto. Puoi creare e modificare milestone e dipendenze tra attività e milestone. Le dipendenze circolari vengono rifiutate. I rischi registrano probabilità, impatto e mitigazione. I KPI registrano unità, valore obiettivo e valore rilevato. Le relazioni di gerarchia e blocco importate alimentano la WBS e le dipendenze senza modificare i metadati originali.

## My Ideas Zero

Apri **My Ideas Zero**, scrivi un testo e controlla l’intenzione proposta. Puoi modificarla prima di salvare. I prefissi «ricordami», «azione» o «Todoist» suggeriscono un’azione, «decisione» suggerisce una decisione, e «fonte» o un URL suggeriscono un riferimento. Il resto resta un’idea. La classificazione avviene nel browser.

Per un’azione salvata, apri la voce e scegli **Invia a Todoist**. La funzione invia solo il testo dell’azione autorizzata alla Inbox Todoist, usando il segreto già configurato nel progetto Supabase. Se l’invio si interrompe, **Riprova l’invio** riusa l’identificativo della stessa operazione. Se il tentativo risale a oltre 13 giorni prima, confronta l’azione con la Inbox prima di creare una nuova voce.

Usa **Proponi intenzioni separate** per rivedere più voci prima del salvataggio. Le bozze Siri con più intenzioni riconoscibili propongono la separazione automaticamente. Il testo originale viene conservato. L’archivio evita duplicati con lo stesso testo normalizzato e include ricerca locale con un vocabolario italiano di sinonimi, collegamento a progetti, promozione atomica a nuovo progetto ed esportazione JSON. L’invio a Todoist resta esplicito.

### Acquisizione con Siri

1. Su iPhone, crea in **Comandi Rapidi** un comando chiamato **Registra idea Cockpit**.
2. Aggiungi **Detta testo** e imposta l’italiano. Aggiungi **Codifica URL** sull’output di **Detta testo**.
3. Aggiungi un’azione **URL** con `https://gatting-hub.github.io/my-cockpit/#siri=` seguito dalla variabile del testo codificato. Aggiungi **Apri URL**.
4. Di’ «Ehi Siri, Registra idea Cockpit». Il testo apre una bozza in **My Ideas Zero**. Accedi al Cockpit se richiesto. Rivedi il testo e l’intenzione, quindi salva.

Il frammento viene rimosso dall’indirizzo appena il Cockpit lo legge. Il browser lo mantiene come bozza finché salvi o esci. Il testo salvato va a Supabase. L’acquisizione vocale usa la dettatura di Apple.

## Collaudo v1.0

- Migrazione privata verificata su 5 progetti, 70 attività, 10 milestone e 4 risorse. Contenuti e identificativi corrispondono alla fonte. Il controllo con un altro utente ha confermato l’isolamento.
- Bozza Siri di prova salvata dal Cockpit in produzione e inviata a Todoist. La consegna è stata riletta dallo storage Supabase. L’acquisizione è stata provata con un testo fittizio passato tramite il percorso della scorciatoia.
- Groq (messaggio sintetico), Todoist, Microsoft NG, entrambi gli account Google e iCloud verificati dal Cockpit. Il percorso programmato è stato collaudato invocando il job esistente con il filtro orario simulato.

## Distribuzione e collaudo

1. Applica la migrazione `supabase/migrations/004_projects_ideas.sql` e verifica l’isolamento per proprietario.
2. Applica la migrazione `supabase/migrations/005_project_ideas_roadmap.sql` prima di pubblicare l’interfaccia aggiornata. Distribuisci `cockpit-ideas-dispatch` mantenendo le protezioni di autenticazione delle funzioni private. Usa i valori esistenti di `COCKPIT_OWNER_ID` e `TODOIST_API_KEY` in Supabase. La funzione verifica il proprietario prima di usare i privilegi server.
3. Importa il progetto sorgente e i relativi elementi tramite un canale amministrativo privato. Verifica gli identificativi e i contenuti per progetto, compresi elementi archiviati, risorse, milestone e relazioni. Mantieni intatta la fonte finché questi controlli sono completati.
4. Collauda un’idea scritta, una dettata da Siri su iPhone, la riclassificazione e l’invio a Todoist. Dopo un nuovo accesso verifica che progetti e idee restino disponibili. Ripeti un invio e verifica che la Inbox contenga una sola attività.
5. Verifica Groq con il test sintetico, Todoist manuale e programmato, Microsoft NG e le letture Google e iCloud. Per il controllo automatico, confronta il run effettivo di `cockpit-agenda-sync` con l’istantanea della stessa esecuzione.
6. Pubblica GitHub Pages dopo il collaudo, poi verifica l’interfaccia e i dati dal sito pubblicato.

Google Calendar e iCloud operano in sola lettura. Vallina è esclusa. Groq riceve soltanto il messaggio fisso del controllo di connettività. I dati della migrazione, i token e i segreti vanno custoditi fuori dal repository pubblico.
