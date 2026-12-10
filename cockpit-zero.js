(() => {
  const intentions = {
    idea: "Idea",
    action: "Azione Todoist",
    decision: "Decisione",
    reference: "Riferimento",
  };

  function classify(text) {
    const first = text.trim().toLocaleLowerCase("it-IT");
    if (/^(?:azione\b|todoist\b|ricordami\b|devo\b|da fare\b|inviare\b|chiamare\b|comprare\b|prenotare\b)/u.test(first)) return "action";
    if (/^(?:decisione\b|ho deciso\b|decidere\b)/u.test(first)) return "decision";
    if (/^(?:riferimento\b|fonte\b|https?:\/\/)/u.test(first)) return "reference";
    return "idea";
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
          const capture = formFor(section, "Salva in My Ideas Zero", async data => {
            const body = String(data.get("body")).trim();
            if (!body) throw Error("Scrivi o detta un’idea.");
            await rest("cockpit_ideas", "", "POST", {
              id: crypto.randomUUID(), body, intent: data.get("intent"), origin: draftOrigin,
            });
            if (alive()) {
              draft = "";
              draftOrigin = "written";
              redraw();
            }
          });
          const text = field(capture.form, "Testo", "body", draft, { multiline: true, maximum: 4000, required: true });
          const intent = field(capture.form, "Intenzione", "intent", classify(draft), { items: intentions });
          let overridden = false;
          intent.onchange = () => { overridden = true; };
          text.oninput = () => {
            draft = text.value;
            if (!overridden) intent.value = classify(draft);
          };
          capture.finish();
          const rows = await list("cockpit_ideas", "select=id,body,origin,intent,dispatch_started_at,todoist_id,created_at&order=created_at.desc,id.asc");
          if (!alive()) return;
          if (!rows.length) section.append(el("p", "Nessuna idea salvata."));
          for (const row of rows) {
            const item = details(section, row.body.split("\n")[0].slice(0, 100));
            const body = el("p", row.body);
            body.className = "zero-text";
            item.append(body, el("p", intentions[row.intent] + " · " + (row.origin === "siri" ? "Siri" : "Testo")));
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

        const itemForm = (parent, row = {}) => {
          const edit = formFor(parent, row.id ? "Salva attività" : "Aggiungi attività", data => {
            const title = String(data.get("title")).trim();
            const status = String(data.get("status")).trim();
            if (!title || !status) throw Error("Inserisci titolo e stato.");
            const values = { title, status, description: data.get("description"), due_date: data.get("due_date") || null };
            const filter = "project_id=eq." + encodeURIComponent(project.id) + "&kind=eq.issue&id=eq." + encodeURIComponent(row.id);
            if (!row.id) values.project_id = project.id;
            return mutate("cockpit_project_items", row.id ? "PATCH" : "POST", row.id ? filter : "", values);
          });
          field(edit.form, "Titolo", "title", row.title, { maximum: 500, required: true });
          field(edit.form, "Descrizione", "description", row.description, { multiline: true });
          field(edit.form, "Stato", "status", row.status ?? "Da fare", { maximum: 100, required: true });
          field(edit.form, "Scadenza", "due_date", row.due_date, { type: "date" });
          edit.finish();
        };
        itemForm(details(projectPane, "Nuova attività"));
        const items = await list("cockpit_project_items", "select=id,kind,title,description,status,due_date,archived,source&order=kind.asc,title.asc,id.asc&project_id=eq." + encodeURIComponent(project.id));
        if (!alive()) return;
        const types = { issue: "Attività", milestone: "Milestone", document: "Documento", resource: "Risorsa", comment: "Commento", update: "Aggiornamento" };
        for (const row of items) {
          const node = details(projectPane, types[row.kind] + " · " + row.title);
          node.append(el("p", [row.status, row.due_date, row.archived ? "Archiviato" : ""].filter(Boolean).join(" · ")));
          if (row.description) {
            const description = el("p", row.description);
            description.className = "zero-text";
            node.append(description);
          }
          if (row.kind === "issue") itemForm(details(node, "Modifica attività"), row);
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
