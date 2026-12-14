/* Presentation only; calendar connections, authorization and sync endpoints stay unchanged. */
let weekOffset=0, selectedDay='', weekKey='', weekRows=[], weekStatus='idle', weekLive=null, weekReadActive=false, weekLegacy=false;
let briefPane='Cosa cambia';
const sourceGroups=()=>[
  {label:'Todoist', feed:liveTasks, error:taskError, expected:['Todoist'], sync:syncTasks},
  {label:'Outlook NG',feed:liveCalendar,error:calendarError,expected:['Microsoft'],sync:syncCalendar},
  {label:'Google Calendar',feed:liveGoogle,error:googleError,expected:['Google 1','Google 2'],sync:syncGoogle},
  {label:'iCloud',feed:liveIcloud,error:icloudError,expected:['iCloud'],sync:syncIcloud}
];
const busySources=()=>taskBusy||calendarBusy||googleBusy||icloudBusy||weekReadActive;
function resetWeek(){weekKey='';weekRows=[];weekStatus='idle';weekLive=null;selectedDay='';weekOffset=0;}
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
function familyRole(x){
 if(organizationType(x))return null;
 const names=[x.calendar,x.calendarName,x.source].map(v=>String(v||'').trim().toLowerCase().replace(/^google(?: [12])?\s*(?:[:·–-]\s*|\s+)/,''));
 if(!names.includes('famigliagatti'))return null;
 const title=String(x.title||'');
 if(/\[\s*(NG|ALL)\s*\]/i.test(title))return 'confirmed';
 if(/\[\s*LAURA\s*\]/i.test(title))return 'informational';
 return /\ballenament\w*\b/i.test(title)&&/\bfranc(?:i|esco)\b/i.test(title)?'training':'unconfirmed';
}
function availabilityOf(x){return x.availability||x.busyState||'';}
function itemType(x){
 const info=organizationType(x);
 if(info)return info;
 if(/^todoist$/i.test(x.source||'')||x.kind==='task')return 'task';
 if(x.kind==='waiting')return 'waiting';
 const role=familyRole(x);
 if(role&&role!=='confirmed')return 'uncertain';
 if(availabilityOf(x)==='free')return 'uncertain';
 return 'event';
}
function dateKey(x){return /^\d{4}-\d{2}-\d{2}$/.test(x||'');}
function partition(items){
 const events=[],tasks=[],waiting=[],birthday=[],custody=[],uncertain=[];
 for(const x of items){if(!x||typeof x!=='object')continue;({event:events,task:tasks,waiting,birthday,custody,uncertain})[itemType(x)].push(x);}
 events.sort((a,b)=>(a.time||'00:00').localeCompare(b.time||'00:00'));
 return {events,tasks,waiting,birthday,custody,uncertain};
}
function transportState(custody){
 const keys=new Set(custody.map(x=>String(x.title||'').trim().toLowerCase()));
 if(keys.size!==1)return 'ambiguous';
 if(keys.has('casa babbo'))return 'babbo';
 if(keys.has('casa mamma'))return 'mamma';
 return 'ambiguous';
}
function renderFamilyChecks(data){
 if(!data.uncertain.length)return;
 const box=contentCard('Da verificare e informativi','full');
 for(const item of data.uncertain){
  const role=familyRole(item), state=transportState(data.custody);
  let label='Informativo · non blocca';
  if(role==='unconfirmed'&&availabilityOf(item)!=='free')label='Partecipazione da verificare · non blocca';
  if(role==='training')label=state==='babbo'?'Verifica copertura trasporto · non presume chi guida':state==='mamma'?'Allenamento durante Casa Mamma · informativo':'Allenamento · gestione ragazzi da verificare';
  const p=el('p');p.append(el('strong',[item.time,displayTitle(item)].filter(Boolean).join(' · ')),el('small',' · '+label));box.append(p);
 }
}
function clockMinutes(h){if(!/^\d{2}:\d{2}$/.test(h||''))return NaN;const [hrs,min]=h.split(':').map(Number);return hrs*60+min;}
function verifiedOverlaps(events){
 const timed=events.filter(x=>!['tentative','workingElsewhere'].includes(availabilityOf(x))&&Number.isFinite(clockMinutes(x.time))&&clockMinutes(x.endTime)>clockMinutes(x.time));
 const overlaps=[];
 for(let i=0;i<timed.length;i++)for(let j=i+1;j<timed.length;j++){
  const a=timed[i],b=timed[j];
  if(a.uid&&a.uid===b.uid)continue;
  if(clockMinutes(a.time)<clockMinutes(b.endTime)&&clockMinutes(b.time)<clockMinutes(a.endTime))overlaps.push([a,b]);
 }
 return overlaps;
}
function renderConflicts(data){
 const pairs=verifiedOverlaps(data.events);if(!pairs.length)return;
 const box=contentCard('Sovrapposizioni orarie verificate','full');
 for(const [a,b] of pairs.slice(0,6))msg(box,displayTitle(a)+' ('+a.time+'–'+a.endTime+') e '+displayTitle(b)+' ('+b.time+'–'+b.endTime+').');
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
async function loadFutureRange(dates){
 const today=romeDate(), startDate=dates.find(day=>day>=today),endDate=addDays(dates.at(-1),1);
 if(!startDate||startDate>=addDays(today,14)||busySources()||weekLegacy)return null;
 const cappedEnd=endDate>addDays(today,14)?addDays(today,14):endDate;
 const range={startDate,endDate:cappedEnd};
 const providers=['cockpit-calendar','cockpit-google-calendar','cockpit-icloud-calendar'];
 let reports;weekReadActive=true;
 try{reports=await Promise.allSettled(providers.map(p=>api('/functions/v1/'+p,'POST',range)));}
 finally{weekReadActive=false;if(active==='Impostazioni')render();}
 const typed=reports.map(r=>r.status==='fulfilled'&&r.value?.range?.startDate===range.startDate&&r.value?.range?.endDate===range.endDate&&Array.isArray(r.value?.agenda)?r.value:null);
 if(!typed.some(Boolean)){if(reports.some(r=>r.status==='fulfilled'&&Array.isArray(r.value?.agenda)&&!r.value.range))weekLegacy=true;return null;} // Legacy endpoints may ignore the range.
 const keys=[['Microsoft'],['Google 1','Google 2'],['iCloud']];
 const complete=typed.every((v,i)=>v&&keys[i].every(k=>v.sources?.[k]==='ok'));
 return {range,complete,agenda:typed.filter(Boolean).flatMap(v=>v.agenda).filter(x=>dateKey(x?.dueDate)&&x.dueDate>=range.startDate&&x.dueDate<range.endDate)};
}
async function loadWeek(){
 const user=session;if(!user)return;
 const days=weekDates(romeDate(),weekOffset),key=days[0];if(weekKey===key&&weekStatus==='loading')return;
 weekKey=key;weekStatus='loading';weekRows=[];weekLive=null;
 const q=new URLSearchParams({select:'report_date,payload',limit:'7'});
 q.append('report_date','gte.'+key);q.append('report_date','lte.'+days[6]);
 if(active==='Agenda')render();
 const [stored,live]=await Promise.allSettled([api('/rest/v1/cockpit_agenda_snapshots?'+q),loadFutureRange(days)]);
 if(user!==session||weekKey!==key)return;
 weekRows=stored.status==='fulfilled'&&Array.isArray(stored.value)?stored.value:[];
 weekStatus=stored.status==='fulfilled'?'ready':'error';
 weekLive=live.status==='fulfilled'?live.value:null;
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
 renderFamilyChecks(data);
 renderConflicts(data);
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
 const covered=day=>weekLive&&day>=weekLive.range.startDate&&day<weekLive.range.endDate;
 const records=day=>{
  const fallback=day===today?unifiedAgenda():saved.has(day)?snapshotItems(saved.get(day)):editionItems(day);
  if(!covered(day))return fallback;
  const fresh=weekLive.agenda.filter(x=>x.dueDate===day);
  return unifiedAgenda(day,[{date:day,agenda:weekLive.complete?fresh.concat(fallback.filter(x=>itemType(x)==='task')):fresh.concat(fallback)}],null);
 };
 if(weekLive)msg(box,weekLive.complete?'Calendari letti all’apertura. Vallina esclusa. Le scadenze Todoist restano l’ultima istantanea disponibile.':'Lettura parziale: alcune fonti non hanno restituito l’intervallo richiesto. Non equivale a disponibilità.');
 if(weekStatus!=='loading')btn('Aggiorna settimana',loadWeek,box);
 if(edition&&!weekLive?.complete)msg(box,'Giorni futuri, se presenti: da istantanea del '+dateAt(edition.date,{day:'numeric',month:'long'})+'. Non è una sincronizzazione in tempo reale.');
 for(const day of dates){
  const data=records(day), known=day===today?(sourceGroups().some(g=>g.feed?.date===today)||report.date===today):saved.has(day)||dayEdition(day)||covered(day);
  const b=btn('',()=>{selectedDay=day;render();},tiles);b.className='day';b.setAttribute('aria-pressed',String(day===selectedDay));
  const subtitle=known?(numberOfCalendarItems(data)+' app. '+(covered(day)?(weekLive.complete?'· aggiornati':'· parziale'):day!==today&&dayEdition(day)&&!saved.has(day)?'· istantanea':day!==today&&!goodArchive(saved.get(day))?'· parziale':'')):(weekStatus==='loading'?'Caricamento…':day>today?'Futuro non sincronizzato':'Dati assenti');
  b.append(el('strong',dateAt(day,{weekday:'short',day:'numeric'})),el('small',subtitle));
 }
 if(weekStatus==='error'){msg(box,'Archivio della settimana non disponibile.');btn('Riprova',loadWeek,box);}
 const isToday=selectedDay===today, row=saved.get(selectedDay);
 if(!isToday&&!row&&!dayEdition(selectedDay)&&!covered(selectedDay)){msg(contentCard(dateAt(selectedDay,{dateStyle:'full'})),selectedDay>today?'Le fonti attuali sincronizzano gli appuntamenti del giorno, non quelli futuri. L’assenza di voci non indica disponibilità.':'Nessuna istantanea disponibile per questo giorno.');return;}
 if(!isToday&&!row&&dayEdition(selectedDay)&&!covered(selectedDay)){const n=el('p','Istantanea del briefing: copertura parziale. Verifica gli orari prima di fissare un nuovo impegno.');n.className='callout';$('content').append(n);}
 const data=partition(records(selectedDay));
 const {events,tasks}=data;
 agendaRows(contentCard(dateAt(selectedDay,{dateStyle:'full'}),'wide'),events,'Nessun appuntamento nei dati disponibili.');
 agendaRows(contentCard('Scadenze','narrow'),tasks,'Nessuna scadenza nei dati disponibili.','task');
 renderOrganizational(data);
 renderFamilyChecks(data);
 renderConflicts(data);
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
function briefingChanges(current,previous){
 const sections=[['priorities','Priorità'],['decisions','Decisioni'],['risks','Rischi'],['review','Revisione'],['nis2','NIS2'],['outfits','Outfit'],['outfitChecklist','Abbigliamento'],['news','Italia'],...editorialGroups.flatMap(([group,items])=>items.map(([key,label])=>[key,group+' · '+label]))];
 const norm=v=>String(v??'').trim().replace(/\s+/g,' ').toLowerCase();
 const changes=[],steady=[],unknown=[];
 function entries(r,key){
  const block=r?.editorial?.[key];
  const items=block?block.items:r?.[key];
  if(block?.state==='not_checked'||!Array.isArray(items))return null;
  return items.map(x=>typeof x==='string'?{title:x}:x).filter(x=>x&&(x.title||x.description));
 }
 for(const [key,label] of sections){
  const list=entries(current,key),before=entries(previous,key);
  if(!list)continue;
  for(const x of list){
   const old=before?.find(y=>x.id!=null&&y.id===x.id)||
    before?.find(y=>x.title&&norm(x.title)===norm(y.title))||
    before?.find(y=>x.url&&x.url===y.url&&before.filter(z=>z.url===x.url).length===1&&list.filter(z=>z.url===x.url).length===1);
   const fields=['title','description','dueDate','time','action','impact'];
   const same=old&&fields.every(k=>norm(x[k])===norm(old[k]));
   const target=!before?unknown:same?steady:changes;
   target.push({x,label,old,status:!before?'':same?'Invariato':old?'Aggiornato':'Nuovo'});
  }
 }
 return {changes,steady,unknown};
}
function renderChanges(){
 if(report===demo){
  msg(contentCard('Cosa cambia'),'Nessun briefing salvato. Il confronto sarà disponibile con due edizioni.');
  return;
 }
 const previous=reports.find(r=>r.date<report.date);
 const {changes,steady,unknown}=briefingChanges(report,previous);
 const date=d=>d.split('-').reverse().join('/');
 const box=contentCard(previous?'Cosa cambia · '+changes.length:'Prima edizione disponibile');
 msg(box,previous?date(previous.date)+' → '+date(report.date)+' · Confronto delle voci presenti nelle sezioni disponibili in entrambe le edizioni.':'Manca un’edizione precedente per il confronto.');
 if(previous&&!changes.length)msg(box,steady.length?'Nessuna variazione rilevata nelle voci confrontabili.':'Nessuna voce confrontabile.');
 function item(host,{x,label,old,status}){
  const row=el('div');
  row.style.cssText='padding:16px 0;border-top:1px solid currentColor; border-color:rgba(127,140,155,.28);overflow-wrap:anywhere';
  row.append(el('small',[x.time,label,status].filter(Boolean).join(' · ')));
  const title=el('h4',x.title||x.description);title.style.margin='6px 0';row.append(title);
  if(x.title&&x.description)row.append(el('p',x.description));
  if(x.impact)row.append(el('p',x.impact));
  if(x.action)row.append(el('strong',x.action));
  if(x.dueDate)msg(row,'Scadenza · '+x.dueDate);
  if(x.source)msg(row,x.source);
  safeLink(row,x);
  if(old&&status==='Aggiornato'){
   const d=el('details');d.append(el('summary','Edizione precedente · '+date(previous.date)));
   d.append(el('p',[old.title,old.description,old.time,old.dueDate,old.impact,old.action].filter(Boolean).join(' · ')));row.append(d);
  }
  host.append(row);
 }
 function fold(host,title,list){
  if(!list.length)return;
  const d=el('details');d.append(el('summary',title+' · '+list.length));
  list.forEach(v=>item(d,v));host.append(d);
 }
 changes.slice(0,3).forEach(v=>item(box,v));
 fold(box,'Altri aggiornamenti',changes.slice(3));
 const follow=steady.filter(v=>['Priorità','Decisioni','Rischi'].includes(v.label));
 if(follow.length){
  const a=contentCard('Invariato · Da seguire');
  item(a,follow[0]);fold(a,'Altre voci da seguire',follow.slice(1));
 }
 const more=contentCard('Approfondimenti');
 fold(more,'Già presenti',steady.filter(v=>!follow.includes(v)));
 if(!previous)unknown.slice(0,3).forEach(v=>item(box,v));
 fold(more,previous?'Senza confronto':'Altre voci',previous?unknown:unknown.slice(3));
 const links=el('div');links.className='toolbar compact';more.append(links);
 for(const name of ['Sintesi','Meteo e outfit','NIS2','Archivio'])btn(name,()=>{briefPane=name;render();},links);
}
const wardrobeState=new WeakMap();
function wardrobeParts(text){
 const parts=[[],[]],seen=new Set();
 const rules=[
 [0,0,/cappott/],[0,1,/sciarpa/],[0,2,/berretto|cappello/],[0,3,/parka/],
 [1,4,/mezza zip|mezzo zip/],[1,5,/(chino|pantalon).*blu/],[1,6,/clarks|scarpe.*marron/],
 [1,8,/polo.*(panna|avorio|crema)/],[1,9,/(chino|pantalon).*(tortora|beige)/],[1,11,/camicia.*(righe|azzurr)/],
 [1,12,/blazer.*(blu|navy)/],[1,13,/magli.*(blu|navy)/],[1,14,/camicia.*bianc/],[1,15,/sneaker.*bianc/]];
 for(const raw of text.split(/[,;.\n]+|\s+(?:e|con)\s+(?=(?:sciarpa|berretto|cappott|parka|camicia|polo|chino|magli|scarpe|clarks|blazer|sneaker))/i)){
  const part=raw.trim(),s=part.toLowerCase();
  if(!s||/^(niente|senza|no |evita|non )/.test(s))continue;
  const match=rules.find(([,,re])=>re.test(s));
  if(!match)continue;
  const [zone,id]=match;
  parts[zone].push(part[0].toUpperCase()+part.slice(1));seen.add(id);
 }
 if(seen.has(4))seen.delete(11);
 return {parts,ids:[...seen]};
}
function renderWardrobe(){
 const list=report===demo?[]:(report.outfits||[]).filter(Boolean);
 const checks=report===demo?[]:report.outfitChecklist||[];
 const box=contentCard('Outfit a strati');
 if(!list.length){msg(box,'Nessuna proposta in questa edizione.');rows(contentCard('Checklist abbigliamento'),checks);return;}
 if(!wardrobeState.has(report))wardrobeState.set(report,{index:0,checked:new Set()});
 const state=wardrobeState.get(report);
 const wrap=el('div');wrap.className='lookbook';box.append(wrap);
 const tabs=el('div');tabs.className='look-tabs';wrap.append(tabs);
 const panel=el('div');wrap.append(panel);
 function draw(){
  panel.replaceChildren();
  [...tabs.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===state.index)));
  const x=list[state.index],text=String(x.description||x.title||x);
  const {parts,ids}=wardrobeParts(text);
  for(const z of [0,1]){
   if(!parts[z].length)continue;
   const band=el('div');band.className='look-band';
   const copy=el('div');copy.append(el('h4',z?'02   Al chiuso':'01   All’aperto'));
   if(z&&parts[0].length)copy.append(el('small','Togli gli strati esterni'));
   parts[z].forEach(t=>copy.append(el('p',t)));
   const photos=el('div');photos.className='look-photos';
   const picks=ids.filter(i=>z?i>=4:i<4);
   picks.sort((a,b)=>Number([0,3,4,8].includes(b))-Number([0,3,4,8].includes(a)));
   for(const i of picks){
    const pic=el('span');pic.setAttribute('aria-hidden','true');
    pic.style.backgroundPosition=(i%4*100/3)+'% '+(Math.floor(i/4)*100/3)+'%';photos.append(pic);
   }
   if(picks.length===3)photos.classList.add('trio');
   band.append(copy,photos);panel.append(band);
  }
  if(ids.length)msg(panel,'Immagini indicative · I colori e i modelli possono variare.');
  const detail=el('details');detail.open=!ids.length||parts.flat().length<text.split(/[,;.] */).filter(Boolean).length-1;
  detail.append(el('summary','Suggerimento completo'),el('p',text));safeLink(detail,x);panel.append(detail);
  const todo=el('div');todo.className='look-check';
  const lines=checks.filter(c=>/prima di uscire/i.test(c?.title||'')).map(c=>c.description).filter(Boolean);
  if(lines.length){
   todo.append(el('strong','Prima di uscire'));
   for(const line of lines.join(', ').replace(/\.$/,'').split(/[,;]|\s+e\s+(?=strato|calzini|cintura|sciarpa|berretto)/i).map(s=>s.trim()).filter(Boolean)){
    const label=el('label'),input=el('input');input.type='checkbox';input.checked=state.checked.has(line);
    input.onchange=()=>input.checked?state.checked.add(line):state.checked.delete(line);
    label.append(input,el('span',line));todo.append(label);
   }
   panel.append(todo);
  }
  const rest=checks.filter(c=>!c?.description||!/prima di uscire/i.test(c.title||''));
  if(rest.length)rows(panel,rest);
 }
 list.forEach((v,i)=>btn(String(v.title||'Proposta '+(i+1)).replace(/^[A-Z] · (Se resti )?/,'').replace(/ consigliato$/i,'').replace(/^fuori più a lungo$/i,'Più tempo fuori').replace(/^più/,'Più'),()=>{state.index=i;draw()},tabs));
 draw();
}

