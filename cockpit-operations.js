/* Private operational panels; no network calls or persistent client storage. */
const cockpitOperations = (() => {
  const localDayFormatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone:'Europe/Rome', year:'numeric', month:'2-digit', day:'2-digit'
  });
  const timestampFormatter = new Intl.DateTimeFormat('it-IT', {
    timeZone:'Europe/Rome', day:'numeric', month:'long', hour:'2-digit', minute:'2-digit'
  });
  const dateFormatter = new Intl.DateTimeFormat('it-IT', {
    timeZone:'UTC', day:'numeric', month:'short', year:'numeric'
  });
  const groups = {
    waiting:[['late','Da ricontattare'],['today','Da ricontattare oggi'],['upcoming','Prossimi contatti'],['undated','Ricontatto da fissare']],
    risks:[['late','In ritardo'],['today','In scadenza oggi'],['upcoming','Prossime scadenze'],['blocked','Blocchi segnalati'],['undated','Senza data'],['missing','Senza scadenza']]
  };
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const day = value => {
    if(typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === value ? value : '';
  };
  const showDay = value => dateFormatter.format(new Date(value + 'T00:00:00Z'));
  const epoch = value => {
    const n = typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? Date.parse(value) : NaN;
    return Number.isFinite(n) ? n : null;
  };
  const latest = (list, selected) => {
    const candidates = Array.isArray(list) ? [...list,selected] : [selected];
    return candidates.reduce((best, item) => {
      const current = item?.todoistPanels;
      if(!current || typeof current !== 'object' || Array.isArray(current)) return best;
      if(!best || (epoch(current.checkedAt) ?? -Infinity) > (epoch(best.checkedAt) ?? -Infinity)) return current;
      return best;
    }, null);
  };
  const url = value => {
    try {
      const parsed = new URL(clean(value));
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : '';
    } catch { return ''; }
  };
  const element = (parent, tag, copy, className) => {
    const node=parent.ownerDocument.createElement(tag);
    if(copy) node.textContent=copy;
    if(className) node.className=className;
    parent.append(node);
    return node;
  };
  const relative = (date,today) => !date ? 'undated' : date < today ? 'late' : date === today ? 'today' : 'upcoming';
  const groupFor = (item,key,today) => {
    if(key === 'waiting') return relative(day(item.nextContact),today);
    const date=day(item.deadline) || day(item.dueDate);
    if(item.kind==='blocked') return 'blocked';
    if(item.kind==='missing_deadline' && !day(item.deadline) && !(date && date <= today)) return 'missing';
    return relative(date,today);
  };
  const byPriority = (key,a,b) => {
    const getDate = x => key === 'waiting' ? day(x.nextContact) : day(x.deadline)||day(x.dueDate);
    return (getDate(a)||'9999').localeCompare(getDate(b)||'9999') || clean(a.title).localeCompare(clean(b.title),'it');
  };
  const detail = (container,label,value) => {
    const row=element(container,'div');
    element(row,'dt',label);
    element(row,'dd',value);
  };
  const renderRow = (list,item,key) => {
    const row=element(list,'li',null,'operations-row');
    element(row,'h5',clean(item.title));
    if(clean(item.project)) element(row,'p',clean(item.project),'muted operations-project');
    const fields=element(row,'dl',null,'operations-fields');
    if(key==='waiting'){
      detail(fields,'Da chi',clean(item.contact)||'Da indicare');
      detail(fields,'Cosa aspetto',clean(item.expected)||'Da precisare');
      const follow=day(item.nextContact);
      detail(fields,'Ricontatto',follow ? showDay(follow) : 'Da fissare');
    }else{
      const due=day(item.dueDate), deadline=day(item.deadline);
      if(due) detail(fields,'Data pianificata',showDay(due));
      if(deadline) detail(fields,'Scadenza',showDay(deadline));
      if(!due && !deadline) detail(fields,'Data','Da definire');
      if(item.kind==='missing_deadline' && !deadline && due) detail(fields,'Scadenza','Da definire');
      if(clean(item.description)) detail(fields,'Nota',clean(item.description));
    }
    const href=url(item.url);
    if(href){
      const link=element(row,'a','Apri in Todoist ↗','operations-link');
      link.href=href;
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.setAttribute('aria-label','Apri in Todoist: '+clean(item.title));
    }
  };
  const render = (root, mode, snapshot, authenticated, now = new Date()) => {
    const key=mode==='In attesa'?'waiting':mode==='Rischi'?'risks':null;
    if(!root || !key) return;
    const panel=element(root,'article',null,'full operations');
    element(panel,'h3',mode);
    element(panel,'p',key==='waiting'?'Chi deve rispondere, su cosa e quando ricontattarlo.':'Scadenze, ritardi e attività senza data.','muted');
    const status = (copy, warning=false) => element(panel,'p',copy,warning?'callout operations-status':'muted operations-status');
    if(!authenticated) {status('Accedi per vedere i tuoi dati Todoist. La demo non contiene attività private.');return;}
    if(!snapshot || snapshot.coverage==='unavailable' || !Array.isArray(snapshot[key])) {
      status('Dati Todoist non disponibili per questa vista. Non significa che non ci siano attività.',true);
      return;
    }
    const stamped=epoch(snapshot.checkedAt);
    const fresh=stamped!==null && stamped<=now.getTime()+300000 && now.getTime()-stamped<=36*60*60*1000;
    if(stamped!==null) status('Dati verificati il '+timestampFormatter.format(new Date(stamped))+' (ora italiana).');
    else status('Data dell’ultimo aggiornamento non disponibile.',true);
    if(stamped!==null && !fresh) status('Dati non recenti: verifica Todoist prima di prendere decisioni.',true);
    const entries=snapshot[key].filter(item=>item && clean(item.title));
    const partial=snapshot.coverage!=='complete'||entries.length!==snapshot[key].length;
    if(partial) status('Copertura parziale: potrebbero mancare delle attività.',true);
    if(!entries.length){
      status(partial||!fresh?'Nessuna voce nei dati disponibili.':'Nessuna attività '+(key==='waiting'?'in attesa.':'a rischio.'));
      return;
    }
    const today=localDayFormatter.format(now);
    for(const [id,title] of groups[key]){
      const matches=entries.filter(item=>groupFor(item,key,today)===id).sort((a,b)=>byPriority(key,a,b));
      if(!matches.length) continue;
      const section=element(panel,'section',null,'operations-group');
      element(section,'h4',title+' · '+matches.length);
      const list=element(section,'ul',null,'operations-list');
      matches.forEach(item=>renderRow(list,item,key));
    }
  };
  return {latest,render};
})();
function renderOperations(mode){
  const authenticated=typeof session!=='undefined' && Boolean(session?.user?.id);
  const snapshot=authenticated?cockpitOperations.latest(typeof reports==='undefined'?[]:reports,typeof report==='undefined'?null:report):null;
  cockpitOperations.render(document.getElementById('content'),mode,snapshot,authenticated);
}
if(typeof module!=='undefined' && module.exports) module.exports=cockpitOperations;
