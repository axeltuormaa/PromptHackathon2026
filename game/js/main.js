// main.js: app shell. Start screen, routing between screens, settings, glossary, facts drawer.
import { normalizeScenario } from './core/validate.js';
import { searchPaths } from './core/summary.js';
import { currentDecision, isOver } from './core/engine.js';
import { $, $$, esc, store, toast, pickFile, download, sleep, factValueText } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { infoBtn, initInfo, setFactLookup, closeInfo } from './ui/info.js';
import { startGame, commit, next, currentGame, exitHistory } from './ui/board.js';
import { renderSummary } from './ui/summary.js';
import { openWizard, WIZARD_KEY } from './ui/wizard.js';
import { buildScenarioFromDraft, newDraft } from './wizard/model.js';

const APP = { presets: [], scenario: null, mode: store.get('srs.mode', 'rules'), aiAvailable: false, aiModel: '', cacheIndex: {} };

const GLOSSARY = [
  ['Decision', 'The one big choice you make each round, from two to four cards. Later cards depend on what the agents just did: some appear, some disappear.'],
  ['The six agents', 'Competitors, legislation, customers (outside); employees, sales teams, operations (inside). Each acts in its own interest and never helps you out of loyalty.'],
  ['Reaction', 'What an agent does after your decision: one action, a headline, a quote and the meters it moves. It can build on what earlier agents did that round.'],
  ['Position', 'Shown as a bar under each agent: how well the game is going for that agent, 0–100, from the meters it cares about. A rival is happy when your win rate is low.'],
  ['Domino chain', 'The short sequence of icons that shows how one round compounded: rival cuts price, sales discounts, margin falls, finance tightens approvals.'],
  ['Meter', 'A number you watch, such as margin or retention. Green is fine, amber means revisit, red means it hurts.'],
  ['Tripwire', 'A threshold on a meter or signal that says "revisit this decision". Crossing it raises an alert naming the owner.'],
  ['Signal to watch', 'An indicator worth tracking after the game, with the level at which you would act.'],
  ['Scenario', 'Everything about one company: meters, six agents with their levers, decisions, tripwires and facts. Load a preset or build your own.'],
];

// ------------------------------------------------------------------ screens
function show(name) {
  for (const s of ['start', 'wizard', 'game', 'summary']) $(`#screen-${s}`).classList.toggle('hidden', s !== name);
  $('#factsBtn').classList.toggle('hidden', !(APP.scenario && (name === 'game' || name === 'summary')));
  $('#turns').classList.toggle('hidden', name !== 'game');
  closeInfo(false);
  window.scrollTo({ top: 0 });
}
function setBrand(scn) {
  $('#brandName').textContent = scn ? scn.company.name : 'Response Simulation';
  $('#brandIcon').innerHTML = icon(scn ? 'building' : 'target');
}
function setModeBadge() {
  const ai = APP.mode === 'ai' && APP.aiAvailable;
  const replay = APP.mode === 'replay';
  $('#modeBadge').innerHTML = `${icon(ai ? 'bolt' : 'gear', 'tiny')} ${ai ? 'Live AI' : replay ? 'Saved AI run' : 'Rule-based'}`;
  $('#modeBadge').className = `mode-badge ${ai || replay ? 'ai' : ''}`;
}

