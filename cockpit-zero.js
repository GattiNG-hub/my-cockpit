(() => {
  const intentions = {
    idea: "Idea",
    action: "Azione Todoist",
    decision: "Decisione",
    reference: "Riferimento",
    project: "Proposta di progetto",
  };

  function classify(text) {
    const first = text.trim().toLocaleLowerCase("it-IT");
    if (/^(?:azione\b|todoist\b|ricordami\b|devo\b|da fare\b|inviare\b|chiamare\b|comprare\b|prenotare\b)/u.test(first)) return "action";
    if (/^(?:decisione\b|ho deciso\b|decidere\b)/u.test(first)) return "decision";
    if (/^(?:riferimento\b|fonte\b|https?:\/\/)/u.test(first)) return "reference";
    if (/^(?:progetto\b|vorrei sviluppare\b|sviluppare un sistema\b|creare un progetto\b|lanciare\b)/u.test(first)) return "project";
    return "idea";
  }

  function splitIdeas(text) {
    return text.split(/\n+|;\s*|(?<=[.!?])\s+(?=[A-ZÀ-Ú])|,\s*(?=(?:ricordami|devo|ho deciso|vorrei|progetto|azione|fonte)\b)|\s+(?:e(?:\s+(?:poi|magari|anche))?|poi|inoltre)\s+(?=(?:ricordami|devo|ho deciso|vorrei|sviluppare|progetto|azione|fonte)\b)/iu)
      .map(part => part.trim()).filter(Boolean);
  }

  const conceptGroups = [
    ["comprare", "acquistare", "acquisto", "ordinare"],
    ["telefonare", "chiamare", "telefonata", "contattare"],
    ["incontro", "riunione", "meeting", "appuntamento"],
    ["report", "resoconto", "rapporto", "rendiconto"],
    ["sito", "pagina", "web", "portale"],
    ["scadenza", "termine", "deadline"],
    ["preventivo", "offerta", "quotazione"],
    ["formazione", "corso", "lezione"],
  ];

  function searchTokens(value) {
    return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  }

  function matchesSearch(text, query) {
    const words = searchTokens(text);
    return searchTokens(query).every(token => {
      const group = conceptGroups.find(terms => terms.includes(token)) || [token];
      return words.some(word => group.some(term => word === term || (term.length >= 4 && word.startsWith(term))));
    });
  }

  function downloadIdeas(rows, projects) {
    const archive = rows.map(row => ({
      id: row.id, testo: row.body, originale: row.original_text, origine: row.origin,
      intenzione: row.intent, data: row.created_at, todoistId: row.todoist_id,
      progetto: projects.find(project => project.id === row.project_id)?.name ?? null,
    }));
    const url = URL.createObjectURL(new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" }));
    const link = el("a");
    link.href = url;
    link.download = "my-ideas-zero.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function takeSiriDraft() {
    const prefix = "#siri=";
    if (!location.hash.startsWith(prefix)) return "";
    const encoded = location.hash.slice(prefix.length);
    history.replaceState(history.state, "", location.pathname + location.search);
    try { return decodeURIComponent(encoded).trim().slice(0, 4000); }
    catch { return ""; }
  }

  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function field(form, label, name, value, options = {}) {
    const wrapper = el("label", label);
    const input = el(options.items ? "select" : options.multiline ? "textarea" : "input");
    input.name = name;
    if (options.items) {
      for (const [key, title] of Object.entries(options.items)) {
        const option = el("option", title);
        option.value = key;
        input.append(option);
      }
    } else {
      if (!options.multiline) input.type = options.type || "text";
      if (options.maximum) input.maxLength = options.maximum;
      if (options.min !== undefined) input.min = options.min;
      if (options.max !== undefined) input.max = options.max;
      if (options.step !== undefined) input.step = options.step;
      if (options.pattern) input.pattern = options.pattern;
    }
    input.required = Boolean(options.required);
    input.value = value ?? "";
    wrapper.append(input);
    form.append(wrapper);
    return input;
  }

  function formFor(host, action, callback) {
    const form = el("form");
    const button = el("button", action);
    const status = el("p");
    status.setAttribute("role", "status");
    form.onsubmit = async event => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = "Salvataggio in corso…";
      try { await callback(new FormData(form)); }
      catch (error) { status.textContent = error.message || "Operazione non riuscita"; }
      finally { button.disabled = false; }
    };
    host.append(form);
    return { form, finish: () => form.append(button, status) };
  }

  function details(host, title) {
    const container = el("details");
    container.append(el("summary", title));
    host.append(container);
    return container;
  }

  function actionPlan(tasks,links=[]){
    const norm=s=>String(s||'').trim().toLowerCase().replace(/[_-]+/g,' ');
    const done=t=>/^(done|completed|closed|completat[oa]|chius[oa]|fatt[oa]|conclus[oa]|cancell?ed|annullat[oa]|duplicate|archiviat[oa]|finito)\b/.test(norm(t.status));
    const signal=t=>[t.status,t.section,...(t.labels||[])].map(norm);
    const open=tasks.filter(t=>!t.archived&&!done(t)&&(!t.kind||t.kind==='issue'));
    const parents=new Set(open.map(t=>t.parent).filter(Boolean));
    const gated=new Set(links.filter(l=>l.successor_kind==='issue'&&tasks.some(t=>t.kind===l.predecessor_kind&&t.id===l.predecessor_id&&!t.archived&&!done(t))).map(l=>l.successor_id));
    const blocked=t=>gated.has(t.id)||signal(t).some(x=>/\b(attesa|waiting|blocked|bloccat[oa]|sospes[oa]|delegat[oa]|someday|on hold)\b/.test(x));
    const rank=t=>signal(t).some(x=>/\b(next( action)?|prossima azione)\b/.test(x))?0:signal(t).some(x=>/in corso|in progress|started/.test(x))?1:2;
    const due=t=>[t.due_date,t.deadline].filter(Boolean).sort()[0]||'9999';
    const byId=new Map(open.map(x=>[x.id,x]));
    function ready(t){const seen=new Set();while(t){if(seen.has(t.id)||blocked(t))return false;seen.add(t.id);t=byId.get(t.parent)}return true}
    const eligible=open.filter(t=>!parents.has(t.id)&&ready(t)).sort((a,b)=>rank(a)-rank(b)||due(a).localeCompare(due(b))||(b.priority||1)-(a.priority||1)||(a.order??999)-(b.order??999)||String(a.wbs_code||a.title).localeCompare(String(b.wbs_code||b.title),'it',{numeric:true}));
    return {next:eligible[0],open,eligible};
  }
  function remoteCards(feed){
    const cards=[];
    for(const p of feed.projects){
      const tasks=feed.tasks.filter(t=>t.project_id===p.id);
      if(/^progetti (attivi|da chiarire)$/i.test(p.name.trim())&&tasks.length){
        const ids=new Set(tasks.map(t=>t.id));
        for(const root of tasks.filter(t=>!ids.has(t.parent))){
          const family=new Set([root.id]);
          for(let size=0;size!==family.size;){size=family.size;for(const t of tasks)if(family.has(t.parent))family.add(t.id)}
          cards.push({id:'td-task:'+root.id,name:root.title,source:p.name,remote:true,url:'task/'+encodeURIComponent(root.id),tasks:tasks.filter(t=>t.id!==root.id&&family.has(t.id))});
        }
      }else cards.push({id:'td:'+p.id,name:p.name,source:'Todoist',remote:true,url:'project/'+encodeURIComponent(p.id),tasks});
    }
    return cards;
  }
  function start() {
    let draft = takeSiriDraft();
    let draftOrigin = draft ? "siri" : "written";
    let selectedProject = "",query="",mode="Tutti",ideas=!!draft;
    const home=()=>{selectedProject="";ideas=false;query="";mode="Tutti"};
    let showArchived = false;
    let ideaNotice = "";
    const captureSiri = () => {
      const incoming = takeSiriDraft();
      if (!incoming) return false;
      ideas=true;draft = incoming;
      draftOrigin = "siri";
      return true;
    };
    const clear = () => {
      draft = "";
      draftOrigin = "written";
      selectedProject = "";
      showArchived = false;home();
      ideaNotice = "";
    };
    const hasDraft = () => Boolean(draft);

    async function render({ group, host, session, isCurrent, api, redraw }) {
      host.classList.add("zero-views");
      const section = el("section");
      section.className = "card zero-panel";
      host.append(section);
      if (!session) {
        section.append(el("p", "Accedi per aprire i tuoi dati privati."));
        return;
      }
      const rest = (resource, query = "", method = "GET", data) =>
        api("/rest/v1/" + resource + "?" + query, method, data);
      const list = async (resource, query) => {
        const rows = [];
        for (let offset = 0; ; offset += 100) {
          const page = await rest(resource, query + "&limit=100&offset=" + offset);
          if (!Array.isArray(page)) throw Error("Risposta Supabase non valida");
          rows.push(...page);
          if (!isCurrent() || page.length < 100) return rows;
        }
      };
      const alive = () => section.isConnected && isCurrent();
      const mutate = async (resource, method, query, values) => {
        if (!alive()) return;
        await rest(resource, query, method, values);
        if (alive()){if(resource==="cockpit_projects"&&method==="POST")home();redraw();}
      };

      try {
        const tabs=el('div');tabs.className='pr-tabs';section.append(tabs);
        for(const [text,fn,on] of [['Progetti',()=>{selectedProject='';ideas=false;redraw()},!ideas],['Idee',()=>{ideas=true;redraw()},ideas],['Aggiorna',()=>redraw(),false]]){
          const b=el('button',text);b.onclick=fn;if(text!=='Aggiorna')b.setAttribute('aria-pressed',String(on));tabs.append(b);
        }
        if (ideas) {
          let proposals = [];
          const capture = formFor(section, "Salva idea", async data => {
            const body = String(data.get("body")).trim();
            if (!body) throw Error("Scrivi o detta un’idea.");
            const entries = proposals.length ? proposals.map(({ text, intent }) => ({
              body: text.value.trim(), intent: intent.value,
            })) : [{ body, intent: data.get("intent") }];
            const added = await rest("rpc/cockpit_capture_ideas", "", "POST", {
              capture_origin: draftOrigin, original: body, entries,
            });
            if (alive()) {
              draft = "";
              draftOrigin = "written";
              ideaNotice = added === entries.length ? `Voci salvate: ${added}.`
                : `Voci salvate: ${added}. Duplicati già presenti: ${entries.length - added}.`;
              redraw();
            }
          });
          const text = field(capture.form, "Testo", "body", draft, { multiline: true, maximum: 4000, required: true });
          const intent = field(capture.form, "Intenzione", "intent", classify(draft), { items: intentions });
          const split = el("button", "Proponi intenzioni separate");
          split.type = "button";
          const proposalList = el("div");
          const proposalStatus = el("p");
          proposalStatus.setAttribute("role", "status");
          split.onclick = () => {
            const parts = splitIdeas(text.value.trim());
            proposals = [];
            proposalList.replaceChildren();
            if (parts.length < 2 || parts.length > 24) {
              proposalStatus.textContent = parts.length > 24
                ? "Sono state rilevate più di 24 voci. Dividi il testo in due acquisizioni."
                : "È stata rilevata una sola intenzione.";
              intent.disabled = false;
              return;
            }
            intent.disabled = true;
            proposalStatus.textContent = `Rivedi le ${parts.length} proposte prima di salvarle.`;
            for (const [index, part] of parts.entries()) {
              proposals.push({
                text: field(proposalList, `Testo ${index + 1}`, "", part, { multiline: true, required: true, maximum: 4000 }),
                intent: field(proposalList, `Intenzione ${index + 1}`, "", classify(part), { items: intentions }),
              });
            }
          };
          let overridden = false;
          intent.onchange = () => { overridden = true; };
          text.oninput = () => {
            draft = text.value;
            proposals = [];
            proposalList.replaceChildren();
            proposalStatus.textContent = "";
            intent.disabled = false;
            if (!overridden) intent.value = classify(draft);
          };
          capture.form.append(split, proposalStatus, proposalList);
          capture.finish();
          if (draftOrigin === "siri" && splitIdeas(draft).length > 1) split.click();
          if (ideaNotice) section.append(el("p", ideaNotice));
          const [rows, projects] = await Promise.all([
            list("cockpit_ideas", "select=id,body,original_text,origin,intent,project_id,dispatch_started_at,todoist_id,created_at&order=created_at.desc,id.asc"),
            list("cockpit_projects", "select=id,name,archived&order=name.asc,id.asc"),
          ]);
          if (!alive()) return;
          const toolbar = el("div");
          const search = field(toolbar, "Cerca idee e concetti", "", "", { type: "search" });
          const exportButton = el("button", "Esporta idee in JSON");
          exportButton.onclick = () => downloadIdeas(rows, projects);
          toolbar.append(exportButton);
          section.append(toolbar);
          const results = [];
          const resultStatus = el("p");
          resultStatus.setAttribute("role", "status");
          section.append(resultStatus);
          for (const row of rows) {
            const item = details(section, row.body.split("\n")[0].slice(0, 100));
            const body = el("p", row.body);
            body.className = "zero-text";
            const project = projects.find(candidate => candidate.id === row.project_id);
            item.append(body, el("p", intentions[row.intent] + " · " + (row.origin === "siri" ? "Siri" : "Testo")));
            if (row.original_text && row.original_text !== row.body) {
              const original = details(item, "Testo originale");
              const fullText = el("p", row.original_text);
              fullText.className = "zero-text";
              original.append(fullText);
            }
            if (project) item.append(el("p", `Progetto collegato: ${project.name}`));
            results.push({ item, text: [row.body, row.original_text, intentions[row.intent], project?.name].filter(Boolean).join(" ") });
            const associate = formFor(details(item, "Collegamento a progetto"), "Salva collegamento", data =>
              mutate("cockpit_ideas", "PATCH", "id=eq." + encodeURIComponent(row.id), { project_id: data.get("project") || null }));
            field(associate.form, "Progetto", "project", row.project_id, {
              items: { "": "Nessun progetto", ...Object.fromEntries(projects
                .filter(p => !p.archived || p.id === row.project_id).map(p => [p.id, p.name])) },
            });
            associate.finish();
            if (!project) {
              const promote = formFor(details(item, "Trasforma in progetto"), "Crea progetto da questa idea", async data => {
                await rest("rpc/cockpit_promote_idea", "", "POST", { idea_id: row.id, project_name: data.get("name") });
                if(alive()){home();redraw();}
              });
              field(promote.form, "Nome progetto", "name", row.body.split("\n")[0].slice(0, 250), { required: true, maximum: 250 });
              promote.finish();
            }
            if (!row.dispatch_started_at) {
              const edit = formFor(item, "Aggiorna intenzione", data =>
                mutate("cockpit_ideas", "PATCH", "id=eq." + row.id, { intent: data.get("intent") }));
              field(edit.form, "Intenzione", "intent", row.intent, { items: intentions });
              edit.finish();
            }
            if (row.todoist_id) {
              const link = el("a", "Apri in Todoist");
              link.href = "https://app.todoist.com/app/task/" + encodeURIComponent(row.todoist_id);
              link.target = "_blank";
              link.rel = "noopener noreferrer";
              item.append(link);
            } else if (row.intent === "action") {
              const action = formFor(item, row.dispatch_started_at ? "Riprova l’invio" : "Invia a Todoist", async () => {
                if (!alive()) return;
                await api("/functions/v1/cockpit-ideas-dispatch", "POST", { id: row.id });
                if (alive()) redraw();
              });
              action.finish();
            }
          }
          const filterIdeas = () => {
            for (const entry of results) entry.item.hidden = !matchesSearch(entry.text, search.value);
            const count = results.filter(({ item }) => !item.hidden).length;
            resultStatus.textContent = count ? `Idee visibili: ${count}.` : "Nessuna idea corrispondente.";
          };
          search.oninput = filterIdeas;
          filterIdeas();
          return;
        }

        const projectForm = (parent, row = {}) => {
          const edit = formFor(parent, row.id ? "Salva modifiche" : "Crea progetto", data => {
            const name = String(data.get("name")).trim();
            const status = String(data.get("status")).trim();
            if (!name || !status) throw Error("Inserisci nome e stato.");
            return mutate("cockpit_projects", row.id ? "PATCH" : "POST", row.id ? "id=eq." + encodeURIComponent(row.id) : "", {
              name, status, description: data.get("description"),
            });
          });
          field(edit.form, "Nome", "name", row.name, { maximum: 250, required: true });
          field(edit.form, "Descrizione", "description", row.description, { multiline: true });
          field(edit.form, "Stato", "status", row.status ?? "Pianificato", { maximum: 100, required: true });
          edit.finish();
        };
        const tools=el('div');tools.className='pr-tools';
        const search=el('input');search.type='search';search.placeholder='Cerca progetto o attività';search.value=query;search.setAttribute('aria-label',search.placeholder);
        const filter=el('select');filter.setAttribute('aria-label','Filtra progetti');
        for(const label of ['Tutti','Todoist','Cockpit','Senza azione','Archiviati']){
          const option=el('option',label);option.value=label;filter.append(option);
        }
        filter.value=mode;
        tools.append(search,filter);
        const newBox=details(section,'＋ Nuovo progetto nel Cockpit');projectForm(newBox);
        const info=el('p','Caricamento progetti…');info.className='pr-info';info.setAttribute('role','status');
        const chooser=el('div');chooser.className='pr-grid';
        const projectPane=el('div');projectPane.className='pr-pane';
        section.append(tools,info,chooser,projectPane);
        let cards=[],loading=false;
        const link=(label,path)=>{const a=el('a',label);a.href='https://app.todoist.com/app/'+path;a.target='_blank';a.rel='noopener noreferrer';return a};
        function draw(){
          chooser.replaceChildren();
          const visible=cards.filter(p=>(mode==='Cockpit'||!p.pairedRemote)&&(mode==='Archiviati'?p.archived:!p.archived)&&
            (mode!=='Todoist'||p.remote)&&(mode!=='Cockpit'||!p.remote)&&(mode!=='Senza azione'||!p.plan.next)&&
            (!query.trim()||p.name.toLowerCase().includes(query.trim().toLowerCase())||matchesSearch([p.name,...p.plan.open.map(t=>t.title)].join(' '),query)));
          if(!visible.length)chooser.append(el('p','Nessun progetto per questo filtro.'));
          for(const p of visible){
            const {next,open}=p.plan;
            const button=el('button');button.className='pr-card';button.type='button';
            const badge=el('span',p.name.trim().slice(0,2).toUpperCase());badge.className='pr-badge';badge.setAttribute('aria-hidden','true');
            const title=el('span');title.className='pr-title';
            title.append(badge,el('strong',p.name),el('span','›'));
            const meta=el('small',[p.pairedLocal?'Todoist + Cockpit':p.source,p.archived?'Archiviato':p.status,open.length+(open.length===1?" aperta":" aperte")].filter(Boolean).join(' · '));
            const action=el('span');action.className='pr-action';
            const due=next&&[next.due_date,next.deadline].filter(Boolean).sort()[0];
            action.append(el('small','NEXT ACTION'+(due?' · '+due.split('-').reverse().join('/') :'')),el('b',p.archived?'Progetto archiviato':next?.title||(open.length?'In attesa o bloccato':'Da definire')));
            button.append(title,meta,action);
            button.onclick=()=>{selectedProject=p.id;redraw();window.scrollTo(0,0)};
            chooser.append(button);
          }
        }
        search.oninput=()=>{query=search.value;draw()};
        filter.onchange=()=>{mode=filter.value;draw()};
        async function refresh(){
          if(loading||!alive())return;
          loading=true;
          try{
            const [local,remote]=await Promise.allSettled([
              Promise.all([list('cockpit_projects','select=id,name,description,status,archived,created_at&order=created_at.desc,id.asc'),
                list('cockpit_project_items','select=project_id,id,kind,title,status,due_date,archived,wbs_code&kind=in.(issue,milestone)&order=project_id.asc,kind.asc,id.asc'),
                list('cockpit_project_dependencies','select=project_id,predecessor_kind,predecessor_id,successor_kind,successor_id&order=project_id.asc,predecessor_kind.asc,predecessor_id.asc,successor_kind.asc,successor_id.asc')]),
              api('/functions/v1/cockpit-projects-read','POST',{})
            ]);
            if(!alive())return;
            const notes=[];
            if(remote.status==='fulfilled'&&Array.isArray(remote.value?.projects)&&Array.isArray(remote.value?.tasks)){
              cards=[...remoteCards(remote.value),...cards.filter(p=>!p.remote)];
            }else notes.push('Todoist non aggiornato');
            if(local.status==='fulfilled'){
              const [projects,items,deps]=local.value;
              cards=[...cards.filter(p=>p.remote),...projects.map(p=>({...p,source:'Cockpit',tasks:items.filter(i=>i.project_id===p.id),links:deps.filter(i=>i.project_id===p.id)}))];
            }else notes.push('Cockpit non aggiornato');
            for(const p of cards){p.plan=actionPlan(p.tasks,p.links);delete p.pairedLocal;delete p.pairedRemote}
            const key=p=>p.name.normalize('NFKC').trim().toLowerCase();
            const groups=new Map();
            for(const p of cards.filter(p=>!p.archived)){
              const group=groups.get(key(p))||[];group.push(p);groups.set(key(p),group);
            }
            for(const group of groups.values()){
              if(group.length!==2)continue;
              const a=group.find(p=>p.remote),b=group.find(p=>!p.remote);
              if(a&&b){a.pairedLocal=b.id;b.pairedRemote=a.id}
            }
            cards.sort((a,b)=>Number(!!b.plan.next)-Number(!!a.plan.next)||(a.plan.next?.due_date||'9999').localeCompare(b.plan.next?.due_date||'9999')||a.name.localeCompare(b.name,'it'));
            info.textContent=[cards.filter(p=>!p.archived&&!p.pairedRemote).length+' progetti',...notes,new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'})].join(' · ');
            if(!selectedProject)draw();
          }finally{loading=false}
        }
        await refresh();if(!alive())return;
        const project=cards.find(p=>p.id===selectedProject);
        if(!project){
          selectedProject='';draw();
          const poll=()=>{if(!alive()){clearInterval(timer);window.removeEventListener('focus',poll);return}
            if(!document.hidden&&!newBox.open&&!chooser.contains(document.activeElement))void refresh()};
          const timer=setInterval(poll,120000);window.addEventListener('focus',poll);
          return;
        }
        tools.hidden=true;chooser.hidden=true;newBox.hidden=true;
        const back=el('button','← Tutti i progetti');back.onclick=()=>{selectedProject='';redraw()};projectPane.append(back);
        const select=el('select');select.setAttribute('aria-label','Cambia progetto');
        for(const p of cards.filter(p=>p===project||(!p.archived&&!p.pairedRemote&&p.id!==project.pairedRemote))){const option=el('option',p.name+' · '+p.source);option.value=p.id;select.append(option)}
        select.value=project.id;select.onchange=()=>{selectedProject=select.value;redraw()};projectPane.append(select);
        const focus=el('div');focus.className='pr-focus';
        focus.append(el('h3',project.name),el('small','NEXT ACTION · '+project.source),el('strong',project.plan.next?.title||(project.plan.open.length?'In attesa o bloccato':'Da definire')));
        const next=project.plan.next;
        if(next?.due_date)focus.append(el('span',next.due_date.split('-').reverse().join('/')));
        projectPane.append(focus);
        const peer=project.pairedLocal||project.pairedRemote;
        if(peer){
          const switcher=el('button',project.remote?'Dettagli Cockpit · WBS, rischi e KPI':'Attività Todoist');
          switcher.onclick=()=>{selectedProject=peer;redraw()};projectPane.append(switcher)
        }
        if(project.remote){
          projectPane.append(link('Apri in Todoist ↗',project.url));
          const ready=new Set(project.plan.eligible);
          for(const task of [...project.plan.eligible,...project.plan.open.filter(t=>!ready.has(t))]){
            const a=link(task.title,'task/'+encodeURIComponent(task.id));a.className='pr-task';
            const note=[task.section,task.due_date,...task.labels].filter(Boolean).join(' · ');if(note)a.append(el('small',note));projectPane.append(a)
          }
          return;
        }
        projectPane.append(el('small',project.status));
        if (project.description) {
          const description = el("p", project.description);
          description.className = "zero-text";
          projectPane.append(description);
        }
        projectForm(details(projectPane, "Modifica progetto"), project);
        const projectFilter = "id=eq." + encodeURIComponent(project.id);
        formFor(projectPane, project.archived ? "Ripristina progetto" : "Archivia progetto", () =>
          mutate("cockpit_projects", "PATCH", projectFilter, { archived: !project.archived })).finish();

        const itemFilter = "&project_id=eq." + encodeURIComponent(project.id);
        const items = await list("cockpit_project_items",
          "select=id,kind,title,description,status,due_date,archived,source,wbs_code,likelihood,impact,kpi_target,kpi_actual,kpi_unit&order=kind.asc,title.asc,id.asc" + itemFilter);
        const dependencies = await list("cockpit_project_dependencies",
          "select=predecessor_kind,predecessor_id,successor_kind,successor_id&order=predecessor_kind,predecessor_id,successor_kind,successor_id" + itemFilter);
        if (!alive()) return;
        const types = { issue: "Attività", milestone: "Milestone", risk: "Rischio", kpi: "KPI", document: "Documento", resource: "Risorsa", comment: "Commento", update: "Aggiornamento" };
        const editableKinds = ["issue", "milestone", "risk", "kpi"];
        const itemForm = (parent, kind, row = {}) => {
          const label = types[kind];
          const edit = formFor(parent, row.id ? `Salva ${label}` : `Aggiungi ${label}`, data => {
            const title = String(data.get("title")).trim();
            const status = String(data.get("status")).trim();
            if (!title || !status) throw Error("Inserisci titolo e stato.");
            const values = { title, status, description: data.get("description"), due_date: data.get("due_date") || null };
            if (kind === "issue") {
              values.wbs_code = String(data.get("wbs_code")).trim() || null;
            } else if (kind === "risk") {
              values.likelihood = Number(data.get("likelihood"));
              values.impact = Number(data.get("impact"));
            } else if (kind === "kpi") {
              values.kpi_target = data.get("kpi_target") === "" ? null : Number(data.get("kpi_target"));
              values.kpi_actual = data.get("kpi_actual") === "" ? null : Number(data.get("kpi_actual"));
              values.kpi_unit = String(data.get("kpi_unit")).trim() || null;
            }
            if (!row.id) Object.assign(values, { project_id: project.id, kind });
            const filter = "kind=eq." + kind + "&id=eq." + encodeURIComponent(row.id) + itemFilter;
            return mutate("cockpit_project_items", row.id ? "PATCH" : "POST", row.id ? filter : "", values);
          });
          field(edit.form, "Titolo", "title", row.title, { maximum: 500, required: true });
          field(edit.form, kind === "risk" ? "Descrizione e mitigazione" : "Descrizione", "description", row.description, { multiline: true });
          field(edit.form, "Stato", "status", row.status ?? (kind === "risk" ? "Aperto" : "Da fare"), { maximum: 100, required: true });
          field(edit.form, "Scadenza", "due_date", row.due_date, { type: "date" });
          if (kind === "issue") field(edit.form, "Codice WBS (es. 1.2)", "wbs_code", row.wbs_code, {
            pattern: "[1-9][0-9]{0,3}(\\.[1-9][0-9]{0,3}){0,7}", maximum: 39,
          });
          if (kind === "risk") {
            field(edit.form, "Probabilità (1–5)", "likelihood", row.likelihood ?? 1, { type: "number", min: 1, max: 5, required: true });
            field(edit.form, "Impatto (1–5)", "impact", row.impact ?? 1, { type: "number", min: 1, max: 5, required: true });
          }
          if (kind === "kpi") {
            field(edit.form, "Valore obiettivo", "kpi_target", row.kpi_target, { type: "number", step: "any" });
            field(edit.form, "Valore rilevato", "kpi_actual", row.kpi_actual, { type: "number", step: "any" });
            field(edit.form, "Unità di misura", "kpi_unit", row.kpi_unit, { maximum: 40 });
          }
          edit.finish();
        };
        for (const kind of editableKinds) itemForm(details(projectPane, `Nuovo elemento: ${types[kind]}`), kind);
        const wbs = details(projectPane, "Struttura WBS");
        const hierarchy = items.filter(row => row.wbs_code && !row.archived)
          .sort((a, b) => a.wbs_code.localeCompare(b.wbs_code, "it", { numeric: true }));
        if (!hierarchy.length) wbs.append(el("p", "Assegna un codice WBS alle attività per organizzare la struttura."));
        for (const row of hierarchy) {
          const branch = el("p", `${row.wbs_code} · ${row.title} · ${row.status}`);
          branch.style.paddingInlineStart = (row.wbs_code.split(".").length - 1) + "rem";
          wbs.append(branch);
        }
        const graph = details(projectPane, "Dipendenze di progetto");
        const keyFor = row => JSON.stringify([row.kind, row.id]);
        const candidates = items.filter(row => !row.archived && ["issue", "milestone"].includes(row.kind));
        const titleFor = (kind, id) => items.find(row => row.kind === kind && row.id === id)?.title ?? id;
        if (candidates.length > 1) {
          const linkForm = formFor(graph, "Aggiungi dipendenza", data => {
            const [predecessor_kind, predecessor_id] = JSON.parse(data.get("predecessor"));
            const [successor_kind, successor_id] = JSON.parse(data.get("successor"));
            return mutate("cockpit_project_dependencies", "POST", "", {
              project_id: project.id, predecessor_kind, predecessor_id, successor_kind, successor_id,
            });
          });
          const options = { "": "Seleziona", ...Object.fromEntries(candidates.map(row => [keyFor(row), `${types[row.kind]} · ${row.title}`])) };
          field(linkForm.form, "Completare prima", "predecessor", "", { items: options, required: true });
          field(linkForm.form, "Prima di iniziare", "successor", "", { items: options, required: true });
          linkForm.finish();
        }
        for (const row of dependencies) {
          const link = details(graph, `${titleFor(row.predecessor_kind, row.predecessor_id)} → ${titleFor(row.successor_kind, row.successor_id)}`);
          const filter = new URLSearchParams(Object.entries(row).map(([key, value]) => [key, "eq." + value]));
          filter.set("project_id", "eq." + project.id);
          formFor(link, "Rimuovi dipendenza", () => mutate("cockpit_project_dependencies", "DELETE", filter.toString())).finish();
        }
        for (const row of items.sort((a,b)=>Number(b.id===next?.id)-Number(a.id===next?.id))) {
          const node = details(projectPane, types[row.kind] + " · " + row.title);
          node.append(el("p", [row.status, row.due_date, row.archived ? "Archiviato" : ""].filter(Boolean).join(" · ")));
          if (row.description) {
            const description = el("p", row.description);
            description.className = "zero-text";
            node.append(description);
          }
          if (row.kind === "risk" && row.likelihood && row.impact) {
            node.append(el("p", `Probabilità ${row.likelihood} × impatto ${row.impact} = ${row.likelihood * row.impact}`));
          }
          if (row.kind === "kpi") {
            const unit = row.kpi_unit ? " " + row.kpi_unit : "";
            node.append(el("p", `Rilevato: ${row.kpi_actual == null ? "—" : row.kpi_actual + unit} · Obiettivo: ${row.kpi_target == null ? "—" : row.kpi_target + unit}`));
          }
          if (editableKinds.includes(row.kind)) {
            itemForm(details(node, "Modifica " + types[row.kind]), row.kind, row);
            const filter = "kind=eq." + row.kind + "&id=eq." + encodeURIComponent(row.id) + itemFilter;
            formFor(node, row.archived ? "Ripristina elemento" : "Archivia elemento", () =>
              mutate("cockpit_project_items", "PATCH", filter, { archived: !row.archived })).finish();
          }
          if (Object.keys(row.source||{}).length) {
            const metadata = details(node, "Dati originali");
            metadata.append(el("pre", JSON.stringify(row.source, null, 2)));
          }
        }
      } catch (error) {
        if (alive()) section.append(el("p", error.message || "Caricamento non riuscito"));
      }
    }
    return { render, clear, captureSiri, hasDraft, home };
  }

  globalThis.CockpitZero = { start };
})();
