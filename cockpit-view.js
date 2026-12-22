/* Presentation only; calendar connections, authorization and sync endpoints stay unchanged. */
let weekOffset=0, selectedDay='', weekKey='', weekRows=[], weekStatus='idle', weekLive=null, weekReadActive=false, weekLegacy=false;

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
 if(!names.some(n=>/^(famiglia|fam)gatti$/.test(n.replace(/\s/g,''))))return null;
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
 if(role==='confirmed')return 'event';
 if(role)return 'uncertain';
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
 if(active==='TODAY')render();
 const [stored,live]=await Promise.allSettled([api('/rest/v1/cockpit_agenda_snapshots?'+q),loadFutureRange(days)]);
 if(user!==session||weekKey!==key)return;
 weekRows=stored.status==='fulfilled'&&Array.isArray(stored.value)?stored.value:[];
 weekStatus=stored.status==='fulfilled'?'ready':'error';
 weekLive=live.status==='fulfilled'?live.value:null;
 if(active==='TODAY')render();
}
function renderWeek(){
 if(!session){msg(contentCard('Agenda privata'),'Accedi per consultare i dati disponibili.');return;}
 sourceNotice();
 const today=romeDate(), dates=weekDates(today,weekOffset);
 if(!dates.includes(selectedDay))selectedDay=dates.includes(today)?today:dates[0];
 const box=contentCard('Agenda'), controls=el('div');controls.className='toolbar compact';box.append(controls);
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
 const {events}=data,tasks=data.tasks.filter(t=>!isToday||(!matchesWait(t)&&!CockpitZero.waitInfo(t)));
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
 const sections=[['priorities','Priorità'],['decisions','Decisioni'],['risks','Rischi'],['review','Revisione'],['nis2','NIS2'],['news','Italia'],...editorialGroups.flatMap(([group,items])=>items.map(([key,label])=>[key,group+' · '+label]))];
 const norm=v=>String(v??'').trim().replace(/\s+/g,' ').toLowerCase();
 const changes=[],steady=[],unknown=[];
 function entries(r,key){
  const block=r?.editorial?.[key];
  const items=block?block.items:r?.[key];
  if(block?.state==='not_checked'||!Array.isArray(items))return null;
  return items.map(x=>typeof x==='string'?{title:x}:x).filter(x=>x&&(x.title||x.description));
 }
 for(const [key,label] of sections){
  const list=entries(current,key),before0=entries(previous,key);const editorial=editorialGroups.some(([,items])=>items.some(([k])=>k===key));const comparable=editorial&&['ok','no_update'].includes(current?.editorial?.[key]?.state)&&['ok','no_update'].includes(previous?.editorial?.[key]?.state);const before=comparable?before0:null;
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
 msg(box,previous?date(previous.date)+' → '+date(report.date):date(report.date));
 if(previous&&!changes.length)msg(box,steady.length?'Nessuna variazione.':'Nessuna voce confrontabile.');
 function item(host,{x,label,old,status}){
  const row=el('div');
  row.style.cssText='padding:16px 0;border-top:1px solid currentColor; border-color:rgba(127,140,155,.28);overflow-wrap:anywhere';
  row.append(el('small',[x.time,label,status].filter(Boolean).join(' · ')));
  const title=el('h4',x.title||x.description);title.style.margin='6px 0';row.append(title);
  if(old&&x.title===old.title&&x.description!==old.description&&x.description)row.append(el('p',x.description));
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

}
let keepWeatherOpen=false;
const wardrobeState=new WeakMap();
function photoChoices(r,looks){
 const list=looks.slice(),day=r.date;
 if(!day||outfitRenderUrl(r,day,list[0]?.description)&&outfitRenderUrl(r,day,list[0]?.description,'details'))return list;
 for(const row of [r,...reports.filter(x=>x.date===addDays(day,-1))]){
  for(const x of row.outfitRenders||[]){
   const text=x?.description?.trim();
   if(x?.date!==day||!text||!outfitRenderUrl(r,day,text)||!outfitRenderUrl(r,day,text,'details'))continue;
   const i=list.findIndex(y=>y.description?.trim()===text);
   if(i>=0)return list;
   const item={title:'Look con foto',description:text,photoBackup:true};
   return [...list,item];
  }
 }
 return list;
}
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
function garmentKind(s){
 const order=[['parka',/parka|piumino|trapunt/],['coat',/cappott|blazer|giacc|trench|shearling/],['scarf',/sciarp|foulard/],['cap',/berrett|cuffi/],['hat',/borsalino|cappell/],['gloves',/guant/],['glasses',/occhiali/],['socks',/calzin/],['belt',/cintur/],['boots',/chelsea|stival|desert boot/],['shoes',/scarpe|stringat|sneaker|clarks|mocassin/],['trousers',/chino|pantalon|jeans|vellut/],['polo',/\bpolo\b/],['tee',/t[ -]?shirt|maglietta/],['shirt',/camici|flanell|denim/],['knit',/girocoll|dolcevit|maglia|maglion|cardigan|felpa|zip/]];
 return order.find(([,re])=>re.test(s))?.[0]||'generic';
}
function garmentGroups(text){
 const zones=[[],[]],seen=new Set();
 for(const x of String(text||'').split(/[,;\n]+|\s+[·•]\s+/).map(x=>x.trim()).filter(Boolean)){
  const s=x.toLowerCase();if(/^(niente|senza|no |evita|non )/.test(s)||seen.has(s))continue;
  const kind=garmentKind(s);
  zones[['parka','coat','scarf','cap','hat','gloves','glasses'].includes(kind)?0:1].push({label:x,kind});seen.add(s);
 }
 return zones;
}
function outfitRenderUrl(r,day,text,kind='worn'){
 const label=String(text||'').trim();
 const candidates=[r,...reports.filter(x=>x!==r&&(x.date===day||x.date===addDays(day,-1)))];
 for(const row of candidates){
  const found=(Array.isArray(row?.outfitRenders)?row.outfitRenders:[]).find(x=>x?.date===day&&x?.description===label&&(x.kind||'worn')===kind);
  if(validOutfitRender(found?.image))return found.image;
 }
 return '';
}
function proposalFor(day,created,prior){
 const rotated=rotate16(day,created.outfits).looks;
 const formal=/lavoro/i.test(created.outfits[0].title);
 const choices=[...rotated,...created.outfits].map(x=>x.description.replace(/Mezza zip/ig,'Maglia blu navy'));
 const options=[...new Set(choices.filter(x=>!formal||/blazer/i.test(x)||!created.outfits[0].description.includes('Blazer')))];
 const last=prior?.lookProposal?.description||prior?.outfits?.[0]?.description;
 const i=options.indexOf(last);
 return {description:options[(i+1)%options.length]||choices[0],title:'Nuova proposta',at:created.outfitCreatedAt,checklist:created.outfitChecklist};
}
const wardrobeSheets=new Map();
function clearWardrobeSheets(){
 for(const job of wardrobeSheets.values())job.then(url=>URL.revokeObjectURL(url)).catch(()=>{});
 wardrobeSheets.clear();
}
function wardrobeSheet(i){
 const owner=session?.user?.id;
 if(!owner)return Promise.reject(Error());
 const key=owner+'/'+i;
 if(!wardrobeSheets.has(key)){
  const request=(async()=>{
   const {data,error}=await auth.getSession();
   if(error||data.session?.user?.id!==owner)throw Error();
   const res=await fetch(endpoint+'/storage/v1/object/authenticated/cockpit-guardaroba/catalogo-'+i+'.jpg',{headers:{apikey:publicKey,Authorization:'Bearer '+data.session.access_token},cache:'no-store'});
   if(!res.ok||session?.user?.id!==owner)throw Error();
   const blob=await res.blob();
   if(!blob.type.startsWith('image/')||session?.user?.id!==owner)throw Error();
   const url=URL.createObjectURL(blob),probe=new Image();probe.src=url;
   try{await probe.decode()}catch(e){URL.revokeObjectURL(url);throw e}
   return url;
  })();
  wardrobeSheets.set(key,request);
  request.catch(()=>{if(wardrobeSheets.get(key)===request)wardrobeSheets.delete(key)});
 }
 return wardrobeSheets.get(key);
}
const catalogueNames=[
 'chino navy|chino blu navy','chino beige|chino beige sabbia|chino sabbia','chino blu medio','chino tortora','chino grigio antracite|chino antracite','jeans blu medio|jeans blu','pantaloni di velluto beige|velluto beige','pantaloni di velluto marrone|velluto marrone',
 'camicia bianca','camicia azzurra|camicia oxford azzurra','camicia a righe azzurre|camicia righe azzurre','camicia denim azzurra','camicia di flanella grigio chiaro|camicia flanella grigio chiaro','polo nera leggera|polo nera','polo cammello|polo cammello leggera','polo panna',
 'blazer grigio chiaro','blazer navy|blazer blu navy','dolcevita marrone cioccolato|dolcevita cioccolato','girocollo navy|maglia blu navy','girocollo nero','felpa nera con cappuccio','t-shirt bianca','t-shirt nera',
 'stringate marroni|scarpe marroni','mocassini testa di moro','mocassini neri','chelsea marroni','sneaker bianche|sneakers bianche','cintura marrone','calzini in merino','calzini blu navy in merino',
 'cappotto blu navy|cappotto navy|cappotto','parka navy impermeabile|parka impermeabile|parka','sciarpa tortora|sciarpa','berretto in lana grigio scuro|berretto','trench beige','maglia blu','parka navy imbottito','blazer blu',
 'clarks marroni stringate in pelle liscia|clarks marroni','chino blu','guanti','ombrello','occhiali da sole','borraccia','mezza zip','girocollo marrone scuro'
];
const catalogId=name=>catalogueNames.findIndex(s=>s.split('|').includes(String(name).trim().toLowerCase().replace(/\s+/g,' ')));
const studioLooks=[
 [0,8,16,24],[1,13,26],[2,9,17,24],[3,18,27],[5,10,28],[5,21,28],[1,19,22,28],
 [0,18,16,27],[3,8,17,25],[4,19,22,27],[0,14,17,25],[5,12,28],[1,20,23,28],[5,13,28],
 [6,19,22,27],[2,14,16,25],[7,9,17,24],[1,13,16,26],[5,11,28],[2,12,27],[5,19,22,28],
 [32,34,35,4,19,22,27],[32,34,35,9,37,41,40],[33,34,9,37,41,40],[33,34,14,17,0,27],[39,8,3,40],[32,34,35,8,39,3,40]
];
function studioMatch(parts){
 const key=ids=>ids.slice().sort((a,b)=>a-b).join('.');
 const ids=parts.map(catalogId).filter(i=>![29,30,31,42,43,44,45].includes(i));
 const match=values=>studioLooks.findIndex(a=>key(a)===key(values));
 const full=match(ids);
 if(full>=0)return {index:full,indoor:false};
 const body=ids.filter(i=>![32,33,34,35,36,38].includes(i));
 return {index:match(body),indoor:true};
}
function catalogueTile(label,index,model=false,onFail){
 const tile=el('div');tile.className=model?'studio-model':'cloth-tile';
 tile.setAttribute('role','img');tile.setAttribute('aria-label',label);
 const grid=model?3:4,cell=index%(grid*grid);
 tile.style.backgroundSize=grid*100+'% '+grid*100+'%';
 tile.style.backgroundPosition=(cell%grid)*100/(grid-1)+'% '+Math.floor(cell/grid)*100/(grid-1)+'%';
 tile.textContent='…';
 wardrobeSheet((model?0:3)+Math.floor(index/(grid*grid))).then(url=>{
  tile.style.backgroundImage='url("'+url+'")';tile.textContent='';
 }).catch(()=>{tile.textContent='Immagine non disponibile';if(onFail)onFail()});
 return tile;
}
function clothTile(name){
 const id=catalogId(name);
 if(id>=0)return catalogueTile(name,id);
 const tile=el('div');tile.className='cloth-tile';
 for(const r of reports)for(const x of r.outfitRenders||[]){
  if(x.kind!=='details'||!validOutfitRender(x.image))continue;
  const labels=singleGarments(x.description),index=labels.findIndex(l=>l.toLowerCase()===name.toLowerCase());
  if(index>=0&&labels.length<=9){tile.style.backgroundImage='url("'+x.image+'")';tile.style.backgroundSize='300% 300%';tile.style.backgroundPosition=index%3*50+'% '+Math.floor(index/3)*50+'%';return tile}
 }
 tile.textContent='Foto da aggiungere';return tile;
}
function drawBoard(host,text){
 const parts=singleGarments(text),match=studioMatch(parts);
 const fig=el('figure');fig.className='proposal-board';
 const flat=()=>{
  const mosaic=el('div');mosaic.className='photo-mosaic';
  for(const name of parts)mosaic.append(clothTile(name));
  fig.replaceChildren(mosaic,el('figcaption','Composizione fotografica · immagini indicative'));
 };
 if(match.index>=0){
 const model=catalogueTile('Look '+(match.indoor?'da interno':'completo')+' · '+text,match.index,true,flat);
 fig.append(model,el('figcaption',match.indoor?'Look da interno · capispalla e accessori qui sotto':'Look indossato · rendering fotografico indicativo'));
 }else flat();
 host.append(fig);
}
function drawSingles(host,parts){
 const section=el('section'),grid=el('div');section.className='outfit-details';grid.className='outfit-detail-grid';section.append(el('h4','Capi e accessori'));
 for(const name of parts){const fig=el('figure');fig.append(clothTile(name),el('figcaption',name));grid.append(fig)}
 section.append(grid);host.append(section);
}

function appendOutfitRender(host,r,day,text){
 host.dataset.lookDescription=String(text||'').trim();
 host.dataset.lookDate=day;
 const url=outfitRenderUrl(r,day,text);
 if(!url){drawBoard(host,text);return;}
 const figure=el('figure');figure.className='outfit-photo';
 const img=el('img');img.alt='Rendering del look: '+text;img.decoding='async';img.loading='lazy';
 const caption=el('figcaption','Rendering indicativo · vista d’insieme dell’outfit');
 img.addEventListener('error',()=>{if(figure.isConnected){figure.remove();drawBoard(host,text)}});
 img.src=url;figure.append(img,caption);host.append(figure);
}
function singleGarments(text){
 const labels=[],seen=new Set();
 for(const x of String(text||'').split(/[,;\n]+|\s+[·•]\s+/).map(x=>x.trim()).filter(Boolean)){
  const s=x.toLowerCase();if(/^(niente|senza|no |evita|non )/.test(s)||seen.has(s))continue;
  labels.push(x);seen.add(s);
 }
 return labels;
}
function appendGarmentDetails(host,r,day,text){
 const pieces=singleGarments(text);
 if(!pieces.length)return;
 const url=outfitRenderUrl(r,day,text,'details');
 if(!url||pieces.length>9){drawSingles(host,pieces);return;}
 const section=el('section');section.className='outfit-details';
 section.append(el('h4','Capi e accessori'),el('p','Immagini indicative dei singoli pezzi.'));
 const grid=el('div');grid.className='outfit-detail-grid';
 pieces.forEach((label,i)=>{
  const photo=el('figure'),thumb=el('div');thumb.className='outfit-detail-photo';
  thumb.role='img';thumb.setAttribute('aria-label',label);
  thumb.style.backgroundImage='url("'+url+'")';
  thumb.style.backgroundPosition=((i%3)*50)+'% '+(Math.floor(i/3)*50)+'%';
  photo.append(thumb,el('figcaption',label));grid.append(photo);
 });
 section.append(grid);host.append(section);
}
function drawOutfitBands(host,text){
 const pieces=garmentGroups(text);
 pieces.forEach((zone,i)=>{
  if(!zone.length)return;
  const band=el('div');band.className='look-band';
  const copy=el('div');copy.append(el('h4',i?'02   Al chiuso':'01   All’aperto'));
  zone.forEach(p=>copy.append(el('p',p.label)));
  band.append(copy);host.append(band);
 });
}
function renderWardrobe(){
 const original=report===demo?[]:(report.outfits||[]).filter(Boolean);
 const rot=original.length&&session&&report.date===romeDate()&&report.outfitCreatedAt&&!report.outfitManual?rotate16(report.date,original):null;
 const list=photoChoices(report,rot?rot.looks:original);
 const proposal=report.lookProposal;
 if(proposal?.description){
  const found=list.findIndex(x=>x.description===proposal.description);
  if(found>=0)list.splice(found,1);
  list.unshift(proposal);
 }
 const checks=report===demo?[]:report.outfitChecklist||[];
 const box=contentCard('Outfit a strati');
 if(!list.length){msg(box,'Outfit non disponibile.');rows(contentCard('Checklist abbigliamento'),checks);return;}
 if(!wardrobeState.has(report))wardrobeState.set(report,{index:0,checked:new Set()});
 const state=wardrobeState.get(report);if(state.index>=list.length)state.index=0;
 const wrap=el('div');wrap.className='lookbook';box.append(wrap);
 const tabs=el('div');tabs.className='look-tabs';wrap.append(tabs);
 const panel=el('div');wrap.append(panel);
 function draw(){
  panel.replaceChildren();
  [...tabs.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===state.index)));
  const x=list[state.index],text=String(x.description||x.title||x);
  if(x.photoBackup)msg(panel,'Look fotografico salvato per il '+report.date.split('-').reverse().join('/')+'.');
  appendOutfitRender(panel,report,report.date,text);
  appendGarmentDetails(panel,report,report.date,text);
  drawOutfitBands(panel,text);
  safeLink(panel,x);
  if(x.photoBackup)return;
  if(x===proposal)wearControls16(panel,{...rotate16(report.date,[x]),reason:'Proposta su richiesta'},report.date,text);
  else if(rot)wearControls16(panel,rot,report.date,text);
  else if(report.outfitManual)msg(panel,'Look personalizzato per oggi');
  const todo=el('div');todo.className='look-check';
  const currentChecks=x===proposal?proposal.checklist||[]:checks;
  const lines=currentChecks.filter(c=>/prima di uscire/i.test(c?.title||'')).map(c=>c.description).filter(Boolean);
  if(lines.length){
   todo.append(el('strong','Prima di uscire'));
   for(const line of lines.join(', ').replace(/\.$/,'').split(/[,;]|\s+e\s+(?=strato|calzini|cintura|sciarpa|berretto)/i).map(s=>s.trim()).filter(Boolean)){
    const label=el('label'),input=el('input');input.type='checkbox';input.checked=state.checked.has(line);
    input.onchange=()=>input.checked?state.checked.add(line):state.checked.delete(line);
    label.append(input,el('span',line));todo.append(label);
   }
   panel.append(todo);
  }
  const rest=currentChecks.filter(c=>!c?.description||!/prima di uscire/i.test(c.title||''));
  if(rest.length)rows(panel,rest);
 }
 list.forEach((v,i)=>btn(String(v.title||'Proposta '+(i+1)).replace(/^[A-Z] · (Se resti )?/,'').replace(/ consigliato$/i,'').replace(/^fuori più a lungo$/i,'Più tempo fuori').replace(/^più/,'Più'),()=>{state.index=i;draw()},tabs));
 draw();
}

