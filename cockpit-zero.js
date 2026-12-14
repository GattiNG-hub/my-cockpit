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

  function start() {
    let draft = takeSiriDraft();
    let draftOrigin = draft ? "siri" : "written";
    let selectedProject = "";
    let showArchived = false;
    let ideaNotice = "";
    const captureSiri = () => {
      const incoming = takeSiriDraft();
      if (!incoming) return false;
      draft = incoming;
      draftOrigin = "siri";
      return true;
    };
    const clear = () => {
      draft = "";
      draftOrigin = "written";
      selectedProject = "";
      showArchived = false;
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
        if (alive()) redraw();
      };

      try {
        if (group === "My Ideas Zero") {
          let proposals = [];
          const capture = formFor(section, "Salva in My Ideas Zero", async data => {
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
                if (alive()) redraw();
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
        projectForm(details(section, "Nuovo progetto"));
        const toggle = el("button", showArchived ? "Nascondi progetti archiviati" : "Mostra progetti archiviati");
        toggle.onclick = () => { showArchived = !showArchived; redraw(); };
        section.append(toggle);
        const projects = await list("cockpit_projects", "select=id,name,description,status,archived&order=name.asc,id.asc" + (showArchived ? "" : "&archived=eq.false"));
        if (!alive()) return;
        if (!projects.length) section.append(el("p", "Nessun progetto disponibile."));
        const chooser = el("div");
        const projectPane = el("div");
        section.append(chooser, projectPane);
        for (const project of projects) {
          const choice = el("button", project.name);
          choice.setAttribute("aria-pressed", String(project.id === selectedProject));
          choice.onclick = () => { selectedProject = project.id; redraw(); };
          chooser.append(choice);
        }
        const project = projects.find(row => row.id === selectedProject);
        if (!project) return;
        projectPane.append(el("h3", project.name), el("p", project.status));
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
        for (const row of items) {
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
          if (Object.keys(row.source).length) {
            const metadata = details(node, "Dati originali");
            metadata.append(el("pre", JSON.stringify(row.source, null, 2)));
          }
        }
      } catch (error) {
        if (alive()) section.append(el("p", error.message || "Caricamento non riuscito"));
      }
    }
    return { render, clear, captureSiri, hasDraft };
  }

  globalThis.CockpitZero = { start };
})();
