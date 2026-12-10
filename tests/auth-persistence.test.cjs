const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const shell = fs.readFileSync('index.html', 'utf8');
const view = fs.readFileSync('cockpit-view.js', 'utf8');
const operations = fs.readFileSync('cockpit-operations.js', 'utf8');
const inline = shell.split('<script>')[1].split('</script>')[0];
const bundle = fs.readFileSync('vendor/cockpit-auth.js', 'utf8');
const origin = 'https://example.test/my-cockpit/';
const user = { id: '90b03cb0-68cb-444e-8ee8-e4f23dcb0144', aud: 'authenticated', role: 'authenticated' };
const key = 'my-cockpit-zero-auth-v1';
const jwt = suffix => [Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'), Buffer.from(JSON.stringify({sub:user.id, exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'), suffix].join('.');
const token = suffix => ({ access_token:jwt(suffix), refresh_token:'fixture-refresh-'+suffix, token_type:'bearer', expires_in:3600, user });
const json = (body,status=200) => new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const read = async (probe) => {
  for(let n=0;n<100;n++){ if(probe())return; await new Promise(resolve=>setTimeout(resolve,10)); }
  assert.fail('Timed out waiting for expected UI state');
};

test('Cockpit access survives a fresh window, renews and clears on logout',async t=>{
  const storage=new Map();
  const requests=[];
  let enableLiveRange=false;
  const views=[];
  t.after(()=>views.forEach(w=>w.close()));
  const open=()=>{
    const {window:w}=new JSDOM(shell,{url:origin,runScripts:'outside-only'});
    views.push(w);
    Object.defineProperty(w,'localStorage',{value:{
      getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)
    }});
    w.Headers=Headers; w.Request=Request; w.Response=Response;
    w.fetch=async (input,init={})=>{
      const u=new URL(String(input));
      const auth=new Headers(init.headers).get('authorization');
      requests.push({path:u.pathname,grant:u.searchParams.get('grant_type'),auth});
      if(u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='password')return json(token('original'));
      if(u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='refresh_token'){
        assert.equal(JSON.parse(init.body).refresh_token,'fixture-refresh-original');
        return json(token('renewed'));
      }
      if(u.pathname==='/auth/v1/logout')return new Response(null,{status:204});
      if(u.pathname==='/rest/v1/briefings'){
        const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',dateStyle:'short'}).format(new Date());
        const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1);const next=d.toISOString().slice(0,10);
        return json([{payload:{date:day, editorial:{cyber:{state:'ok',items:[{title:'Notizia sintetica'}]},nis2:{state:'not_checked',note:'Verifica normativa incompleta'}},weekAgenda:{[next]:[{title:'Evento futuro sintetico',time:'10:00',dueDate:next,source:'Microsoft NG'}]}}}]);
      }
      if(enableLiveRange&&/\/functions\/v1\/cockpit-(calendar|google-calendar|icloud-calendar)$/.test(u.pathname)){
        const range=JSON.parse(init.body);
        const dt=new Date(range.startDate+'T12:00:00Z');dt.setUTCDate(dt.getUTCDate()+1);const next=dt.toISOString().slice(0,10);
        if(u.pathname.endsWith('/cockpit-calendar'))return json({range,sources:{Microsoft:'ok'},agenda:[{title:'Collegamento diretto',time:'09:00',endTime:'10:00',dueDate:next,source:'Microsoft NG'}]});
        if(u.pathname.endsWith('/cockpit-google-calendar'))return json({range,sources:{'Google 1':'ok','Google 2':'ok'},agenda:[{title:'[NG] Partita verificata',time:'09:30',endTime:'10:30',dueDate:next,source:'Google FamigliaGatti'}]});
        return json({range,sources:{iCloud:'ok'},agenda:[{title:'Casa Mamma',dueDate:next,source:'iCloud Babbo e Mamma'}]});
      }
      if(u.pathname==='/rest/v1/cockpit_project_items')return json([{title:'Attesa conferma sintetica',status:'In attesa'}]);
      if(u.pathname==='/rest/v1/cockpit_agenda_snapshots'){
        const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',dateStyle:'short'}).format(new Date());
        return json([{report_date:day,updated_at:new Date().toISOString(),payload:{
          microsoft:{sources:{Microsoft:'ok'},agenda:[{title:'Riunione sintetica',time:'23:59',period:'Pomeriggio',source:'Microsoft NG'}]},
          google:{sources:{'Google 1':'ok','Google 2':'ok'},agenda:[
            {title:'Compleanno di prova',time:'23:55',source:'Google Compleanni da ricordare',uid:'shared-id'},
            {title:'[NG] Cena di compleanno reale',time:'23:57',source:'Google FamigliaGatti',uid:'shared-id'},
            {title:'[LAURA] Studio',time:'22:15',source:'Google FamigliaGatti'},
            {title:'Allenamento Franci',time:'18:00',source:'Google FamigliaGatti'},
            {title:'Cena senza tag',time:'19:30',source:'Google FamigliaGatti'}
          ]},
          icloud:{sources:{iCloud:'ok'},agenda:[{title:'Casa Mamma',source:'iCloud Babbo e Mamma'}]},
          tasks:{sources:{Todoist:'ok'},agenda:[{title:'Scadenza sintetica',source:'Todoist',dueDate:day}]}
        }}]);
      }
      return json({});
    };
    w.CockpitZero={start:()=>({hasDraft:()=>false,captureSiri:()=>false,clear:()=>{}})};
    w.eval(bundle);
    w.eval(view+'\n'+operations+'\n'+inline);
    return w;
  };
  const status=w=>w.document.getElementById('cloudStatus').textContent;
  const signed=w=>status(w).includes('1 briefing');
  let first=open();
  await read(()=>status(first).includes('Non autenticato'));
  first.document.getElementById('cloudEmail').value='fixture@example.test';
  first.document.getElementById('cloudPassword').value='fixture-password-never-stored';
  first.document.getElementById('cloudLogin').dispatchEvent(new first.Event('submit',{cancelable:true}));
  await read(()=>signed(first));
  assert.ok(storage.has(key));
  const content=()=>first.document.getElementById('content').textContent;
  await read(()=>content().includes('Attesa conferma sintetica'));
  assert.match(content(),/Riunione sintetica/);
  assert.match(content(),/Scadenza sintetica/);
  const articles=[...first.document.querySelectorAll('#content article')];
  const context=articles.find(a=>a.textContent.includes('Contesto familiare'));
  assert.match(context.textContent,/Compleanno di prova/);
  assert.match(context.textContent,/Casa Mamma/);
  assert.doesNotMatch(articles.find(a=>a.textContent.startsWith('Appuntamenti')).textContent,/Compleanno di prova|Casa Mamma/);
  assert.match(articles.find(a=>a.textContent.startsWith('Appuntamenti')).textContent,/Cena di compleanno reale/);
  assert.doesNotMatch(articles.find(a=>a.textContent.startsWith('Appuntamenti')).textContent,/Cena senza tag|Allenamento Franci|Studio/);
  const family=articles.find(a=>a.textContent.startsWith('Da verificare e informativi'));
  assert.match(family.textContent,/Cena senza tag · Partecipazione da verificare/);
  assert.match(family.textContent,/Allenamento Franci · Allenamento durante Casa Mamma/);
  assert.match(family.textContent,/Studio · Informativo/);
  assert.doesNotMatch(articles.find(a=>a.classList.contains('next')).textContent,/Compleanno di prova|Casa Mamma/);
  assert.doesNotMatch(content(),/Sincronizza tutte|Disponibilità parziale/);
  const nav=name=>[...first.document.querySelectorAll('nav button')].find(x=>x.textContent===name).click();
  nav('Agenda');
  await read(()=>content().includes('Futuro non sincronizzato')||first.document.querySelectorAll('.day').length===7);
  assert.equal(first.document.querySelectorAll('.day').length,7);
  assert.match(first.document.querySelector('.day[aria-pressed="true"]').textContent,/2 app\./);
  const future=[...first.document.querySelectorAll('.day')].find(x=>x.textContent.includes('Futuro non sincronizzato'));
  if(future){future.click();assert.match(content(),/non indica disponibilità/);}
  nav('Briefing');assert.match(content(),/Inizio giornata/);
  assert.match(content(),/Edizione di oggi/);
  const section=name=>[...first.document.querySelectorAll('#content button')].find(x=>x.textContent===name).click();
  section('Lavoro');assert.match(content(),/Notizia sintetica/);
  section('NIS2');assert.match(content(),/Verifica normativa incompleta/);
  nav('Agenda');const preview=[...first.document.querySelectorAll('.day')].find(x=>x.textContent.includes('istantanea'));
  if(preview){preview.click();assert.match(content(),/Evento futuro sintetico/);assert.match(content(),/copertura parziale/);}
  first.document.getElementById('settings').click();
  assert.ok(first.document.querySelector('#content details.diagnostics'));
  assert.equal(first.document.querySelector('#content details.diagnostics').open,false);
  nav('Oggi');
  enableLiveRange=true;
  nav('Agenda');
  const refresh=()=>[...first.document.querySelectorAll('#content button')].find(x=>x.textContent==='Aggiorna settimana');
  await read(()=>refresh());refresh().click();
  await read(()=>content().includes('Calendari letti all’apertura'));
  const nextTile=[...first.document.querySelectorAll('.day')].find(x=>/2 app. · aggiornati/.test(x.textContent)&&x.getAttribute('aria-pressed')!=='true');
  if(nextTile){nextTile.click();assert.match(content(),/Partita verificata/);assert.match(content(),/Sovrapposizioni orarie verificate/);assert.match(content(),/Casa Mamma/);}
  nav('Oggi');
  assert.ok(!JSON.stringify([...storage]).includes('fixture-password-never-stored'));
  first.close();
  let reopened=open();
  await read(()=>signed(reopened));
  assert.equal(requests.filter(x=>x.grant==='password').length,1);
  assert.ok(requests.some(x=>x.path==='/rest/v1/briefings'&&x.auth==='Bearer '+jwt('original')));
  reopened.close();
  const stored=JSON.parse(storage.get(key));
  stored.expires_at=1;
  storage.set(key,JSON.stringify(stored));
  let renewed=open();
  await read(()=>signed(renewed));
  assert.ok(requests.some(x=>x.grant==='refresh_token'));
  assert.ok(requests.some(x=>x.path==='/rest/v1/briefings'&&x.auth?.endsWith('.renewed')));
  renewed.document.getElementById('settings').click();
  renewed.document.getElementById('cloudLogout').click();
  await read(()=>status(renewed).includes('Non autenticato'));
  assert.equal(storage.has(key),false);
  assert.ok(requests.some(x=>x.path==='/auth/v1/logout'));
  renewed.close();
  const before=requests.filter(x=>x.path==='/rest/v1/briefings').length;
  let loggedOut=open();
  await read(()=>status(loggedOut).includes('Non autenticato'));
  assert.equal(requests.filter(x=>x.path==='/rest/v1/briefings').length,before);
});