const socialCache=new Map();
async function loadSocialTags(server,zone){
 const origin='https://'+server;
 let cached=socialCache.get(server);
 if(!cached||Date.now()-cached.time>900000){
  const time=Date.now();
  const promise=fetch(origin+'/api/v1/trends/tags?limit=3',{credentials:'omit',referrerPolicy:'no-referrer',signal:globalThis.AbortSignal?.timeout?.(7000)})
   .then(res=>res.ok?res.json():[]).then(list=>Array.isArray(list)?list.filter(t=>typeof t?.name==='string'&&t.name.length<=100).slice(0,3):[]).catch(()=>[]);
  cached={time,promise};socialCache.set(server,cached);
 }
 const tags=await cached.promise;
 const stamp=new Date(cached.time).toLocaleTimeString('it-IT',{timeZone:'Europe/Rome',hour:'2-digit',minute:'2-digit'});
 const label=el('small',server+' · '+(tags.length?stamp:'Vedi trend ↗'));
 if(!tags.length){
  const link=el('a');link.href=origin+'/explore/tags';link.target='_blank';link.rel='noopener noreferrer';link.append(label);zone.append(link);return;
 }
 zone.append(label);
 for(const tag of tags){
  const link=el('a','#'+tag.name);link.href=origin+'/tags/'+encodeURIComponent(tag.name);link.target='_blank';link.rel='noopener noreferrer';zone.append(link);
 }
}

