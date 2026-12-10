const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {JSDOM}=require('jsdom');
const operations=require('../cockpit-operations.js');
const now=new Date('2026-02-01T23:30:00Z'); // February 2 in Rome.
const checkedAt='2026-02-01T21:00:00Z';
const make=()=>new JSDOM('<main id="content"></main>',{runScripts:'outside-only'});
const root=dom=>dom.window.document.querySelector('main');
const coverage='complete';

test('selects latest checked panel even if a historical briefing is selected',()=>{
  const old={todoistPanels:{checkedAt:'2026-02-01T00:00:00Z',waiting:[]}};
  const next={todoistPanels:{checkedAt,coverage:'unavailable'}};
  assert.equal(operations.latest([{},old,next],old),next.todoistPanels);
  assert.equal(operations.latest([{},null],{}),null);
});
test('demo and signed-in states do not confuse absence with empty',()=>{
  let dom=make();
  operations.render(root(dom),'In attesa',{checkedAt,coverage,waiting:[{title:'Synthetic private item'}]},false,now);
  assert.doesNotMatch(root(dom).textContent,/Synthetic private item/);
  assert.match(root(dom).textContent,/Accedi/);
  dom=make();
  operations.render(root(dom),'In attesa',{checkedAt,coverage},true,now);
  assert.match(root(dom).textContent,/non disponibili/);
  dom=make();
  operations.render(root(dom),'In attesa',{checkedAt,coverage,waiting:[]},true,now);
  assert.match(root(dom).textContent,/Nessuna attività in attesa/);
});
test('stale and partial data retain known rows and safe link handling',()=>{
  const dom=make();
  operations.render(root(dom),'In attesa',{
    checkedAt:'2026-01-30T12:00:00Z',coverage:'partial',
    waiting:[
      {title:'<img src=x onerror=alert(1)>',contact:'Esempio',expected:'Conferma',nextContact:'2026-02-02',url:'javascript:alert(1)'},
      {title:'Seconda attività',nextContact:'2026-02-29',url:'https://app.todoist.com/app/task/test'}
    ]
  },true,now);
  assert.match(root(dom).textContent,/Dati non recenti/);
  assert.match(root(dom).textContent,/Copertura parziale/);
  assert.match(root(dom).textContent,/Da ricontattare oggi/);
  assert.match(root(dom).textContent,/Ricontatto da fissare/);
  assert.equal(root(dom).querySelector('img'),null);
  const links=root(dom).querySelectorAll('a');
  assert.equal(links.length,1);
  assert.equal(links[0].rel,'noopener noreferrer');
});
test('risks distinguish deadline, planning, and undated tasks',()=>{
  const dom=make();
  operations.render(root(dom),'Rischi',{checkedAt,coverage,risks:[
    {title:'In ritardo',deadline:'2026-02-01',dueDate:'2026-02-06'},
    {title:'Da pianificare',kind:'no_date'},
    {title:'Solo data pianificata',kind:'missing_deadline',dueDate:'2026-02-05'},
    {title:'Scadenza oggi',deadline:'2026-02-02'},
    {title:'Bloccata da una dipendenza',kind:'blocked'}
  ]},true,now);
  assert.deepEqual([...root(dom).querySelectorAll('h4')].map(e=>e.textContent),
    ['In ritardo · 1','In scadenza oggi · 1','Blocchi segnalati · 1','Senza data · 1','Senza scadenza · 1']);
  assert.match(root(dom).textContent,/Data pianificata/);
});
test('matches the app classic-script auth marker and consumes latest report',()=>{
  const dom=make();
  dom.window.eval(`let session={user:{id:'synthetic'}}; let reports=[]; let report={todoistPanels:${JSON.stringify({checkedAt,coverage,waiting:[{title:'Flusso sintetico'}]})}};` +
    readFileSync(require.resolve('../cockpit-operations.js'),'utf8') +
    `\nrenderOperations('In attesa');`);
  assert.match(root(dom).textContent,/Flusso sintetico/);
});