// ------------------------------------------------------------------ start screen
function renderStart() {
  setBrand(null);
  const hasDraft = !!store.get(WIZARD_KEY);
  $('#screen-start').innerHTML = `<div class="start">
    <div class="hero">
      <div class="eyebrow">Strategic response simulation</div>
      <h1>See the response before you move</h1>
      <p class="lead">Make one big decision per round and watch six agents (competitors, legislation, customers, employees, sales teams and operations) react in their own interest, each building on the others. ${infoBtn({ title: 'How it works', what: 'Each round: you decide, the six agents act one by one, deterministic code updates the meters, and a new decision appears whose options depend on what the agents did. After three or four rounds a board summary compares your path with an automatically simulated alternative.', lines: ['The aim is not to predict the future but to expose weak spots and interactions early.', 'Every number comes from the scenario\'s data or a documented rule. Tap ⓘ anywhere for the source.'] }, 'How it works')}</p>
    </div>
    <div class="choices">
      <section class="choice panel">
        <h2>${icon('play')} Load a preset</h2>
        <div class="presets">${APP.presets.map((p) => `<div class="preset">
          <div class="pr-ic">${icon(p.icon || 'building')}</div>
          <div class="pr-body"><div class="pr-name">${esc(p.name)}</div><div class="pr-line">${esc(p.tagline)}</div></div>
          <div class="pr-btns"><button type="button" class="primary" data-preset="${esc(p.id)}">Play</button><button type="button" class="ghost small" data-preset="${esc(p.id)}" data-quick="1" title="Preselects the proposal's card in each round">Play as proposed</button></div>
        </div>`).join('')}</div>
        <button type="button" class="ghost" id="openFile">${icon('upload')} Open a scenario file (JSON)</button>
      </section>
      <section class="choice panel">
        <h2>${icon('pen')} Set up your own company</h2>
        <p class="muted">Eight short steps with templates, including the six agents. Only a name and the decision are required: about ten minutes to a playable game.</p>
        <button type="button" class="primary big" id="wizBtn">${hasDraft ? 'Continue your draft' : 'Start the setup'} ${icon('arrowRight')}</button>
        ${hasDraft ? '<button type="button" class="ghost" id="wizNew">Start a new draft</button>' : ''}
      </section>
    </div></div>`;
  $$('[data-preset]').forEach((b) => b.addEventListener('click', () => loadPreset(b.dataset.preset, !!b.dataset.quick)));
  $('#wizBtn').onclick = () => wizard();
  if ($('#wizNew')) $('#wizNew').onclick = () => { store.del(WIZARD_KEY); wizard(); };
  $('#openFile').onclick = async () => {
    const f = await pickFile('.json,application/json');
    if (!f) return;
    let obj;
    try { obj = JSON.parse(f.text); } catch { toast('That file is not valid JSON.', 'warn'); return; }
    const r = normalizeScenario(obj.draftVersion ? buildScenarioFromDraft(obj.draft) : obj);
    if (r.errors.length) { toast(`Cannot load: ${r.errors[0].msg}${r.errors.length > 1 ? ` (+${r.errors.length - 1} more)` : ''}`, 'warn'); return; }
    play(r.scenario);
  };
  show('start');
}

async function loadPreset(id, quick = false) {
  const p = APP.presets.find((x) => x.id === id);
  const raw = await fetch('scenarios/' + p.file).then((r) => { if (!r.ok) throw new Error(`scenarios/${p.file} not found${id === 'vireon' ? ': run python3 game/build_facts.py' : ''}`); return r.json(); });
  const r = normalizeScenario(raw.draftVersion ? { ...buildScenarioFromDraft(raw.draft), preset: true } : raw);
  if (r.errors.length) { console.error(r.errors); toast(`Preset has errors: ${r.errors[0].msg}`, 'warn'); return null; }
  for (const w of r.warnings) console.info('scenario warning:', w.path, w.msg);
  await play(r.scenario, quick ? r.scenario.proposedPath : null);
  return r.scenario;
}