// Coach: only suggest work that has an explicit action, a dated open task, or a confirmed deadline.
function coachPriorities(day,todo,priorities,remoteTasks,waitingPredicate){
 const norm=s=>String(s||'').trim().toLowerCase().replace(/\s+/g,' ');
 const date=s=>/^\d{4}-\d{2}-\d{2}/.test(s||'')?s.slice(0,10):'';
 const parentIds=new Set(remoteTasks.map(x=>String(x.parent||x.parent_id||'')).filter(Boolean));
 const excluded=t=>!t||!t.title||/^\s*(\*|WBS\b|\[WBS\])/i.test(t.title)||/^(done|completat|chius|fatt|cancel)/i.test(t.status||'')||parentIds.has(String(t.id||t.uid||''))||waitingPredicate(t);
 const remote=t=>remoteTasks.find(x=>t.url?.endsWith('/'+encodeURIComponent(x.id))||t.uid&&t.uid===x.id||norm(t.title)===norm(x.title));
 const accepted=[],seen=new Set();
 const add=x=>{const key=norm(x.title);if(key&&!seen.has(key)){accepted.push(x);seen.add(key)}};
 for(const p of priorities){
  const x=typeof p==='string'?{title:p}:p;if(!x?.title||!x.action||excluded(x))continue;
  const match=todo.find(t=>norm(t.title)===norm(x.title)||x.url&&t.url===x.url);
  if(match&&excluded(remote(match)||match))continue;
  if(date(x.dueDate)>day&&!x.impact)continue;
  add({...x,url:x.url||match?.url,reason:x.impact||x.description||'Priorità del briefing'});
  if(accepted.length===3)return accepted;
 }
 const candidates=todo.map(t=>({...t,remote:remote(t)})).filter(t=>{
  const x=t.remote||t, due=date(x.due_date||t.dueDate),hard=date(x.deadline||t.deadline),priority=Number(x.priority||t.priority||0);
  return !excluded(t)&&!excluded(x)&&!/^\s*\[NG-\d+\]\s*\[(?:CONFERMATO|DA DEFINIRE|DA CONCORDARE|DA VALIDARE|RISCHIO)\]/i.test(t.title)&&(hard&&hard<=day||due===day||due&&due<day&&priority>=3);
 }).map(t=>{
  const x=t.remote||t, due=date(x.due_date||t.dueDate),hard=date(x.deadline||t.deadline),priority=Number(x.priority||t.priority||0);
  return {...t,score:(hard&&hard<=day?100:due===day?60:20)+priority,
   reason:hard&&hard<=day?'Deadline '+dateAt(hard,{day:'numeric',month:'short'}):due===day?'Scadenza operativa oggi':'Arretrata · priorità alta',
   action:t.action||'Apri l’attività e definisci o completa la prossima azione.'};
 }).sort((a,b)=>b.score-a.score||String(a.time||'99').localeCompare(String(b.time||'99')));
 for(const t of candidates){add(t);if(accepted.length===3)break}
 return accepted;
}
function coachChanges(r,prev){
 const out=[],complete=(a,b,k)=>a?.coachCoverage?.[k]==='complete'&&b?.coachCoverage?.[k]==='complete';
 if(!prev)return {out,groups:0};
 let groups=0;
 const norm=x=>String(x??'').trim().toLowerCase().replace(/\s+/g,' ');
 const key=x=>x.uid||x.taskId||x.id||x.url||norm(x.title);
 const cmp=(a,b,label,fields)=>{const old=new Map(b.filter(x=>x?.title).map(x=>[key(x),x]));
  for(const x of a.filter(x=>x?.title)){const y=old.get(key(x));if(!y||fields.some(k=>norm(x[k])!==norm(y[k])))out.push({x,label,status:y?'Aggiornato':'Nuovo'});}
 };
 if(complete(r,prev,'agenda')&&r.weekAgenda&&prev.weekAgenda){
  const shared=Object.keys(r.weekAgenda).filter(d=>d>=r.date&&Array.isArray(r.weekAgenda[d])&&Array.isArray(prev.weekAgenda[d]));
  if(shared.length){groups++;for(const d of shared)cmp(partition(r.weekAgenda[d]).events,partition(prev.weekAgenda[d]).events,'Agenda · '+d,['title','time','endTime','dueDate','availability']);}
 }
 if(complete(r,prev,'tasks')&&Array.isArray(r.agenda)&&Array.isArray(prev.agenda)){groups++;cmp(partition(r.agenda).tasks,partition(prev.agenda).tasks,'Attività',['title','dueDate','deadline','time','action']);}
 for(const [k,l,f] of [['waiting','Attese',['title','nextContact','expected','contact','action']],['risks','Rischi',['title','deadline','dueDate','kind','action']]]){
  if(complete(r,prev,k)&&Array.isArray(r.todoistPanels?.[k])&&Array.isArray(prev.todoistPanels?.[k])){groups++;cmp(r.todoistPanels[k],prev.todoistPanels[k],l,f);}
 }
 return {out,groups};
}
function renderCoach(host,{r,prev,day,data,todo,pri,live,session,now}){
 const section=(title,sub)=>{const s=el('section');s.className='coach-panel';s.append(el('h3',title));if(sub){const p=el('small',sub);p.className='coach-sub';s.append(p)}host.append(s);return s};
 const detail=(s,label,val)=>{if(val){const p=el('p');p.append(el('b',label+' · '),document.createTextNode(String(val)));s.append(p)}};
 const row=(s,label,title)=>{const d=el('div');d.className='coach-row';if(label)d.append(el('small',label));d.append(el('strong',title));s.append(d);return d};
 const fmt=d=>d?dateAt(d.slice(0,10),{day:'numeric',month:'short'}):'';
 const priorities=section('Le 3 priorità','Prima le azioni ad alto impatto');
 const items=coachPriorities(day,todo,pri,live?(projectScan?.tasks||[]):[],x=>live&&!!(matchesWait(x)||CockpitZero.waitInfo(x)));
 items.forEach((x,i)=>{const d=row(priorities,'0'+(i+1)+' · '+x.reason,displayTitle(x));detail(d,'Azione',x.action);detail(d,'Risultato atteso',x.result);if(Number.isFinite(x.durationMinutes)&&x.durationMinutes>0&&x.durationMinutes<=480)detail(d,'Tempo indicativo',x.durationMinutes+' min');safeLink(d,x)});
 if(!items.length)msg(priorities,'Nessuna priorità concreta verificabile nei dati disponibili.');
 const agenda=section('Agenda intelligente','Impegni confermati · senza dedurre tempi o disponibilità');
 const upcoming=data.events.filter(x=>!live||!x.time||(x.endTime?x.endTime>now:x.time>=now));
 const pairs=verifiedOverlaps(data.events);
 for(const x of upcoming.slice(0,4)){const d=row(agenda,[x.time?(x.time+(x.endTime?'–'+x.endTime:'')):'Tutto il giorno',availabilityOf(x)==='tentative'?'Da confermare':''].filter(Boolean).join(' · '),displayTitle(x));
  const meet=r.agenda?.find?.(y=>y?.uid&&y.uid===x.uid||y?.title===x.title&&y?.time===x.time);
  detail(d,'Preparazione',x.preparation||meet?.preparation);detail(d,'Partenza',x.departure||meet?.departure);safeLink(d,x);
 }
 if(!upcoming.length)msg(agenda,'Nessun ulteriore impegno nei dati disponibili.');
 if(pairs.length)for(const [a,b] of pairs.slice(0,3))detail(agenda,'Sovrapposizione verificata',displayTitle(a)+' ('+a.time+'–'+a.endTime+') / '+displayTitle(b)+' ('+b.time+'–'+b.endTime+')');
 const future=r.weekAgenda&&Object.keys(r.weekAgenda).filter(d=>d>day&&d<=addDays(day,7)&&Array.isArray(r.weekAgenda[d])).sort().flatMap(d=>partition(r.weekAgenda[d]).events.map(e=>({...e,coachDay:d})))||[];
 if(future.length){const more=el('details');more.append(el('summary','Prossimi 7 giorni · impegni rilevati'));for(const x of future.slice(0,12)){const d=row(more,fmt(x.coachDay)+' · '+[x.time,x.endTime].filter(Boolean).join('–'),displayTitle(x));detail(d,'Preparazione',x.preparation);detail(d,'Partenza',x.departure);safeLink(d,x)}agenda.append(more);}
 if(data.uncertain.length)msg(agenda,data.uncertain.length+' voci da verificare o di contesto; non sono trattate come impegni certi.');
 const risks=section('Sblocca e anticipa','Ricontatti e scadenze nei prossimi 7 giorni');
 const w=(Array.isArray(r.todoistPanels?.waiting)?r.todoistPanels.waiting:[]), due=new Map();
 for(const x of live?waitingProjects:[]){if(x.follow&&x.follow<=addDays(day,7))due.set(x.url||x.title,{...x,nextContact:x.follow,contact:x.who})}
 for(const x of w)if(x.nextContact&&x.nextContact<=addDays(day,7)){const key=x.url||x.title;due.set(key,{...x,...due.get(key),expected:x.expected,action:x.action})}
 const contacts=[...due.values()].sort((a,b)=>a.nextContact.localeCompare(b.nextContact));
 for(const x of contacts.slice(0,3)){const d=row(risks,(x.nextContact<=day?'Ricontatto · ':'Entro · ')+fmt(x.nextContact)+(x.contact?' · '+x.contact:''),displayTitle(x));detail(d,'Atteso',x.expected);detail(d,'Prossimo passo',x.action);safeLink(d,x)}
 const listed=(Array.isArray(r.todoistPanels?.risks)?r.todoistPanels.risks:[]).filter(x=>x.kind==='blocked'||x.deadline&&x.deadline<=addDays(day,7)||x.dueDate&&x.dueDate<=addDays(day,7));
 if(live)for(const x of (projectScan?.tasks||[])){
  if(!x.deadline||x.deadline.slice(0,10)>addDays(day,7)||CockpitZero.waitInfo(x)||/^(done|completat|chius|fatt|cancel)/i.test(x.status||'')||/^\s*\*/.test(x.title||''))continue;
  const url='https://app.todoist.com/app/task/'+encodeURIComponent(x.id);if(!listed.some(y=>y.url===url||y.title===x.title))listed.push({title:x.title,deadline:x.deadline,dueDate:x.due_date,url});
 }
 listed.sort((a,b)=>String(a.deadline||a.dueDate||'').localeCompare(String(b.deadline||b.dueDate||'')));
 for(const x of listed.slice(0,3)){const d=row(risks,x.kind==='blocked'?'Blocco da risolvere':x.deadline?'Deadline · '+fmt(x.deadline):'Data operativa · '+fmt(x.dueDate),displayTitle(x));if(x.deadline&&x.dueDate)detail(d,'Data operativa',fmt(x.dueDate));detail(d,'Azione',x.action||x.description);safeLink(d,x)}
 if(!contacts.length&&!listed.length)msg(risks,'Nessun ricontatto o rischio datato nei dati disponibili.');
 if(live){btn('Tutte le attese',()=>navigate('In attesa'),risks).className='bm-link';btn('Tutti i rischi',()=>navigate('Rischi'),risks).className='bm-link'}
 const c=coachChanges(r,prev),diff=section('Cosa cambia da ieri',prev?'Confronto con '+fmt(prev.date):'Prima edizione disponibile');
 if(c.groups<4)msg(diff,'Confronto operativo '+(c.groups?'parziale':'non verificabile')+'; non sono dedotte cancellazioni o nuove voci dai dati mancanti.');
 if(c.out.length){for(const v of c.out.slice(0,4)){const d=row(diff,v.label+' · '+v.status,displayTitle(v.x));safeLink(d,v.x)}}
 else if(c.groups===4)msg(diff,'Nessuna variazione operativa rilevata nei dati confrontati.');
 const editorial=briefingChanges(r,prev).changes;if(editorial.length){const more=el('details');more.append(el('summary','Notizie nuove o aggiornate · '+editorial.length));for(const v of editorial.slice(0,6)){const d=row(more,v.label+' · '+v.status,displayTitle(v.x));detail(d,'Perché mi riguarda',v.x.impact);safeLink(d,v.x)}diff.append(more);}
}