function renderBrief(){
 const a=contentCard('Briefing');a.classList.add('brief-top');
 const groups=['Cosa cambia','Sintesi','Lavoro','Italia','Mondo','Sport','Radar','Trend','Meteo e outfit','NIS2','Revisione','Archivio'];
 msg(a,report===demo?'Nessuna edizione importata.':report.date===romeDate()?'Edizione di oggi':'Archivio · '+report.date+' (non è il briefing di oggi)');
 if(report!==demo&&report.coverageNote)msg(a,report.coverageNote);
 const tabs=el('div');tabs.className='toolbar compact';tabs.setAttribute('aria-label','Sezioni del briefing');a.append(tabs);
 for(const name of groups){const b=btn(name,()=>{briefPane=name;render();},tabs);b.setAttribute('aria-pressed',String(briefPane===name));}
 if(briefPane==='Cosa cambia')renderChanges();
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
   renderFamilyChecks(data);
   renderConflicts(data);
  }
 }
 for(const [name,sections] of editorialGroups)if(briefPane===name){
  if(name==='Italia'&&report.news?.length&&!report.editorial){rows(contentCard('Rassegna importata'),report.news);}
  for(const [key,label] of sections)editorialBlock(key,label);
 }
 if(briefPane==='Meteo e outfit'){
  const w=contentCard('Meteo Firenze');if(report===demo||report.date===romeDate())renderWeather(w);else msg(w,'Meteo storico non archiviato. Il meteo di oggi non è mostrato come dato storico.');
  renderWardrobe();
 }
 if(briefPane==='NIS2'){if(report.editorial?.nis2)editorialBlock('nis2','NIS2 · Italia');else rows(contentCard('NIS2 · Italia'),report===demo?[]:report.nis2);}
 if(briefPane==='Revisione'){rows(contentCard('Controllo organizzativo','wide'),report===demo?[]:report.review);rows(contentCard('Rischi e conflitti','narrow'),report===demo?[]:report.risks);}
 if(briefPane==='Archivio'){const archive=contentCard('Briefing salvati');if(!reports.length)msg(archive,'Archivio vuoto.');for(const r of reports)btn(r.date,()=>{report=r;briefPane='Cosa cambia';render();},archive);}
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