async function loadCache(scn) {
  try {
    const r = await fetch(`cache/${scn.id}.json`, { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
async function saveRound(scn, key, actions) {
  try {
    const r = await fetch('api/cache', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scenario: scn.id, key, actions }) });
    if (!r.ok) throw new Error(String(r.status));
    APP.cacheIndex[scn.id] = true;
  } catch { toast('Could not save this round to game/cache (is game/server.py running?).', 'warn'); }
}

async function play(scn, quickPath = null) {
  APP.scenario = scn;
  const cache = await loadCache(scn); // saved AI rounds replay only in replay mode; saved "ask" answers work in any mode
  setBrand(scn);
  setFactLookup((id) => (scn.facts || []).find((f) => f.id === id));
  renderDrawer();
  show('game');
  startGame(scn, {
    mode: APP.mode, aiAvailable: APP.aiAvailable, quickPath, cache,
    onSave: (key, actions) => saveRound(scn, key, actions),
    onFinish: (state, path) => {
      show('summary');
      renderSummary(scn, state, path, {
        mode: APP.mode,
        onAgain: () => play(scn, quickPath),
        onBack: () => show('game'),
        onHome: () => renderStart(),
      });
    },
  });
}

function wizard() {
  show('wizard');
  setBrand(null);
  openWizard({ onStart: (scn) => play(scn), onCancel: () => renderStart() });
}

// ------------------------------------------------------------------ modals
function modal(html) {
  $('#modalBox').innerHTML = html + `<button type="button" class="modal-close" aria-label="Close">${icon('close')}</button>`;
  $('#modal').classList.remove('hidden');
  const close = () => { $('#modal').classList.add('hidden'); };
  $('#modalBox').querySelector('.modal-close').onclick = close;
  $('#modal').onclick = (e) => { if (e.target.id === 'modal') close(); };
  const first = $('#modalBox').querySelector('button, input');
  if (first) first.focus();
  return close;
}
function glossary() {
  modal(`<h2 id="modalTitle">Glossary</h2><dl class="glossary">${GLOSSARY.map(([t, d]) => `<dt>${esc(t)}</dt><dd>${esc(d)}</dd>`).join('')}</dl>`);
}
function settings() {
  const hint = APP.aiAvailable ? `Calls ${esc(APP.aiModel)} through the local server, one agent at a time, with each agent's memory of earlier quarters. Each reply is validated and its effects are clamped to the lever limits; every run and every answer to "Ask" is saved to game/cache for offline replay.`
    : 'Unavailable: log in once with <code>claude</code> (Claude Code, your Claude subscription), then start the game with <code>python3 game/server.py</code>.';
  const haveCache = Object.keys(APP.cacheIndex).length > 0;
  const close = modal(`<h2 id="modalTitle">Settings</h2>
    <fieldset class="modes"><legend>How the six agents decide</legend>
      <label class="mode-opt"><input type="radio" name="mode" value="rules" ${APP.mode !== 'ai' && APP.mode !== 'replay' ? 'checked' : ''}> <span><b>Rule-based</b><span class="muted small">Offline and deterministic: each agent's rule table, then generic templates. Agents read the actions before them.</span></span></label>
      <label class="mode-opt ${APP.aiAvailable ? '' : 'disabled'}"><input type="radio" name="mode" value="ai" ${APP.mode === 'ai' ? 'checked' : ''} ${APP.aiAvailable ? '' : 'disabled'}> <span><b>Live AI</b><span class="muted small">${hint}</span></span></label>
      <label class="mode-opt ${haveCache ? '' : 'disabled'}"><input type="radio" name="mode" value="replay" ${APP.mode === 'replay' ? 'checked' : ''} ${haveCache ? '' : 'disabled'}> <span><b>Replay a saved AI run</b><span class="muted small">${haveCache ? 'Plays back saved agent actions for the same decisions, offline. Other paths fall back to the rules.' : 'No saved run yet: play once in Live AI mode.'}</span></span></label>
    </fieldset>
    ${APP.scenario ? `<button type="button" class="ghost" id="exportScn">${icon('download')} Export this scenario (JSON)</button>` : ''}
    <p class="muted small">A mode change applies from the next game.</p>`);
  $$('input[name="mode"]').forEach((r) => r.addEventListener('change', () => { APP.mode = r.value; store.set('srs.mode', APP.mode); setModeBadge(); }));
  if ($('#exportScn')) $('#exportScn').onclick = () => { download(`${APP.scenario.id}.scenario.json`, JSON.stringify(APP.scenario, null, 2)); close(); };
}

// ------------------------------------------------------------------ facts drawer
function renderDrawer(filter = '') {
  const scn = APP.scenario;
  if (!scn) return;
  const q = filter.trim().toLowerCase();
  const groups = {};
  let n = 0;
  for (const f of scn.facts || []) {
    if (q && !`${f.id} ${f.label} ${f.value} ${f.source} ${f.note || ''}`.toLowerCase().includes(q)) continue;
    (groups[f.group || f.source || 'Facts'] ||= []).push(f);
    n++;
  }
  $('#factCount').textContent = `(${n})`;
  $('#factList').innerHTML = n ? Object.entries(groups).map(([g, xs]) => `<div class="factgroup"><h3>${esc(g)}</h3>${xs.map((f) => `<div class="fact" id="fact-${esc(f.id)}">
      <div class="f-l">${esc(f.label)}</div><div class="f-v">${esc(factValueText(f))}</div>
      <div class="f-m">${f.note ? esc(f.note) + ' · ' : ''}${esc(f.source || '')} · <code>${esc(f.id)}</code></div></div>`).join('')}</div>`).join('') : '<p class="muted">No facts in this scenario.</p>';
}
function toggleDrawer(open) {
  $('#drawer').classList.toggle('open', open);
  $('#drawer').setAttribute('aria-hidden', String(!open));
  if (open) $('#factSearch').focus();
}

// ------------------------------------------------------------------ boot
async function boot() {
  initInfo();
  $('#settingsBtn').innerHTML = icon('settings');
  $('#homeBtn').onclick = () => { if (!$('#screen-game').classList.contains('hidden') && currentGame()?.path.length && !confirm('Leave this game?')) return; renderStart(); };
  $('#glossaryBtn').onclick = glossary;
  $('#settingsBtn').onclick = settings;
  $('#factsBtn').onclick = () => toggleDrawer(!$('#drawer').classList.contains('open'));
  $('#drawerClose').onclick = () => toggleDrawer(false);
  $('#factSearch').addEventListener('input', (e) => renderDrawer(e.target.value));
  $('#commitBtn').onclick = commit;
  $('#nextBtn').onclick = next;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return; // an open ⓘ popover handles Esc first
    if (!$('#modal').classList.contains('hidden')) $('#modal').classList.add('hidden');
    else if ($('#drawer').classList.contains('open')) toggleDrawer(false);
    else if (!$('#screen-game').classList.contains('hidden')) exitHistory();
  });

  const idx = await fetch('scenarios/index.json').then((r) => r.json());
  APP.presets = idx.presets;
  try {
    const st = await fetch('api/status', { cache: 'no-store' });
    if (st.ok) { const j = await st.json(); APP.aiAvailable = !!j.ai; APP.aiModel = j.model || ''; }
  } catch { APP.aiAvailable = false; }
  try { const ci = await fetch('cache/index.json', { cache: 'no-store' }); if (ci.ok) APP.cacheIndex = await ci.json(); } catch { APP.cacheIndex = {}; }
  if (APP.mode === 'ai' && !APP.aiAvailable) APP.mode = 'rules';
  if (APP.mode === 'replay' && !Object.keys(APP.cacheIndex).length) APP.mode = 'rules';
  setModeBadge();

  // URL helpers for demos and tests: ?scenario=<id>[&auto=proposed|best|first]  ·  ?wizard=minimal
  const q = new URLSearchParams(location.search);
  if (q.get('wizard') === 'minimal') return autoWizard();
  if (q.get('scenario')) {
    const scn = await loadPreset(q.get('scenario'), q.get('auto') === 'proposed');
    if (scn && q.get('auto')) await autoplay(scn, q.get('auto'));
    return;
  }
  renderStart();
}

async function autoplay(scn, kind) {
  const path = kind === 'best' ? searchPaths(scn).path : kind === 'proposed' ? scn.proposedPath : null;
  for (let t = 0; t < scn.decision.rounds; t++) {
    const g = currentGame();
    if (isOver(scn, g.s)) break;
    g.selection = path ? path[t] : currentDecision(scn, g.s).options[0].id;
    await commit();
    await sleep(100);
  }
  next();
  document.title = 'AUTOPLAY DONE ' + document.title;
}

// Test/demo helper: fill only the required fields, click through all eight steps, start, play.
async function autoWizard() {
  store.del(WIZARD_KEY);
  wizard();
  const type = (path, v) => { const n = $(`[data-path="${path}"]`); n.value = v; n.dispatchEvent(new Event('input', { bubbles: true })); };
  type('company.name', 'Testco');
  for (let i = 0; i < 7; i++) {
    if (i === 1) type('decision.question', 'Should Testco open a second store?');
    $('[data-act="next"]').click();
    await sleep(30);
  }
  $('[data-act="start"]').click();
  await sleep(50);
  await autoplay(APP.scenario, 'first');
}

boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('afterbegin', `<div class="fatal">Could not start: ${esc(err.message)}</div>`);
});

export { newDraft };
