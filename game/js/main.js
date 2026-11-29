// main.js: app shell. Opens straight into the Vireon simulation (the only company the app runs).
// Routing between the game and the board summary, play controls, settings, facts drawer.
import { normalizeScenario } from './core/validate.js';
import { searchPaths } from './core/summary.js';
import { currentDecision, isOver } from './core/engine.js';
import { $, $$, esc, store, toast, download, sleep, factValueText } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { infoBtn, initInfo, setFactLookup, closeInfo } from './ui/info.js';
import { startGame, commit, next, currentGame, playPressed, pausePressed, stepPressed, undoPressed, chatContext } from './ui/board.js';
import { initChat } from './ui/chat.js';
import { renderSummary } from './ui/summary.js';

const SCENARIO_FILE = 'scenarios/vireon.json';
const APP = { chat: false, chatModel: '', scenario: null, mode: store.get('srs.mode', 'rules'), aiAvailable: false, aiModel: '', cacheIndex: {} };

// ------------------------------------------------------------------ screens
function show(name) {
  for (const s of ['game', 'summary']) $(`#screen-${s}`).classList.toggle('hidden', s !== name);
  $('#factsBtn').classList.toggle('hidden', !(APP.scenario && (name === 'game' || name === 'summary')));
  $('#turns').classList.toggle('hidden', name !== 'game');
  $('#playbar').classList.toggle('off', name !== 'game');
  closeInfo(false);
  window.scrollTo({ top: 0 });
  document.querySelectorAll('.screen, .sidebar').forEach((n) => { n.scrollTop = 0; });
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

// The app runs one company: Vireon (scenarios/vireon.json, built from vireon-data/ by build_facts.py).
async function loadVireon(quick = false) {
  const raw = await fetch(SCENARIO_FILE).then((r) => { if (!r.ok) throw new Error(`${SCENARIO_FILE} not found: run python3 game/build_facts.py`); return r.json(); });
  const r = normalizeScenario(raw);
  if (r.errors.length) { console.error(r.errors); toast(`Scenario has errors: ${r.errors[0].msg}`, 'warn'); return null; }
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
  const cache = APP.mode === 'replay' ? await loadCache(scn) : null;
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
      });
    },
  });
}

// ------------------------------------------------------------------ modals
function modal(html, cls = '') {
  $('#modalBox').className = `modalbox ${cls}`.trim();
  $('#modalBox').innerHTML = html + `<button type="button" class="modal-close" aria-label="Close">${icon('close')}</button>`;
  $('#modal').classList.remove('hidden');
  const close = () => { $('#modal').classList.add('hidden'); };
  $('#modalBox').querySelector('.modal-close').onclick = close;
  $('#modal').onclick = (e) => { if (e.target.id === 'modal') close(); };
  const first = $('#modalBox').querySelector('button, input');
  if (first) first.focus();
  return close;
}
// The opening brief: a short backstory of the company, shown when the game starts (and from the company name, top left).
function showBrief(scn) {
  const b = scn?.company?.brief;
  if (!b) return;
  const close = modal(`<div class="brief">
      <div class="eyebrow">Case brief</div>
      <h2 id="modalTitle">${esc(b.title || scn.company.name)}</h2>
      ${(b.facts || []).length ? `<ul class="brief-list" aria-label="Key facts">${b.facts.map((f) => `<li><span class="bl-ic">${icon(f.icon || 'dot')}</span><span class="bl-t"><span class="bl-v">${esc(f.value)}</span><span class="bl-l">${esc(f.label)}</span></span></li>`).join('')}</ul>` : ''}
      <div class="brief-desc">${(b.story || []).map((p) => `<p>${esc(p)}</p>`).join('')}</div>
      ${b.task ? `<div class="brief-task"><div class="bt-h">${icon('play', 'tiny')} Your role</div><p>${esc(b.task)}</p></div>` : ''}
      <div class="brief-foot">${b.note ? `<span class="muted small">${esc(b.note)}</span>` : '<span></span>'}<button type="button" class="primary" id="briefStart">Start the simulation ${icon('arrowRight')}</button></div>
    </div>`, 'wide');
  $('#briefStart').onclick = close;
  $('#modalBox').scrollTop = 0; // focusing the Start button must not open the brief scrolled to the bottom
}

function settings() {
  const hint = APP.aiAvailable ? `Calls ${esc(APP.aiModel)} through the local server, one agent at a time. Each reply is validated and its effects are clamped to the lever limits; every full run is saved to game/cache for offline replay.`
    : 'Unavailable: start the game with <code>python3 game/server.py</code> and set <code>ANTHROPIC_API_KEY</code> in that terminal.';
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
  $('#briefBtn').onclick = () => showBrief(APP.scenario);
  $('#commitBtn').innerHTML = icon('play');
  $('#pauseBtn').innerHTML = icon('pause');
  $('#stepBtn').innerHTML = icon('step');
  $('#commitBtn').onclick = playPressed;
  $('#pauseBtn').onclick = pausePressed;
  $('#stepBtn').onclick = stepPressed;
  $('#undoBtn').innerHTML = icon('undo');
  $('#undoBtn').onclick = undoPressed;
  $('#settingsBtn').onclick = settings;
  $('#factsBtn').onclick = () => toggleDrawer(!$('#drawer').classList.contains('open'));
  $('#drawerClose').onclick = () => toggleDrawer(false);
  $('#factSearch').addEventListener('input', (e) => renderDrawer(e.target.value));
  $('#nextBtn').onclick = next;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#modal').classList.contains('hidden')) $('#modal').classList.add('hidden');
    else if ($('#drawer').classList.contains('open')) toggleDrawer(false);
  });

  try {
    const st = await fetch('api/status', { cache: 'no-store' });
    if (st.ok) { const j = await st.json(); APP.aiAvailable = !!j.ai; APP.aiModel = j.model || ''; APP.chat = !!j.chat; APP.chatModel = j.chatModel || ''; }
  } catch { APP.aiAvailable = false; }
  try { const ci = await fetch('cache/index.json', { cache: 'no-store' }); if (ci.ok) APP.cacheIndex = await ci.json(); } catch { APP.cacheIndex = {}; }
  if (APP.mode === 'ai' && !APP.aiAvailable) APP.mode = 'rules';
  if (APP.mode === 'replay' && !Object.keys(APP.cacheIndex).length) APP.mode = 'rules';
  setModeBadge();
  initChat({ available: APP.chat, model: APP.chatModel, getContext: chatContext });

  // URL helper for demos and tests: ?auto=proposed|best|first plays a whole game by itself.
  const auto = new URLSearchParams(location.search).get('auto');
  const scn = await loadVireon(auto === 'proposed');
  if (scn && auto) await autoplay(scn, auto);
  else if (scn) showBrief(scn);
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

boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('afterbegin', `<div class="fatal">Could not start: ${esc(err.message)}</div>`);
});