function renderBrief(){
 const root=$('content'),saved=report!==demo,day=romeDate(),live=!saved||report.date===day;
 const r=saved?report:{}, arr=a=>Array.isArray(a)?a.filter(Boolean):[];
 const date=d=>d.split('-').reverse().join('/');
 const div=(c,t,tag='div')=>{const e=el(tag,t);e.className=c;return e};
 const image=i=>{const e=div('bm-art',null,'span');e.style.backgroundPosition=i%3*50+'% '+Math.floor(i/3)*50+'%';e.setAttribute('aria-hidden','true');return e};
 const host=div('full bm');root.append(host);
 const group=(parent,title,cls='')=>{
  const d=div(cls,null,'details'),s=el('summary');if(typeof title==='string')s.textContent=title;else s.append(title);
  d.append(s);parent.append(d);return d;
 };
 function collect(parent,fn){
  const n=root.children.length;fn();while(root.children.length>n)parent.append(root.children[n]);
 }
 function line(parent,item,label,i){
  const x=typeof item==='string'?{title:item}:item;
  const row=div('bm-row'),copy=div('bm-copy');
  if(typeof i==='number')row.append(image(i));else if(i)row.append(div('bm-num',i,'b'));
  if(label)copy.append(div('bm-label',label,'small'));
  copy.append(el('strong',x.title||x.description||'Dettaglio'));if(typeof i==='number'&&x.impact)copy.append(div('coach-news-impact',x.impact,'small'));row.append(copy);
  const d=group(parent,row,'bm-story');
  const body=[x.time,x.dueDate,x.scope,x.period,x.title&&(x.description||x.summary),x.source].filter(Boolean).join(' · ');
  if(body)d.append(el('p',body));
  for(const [label,value] of [['Perché mi riguarda',x.impact],['Prossima azione',x.action]])if(value){const para=el('p');para.append(el('b',label+' · '),document.createTextNode(String(value)));d.append(para);}
  safeLink(d,x);
  if(d.children.length===1)d.replaceWith(row);
 }
 const prev=reports.find(q=>q.date<r.date);
 const diff=briefingChanges(r,prev);
 const changed=new Map(diff.changes.map(v=>[v.x,v.status]));
 if(!live||!saved){
  const bar=div('bm-alert',saved?'Archivio · '+date(r.date)+' · Dati storici':'Edizione non disponibile');
  if(saved)btn('Torna a TODAY',()=>{report=reports.find(x=>x.date===day)||demo;render();window.scrollTo(0,0)},bar);
  host.append(bar);
 }
 const data=partition(session?(live?unifiedAgenda().concat(waitingProjects):arr(r.agenda)):[]);
 const now=currentTime(),next=data.events.find(x=>x.time&&(!live||x.time>=now));
 const reminders=waitingProjects.filter(t=>t.follow&&t.follow<=day).length;
 const late=x=>x.dueDate?x.dueDate.slice(0,10)<day:x.period==='Arretrati';
 const todo=data.tasks.filter(x=>!/^\s*\*\s/.test(x.title)&&(!live||(x.source==='Todoist'&&(!x.dueDate||x.dueDate.slice(0,10)<=day))))
 .map(x=>late(x)?{...x,period:'Arretrati'}:x)
 .sort((a,b)=>Number(late(b))-Number(late(a))||String(a.dueDate||day).slice(0,10).localeCompare(String(b.dueDate||day).slice(0,10))||(a.time||'99').localeCompare(b.time||'99'));
 const runnable=x=>!live||(!matchesWait(x)&&!CockpitZero.waitInfo(x));const pri=arr(r.priorities).filter(runnable),dec=arr(r.decisions).filter(runnable);
 const hero=div('bm-hero'),intro=div('bm-intro');
 const first=next||data.events.find(x=>!x.time)||todo[0]||pri[0];
 const kind=next?(live?'Prossimo impegno':'Primo impegno'):!first?'Oggi':data.events.includes(first)?'Tutto il giorno':todo.includes(first)?'Scadenza':'Priorità';
 intro.append(div('bm-label',kind,'small'));
 if(first?.time)intro.append(div('bm-time',first.time));
 intro.append(el('h2',first?displayTitle(first):session?'Nessun impegno rilevato':'Accedi per vedere i tuoi impegni'));
 hero.append(intro,image(8));host.append(hero);
 if(session)renderCoach(host,{r,prev,day:live?day:r.date,data,todo,pri,live,session,now});
 const plan=div('bm-card');host.append(plan);
 const agenda=group(plan,'Promemoria','bm-more');

 if(live&&session)collect(plan,sourceNotice);
 if(live&&session&&waitingIssue)msg(plan,'Attese · '+waitingIssue);
 if(live&&waitingProjects.length)btn('In attesa · '+waitingProjects.length+' · Da ricontattare · '+reminders,()=>navigate('In attesa'),plan).className='bm-link';

 collect(agenda,()=>{renderOrganizational(data);renderFamilyChecks(data)});
 const actions=[],seen=new Set(first?[displayTitle(first).toLowerCase()]:[]);
 const add=(x,l)=>{if(!x)return;const k=String(x.title||x).toLowerCase().trim();if(!seen.has(k)){actions.push([x,l]);seen.add(k)}};
 const task=x=>add(x,x?.period==='Arretrati'?'Scaduta':x?.time?'Entro le '+x.time:'Da fare');
 if(live){for(const x of todo)actions.push([x,late(x)?'Scaduta':x.time?'Entro le '+x.time:'Da fare']);}else{
 add(pri.find(x=>x!==first),'Priorità');task(todo.find(x=>x!==first));add(dec[0],'Da decidere');
 pri.forEach(x=>add(x,'Priorità'));todo.forEach(task);dec.forEach(x=>add(x,'Da decidere'));
 }
 const titleRow=div('bm-title');plan.append(titleRow);if(actions.length)titleRow.append(el('h3',live?'Elenco attività':'Da fare'));
 if(live&&actions.length){
  const all=group(plan,'Tutte le attività · '+actions.length,'bm-more');const list=div('today-due');all.append(list);
  if(actions.length>5){
   list.classList.add('scroll-five');list.tabIndex=0;
   list.setAttribute('role','region');list.setAttribute('aria-label','Scadenze Todoist · '+actions.length);
  }
  actions.forEach(([x,l],i)=>line(list,x,l,String(i+1).padStart(2,'0')));
  if(actions.length>5)all.append(div('bm-label','Scorri per vedere tutte le '+actions.length+' attività ↓','small'));
 }else actions.slice(0,3).forEach(([x,l],i)=>line(plan,x,l,'0'+(i+1)));
 if(dec.length||pri.length||r.review?.length||r.risks?.length){
  const other=group(agenda,'Priorità, decisioni e revisione','bm-more');
  for(const [l,items] of [['Priorità',pri],['Da decidere',dec],['Rischi',arr(r.risks)],['Revisione',arr(r.review)]])items.forEach(x=>line(other,x,l));
 }
 
 if(agenda.children.length===1)agenda.remove();else plan.append(agenda);
 if(live&&session)todayNis(host,r,day);
 const w=live&&weatherNow?.date===day?weatherNow:null;
 const forecast=div('bm-forecast'),left=div('forecast-copy');
 left.append(div('bm-label',live?'Firenze · Meteo':'Meteo','small'));
 if(w){
  left.append(el('strong',w.min+'° – '+w.max+'° · '+weatherLabel(w.code)));
  if(w.periods?.length)left.append(el('small','Pioggia max '+Math.max(...w.periods.map(p=>p.rain))+'%'));
 }else left.append(el('strong',live?'Meteo non disponibile':'Meteo storico'));
 const weatherIcon=div('weather-symbol');weatherIcon.setAttribute('aria-hidden','true');
 const sky={"sun":"M16 3v3m0 20v3M3 16h3m20 0h3M7 7l2 2m14 14 2 2M7 25l2-2M23 9l2-2M23 16a7 7 0 1 1-14 0 7 7 0 1 1 14 0","cloud":"M8 21a5 5 0 1 1 1-10 8 8 0 0 1 15 1 4.5 4.5 0 1 1 0 9Z","fog":"M5 15a5 5 0 0 1 5-6 7 7 0 0 1 13 1 5 5 0 0 1 5 5M3 19h19m-14 4h21M4 27h15","rain":"M9 24l-2 4m10-4-2 4m10-4-2 4","storm":"M17 17l-5 7h7l-4 6","snow":"M16 3v26M5 9l22 14M5 23 27 9M12 6l4 4 4-4M12 26l4-4 4 4M6 14l5-1-1-5M22 24l-1-5 5-1M6 18l5 1-1 5M22 8l-1 5 5 1","none":"M11 11a5 5 0 1 1 7 5q-2 1-2 5M16 26v1"};
 const path=!w?sky.none:w.code<2?sky.sun:w.code<4?sky.cloud:w.code<=48?sky.fog:w.code>=95?sky.cloud+sky.storm:w.code>=71&&w.code<=77?sky.snow:sky.cloud+sky.rain;
 weatherIcon.style.setProperty('--sky','url("data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="'+path+'" stroke="#175470" fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>')+'")');
 forecast.append(weatherIcon,left);
 const weather=group(host,forecast,'bm-card bm-weather');
 if(live&&session)weather.open=keepWeatherOpen;
 weather.ontoggle=()=>{if(weather.isConnected&&live&&session)keepWeatherOpen=weather.open};
 if(live){
  if(w){const grid=div('bm-periods');for(const p of w.periods){
   const tile=div('');tile.append(el('small',p.name),el('strong',p.min+'° – '+p.max+'°'),el('span','Pioggia '+p.rain+'%'));
   const meter=el('meter');meter.max=100;meter.value=p.rain;meter.setAttribute('aria-label','Probabilità di pioggia');tile.append(meter,el('small','Vento '+p.wind+' km/h'));grid.append(tile);
  }weather.append(grid)}
  renderWeather(weather);
 }else msg(weather,'Meteo storico non disponibile.');
 if(session&&live){
 if(typeof WorkTogether!=='undefined')WorkTogether.today(host,projectScan);
 dailyExtras(host,plan,group,line,r,day,todo);
 }
 const categories=[
 ['Firenze e Toscana',['local'],0],
 ['Italia e mondo',['politics','economy','chronicle','world','news'],1],
 ['Lavoro e tecnologia',['industry','enterprise','companies','cyber'],3],
 ['Sport e cultura',['fiorentina','sport','culture','proaudio'],5]];
 const art={world:2,'trend-world':2,cyber:4,nis2:4,enterprise:4,culture:6,proaudio:7};
 const labels=Object.fromEntries(editorialGroups.flatMap(([n,items])=>items.map(([k,l])=>[k,n==='Trend'?'Trend · '+l:l])));
 const news=div('bm-card bm-news');host.append(news);
 news.append(el('h3','Radar personale e professionale'));
 if(r.feedAt)news.append(el('small','Rassegna · '+new Date(r.feedAt).toLocaleString('it-IT',{timeZone:'Europe/Rome'})));
 if(/parzial|incomplet/i.test(r.coverageNote||''))news.append(div('bm-note','Copertura parziale'));
 const groups=categories.map(([name,keys,id])=>{
  const items=[],notes=[],links=[];
  for(const key of keys){
   const b=r.editorial?.[key],label=labels[key]||(key==='nis2'?'NIS2':'Italia');
   if(b?.state!=='not_checked')for(const x of arr(b?.items??r[key]))items.push({x,label,id:art[key]??id});
   if(b&&(b.note||b.state&&b.state!=='ok'))notes.push(label+' · '+(b.note||externalSourceLabels[b.state]||'Copertura non indicata'));
   for(const link of arr(b?.links))links.push([label,link]);
  }
  items.sort((a,b)=>Number(changed.has(b.x))-Number(changed.has(a.x)));
  return {name,items,notes,links};
 });
 const featured=new Set();
 const story=(parent,v)=>line(parent,v.x,v.label+(changed.has(v.x)?' · '+changed.get(v.x):''),v.id);
 for(const g of groups){
  const v=g.items.find(v=>!featured.has(v.x.title||v.x));
  if(v){featured.add(v.x.title||v.x);story(news,v);g.lead=v}
 }
 if(!featured.size)msg(news,'Nessun titolo disponibile.');
 const social=div('bm-card bm-social');host.append(social);
 social.append(el('h3','Trend social e ricerche'));
 msg(social,'Classifiche separate: Google misura ricerche; X e Mastodon conversazioni sui rispettivi servizi. Non sono confrontabili.');
 const trendAt=r.trendAt||(r.watch&&TREND_KEYS.some(k=>r.watch[k]?.items?.length)?r.watchAt:null);
 const stamp=at=>typeof at==='string'&&Number.isFinite(Date.parse(at))?new Date(at).toLocaleString('it-IT',{timeZone:'Europe/Rome'}):'Orario non verificato';
 if(trendAt)social.append(el('small','Edizione · '+stamp(trendAt)));
 for(const [key,name,local] of [['trend-it','Italia',true],['trend-world','Estero · campione di Paesi',false]]){
  const area=div('bm-area');social.append(area);area.append(el('h4',name));
  const sources=local?['xi','it','mi']:['xw','us','gb','de','jp','br','mw'],block=r.editorial?.[key], all=trends16(r.watch||{},local,r.trendEnrichment||[]);
  const native=sources.filter(k=>r.watch?.[k]?.ok===true);
  msg(area,'Fonti verificate: '+native.length+'/'+sources.length+' · '+(native.length===sources.length?'copertura completa delle fonti previste':'copertura parziale'));
  for(const k of sources){
   const w=r.watch?.[k], picks=all.filter(x=>x.k===k), scope=trendSourceNames[k],sourceAt=w?.checkedAt||w?.at||trendAt;
   const box=group(area,scope+' · '+(w?.ok===true?(picks.length?picks.length+' trend':'Nessun trend riportato'):'Fonte non verificata'),'bm-more');
   msg(box,stamp(sourceAt)+(w?.ok!==true?' · Dato eventualmente disponibile non certifica la copertura.':''));
   for(const entry of picks){line(box,entry,entry.source);const details=box.lastElementChild;if(details?.tagName==='DETAILS'&&entry.evidenceUrl){safeLink(details,{url:entry.evidenceUrl,title:'Evidenza del motivo'});details.append(el('small','Verificato · '+stamp(entry.checkedAt)));details.open=true}}
   if(w?.url)safeLink(box,{url:w.url,title:'Fonte della classifica'});
   if(picks.length&&(k==='xi'||k==='it'||k==='xw'))box.open=true;
  }
  const imported=arr(block?.items);
  if(imported.length){const extra=group(area,'Altri trend dal briefing · '+imported.length,'bm-more');for(const entry of imported)line(extra,entry,entry.source||'Dal briefing');}
  if(block?.note)msg(area,block.note);
  for(const item of arr(block?.links))safeLink(area,item);
 }
 const rest=div('bm-card');host.append(rest);
 rest.append(el('h3','Approfondimenti'));
 for(const g of groups){
  const list=g.items.filter(v=>v!==g.lead);
  if(!list.length&&!g.notes.length&&!g.links.length)continue;
  const more=group(rest,g.name+(list.length?' · +'+list.length:''),'bm-more');
  list.forEach(v=>story(more,v));
  for(const [label,x] of g.links){const p=el('p',(x.title||label)+' · ');safeLink(p,x);more.append(p)}
  g.notes.forEach(t=>msg(more,t));
 }
 if(saved){
  const changes=group(rest,'Cosa cambia'+(prev?' · '+diff.changes.length+' notizie verificate':''),'bm-more');
  collect(changes,renderChanges);
  if(r.coverageNote)msg(group(rest,'Fonti e copertura','bm-more'),r.coverageNote);
 }
 const archive=group(rest,'Archivio · '+reports.length,'bm-more');
 if(!reports.length)msg(archive,'Nessuna edizione salvata.');
 for(const q of reports)btn(date(q.date),()=>{report=q;render();window.scrollTo(0,0)},archive).setAttribute('aria-pressed',String(q===report));
}
function briefingCoverage16(r){
 const names={ok:'Verificata',partial:'Parziale',no_update:'Verificata, nessuna novità',not_checked:'Non verificata'};
 const itemCount=x=>Array.isArray(x)?x.filter(y=>y&&(y.title||y.description||typeof y==='string')).length:0;
 const nativeTrend=(local)=>{const w=r?.watch||{},keys=local?['xi','it','mi']:['xw','us','gb','de','jp','br','mw'];return keys.some(k=>itemCount(w[k]?.items)>0);};
 const rows=editorialGroups.flatMap(([section,items])=>items.map(([key,label])=>{
  if(key==='trend-it'||key==='trend-world'){
   const local=key==='trend-it',keys=local?['xi','it','mi']:['xw','us','gb','de','jp','br','mw'],watch=r?.watch||{},verified=keys.filter(k=>watch[k]?.ok===true).length;
   const picks=trends16(watch,local,r?.trendEnrichment||[]),explained=picks.filter(x=>x.evidenceUrl).length,additional=itemCount(r?.editorial?.[key]?.items);
   return ['Trend · '+label,verified+'/'+keys.length+' fonti verificate · '+picks.length+' trend in classifica · '+explained+' motivi con evidenza'+(additional?' · '+additional+' dal briefing':'')];
  }
  const b=r?.editorial?.[key], count=itemCount(b?.items);
  const old=itemCount(r?.[key])||((key==='trend-it'||key==='trend-world')&&nativeTrend(key==='trend-it')?1:0);
  let state=names[b?.state]||'Non verificata';
  if(b?.state==='ok'&&!count)state='Dichiarata verificata, senza contenuti';
  if(!b&&old)state='Contenuti presenti nel feed';
  if(!b&&['politics','chronicle'].includes(key)&&itemCount(r?.news))state='Rassegna Italia presente; rubrica non distinta';
  return [(section==='Trend'?'Trend · ':'')+label,state+(count?' · '+count+(count===1?' voce':' voci'):'')];
 }));
 const nis=r?.watch, nisCount=['ac','ni','ob','eu','enisa'].filter(k=>nis?.[k]?.ok===true).length;
 rows.push(['NIS2 Italia',nisCount?nisCount+'/5 fonti riportate nell’edizione':'Fonti non verificate']);
 return rows;
}
function renderDebug(){
 if(!session)return;
 const box=contentCard('Diagnostica'), d=el('details');d.className='diagnostics';d.open=debugOpen;d.append(el('summary','Stato delle fonti e strumenti di verifica'));box.append(d);
 d.ontoggle=()=>{debugOpen=d.open;};
 msg(d,'Aggiornamenti server: 05:55 e 13:00 · Vallina esclusa');
 if(snapshotAt)msg(d,'Ultima istantanea server: '+snapshotAt);if(snapshotError)msg(d,snapshotError);
 const edition=reports.find(x=>x.date===romeDate());
 const coverage=el('details');coverage.className='diagnostic-line';coverage.append(el('summary','Copertura dell’edizione di oggi'));d.append(coverage);
 if(!edition)msg(coverage,'Nessuna edizione salvata per oggi.');
 else{
  const time=at=>typeof at==='string'&&Number.isFinite(Date.parse(at))?new Date(at).toLocaleString('it-IT',{timeZone:'Europe/Rome'}):'ora non registrata';
  msg(coverage,'Rassegna: '+time(edition.feedAt)+' · Trend: '+time(edition.trendAt||(edition.watch&&(trends16(edition.watch,true).length||trends16(edition.watch,false).length)?edition.watchAt:null))+' · NIS2: '+time(edition.watchAt));
  for(const [label,state] of briefingCoverage16(edition))msg(coverage,label+': '+state);
  msg(coverage,'Questi orari indicano i dati presenti, non dimostrano l’esecuzione di un aggiornamento automatico.');
 }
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
let waitingProjects=[],waitingAt='',waitingIssue='',waitingVersion=0;
function matchesWait(x){
 return waitingProjects.some(t=>t.url&&x.url?t.url===x.url:t.title===x.title);
}
async function loadWaitingProjects(current){
 const version=++waitingVersion;
 const [remote,local,horizon,worn,bases,decisions]=await Promise.allSettled([api('/functions/v1/cockpit-projects-read','POST',{}),api('/rest/v1/cockpit_project_items?select=title,status,description,due_date,source&kind=eq.issue&archived=eq.false&limit=1000'),api('/rest/v1/cockpit_horizon?select=payload,updated_at&limit=1'),api('/rest/v1/cockpit_worn?select=day,look&order=day.desc&limit=30'),api('/rest/v1/cockpit_rotation?select=slot,base'),api('/rest/v1/cockpit_risk_state?select=alert_key&resolved=eq.true')]);
 if(current!==session||version!==waitingVersion)return;
 if(!savingRisk){riskOwner=current.user.id;riskReady=Array.isArray(decisions.value);resolvedKeys=new Set((decisions.value||[]).map(x=>x.alert_key))}
 const feed=remote.value,entries=[];
 clothes16=worn.value||[];bases16=bases.value||[];closetError=!worn.value||!bases.value;
 outlookScan=horizon.value?.[0]||null;projectScan=feed||null;scanLocal=(local.value||[]).filter(x=>!/^NG-/.test(x.source?.id||""));
 function addEntry(x,source,url){
  const w=CockpitZero.waitInfo(x);if(!w)return;
  entries.push({taskId:url?x.id:null,kind:'waiting',title:x.title,scope:source,description:[w.kind,w.contact||'Referente da indicare',w.date?'Ricontatto '+w.date:'Ricontatto da fissare'].join(' · '),url,follow:w.date,who:w.contact,state:w.kind});
 }
 if(feed?.tasks){
  const names=new Map(feed.projects.map(p=>[p.id,p.name]));
  for(const t of feed.tasks)addEntry(t,names.get(t.project_id),'https://app.todoist.com/app/task/'+encodeURIComponent(t.id));
 }
 if(Array.isArray(local.value))for(const x of scanLocal)if(!/^(done|completat|chius|fatt|cancel)/i.test(x.status)&&!entries.some(t=>t.title===x.title))addEntry(x,'Cockpit','');
 waitingProjects=entries.sort((a,b)=>(a.follow||'9999').localeCompare(b.follow||'9999'));
 waitingAt=new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});
 waitingIssue=(!feed?.tasks?'Todoist non disponibile. ':'')+(!Array.isArray(local.value)?'Cockpit non disponibile.':'');
 if(['TODAY','In attesa','Rischi'].includes(active))render();
}
let waitingBusy=false;
function waitButtons(box,t){
 const row=el('div');row.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin:12px 0';
 const button=(host,label,fn)=>{const b=el('button',label);b.type='button';b.style.cssText='min-height:44px;padding:8px 12px;border:1px solid #81978d;border-radius:12px;font-size:15px;cursor:pointer';b.onclick=fn;host.append(b);return b};
 const labels={received:'Risposta ricevuta',later:'Posticipa ricontatto',complete:'Completa attività'};
 for(const [action,label] of Object.entries(labels))button(row,label,()=>open(action,label));
 box.append(row);
 async function open(action,label){
  if(waitingBusy||!session)return;
  const current=session,id=t.taskId,path='/functions/v1/cockpit-wait-action';
  const modal=el('dialog');modal.style.cssText='background:Canvas;color:CanvasText;border:1px solid #81978d;border-radius:20px;max-width:min(420px,90vw);box-sizing:border-box;padding:20px;overflow-wrap:anywhere';
  modal.setAttribute('aria-label',label);
  const info=el('p','Verifica su Todoist…'),fields=el('div'),buttons=el('div');buttons.style.cssText=row.style.cssText;
  info.setAttribute('role','status');
  modal.append(el('h3',label),el('strong',t.title),info,fields,buttons);
  const cancel=button(buttons,'Annulla',()=>modal.close());
  modal.onclose=()=>modal.remove();modal.oncancel=e=>{if(waitingBusy)e.preventDefault()};
  document.body.append(modal);modal.showModal();
  let pre;
  try{pre=await api(path,'POST',{action:'inspect',id})}catch{info.textContent='Verifica non riuscita. Riprova o apri Todoist.';return}
  if(!modal.open||session!==current)return;
  if(!pre?.ok||pre.title!==t.title){info.textContent=pre?.reason||'Attività cambiata. Aggiorna la vista.';return}
  let input;
  if(action==='later'){
   info.textContent='Cambia solo la data di ricontatto. La scadenza resta invariata.';
   input=el('input');input.type='date';
   const start=t.follow>pre.today?t.follow:pre.today;
   input.min=new Date(Date.parse(start)+86400000).toISOString().slice(0,10);input.value=input.min;
   fields.append(el('p','Nuovo ricontatto'));input.setAttribute('aria-label','Nuovo ricontatto');
  }else if(action==='received'){
   info.textContent='Registra la risposta e rimuove l’attesa. L’attività resta aperta con la stessa scadenza.';
   if(pre.move){
    if(!pre.sections.length){info.textContent='Sposta prima questa voce in una sezione attiva del progetto su Todoist.';return}
    input=el('select');input.setAttribute('aria-label','Sezione di destinazione');input.add(new Option('Scegli la sezione',''));
    for(const s of pre.sections)input.add(new Option(s.name,s.id));
    fields.append(el('p','Sposta nello stesso progetto'));
   }
  }else info.textContent=pre.recurring?'Completa questa occorrenza su Todoist. La ricorrenza prosegue.':'Completa l’intera attività su Todoist e la rimuove dalle attese.';
  if(input){input.required=true;input.style.cssText='width:100%;min-height:44px;font-size:16px;box-sizing:border-box';fields.append(input)}
  const send=button(buttons,action==='complete'?'Conferma completamento':'Conferma',async()=>{
   if(waitingBusy||session!==current||(input&&!input.reportValidity()))return;
   waitingBusy=true;send.disabled=cancel.disabled=true;
   const body={action,id,version:pre.version};
   if(input){body[action==='later'?'date':'target']=input.value;input.disabled=true}
   info.textContent='Aggiornamento in corso…';
   try{
    const res=await api(path,'POST',body);
    if(session!==current){modal.close();return}
    if(!res?.ok){info.textContent=res?.reason||'Verifica la voce in Todoist.';return}
    await Promise.allSettled([loadWaitingProjects(current),syncTasks()]);
    const remaining=waitingProjects.find(x=>x.taskId===id);
    const verified=action==='later'?remaining?.follow===body.date:!remaining;
    info.textContent=waitingIssue||!verified?'Salvato su Todoist. Aggiorna la vista per verificare lo stato.':action==='later'?'Ricontatto aggiornato al '+body.date.split('-').reverse().join('/')+'.':action==='received'?'Risposta registrata. Attività ancora aperta.':'Attività completata su Todoist.';
   }catch{info.textContent='Esito non verificato. Controlla Todoist prima di riprovare.'}
   finally{waitingBusy=false;send.remove();fields.remove();cancel.disabled=false;cancel.textContent='Chiudi';cancel.focus()}
  });
 }
}
let waitShowAllDate='';
function waitingSlice(items,day,showAll){
 const today=items.filter(t=>t.follow===day);
 const late=items.filter(t=>t.follow&&t.follow<day).length;
 return {today,late,rows:today.length&&!showAll?today:items};
}
function renderWaitingPanel(){
 if(!session){renderOperations('In attesa');return}
 const host=contentCard('Attese e deleghe');host.classList.add('wait-live');
 btn('Aggiorna',()=>loadWaitingProjects(session),host);
 msg(host,waitingAt?'Verifica · '+waitingAt:'Caricamento…');if(waitingIssue)msg(host,waitingIssue);
 if(waitingAt&&!waitingIssue&&!waitingProjects.length)msg(host,'Nessuna attesa o delega esplicita nei progetti.');
 const day=romeDate(),all=waitShowAllDate===day;
 const {today,late,rows}=waitingSlice(waitingProjects,day,all);
 if(waitingProjects.length){
  const bar=el('div');bar.style.cssText='display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:10px 0';
  if(today.length&&today.length<waitingProjects.length){
   for(const [name,value] of [['Oggi · '+today.length,false],['Tutte · '+waitingProjects.length,true]]){
    const b=btn(name,()=>{waitShowAllDate=value?day:'';render()},bar);
    b.setAttribute('aria-pressed',String(value===all));
    b.style.cssText='min-height:44px;padding:8px 14px;border:1px solid #81978d;border-radius:14px;'+(value===all?'background:#145942;color:white':'background:transparent;color:inherit');
   }
  }else bar.append(el('strong',(today.length?'Oggi':'Tutte')+' · '+rows.length));
  if(late)bar.append(el('small','Ricontatti arretrati · '+late));
  host.append(bar);
 }
 for(const t of rows){
  const box=el('div');box.className='pr-objective';
  box.append(el('small',[t.state,t.scope].filter(Boolean).join(' · ')),el('h4',t.title),el('p',t.who||'Referente da indicare'));
  const d=el('strong',t.follow?(t.follow<day?'Ricontatto arretrato · ':t.follow===day?'Da ricontattare oggi · ':'Ricontatto · ')+t.follow.split('-').reverse().join('/'):'Ricontatto da fissare');
  box.append(d);if(t.taskId)waitButtons(box,t);if(t.url){const a=el('a','Apri in Todoist ↗');a.href=t.url;a.target='_blank';a.rel='noopener noreferrer';box.append(el('br'),a)}host.append(box);
 }
 const how=el('details');how.append(el('summary','Come indicare una delega o un’attesa'),el('p','Usa una sezione o etichetta “In attesa” o “Delegata”. Nella descrizione aggiungi due righe, per esempio “Referente: Luca” e “Ricontatto: 2026-12-18”.'));host.append(how);
 const archive=el('details');archive.append(el('summary','Riepilogo del briefing'));host.append(archive);
 renderOperations('In attesa');if(host.nextElementSibling)archive.append(host.nextElementSibling);
}
let outlookScan=null,projectScan=null,scanLocal=[];
function scanEvents(day){
 const p=outlookScan?.payload;
 if(p?.date!==romeDate())return [];
 const all=['google','icloud','microsoft'].flatMap(k=>p[k]?.agenda||[]).filter(x=>x.dueDate===day&&x.scope!=='Vallina');
 return [...new Map(all.map(x=>[[x.time,x.endTime,x.title?.trim().toLowerCase()].join('|'),x])).values()];
}
function cockpitAlerts(day){
 const alerts=[],p=outlookScan?.payload;
 const add=(date,title,reason,url,time='',urgent=false)=>{
 const days=date?Math.round((Date.parse(date)-Date.parse(day))/86400000):999;
 const calendar=/^(Sovrapposizione|Conferma da verificare|Verifica accompagnamento)/.test(reason);
 const rank=urgent||calendar&&days<=1&&(!time||days<=0||time<=currentTime())?0:days<0?4:days===0?5:days<=3?1:days<=7?2:3;
 alerts.push({date,title,reason,url,time,rank,calendar});
 };
 if(p?.date===day)for(let i=0;i<Math.min(p.days,124);i++){
 const date=addDays(day,i),data=partition(scanEvents(date));
 const events=data.events.filter(x=>!(/treno/i.test(x.title)&&!(/aereo/i.test(x.title))));
 for(const [a,b] of verifiedOverlaps(data.events)){
 if([a,b].some(x=>/treno|frecciarossa/i.test(x.title))&&[a,b].some(x=>/call|teams|zoom/i.test(x.title)))continue;
 add(date,a.title+' / '+b.title,'Sovrapposizione · '+a.time+'–'+a.endTime+' / '+b.time+'–'+b.endTime,a.url||b.url,a.time);
 }
 if(i<14)for(const e of [...events,...data.uncertain])if(!['informational','unconfirmed','training'].includes(familyRole(e))&&(availabilityOf(e)==='tentative'||/da confermare|provvisori|forse|maybe/i.test(e.title)))add(date,e.title,'Conferma da verificare',e.url,e.time);
 if(i<35&&data.custody.some(x=>/casa babbo/i.test(x.title)))for(const e of data.uncertain.filter(x=>familyRole(x)==='training'))add(date,e.title,'Verifica accompagnamento e ritiro',e.url,e.time);
 }
 for(const x of waitingProjects)if(!x.follow||x.follow<=addDays(day,7))add(x.follow,x.title,x.follow?'Verifica risposta':'Ricontatto da fissare',x.url);
 const tasks=projectScan?.tasks||[],map=new Map((projectScan?.projects||[]).map(x=>[x.id,x.name]));
 const ids=new Set(tasks.map(x=>x.parent));
 for(const x of [...tasks,...scanLocal]){
 if(/^\s*\*\s/.test(x.title))continue;
 if(CockpitZero.waitInfo(x)||ids.has(x.id)||/^(done|completat|chius|fatt|cancel)/i.test(x.status||''))continue;
 const date=[x.due_date,x.deadline].filter(Boolean).sort()[0]?.slice(0,10),blocked=/bloccat|blocked/i.test(x.status||'')||(x.labels||[]).some(l=>/bloccat|blocked/i.test(l));
 if(!blocked&&date>addDays(day,7))continue;
 add(date,x.title,[map.get(x.project_id)||'Cockpit',blocked?'Blocco da verificare':!date?'Data da definire':date<day?'Scaduta':date===day?'Scade oggi':'In scadenza'].join(' · '),x.project_id?'https://app.todoist.com/app/task/'+encodeURIComponent(x.id):'', '',blocked);
 }
 return alerts.sort((a,b)=>a.rank-b.rank||((a.date||'9999')+a.time).localeCompare((b.date||'9999')+b.time));
}
function dailyExtras(host,plan,group,line,r,day,todo){
 const state=riskStatus(day,cockpitAlerts(day));
 const jump=btn('Rischi · '+state.label+(state.partial&&(state.check.length||state.urgent.length)?' · Dati parziali':'')+' ↗',()=>navigate('Rischi'),plan);
 jump.className='bm-link risk-state';jump.dataset.level=state.urgent.length?'urgent':state.check.length||state.partial?'check':'ok';
 const focus=group(plan,'Scadenze per fascia oraria','bm-more');
 const due=todo;
 for(const [name,match] of [['Arretrati',0],['Mattina',1],['Pomeriggio',2],['Senza orario',3]]){
 const selected=due.filter(x=>(x.dueDate<day||x.period==='Arretrati'?0:x.time?x.time<'13:00'?1:2:x.period==='Mattina'?1:x.period==='Pomeriggio'?2:3)===match);
 if(selected.length){focus.append(el('h4',name+' · '+selected.length));agendaRows(focus,selected,'','task')}
 }
 if(!due.length)msg(focus,'Nessuna scadenza nelle fonti disponibili.');
}
function nisState(r,day){
 const at=new Date(r?.watchAt||0);
 const fresh=r?.date===day&&Number.isFinite(+at)&&new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(at)===day;
 const count=['ac','ni','ob','eu','enisa'].filter(k=>r?.watch?.[k]?.ok).length;
 const changes=Array.isArray(r?.nisSignals)?r.nisSignals.length:0;
 const headlines=r?.editorial?.nis2?.items||[];
 const ready=fresh&&count===5&&Array.isArray(r?.nisSignals);
 return {count,changes,headlines,ready,fresh,at,label:changes?'Variazioni da valutare · '+changes:headlines.length?'Notizie da verificare · '+headlines.length:!fresh?'Controllo di oggi non disponibile':!ready?'Verifica incompleta':'Nessuna variazione rilevata'};
}
function todayNis(host,r,day){
 const a=nisState(r,day),box=el('details');box.className='bm-card bm-more nis-monitor';
 const summary=el('summary'),copy=el('div');
 const time=a.fresh?a.at.toLocaleTimeString('it-IT',{timeZone:'Europe/Rome',hour:'2-digit',minute:'2-digit'}):'';
 copy.append(el('small',['NIS2 · Italia',time,a.count+'/5 fonti'].filter(Boolean).join(' · ')),el('strong',a.label));
 summary.append(copy);box.append(summary);host.append(box);
 box.dataset.level=a.changes||a.headlines.length||!a.ready?'check':'ok';
 msg(box,'Monitoraggio delle novità normative. La conformità aziendale richiede una verifica separata.');
 if(!a.ready)msg(box,'Copertura incompleta. Verifica le fonti prima di escludere novità.');
 if(r?.watch)nis16(box,r);else safeLink(box,{url:'https://www.acn.gov.it/portale/nis/notizie-ed-eventi'});
 if(a.headlines.length){
 box.append(el('h4','Rassegna ACN'));
 for(const x of a.headlines){box.append(el('strong',clean16(x.title)));if(x.description)msg(box,x.description);safeLink(box,x)}
 }
}
function riskLevel(x,day){
 if(x.rank===0&&!x.calendar||x.date&&x.date<day)return 'urgent';
 if(x.calendar||!x.date||x.reason==='Verifica risposta'&&x.date===day||/Data da definire|Ricontatto da fissare/.test(x.reason))return 'check';
 return 'routine';
}
let resolvedKeys=new Set(),riskOwner='',riskReady=false,savingRisk=false;
function riskKey(x){
 return JSON.stringify([x.date||'',x.time||'',x.title,x.reason,x.calendar?'':x.url||'']);
}
async function saveRisk(x,value,b){
 if(savingRisk||!session||riskOwner!==session.user.id)return;
 const user=session,key=riskKey(x);savingRisk=true;b.disabled=true;b.textContent='Salvataggio…';
 try{
 await api('/rest/v1/cockpit_risk_state?on_conflict=owner_id,alert_key','POST',{owner_id:user.user.id,alert_key:key,resolved:value,updated_at:new Date().toISOString()});
 if(session!==user)return;
 if(value)resolvedKeys.add(key);else resolvedKeys.delete(key);
 render();
 }catch{b.disabled=false;b.textContent='Salvataggio non riuscito · Riprova'}
 finally{savingRisk=false}
}
function riskStatus(day,alerts){
 const resolved=alerts.filter(x=>session?.user.id===riskOwner&&resolvedKeys.has(riskKey(x)));
 alerts=alerts.filter(x=>!resolved.includes(x));
 const p=outlookScan?.payload,sources=Object.assign({},p?.google?.sources,p?.microsoft?.sources,p?.icloud?.sources);
 const calendars=p?.date===day&&p.days>0&&['Google 1','Google 2','Microsoft','iCloud'].every(k=>sources[k]==='ok');
 const partial=!riskReady||!calendars||!projectScan?.tasks||!!waitingIssue;
 const urgent=alerts.filter(x=>riskLevel(x,day)==='urgent'),check=alerts.filter(x=>riskLevel(x,day)==='check'),routine=alerts.filter(x=>riskLevel(x,day)==='routine');
 return {resolved,urgent,check,routine,partial,calendars,label:urgent.length?'Blocchi o ritardi · '+urgent.length:check.length?'Da verificare · '+check.length:partial?'Verifica incompleta':'Nessun problema rilevato'};
}
function riskHub(){
 if(!session)return;
 const day=romeDate(),p=outlookScan?.payload,alerts=cockpitAlerts(day),state=riskStatus(day,alerts);
 const box=contentCard('Rischi operativi');box.classList.add('risk-dashboard');
 const badge=el('div',state.label);badge.className='risk-state';badge.dataset.level=state.urgent.length?'urgent':state.check.length||state.partial?'check':'ok';box.append(badge);
 if(state.partial)msg(box,'Dati parziali · '+[!riskReady?'stato delle risoluzioni non disponibile':'',!state.calendars?'calendari incompleti':'',!projectScan?.tasks||waitingIssue?'progetti da verificare':''].filter(Boolean).join(' · '));
 const groups=[['Blocchi e ritardi',state.urgent],['Sovrapposizioni',state.check.filter(x=>x.reason.startsWith('Sovrapposizione'))],['Altre verifiche',state.check.filter(x=>!x.reason.startsWith('Sovrapposizione'))],['Prossimi 7 giorni',state.routine],['Risolti',state.resolved]];
 for(const [label,items] of groups){
 if(!items.length)continue;
 const closed=items===state.resolved,normal=items===state.routine;
 const d=el('details');d.className='risk-set';d.open=!closed&&!normal&&items.length<=5;
 const summary=el('summary');summary.append(el('span',label),el('b',items.length));d.append(summary);box.append(d);
 if(normal)msg(d,'Scadenze e ricontatti');
 for(const x of items){const row=el('div');row.className='risk15';row.append(el('small',[x.date?.split('-').reverse().join('/'),x.reason].filter(Boolean).join(' · ')),el('strong',x.title));const tools=el('div');tools.className='risk-tools';safeLink(tools,x);
 if(!normal&&riskReady&&riskOwner===session.user.id){
 const b=btn(closed?'Riapri':'✓ Segna come risolto',()=>saveRisk(x,!closed,b),tools);
 b.title='Solo nel Cockpit. Attività e calendari restano invariati.';
 }
 row.append(tools);d.append(row)}
 }
 if(p?.date===day)msg(box,'Calendari · '+p.days+' giorni · '+new Date(outlookScan.updated_at).toLocaleString('it-IT',{timeZone:'Europe/Rome'}));
 msg(box,waitingAt?'Progetti e attese · '+waitingAt:'Caricamento progetti…');
 btn('Aggiorna progetti',()=>loadWaitingProjects(session),box);
 btn('NIS2 su TODAY ↗',()=>{navigate('TODAY');document.querySelector('.nis-monitor')?.scrollIntoView({block:'center'})},box);
}

