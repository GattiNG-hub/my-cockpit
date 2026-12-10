/* Presentation only; calendar connections, authorization and sync endpoints stay unchanged. */
let weekOffset=0, selectedDay='', weekKey='', weekRows=[], weekStatus='idle';
let briefPane='Sintesi';
const sourceGroups=()=>[
  {label:'Todoist', feed:liveTasks, error:taskError, expected:['Todoist'], sync:syncTasks},
  {label:'Outlook NG',feed:liveCalendar,error:calendarError,expected:['Microsoft'],sync:syncCalendar},
  {label:'Google Calendar',feed:liveGoogle,error:googleError,expected:['Google 1','Google 2'],sync:syncGoogle},
  {label:'iCloud',feed:liveIcloud,error:icloudError,expected:['iCloud'],sync:syncIcloud}
];
const busySources=()=>taskBusy||calendarBusy||googleBusy||icloudBusy;
function resetWeek(){weekKey='';weekRows=[];weekStatus='idle';selectedDay='';weekOffset=0;}
function dateAt(day,format){return new Intl.DateTimeFormat('it-IT',{...format,timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'));}
function addDays(day,n){const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
function weekDates(today,offset=0){const dow=new Date(today+'T12:00:00Z').getUTCDay();const start=addDays(today,-((dow+6)%7)+7*offset);return Array.from({length:7},(_,i)=>addDays(start,i));}
function statusFor(g,key,day){if(g.error)return 'Errore';if(!g.feed||g.feed.date!==day)return 'Da aggiornare';return ({ok:'OK',partial:'Parziale',unavailable:'Non disponibile',not_connected:'Da collegare',reauthorize:'Da ricollegare'})[g.feed.sources?.[key]]||'Non verificato';}
function sourceNotice(){
 if(!session||busySources())return;
 const today=romeDate(), groups=sourceGroups(), bad=groups.filter(g=>g.expected.some(k=>statusFor(g,k,today)!=='OK'));
 if(!bad.length)return;
 const calendar=bad.some(g=>g.label!=='Todoist');const tasks=bad.some(g=>g.label==='Todoist');
 const message=(calendar?'Disponibilità parziale: non tutti i calendari sono aggiornati. ':'')+(tasks?'Elenco attività non verificato per intero.':'');
 const box=el('div',message.trim());box.className='callout';box.setAttribute('role','note');$('content').append(box);
}
function displayTitle(x){return typeof x?.title==='string'&&x.title.trim()?x.title:'Senza titolo';}
function organizationType(x){
 const key=value=>typeof value==='string'?value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
 // Identify the calendar, never infer from a title containing "compleanno" or "babbo".
 const names=[key(x.calendar),key(x.calendarName),...['source'].map(k=>key(x[k]).replace(/^(google(?: [12])?|icloud(?: calendar)?)\s*(?:[:·–-]\s*|\s+)/,'').trim())];
 if(names.includes('compleanni da ricordare'))return 'birthday';
 if(names.includes('babbo e mamma'))return 'custody';
 return null;
}
function itemType(x){
 const info=organizationType(x);
 if(info)return info;
 if(/^todoist$/i.test(x.source||'')||x.kind==='task')return 'task';
 return x.kind==='waiting'?'waiting':'event';
}
function partition(items){
 const events=[],tasks=[],waiting=[],birthday=[],custody=[];
 for(const x of items){if(!x||typeof x!=='object')continue;({event:events,task:tasks,waiting,birthday,custody})[itemType(x)].push(x);}
 events.sort((a,b)=>(a.time||'00:00').localeCompare(b.time||'00:00'));
 return {events,tasks,waiting,birthday,custody};
}
function renderOrganizational({birthday,custody}){
 if(!birthday.length&&!custody.length)return;
 const box=contentCard('Contesto familiare · non occupa l’agenda','full');
 if(custody.length){
  const names=[...new Set(custody.map(displayTitle))];
  const value=names.length===1?({
    'casa babbo':'Casa Babbo · gestione ragazzi da te',
    'casa mamma':'Casa Mamma · gestione ragazzi non a tuo carico'
  })[names[0].toLowerCase().trim()]||names[0]:names.join(' / ')+' · verifica il passaggio';
  const p=el('p');p.append(el('strong','Gestione ragazzi: '),document.createTextNode(value));box.append(p);
 }
 if(birthday.length){
  const p=el('p');p.append(el('strong','Compleanni da ricordare: '),document.createTextNode([...new Set(birthday.map(displayTitle))].join(', ')));box.append(p);
 }
}
function contentCard(title,style='full'){
 const box=card(title);box.classList.add(style);return box;
}
function currentTime(){
 const p=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date());
 return p.find(x=>x.type==='hour').value+':'+p.find(x=>x.type==='minute').value;
}
function safeLink(host,x){
 if(typeof x.url!=='string')return;
 try{const u=new URL(x.url);if(u.protocol!=='https:')return;const a=el('a','Apri originale');a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';host.append(a);}catch{}
}
function agendaRows(host, list, empty, type='event'){
 if(!list.length){msg(host,empty);return;}
 for(const item of list){
  const n=el('details');n.className='row-details';const s=el('summary');
  const label=type==='event'?(item.time||'Tutto il giorno'):type==='waiting'?(item.dueDate?dateAt(item.dueDate,{day:'numeric',month:'short'}):'In attesa'):item.period==='Arretrati'?'Scaduta':item.time||'Oggi';
  const time=el('span',label);time.className='time';s.append(time,el('strong',displayTitle(item)));n.append(s);
  const detail=[item.scope,item.description].filter(Boolean).join(' · ');
  if(detail)n.append(el('p',detail));safeLink(n,item);host.append(n);
 }
}
function numberOfCalendarItems(items){return items.filter(x=>itemType(x)==='event').length;}
function snapshotItems(row){
 const p=row?.payload||{};
 return unifiedAgenda(row?.report_date,[p.microsoft,p.google,p.icloud,p.tasks].filter(x=>Array.isArray(x?.agenda)).map(x=>({...x,date:row.report_date})),null).filter(x=>x.period!=='Arretrati');
}
function goodArchive(row){
 return !!row&&['microsoft','google','icloud','tasks'].every(k=>{const s=Object.values(row.payload?.[k]?.sources||{});return s.length&&s.every(v=>v==='ok');});
}
async function loadWeek(){
 const user=session;if(!user)return;
 const days=weekDates(romeDate(),weekOffset),key=days[0];if(weekKey===key&&weekStatus==='loading')return;
 weekKey=key;weekStatus='loading';weekRows=[];
 const q=new URLSearchParams({select:'report_date,payload',limit:'7'});
 q.append('report_date','gte.'+key);q.append('report_date','lte.'+days[6]);
 if(active==='Agenda')render();
 try{const r=await api('/rest/v1/cockpit_agenda_snapshots?'+q);if(user!==session||weekKey!==key)return;weekRows=Array.isArray(r)?r:[];weekStatus='ready';}
 catch{if(user!==session||weekKey!==key)return;weekStatus='error';}
 if(active==='Agenda')render();
}
function renderToday(){
 if(!session){msg(contentCard('La tua giornata privata'),authReady?'Accedi per vedere appuntamenti, scadenze e prossime azioni.':'Ripristino dell’accesso in corso.');return;}
 sourceNotice();
 const today=romeDate(), data=partition(unifiedAgenda().concat(waitingProjects));
 const {events,tasks,waiting}=data;
 const upcoming=events.find(x=>x.time&&x.time>=currentTime());
 const top=el('article');top.className='full next';const eyebrow=el('p',upcoming?'PROSSIMO · '+upcoming.time:'PROSSIMO IMPEGNO');eyebrow.className='eyebrow';
 top.append(eyebrow,el('h3',upcoming?displayTitle(upcoming):'Nessun altro appuntamento con orario nei dati disponibili'));
 if(upcoming){if(upcoming.scope)msg(top,upcoming.scope);safeLink(top,upcoming);}
 $('content').append(top);
 agendaRows(contentCard('Appuntamenti','wide'),events,'Nessun appuntamento nei dati disponibili.');
 agendaRows(contentCard('Da fare','narrow'),tasks,'Nessuna scadenza nei dati disponibili.','task');
 if(waiting.length)agendaRows(contentCard('In attesa','narrow'),waiting,'','waiting');
 if(report!==demo&&report.date===today&&report.decisions?.length)rows(contentCard('Da decidere','narrow'),report.decisions);
 renderOrganizational(data);
 const go=contentCard('Pianifica con più contesto','full');
 btn('Apri Agenda',()=>navigate('Agenda'),go);btn('Apri Briefing',()=>navigate('Briefing'),go).className='brief-link';
}
function renderWeek(){
 if(!session){msg(contentCard('Agenda privata'),'Accedi per consultare i dati disponibili.');return;}
 sourceNotice();
 const today=romeDate(), dates=weekDates(today,weekOffset);
 if(!dates.includes(selectedDay))selectedDay=dates.includes(today)?today:dates[0];
 const box=contentCard('Settimana'), controls=el('div');controls.className='toolbar compact';box.append(controls);
 for(const [text,change] of [['Precedente',-1],['Questa settimana',0],['Successiva',1]])btn(text,()=>{weekOffset=change?weekOffset+change:0;selectedDay='';void loadWeek();},controls);
 const dateLabel=el('p',dateAt(dates[0],{day:'numeric',month:'long'})+' – '+dateAt(dates[6],{day:'numeric',month:'long',year:'numeric'}));box.append(dateLabel);
 const tiles=el('div');tiles.className='week';box.append(tiles);
 const saved=new Map(weekRows.map(r=>[r.report_date,r]));
 const edition=reports.find(r=>/^\d{4}-\d{2}-\d{2}$/.test(r?.date||'')&&r.date<=today&&r.date>=addDays(today,-7)&&r.weekAgenda&&typeof r.weekAgenda==='object');
 const dayEdition=day=>Object.hasOwn(edition?.weekAgenda||{},day)&&Array.isArray(edition.weekAgenda[day]);
 const editionItems=day=>dayEdition(day)?unifiedAgenda(day,[{date:day,agenda:edition.weekAgenda[day]}],null):[];
 const records=day=>day===today?unifiedAgenda():saved.has(day)?snapshotItems(saved.get(day)):editionItems(day);
 if(edition)msg(box,'Giorni futuri, se presenti: da istantanea del '+dateAt(edition.date,{day:'numeric',month:'long'})+'. Non è una sincronizzazione in tempo reale.');
 for(const day of dates){
  const data=records(day), known=day===today?(sourceGroups().some(g=>g.feed?.date===today)||report.date===today):saved.has(day)||dayEdition(day);
  const b=btn('',()=>{selectedDay=day;render();},tiles);b.className='day';b.setAttribute('aria-pressed',String(day===selectedDay));
  const subtitle=known?(numberOfCalendarItems(data)+' app. '+(day!==today&&dayEdition(day)&&!saved.has(day)?'· istantanea':day!==today&&!goodArchive(saved.get(day))?'· parziale':'')):(weekStatus==='loading'?'Caricamento…':day>today?'Futuro non sincronizzato':'Dati assenti');
  b.append(el('strong',dateAt(day,{weekday:'short',day:'numeric'})),el('small',subtitle));
 }
 if(weekStatus==='error'){msg(box,'Archivio della settimana non disponibile.');btn('Riprova',loadWeek,box);}
 const isToday=selectedDay===today, row=saved.get(selectedDay);
 if(!isToday&&!row&&!dayEdition(selectedDay)){msg(contentCard(dateAt(selectedDay,{dateStyle:'full'})),selectedDay>today?'Le fonti attuali sincronizzano gli appuntamenti del giorno, non quelli futuri. L’assenza di voci non indica disponibilità.':'Nessuna istantanea disponibile per questo giorno.');return;}
 if(!isToday&&!row&&dayEdition(selectedDay)){const n=el('p','Istantanea del briefing: copertura parziale. Verifica gli orari prima di fissare un nuovo impegno.');n.className='callout';$('content').append(n);}
 const data=partition(records(selectedDay));
 const {events,tasks}=data;
 agendaRows(contentCard(dateAt(selectedDay,{dateStyle:'full'}),'wide'),events,'Nessun appuntamento nei dati disponibili.');
 agendaRows(contentCard('Scadenze','narrow'),tasks,'Nessuna scadenza nei dati disponibili.','task');
 renderOrganizational(data);
}
const editorialGroups=[
 ['Lavoro',[['cyber','Cybersecurity'],['enterprise','IT Enterprise e AI'],['industry','Industria e operations']]],
 ['Italia',[['politics','Politica'],['economy','Economia'],['chronicle','Cronaca'],['culture','Cultura'],['local','Firenze e Toscana']]],
 ['Mondo',[['world','Esteri']]],
 ['Sport',[['sport','Sport'],['fiorentina','Fiorentina']]],
 ['Radar',[['companies','Radar aziende'],['proaudio','Pro audio']]],
 ['Trend',[['trend-it','Italia'],['trend-world','Estero']]],
];
const externalSourceLabels={ok:'Verificato',partial:'Copertura parziale',no_update:'Nessun aggiornamento trovato nelle fonti consultate',not_checked:'Fonte non verificata per questa edizione'};
function editorialBlock(key,label){
 const box=contentCard(label,'half');
 const blocks=report===demo?{}:report.editorial||{};
 const block=blocks[key]||{};
 const entries=Array.isArray(block.items)?block.items.slice(0,3):[];
 if(entries.length)rows(box,entries);
 if(block.state!=='ok'||!entries.length)msg(box,block.note||externalSourceLabels[block.state]||'Dato non disponibile in questa edizione.');
 if(Array.isArray(block.links))for(const item of block.links.slice(0,3)){
  const link=el('p');if(typeof item?.title==='string')link.append(el('span',item.title+' · '));safeLink(link,item||{});box.append(link);
 }
}
function renderBrief(){
 const a=contentCard('Inizio giornata');a.classList.add('brief-top');
 const groups=['Sintesi','Lavoro','Italia','Mondo','Sport','Radar','Trend','Meteo e outfit','NIS2','Revisione','Archivio'];
 msg(a,report===demo?'Nessuna edizione importata.':report.date===romeDate()?'Edizione di oggi':'Archivio · '+report.date+' (non è il briefing di oggi)');
 if(report!==demo&&report.coverageNote)msg(a,report.coverageNote);
 const tabs=el('div');tabs.className='toolbar compact';tabs.setAttribute('aria-label','Sezioni del briefing');a.append(tabs);
 for(const name of groups){const b=btn(name,()=>{briefPane=name;render();},tabs);b.setAttribute('aria-pressed',String(briefPane===name));}
 if(briefPane==='Sintesi'){
  rows(contentCard('Da non perdere','wide'),report===demo?[]:report.priorities);
  rows(contentCard('Decisioni da prendere','narrow'),report===demo?[]:report.decisions);
  if(session){
   const current=report===demo||report.date===romeDate();
   const data=partition(current?unifiedAgenda():report.agenda||[]);
   const suffix=current?' · oggi':' · '+report.date;
   agendaRows(contentCard('Appuntamenti'+suffix,'wide'),data.events,'Nessun appuntamento nei dati disponibili.');
   agendaRows(contentCard('Scadenze'+suffix,'narrow'),data.tasks,'Nessuna scadenza nei dati disponibili.','task');
   renderOrganizational(data);
  }
 }
 for(const [name,sections] of editorialGroups)if(briefPane===name){
  if(name==='Italia'&&report.news?.length&&!report.editorial){rows(contentCard('Rassegna importata'),report.news);}
  for(const [key,label] of sections)editorialBlock(key,label);
 }
 if(briefPane==='Meteo e outfit'){
  const w=contentCard('Meteo Firenze','half');if(report===demo||report.date===romeDate())renderWeather(w);else msg(w,'Meteo storico non archiviato. Il meteo di oggi non è mostrato come dato storico.');
  rows(contentCard('Due alternative outfit','half'),report===demo?[]:report.outfits);rows(contentCard('Checklist abbigliamento'),report===demo?[]:report.outfitChecklist);
 }
 if(briefPane==='NIS2'){if(report.editorial?.nis2)editorialBlock('nis2','NIS2 · Italia');else rows(contentCard('NIS2 · Italia'),report===demo?[]:report.nis2);}
 if(briefPane==='Revisione'){rows(contentCard('Controllo organizzativo','wide'),report===demo?[]:report.review);rows(contentCard('Rischi e conflitti','narrow'),report===demo?[]:report.risks);}
 if(briefPane==='Archivio'){const archive=contentCard('Briefing salvati');if(!reports.length)msg(archive,'Archivio vuoto.');for(const r of reports)btn(r.date,()=>{report=r;briefPane='Sintesi';render();},archive);}
}
function renderDebug(){
 if(!session)return;
 const box=contentCard('Diagnostica'), d=el('details');d.className='diagnostics';d.open=debugOpen;d.append(el('summary','Stato delle fonti e strumenti di verifica'));box.append(d);
 d.ontoggle=()=>{debugOpen=d.open;};
 msg(d,'Aggiornamenti server: 05:55 e 13:00 · Vallina esclusa');
 if(snapshotAt)msg(d,'Ultima istantanea server: '+snapshotAt);if(snapshotError)msg(d,snapshotError);
 const toolbar=el('div');toolbar.className='toolbar';
 btn(busySources()?'Aggiornamento in corso…':'Sincronizza tutte',syncAll,toolbar).disabled=busySources();
 d.append(toolbar);
 for(const g of sourceGroups()){
  const line=el('div');line.className='diagnostic-line';line.append(el('strong',g.label));msg(line,g.expected.map(k=>k+': '+statusFor(g,k,romeDate())).join(' · '));
  if(g.feed?.at)msg(line,'Aggiornato: '+g.feed.at);if(g.error)msg(line,g.error);
  const tools=el('div');tools.className='toolbar compact';line.append(tools);
  btn('Sincronizza',g.sync,tools).disabled=busySources();
  if(g.label==='Outlook NG')btn('Collega Outlook NG',connectMicrosoft,tools).disabled=busySources();
  if(g.label==='Google Calendar'){
   btn('Collega Google 1',()=>connectGoogle('gattinicola79@gmail.com'),tools).disabled=busySources();
   btn('Collega Google 2',()=>connectGoogle('nicola@famigliagatti.com'),tools).disabled=busySources();
  }
  d.append(line);
 }
 const clip=el('p');clip.setAttribute('role','status');
 btn('Copia riepilogo senza dati sensibili',async()=>{
  const text=['My Cockpit · Diagnostica '+romeDate(),...sourceGroups().flatMap(g=>g.expected.map(k=>k+': '+statusFor(g,k,romeDate()))),'Vallina: esclusa'].join('\n');
  try{await navigator.clipboard.writeText(text);clip.textContent='Riepilogo copiato.';}
  catch{clip.textContent=text;clip.style.whiteSpace='pre-wrap';}
 },d);d.append(clip);
}
let waitingProjects=[];
async function loadWaitingProjects(current){
 try{
  const q=new URLSearchParams({select:'title,due_date,status',kind:'eq.task',archived:'eq.false',status:'ilike.In attesa*',order:'due_date.asc.nullslast,title.asc',limit:'12'});
  const data=await api('/rest/v1/cockpit_project_items?'+q);
  if(current!==session)return;
  waitingProjects=Array.isArray(data)?data.filter(x=>x&&typeof x.title==='string').map(x=>({kind:'waiting',title:x.title,dueDate:/^\d{4}-\d{2}-\d{2}$/.test(x.due_date||'')?x.due_date:''})):[];
  if(active==='Oggi')render();
 }catch{} // Supplemental list: never block today's agenda on missing project metadata.
}