let clothes16=[],bases16=[],closetError=false;
const rotation16=[
'Chino blu navy, Camicia bianca, Blazer grigio chiaro, Scarpe marroni',
'Chino beige sabbia, Polo nera leggera, Mocassini neri',
'Chino blu medio, Camicia azzurra, Blazer navy, Stringate marroni',
'Chino tortora, Dolcevita marrone cioccolato, Chelsea marroni',
'Jeans blu medio, Camicia denim azzurra, Sneaker bianche',
'Jeans blu medio, Felpa nera con cappuccio, Sneaker bianche',
'Chino beige, Girocollo navy, T-shirt bianca, Sneaker bianche',
'Chino navy, Dolcevita marrone cioccolato, Blazer grigio chiaro, Chelsea marroni',
'Chino tortora, Camicia bianca, Blazer navy, Scarpe marroni',
'Chino grigio antracite, Girocollo navy, T-shirt bianca, Chelsea marroni',
'Chino navy, Polo cammello, Blazer navy, Mocassini testa di moro',
'Jeans blu medio, Camicia di flanella grigio chiaro, Sneaker bianche',
'Chino beige, Girocollo nero, T-shirt nera, Sneaker bianche',
'Jeans blu medio, Polo nera leggera, Sneaker bianche',
'Pantaloni di velluto beige, Girocollo navy, T-shirt bianca, Chelsea marroni',
'Chino blu medio, Polo cammello leggera, Blazer grigio chiaro, Mocassini testa di moro',
'Pantaloni di velluto marrone, Camicia Oxford azzurra, Blazer navy, Stringate marroni',
'Chino beige sabbia, Polo nera leggera, Mocassini neri',
'Jeans blu medio, Camicia denim azzurra, Sneaker bianche',
'Chino blu medio, Camicia di flanella grigio chiaro, Chelsea marroni',
'Jeans blu medio, Girocollo navy, T-shirt bianca, Sneaker bianche'];
function rotate16(date,looks,comparePrior=true){
 const slot=((Math.round((Date.parse(date)-Date.parse('2026-10-26'))/86400000)%21)+21)%21;
 const saved=bases16.find(x=>x.slot===slot),base=saved?.base||rotation16[slot],label='Settimana '+'ABC'[Math.floor(slot/7)]+' · '+dateAt(date,{weekday:'long'});
 const orig=looks[0]?.description||'',cold=/sciarpa/i.test(orig),rain=/parka/i.test(orig),work=/lavoro/i.test(looks[0]?.title||'');
 const gear=orig.split(', ').filter(x=>/^(cappotto|parka|sciarpa|berretto)/i.test(x));
 const repeated=clothes16.find(x=>x.day<date&&x.day>=addDays(date,-3)&&base.split(', ').some(piece=>/chino|pantaloni|jeans|camicia|dolcevita/i.test(piece)&&x.look.toLowerCase().includes(piece.toLowerCase())));
 const body=base.split(/[,;]\s*/).filter(x=>!(/blazer.*antracite|mezza zip/i.test(x)));
 if([9,10].includes(slot)&&!gear.length)body.unshift('Trench beige');
 if(cold&&body.some(x=>/polo|camicia/i.test(x))&&!body.some(x=>/blazer|flanella/i.test(x)))body.push('Maglia blu navy');
 if(rain)for(let i=0;i<body.length;i++)if(/sneaker|mocassini/i.test(body[i]))body[i]='Chelsea marroni';
 for(const x of ['Calzini in merino','Cintura marrone'])if(!body.some(p=>p.toLowerCase().startsWith(x.split(' ')[0].toLowerCase())))body.push(x);
 const baseLook={title:'Rotazione '+'ABC'[Math.floor(slot/7)],description:[...gear,...body].join(', ')};
 const fallback={...looks[0],description:orig.replace(/Mezza zip/ig,'Maglia blu navy').replace(/Polo panna/ig,cold?'Polo panna':'Polo nera leggera')};
 const preferLive=!!repeated||work&&!/blazer/i.test(base)||!gear.length&&/velluto|flanella|dolcevita|felpa|girocollo/i.test(base);
 const options=preferLive?[fallback,baseLook]:[baseLook,{...fallback,title:'Alternativa'}];
 const core=value=>String(value||'').split(',').map(p=>p.toLowerCase().trim()).filter(p=>/^(chino|pantaloni|jeans|camicia|polo|girocollo|dolcevita|maglia|cardigan)/.test(p)).sort().join('|');
 const prev=comparePrior?(reports||[]).find(r=>r.date===addDays(date,-1)):null;
 const previous=clothes16.find(x=>x.day===addDays(date,-1))?.look||(prev?.outfits?.length?(prev.outfitManual?prev.outfits[0]:rotate16(prev.date,prev.outfits,false).looks[0])?.description:'');
 const same=comparePrior&&core(previous)&&core(previous)===core(options[0].description)&&core(previous)!==core(options[1].description);
 return {slot,base,label,reason:same?'Alternativa diversa da ieri':closetError?'Storico non disponibile':repeated?'Capo già indossato il '+dateAt(repeated.day,{day:'numeric',month:'short'}):saved?'Base personalizzata':[9,10,14,15,16,18].includes(slot)?'Base recuperata':'Base proposta',looks:same?[options[1],options[0]]:options};
}
function wearControls16(panel,rot,date,text){
 const account=session,existing=clothes16.find(x=>x.day===date);
 msg(panel,rot.label+' · '+rot.reason);
 if(existing)msg(panel,'Indossato · '+existing.look);
 const wear=btn(existing?'Correggi look indossato':'Segna come indossato',async()=>{
 wear.disabled=true;
 try{await api('/rest/v1/cockpit_worn?on_conflict=owner_id,day','POST',{owner_id:account.user.id,day:date,look:text});
 if(account!==session)return;clothes16=[{day:date,look:text},...clothes16.filter(x=>x.day!==date)];render();
 }catch{wear.disabled=false;msg(panel,'Salvataggio non riuscito. Riprova.')}
 },panel);
 wear.disabled=existing?.look===text;
 editBase16(panel,rot);
 const all=el('details');all.append(el('summary','Rotazione completa · 3 settimane'));panel.append(all);
 all.ontoggle=()=>{if(!all.open||all.children.length>1)return;
 for(let i=0;i<21;i++){const day=addDays('2026-10-26',i),sample=rotate16(day,[{description:''}]);editBase16(all,sample)}
 };
}
function editBase16(panel,rot){
 const account=session,d=el('details');d.append(el('summary','Personalizza · '+rot.label));panel.append(d);
 const field=el('textarea');field.value=rot.base;field.rows=4;field.maxLength=400;field.style.width='100%';field.setAttribute('aria-label','Capi separati da virgola');d.append(field);
 btn('Salva per questa rotazione',async()=>{
 const base=field.value.trim();if(base.length<2)return;
 try{await api('/rest/v1/cockpit_rotation?on_conflict=owner_id,slot','POST',{owner_id:account.user.id,slot:rot.slot,base});
 if(session!==account)return;bases16=[{slot:rot.slot,base},...bases16.filter(x=>x.slot!==rot.slot)];render();
 }catch{msg(d,'Base non salvata. Riprova.')}
 },d);
}

function clean16(t){return String(t||'').replace(/&amp;/g,'&').replace(/&#39;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>')}
const trendSourceNames={xi:'X Italia',xw:'X mondo',mi:'Mastodon.uno',mw:'Mastodon.social',it:'Google Italia',gb:'Google Regno Unito',us:'Google USA',de:'Google Germania',jp:'Google Giappone',br:'Google Brasile'};
function trends16(w,local,enrichment=[]){
 const sources=local?['xi','it','mi']:['xw','us','gb','de','jp','br','mw'];
 const byIdentity=new Map((Array.isArray(enrichment)?enrichment:[]).filter(x=>x?.title&&x?.source).map(x=>[trendIdentity(x),x]));
 return sources.flatMap(k=>(Array.isArray(w[k]?.items)?w[k].items:[]).flatMap((x,i)=>{
  if(!x?.title)return [];
  const title=clean16(x.title),found=byIdentity.get(trendIdentity({source:k,title})),raw=clean16(x.description),source=trendSourceNames[k]+' · '+(i+1)+'°';
  const description=found?.description?'Motivo verificato: '+found.description:raw?'Contesto collegato: '+raw+' · Motivo del picco non verificato.':'Motivo del picco non verificato.';
  return [{title,k,source,url:clean16(x.url)||w[k]?.url,description:description+(x.traffic?' · '+x.traffic+' ricerche':''),evidenceUrl:found?.url,checkedAt:found?.checkedAt}];
 }));
}
function nis16(box,r){
 if(!r?.watch)return;
 const w=r.watch,signals=r.nisSignals||[];
 const titles={ac:'Normativa ACN',ni:'Notizie NIS',ob:'Obblighi ACN',eu:'Commissione europea',enisa:'ENISA'};
 msg(box,'Confronto · '+new Date(r.watchAt).toLocaleString('it-IT',{timeZone:'Europe/Rome'}));
 const missing=Object.keys(titles).filter(k=>!w[k]?.ok);
 if(missing.length)msg(box,'Non verificate · '+missing.map(k=>titles[k]).join(', '));
 
 for(const x of signals){
 const d=el('details');d.className='row-details';box.append(d);
 d.append(el('summary',clean16(x.title)));
 msg(d,'Rilevata il '+new Date(x.at).toLocaleString('it-IT',{timeZone:'Europe/Rome'})+' · '+titles[x.key]);
 const tasks=[];
 if(/notific|incident|csirt/i.test(x.title))tasks.push('CISO · confronta tempi e canali di notifica con la procedura incidenti');
 if(/misur|audit|sicurezz|security|rischi/i.test(x.title))tasks.push('IT Manager · verifica controlli tecnici ed evidenze di audit');
 if(/registr|soggett|ambito|scaden|termin|prorog/i.test(x.title))tasks.push('Verifica ambito, soggetti coinvolti e calendario degli adempimenti');
 const dates=x.title.match(/\b\d{1,2}[ /.-](?:\d{1,2}|gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)[ /.-]\d{4}\b/gi);
 if(dates)msg(d,'Date nel titolo da verificare · '+dates.join(', '));
 msg(d,tasks.join(' · ')||'Verifica se la modifica incide su obblighi o scadenze.');safeLink(d,x);
 }
 const d=el('details');d.className='row-details';d.append(el('summary','Fonti monitorate'));box.append(d);
 for(const [k,name] of Object.entries(titles))if(/^https:\/\//.test(w[k]?.url||'')){const a=el('a',name+' ↗');a.href=w[k].url;a.target='_blank';a.rel='noopener noreferrer';const p=el('p');p.append(a);d.append(p)}
}

let rainMode=false;
const fitLabels=[
 "Pantaloni|Blu navy||Chino",
 "Pantaloni|Beige sabbia||Chino",
 "Pantaloni|Blu medio||Chino",
 "Pantaloni|Tortora||Chino",
 "Pantaloni|Antracite||Chino",
 "Jeans|Blu medio|Denim|Cinque tasche",
 "Pantaloni|Beige|Velluto a coste|Tasche oblique",
 "Pantaloni|Marrone|Velluto a coste|Tasche oblique",
 "Camicia|Bianco||Collo button-down",
 "Camicia|Azzurro||Collo button-down",
 "Camicia|Bianco e azzurro||Righe verticali",
 "Camicia|Azzurro|Denim|Collo a punta",
 "Camicia|Grigio chiaro|Flanella|Collo a punta",
 "Polo|Nero||Leggera con colletto",
 "Polo|Cammello||Con colletto",
 "Polo|Panna||Con colletto",
 "Giacca|Grigio chiaro||Blazer con revers",
 "Giacca|Blu navy||Blazer con revers",
 "Maglia|Marrone cioccolato||Dolcevita",
 "Maglia|Blu navy||Girocollo",
 "Maglia|Nero||Girocollo",
 "Felpa|Nero||Con cappuccio",
 "T-shirt|Bianco||Girocollo",
 "T-shirt|Nero||Girocollo",
 "Scarpe|Marrone||Stringate",
 "Scarpe|Testa di moro||Mocassini",
 "Scarpe|Nero||Mocassini",
 "Stivaletti|Marrone||Chelsea",
 "Sneaker|Bianco||Basse con lacci",
 "Cintura|Marrone||Fibbia rettangolare",
 "Calzini|Grigio scuro|Lana merino|A coste",
 "Calzini|Blu navy|Lana merino|A coste",
 "Cappotto|Blu navy||Doppiopetto",
 "Parka|Blu navy||Impermeabile con cappuccio",
 "Sciarpa|Tortora||Con frange",
 "Berretto|Grigio scuro|Lana|A coste con risvolto",
 "Trench|Beige||Doppiopetto",
 "Maglia|Blu||Girocollo",
 "Parka|Blu navy||Imbottito con cappuccio",
 "Giacca|Blu||Blazer con revers",
 "Scarpe|Marrone|Pelle liscia|Clarks stringate",
 "Pantaloni|Blu||Chino",
 "Guanti|Nero||Con polsino",
 "Ombrello|Nero||Pieghevole",
 "Occhiali|Nero||Da sole",
 "Borraccia|Argento|Metallo|Tappo a vite",
 "Maglia|Blu navy||Mezza zip",
 "Maglia|Marrone scuro||Girocollo"
];
function garmentFields(name,s){return s?[s.kind,s.color,s.material,s.model]:(fitLabels[catalogId(name)]||name).split('|')}
function fitCaption(parent,name,s){parent.append(clothTile(name),pieceCaption(name,s))}
function pieceCaption(name,s){
 const [type,color,material,model]=garmentFields(name,s);
 const caption=el('span');caption.className='fitCaption';
 caption.append(el('strong',type));
 for(const [label,value] of [['Colore',color],['Materiale',material],['Modello',model]]){
 const line=el('span');line.append(el('b',label+' '),el('span',value||'Da verificare'));caption.append(line);
 }
 caption.dataset.piece=catalogId(name);return caption;
}
function rainOptions(source,main,off){
 const orig=source.outfits?.[0]||{},cold=/sciarpa|berretto/i.test(orig.description);
 const formal=/lavoro/i.test(orig.title);
 const looks=cold?[studioLooks[23],studioLooks[24]]:[[33,9,41,40],[33,8,0,27]];
 if(formal)looks.reverse();
 const list=looks.map(ids=>[...ids,43,29,30].filter(id=>!off.includes(id)).map(id=>catalogueNames[id].split('|')[0]).join(', '));
 const key=t=>singleGarments(t).map(catalogId).sort().join();
 return list.sort((a,b)=>Number(key(a)===key(main))-Number(key(b)===key(main)));
}
let fittingDay='',fittingBusy=false,fittingSeq=0;
const fittingSets=[[0,1,2,3,4,5,6,7,41],[8,9,10,11,12,13,14,15,22,23],[16,17,39],[18,19,20,21,37,46,47],[24,25,26,27,28,40],[30,31],[32,33,36,38]];
function fittingOptions(source,day,off){
 const looks=source.outfits||[];
 if(!looks.length)return [];
 const formal=/lavoro/i.test(looks[0].title);
 const pool=[...rotate16(day,looks).looks,...looks];
 const fix=text=>singleGarments(text).map(name=>{
 const i=catalogId(name);if(!off.includes(i))return name;
 const alt=fittingSets.find(s=>s.includes(i))?.find(j=>!off.includes(j));
 return alt==null?'':catalogueNames[alt].split('|')[0];
 }).filter(Boolean).join(', ');
 return [...new Set(pool.filter(x=>!formal||/blazer/i.test(x.description)||!/blazer/i.test(looks[0].description)).map(x=>fix(x.description)).filter(Boolean))];
}
function fittingMain(root,confirmed,source,edition,options){
 const report=edition?.outfits?.[0]?.description?.trim();
 return root.text||(!root.rainConfirmed&&confirmed)||source.lookProposal?.description||
  (source.outfitManual&&source.outfits?.[0]?.description)||
  ((!root.off?.length)&&(report||source.outfits?.[0]?.description))||options[0];
}
function actualGarmentText(text){
 return String(text||'').replace(/\bblazer grigio(?: chiaro| scuro)?(?: doppiopetto)?\b/gi,'Blazer grigio scuro doppiopetto');
}
async function fitting(cached){
 const host=$('content'),account=session,seq=++fittingSeq,now=romeDate(),tom=addDays(now,1);
 if(!account)return;
 const valid=()=>seq===fittingSeq&&active==='Outfit'&&session===account;
 const box=el('section');box.className='fitting';host.replaceChildren(box);
 const path='/rest/v1/cockpit_outfit_day?owner_id=eq.'+account.user.id;
 try{
 const specPath='/rest/v1/cockpit_garment_specs?owner_id=eq.'+account.user.id;
 const specs=await api(specPath);
 const [days,worn,bases]=cached||await Promise.all([api(path+'&day=gte.'+addDays(now,-3)+'&day=lte.'+tom),api('/rest/v1/cockpit_worn?select=day,look&order=day.desc&limit=12'),api('/rest/v1/cockpit_rotation?select=slot,base')]);
 if(!valid())return;
 clothes16=[...days.filter(r=>r.choice.confirmed).map(r=>({day:r.day,look:r.choice.confirmed})),...worn];bases16=bases;
 const ready=days.some(r=>r.day===tom&&r.payload.outfits?.length)||reports.some(r=>r.date===tom&&r.outfits?.length);
 const day=ready&&fittingDay===tom?tom:now;
 const row=days.find(r=>r.day===day),root=row?.choice||{},rain=rainMode,state=rain?(root.rain||{}):root;
 const edition=reports.find(r=>r.date===day);
 const source=row?.payload.outfits?.length?row.payload:edition||{};
 const off=state.off||[],mainOptions=fittingOptions(source,day,root.off||[]);
 const confirmed=root.confirmed||worn.find(r=>r.day===day)?.look;
 const main=fittingMain(root,confirmed,source,edition,mainOptions);
 const options=rain?rainOptions(source,main,off):mainOptions;
 const text=actualGarmentText(rain?(state.text||options[0]):main);
 const controls=el('div');controls.className='fitBar';box.append(controls);
 if(ready)for(const d of [now,tom]){const b=btn(d===now?'Oggi':'Domani',()=>{fittingDay=d;render()},controls);b.setAttribute('aria-pressed',String(day===d))}
 const records=new Map(specs.map(s=>[s.garment_id,s]));
 function editPiece(name){
 const id=catalogId(name),saved=records.get(id),initial=garmentFields(name,saved);
 const dialog=el('dialog'),form=el('form'),note=el('p');dialog.className='fitPicker editPiece';dialog.setAttribute('aria-label','Modifica capo');
 note.setAttribute('role','status');form.append(clothTile(name),el('h3','Modifica capo'),el('small','Le modifiche valgono per tutti gli outfit.'));
 const fields=['kind','color','material','model'],inputs=['Tipologia','Colore','Materiale','Modello'].map((title,i)=>{
 const label=el('label',title),input=el('input');input.value=initial[i]||'';input.maxLength=i<2?80:120;input.placeholder='Da verificare';input.required=!i;label.append(input);form.append(label);return input});
 const bar=el('div');bar.className='fitBar';form.append(note,bar);
 const cancel=btn('Annulla',()=>dialog.close(),bar);cancel.type='button';
 const submit=el('button','Salva');submit.className='accept';submit.type='submit';bar.append(submit);
 dialog.append(form);box.append(dialog);dialog.onclose=()=>dialog.remove();dialog.oncancel=e=>{if(submit.disabled)e.preventDefault()};
 form.onsubmit=async e=>{
 e.preventDefault();if(!valid()||submit.disabled)return;
 const data=Object.fromEntries(fields.map((f,i)=>[f,inputs[i].value.trim()]));
 if(!data.kind){note.textContent='Inserisci la tipologia.';return}
 submit.disabled=cancel.disabled=true;note.textContent='Salvataggio…';
 try{
 const result=await api(saved?specPath+'&garment_id=eq.'+id+'&revision=eq.'+saved.revision:'/rest/v1/cockpit_garment_specs',saved?'PATCH':'POST',saved?{...data,revision:saved.revision+1}:{...data,garment_id:id,owner_id:account.user.id});
 if(!valid())return;
 if(!result?.length)throw Error('conflict');
 records.set(id,result[0]);
 for(const caption of box.querySelectorAll('.fitCaption[data-piece="'+id+'"]'))caption.replaceWith(pieceCaption(name,result[0]));
 dialog.close();
 }catch(err){note.textContent=err.message==='conflict'||err.message.includes('409')?'Scheda aggiornata altrove. Riapri Outfit prima di riprovare.':'Salvataggio non riuscito. Riprova.';submit.disabled=cancel.disabled=false}
 };
 dialog.showModal();
 }
 function tile(parent,name,fn){
 const id=catalogId(name),card=el('div');card.className='pieceCard';parent.append(card);
 const b=btn('',fn,card);fitCaption(b,name,records.get(id));
 if(id>=0){const edit=btn('Modifica',()=>editPiece(name),card);edit.className='editLink';edit.setAttribute('aria-label','Modifica '+name)}
 return b
 }
 function wardrobe(){
 const dialog=el('dialog');dialog.className='fitPicker allPieces';dialog.setAttribute('aria-label','Guardaroba');
 const close=btn('Chiudi',()=>dialog.close(),dialog);close.className='closePieces';
 const list=el('div');list.className='fitGrid';dialog.append(list);
 for(const entry of catalogueNames){const name=entry.split('|')[0];tile(list,name,()=>editPiece(name))}
 box.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();
 }
 const wardrobeBar=el('div');wardrobeBar.className='fitBar';box.append(wardrobeBar);btn('Guardaroba',wardrobe,wardrobeBar);
 if(!main){msg(box,'Outfit non ancora disponibile.');if(refreshNote)msg(box,refreshNote);const start=btn('Genera outfit ora',()=>refreshCockpit('outfit'),box);start.disabled=refreshBusy||busySources()||weatherBusy||weekStatus==='loading';return}
 const tabs=el('div');tabs.className='fitBar fitTabs';box.append(tabs);
 for(const mode of [false,true]){
 const b=btn(mode?'☂ Pioggia':'Principale',()=>{if(mode===rain||fittingBusy)return;rainMode=mode;void fitting([days,worn,bases])},tabs);
 b.setAttribute('aria-pressed',String(mode===rain));
 }
 async function save(change){
 if(fittingBusy||!valid())return;
 fittingBusy=true;box.inert=true;
 const choice=rain?{...root,text:main,rain:{...state,...change}}:{...root,...change};
 if(change.confirmed){choice.confirmed=change.confirmed;choice.rainConfirmed=rain}
 const data={choice,revision:(row?.revision||0)+1};
 try{
 const result=await api(row?path+'&day=eq.'+day+'&revision=eq.'+row.revision:'/rest/v1/cockpit_outfit_day',row?'PATCH':'POST',row?data:{...data,owner_id:account.user.id,day});
 if(!result?.length)throw Error();
 }catch{if(valid())alert('Modifica non salvata. Ricarico la proposta.')}
 finally{fittingBusy=false;box.inert=false;if(valid()){fittingDay=day;render()}}
 }
 const parts=singleGarments(text),hero=el('div'),grid=el('div'),actions=el('div');
 grid.className='fitGrid';actions.className='fitBar';box.append(actions,hero,el('h3','Sostituisci un solo capo'),el('p','Tocca il capo da cambiare: si aggiorna la combinazione, gli altri pezzi restano uguali.'),grid,wardrobeBar);
 hero.dataset.lookDate=day;hero.dataset.lookDescription=text.trim();hero.dataset.lookVariant=rain?'rain':'main';
 const exactWorn=outfitRenderUrl(source,day,text),exactDetails=outfitRenderUrl(source,day,text,'details');
 hero.dataset.worn=exactWorn?'saved':'missing';hero.dataset.details=exactDetails&&parts.length<=9?'saved':'missing';
 if(studioMatch(parts).index>=0||exactWorn)appendOutfitRender(hero,source,day,text);
 else {grid.classList.add('large');msg(hero,'Rendering del look non ancora disponibile.');}
 if(exactDetails&&parts.length<=9)appendGarmentDetails(hero,source,day,text);
 else msg(hero,'Foto specifiche di questo look in attesa del prossimo controllo automatico.');
 const change=(next,blocked=off)=>save({text:actualGarmentText(next),off:blocked,previous:{text,off},visualRequestAt:new Date().toISOString()});
 const published=edition?.outfits?.[0]?.description?.trim();
 if(!rain&&published&&published!==text&&published!==confirmed){
  btn('Mostra il look del briefing',()=>change(published),actions);
 }
 function picker(name,index){
 const id=catalogId(name),choices=rain&&[33,43].includes(id)?[id]:rain&&[24,25,26,27,28,40].includes(id)?[24,27,40]:fittingSets.find(s=>s.includes(id))||[];
 const dialog=el('dialog');dialog.className='fitPicker';box.append(dialog);
 const close=btn('×',()=>dialog.close(),dialog);close.setAttribute('aria-label','Chiudi');
 dialog.setAttribute('aria-label','Sostituisci '+name);dialog.append(el('h3','Sostituisci '+name),el('p','Cambierà solo questo capo.'));
 const list=el('div');list.className='fitGrid';dialog.append(list);
 const replace=j=>parts.map((n,k)=>k===index?catalogueNames[j].split('|')[0]:n).join(', ');
 for(const j of choices.filter(j=>j!==id&&!off.includes(j)&&!parts.some(p=>catalogId(p)===j))){
 tile(list,catalogueNames[j].split('|')[0],()=>{dialog.close();change(replace(j))})}
 if(rain&&[33,43].includes(id)){fitCaption(dialog,name,records.get(id))}else if(id>=0){btn('Non disponibile · '+(day===now?'oggi':'domani'),()=>{
 const next=choices.find(j=>!off.includes(j)&&!parts.some(p=>catalogId(p)===j));
 dialog.close();change(next==null?parts.filter(p=>p!==name).join(', '):replace(next),[...off,id])
 },dialog).disabled=choices.length>0&&!list.children.length}
 dialog.onclose=()=>dialog.remove();dialog.showModal();
 }
 parts.forEach((name,i)=>tile(grid,name,()=>picker(name,i)).setAttribute('aria-label','Sostituisci '+name));
 const done=actualGarmentText(confirmed)===text&&!!root.rainConfirmed===rain;
 const ok=btn(done?'✓ Confermato':'✓ Conferma outfit',()=>save({text,confirmed:text}),actions);ok.disabled=done;ok.className='accept';
 const alternatives=options.map(actualGarmentText).filter(t=>t&&t!==text);
 const next=btn('Genera un altro outfit',()=>{
 if(!confirm('Generare un altro outfit completo? Potrai tornare alla proposta precedente.'))return;
 if(alternatives.length)change(alternatives[0]);
 },actions);next.disabled=!alternatives.length;actions.prepend(next);
 const back=btn('↶',()=>change(state.previous.text,state.previous.off),actions);back.disabled=!state.previous;back.title='Precedente';back.setAttribute('aria-label','Precedente');
 }catch{if(valid()){box.replaceChildren();btn('Riprova',()=>render(),box)}}
}
