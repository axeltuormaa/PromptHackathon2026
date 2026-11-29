// UI smoke test without a browser: a small DOM shim runs the real index.html + js/main.js.
// From the repository root on macOS:
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m game/tests/ui_smoke.mjs -- "auto=proposed"     (also auto=best, auto=first)
//   $JSC -m game/tests/ui_smoke.mjs -- start             (opens on Vireon, popovers, modals, no company selector, Play/Step)
// Fails on runtime errors, unbalanced HTML, or "undefined"/"NaN" in rendered text.
const rd = typeof readFile === 'function' ? readFile : read;
const ARGS = Array.from(typeof scriptArgs !== 'undefined' ? scriptArgs : (typeof arguments !== 'undefined' ? arguments : []));
const QUERY = ARGS.find((a) => !a.startsWith('-')) || 'auto=proposed';
const errors = [];
const out = print;

// ---------------- timers, clock, console
let clock = 0;
const realSetTimeout = setTimeout;
globalThis.setTimeout = (fn, ms) => realSetTimeout(() => { clock += ms || 0; fn(); }, 0);
globalThis.clearTimeout = () => {};
globalThis.performance = { now: () => (clock += 50) };
globalThis.requestAnimationFrame = (fn) => globalThis.setTimeout(() => fn(performance.now()), 16);
globalThis.console = { log: (...a) => out(a.join(' ')), info: () => {}, warn: () => {}, error: (...a) => { errors.push('console.error: ' + a.map((x) => (x && x.stack) || (typeof x === 'object' ? JSON.stringify(x) : x)).join(' ')); } };

// ---------------- mini DOM
const VOID = new Set(['input', 'br', 'img', 'meta', 'link', 'hr']);
const listenersDoc = {};
class Node {
  constructor(tag, attrs = {}) { this.tag = tag; this.attrs = attrs; this.children = []; this.parent = null; this.listeners = {}; this.text = null; this._style = {}; this.value = attrs.value ?? (tag === 'textarea' ? '' : ''); this.checked = 'checked' in attrs; }
  get style() { const s = this._style; s.setProperty = (k, v) => { s[k] = v; }; return s; }
  get id() { return this.attrs.id || ''; }
  get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = v; }
  get disabled() { return 'disabled' in this.attrs; } set disabled(v) { if (v) this.attrs.disabled = ''; else delete this.attrs.disabled; }
  get classList() {
    const self = this; const list = () => self.className.split(/\s+/).filter(Boolean);
    return { add: (...c) => { self.className = [...new Set([...list(), ...c])].join(' '); }, remove: (...c) => { self.className = list().filter((x) => !c.includes(x)).join(' '); }, contains: (c) => list().includes(c), toggle: (c, f) => { const on = f === undefined ? !list().includes(c) : f; if (on) self.classList.add(c); else self.classList.remove(c); return on; } };
  }
  get dataset() {
    const self = this; const key = (k) => 'data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
    return new Proxy({}, { get: (_, k) => self.attrs[key(k)], set: (_, k, v) => { self.attrs[key(k)] = String(v); return true; } });
  }
  set title(v) { this.attrs.title = v; } get title() { return this.attrs.title; }
  set type(v) { this.attrs.type = v; } set accept(v) {} set href(v) {} set download(v) {}
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k]; } removeAttribute(k) { delete this.attrs[k]; }
  appendChild(n) { n.parent = this; this.children.push(n); return n; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  set innerHTML(html) { this.children = []; for (const n of parse(String(html))) this.appendChild(n); }
  get innerHTML() { return this.children.map(serialize).join(''); }
  insertAdjacentHTML(where, html) { const ns = parse(html); ns.forEach((n) => (n.parent = this)); if (where === 'afterbegin') this.children.unshift(...ns); else this.children.push(...ns); }
  get lastElementChild() { return [...this.children].reverse().find((c) => c.tag !== '#text') || null; }
  set textContent(t) { const n = new Node('#text'); n.text = String(t); this.children = [n]; n.parent = this; }
  get textContent() { return this.text !== null ? this.text : this.children.map((c) => c.textContent).join(''); }
  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
  click() { if (!this.disabled) this.dispatch('click'); }
  focus() {} blur() {}
  dispatchEvent(e) { this.dispatch(e.type); return true; }
  dispatch(type) {
    const e = { type, target: this, stopped: false, stopPropagation() { this.stopped = true; }, preventDefault() {}, key: '' };
    let n = this;
    while (n && !e.stopped) { for (const fn of n.listeners[type] || []) fn(e); if (typeof n['on' + type] === 'function') n['on' + type](e); n = n.parent; }
    if (!e.stopped) for (const fn of listenersDoc[type] || []) fn(e);
  }
  matches(sel) { return sel.split(',').some((s) => matchCompound(this, s.trim())); }
  closest(sel) { let n = this; while (n && n.tag !== '#root') { if (n.tag !== '#text' && n.matches(sel)) return n; n = n.parent; } return null; }
  contains(x) { while (x) { if (x === this) return true; x = x.parent; } return false; }
  querySelectorAll(sel) { const r = []; const walk = (n) => { for (const c of n.children) { if (c.tag !== '#text' && c.matches(sel)) r.push(c); walk(c); } }; walk(this); return r; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  scrollIntoView() {} getBoundingClientRect() { return { left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }; }
  get offsetWidth() { return 100; } get offsetHeight() { return 100; }
}
function matchCompound(n, s) {
  if (/\s/.test(s)) return false; // descendant selectors unsupported: no match
  const re = /^([a-z0-9]+)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/gi;
  let m; let ok = true; let any = false;
  while ((m = re.exec(s))) {
    if (m[0] === '') break;
    any = true;
    if (m[1] && n.tag !== m[1].toLowerCase()) ok = false;
    if (m[2] && n.id !== m[2]) ok = false;
    if (m[3] && !n.classList.contains(m[3])) ok = false;
    if (m[4] && (n.attrs[m[4]] === undefined || (m[5] !== undefined && n.attrs[m[4]] !== m[5]))) ok = false;
  }
  return any && ok;
}
function parse(html) {
  const root = new Node('#frag'); let cur = root;
  const re = /<!--[\s\S]*?-->|<\/([a-z0-9]+)\s*>|<([a-z0-9]+)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi;
  let m;
  while ((m = re.exec(html))) {
    if (m[0].startsWith('<!--')) continue;
    if (m[1]) { let n = cur; while (n && n.tag !== m[1].toLowerCase()) n = n.parent; if (!n || n === root && m[1].toLowerCase() !== root.tag) throw new Error('Unbalanced </' + m[1] + '> in: ' + html.slice(0, 300)); cur = n.parent; continue; }
    if (m[2]) {
      const attrs = {}; const ar = /([^\s=]+)(?:="([^"]*)")?/g; let a;
      while ((a = ar.exec(m[3] || ''))) attrs[a[1]] = a[2] !== undefined ? a[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&') : '';
      const n = new Node(m[2].toLowerCase(), attrs); cur.appendChild(n);
      if (!VOID.has(n.tag) && !m[0].endsWith('/>')) cur = n;
      continue;
    }
    if (m[4] !== undefined) { const t = new Node('#text'); t.text = m[4]; cur.appendChild(t); }
  }
  if (cur !== root) throw new Error('Unclosed <' + cur.tag + '> in: ' + html.slice(0, 300));
  return root.children;
}
function serialize(n) {
  if (n.tag === '#text') return n.text;
  const a = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${v}"`).join('');
  return `<${n.tag}${a}>${VOID.has(n.tag) ? '' : n.children.map(serialize).join('') + `</${n.tag}>`}`;
}

const page = rd('game/index.html');
const body = page.slice(page.indexOf('<body>') + 6, page.indexOf('<script type="module"'));
const docRoot = new Node('#root');
docRoot.innerHTML = body;
globalThis.document = {
  title: 'Response Simulation',
  querySelector: (s) => docRoot.querySelector(s), querySelectorAll: (s) => docRoot.querySelectorAll(s),
  getElementById: (id) => docRoot.querySelector('#' + id), createElement: (t) => new Node(t),
  addEventListener: (ev, fn) => { (listenersDoc[ev] ||= []).push(fn); },
  body: { insertAdjacentHTML: (_, h) => { errors.push('fatal banner: ' + h); }, appendChild: () => {} },
};
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.window = { scrollTo() {}, addEventListener() {}, matchMedia: () => ({ matches: false }), innerWidth: 1400, innerHeight: 900, scrollX: 0, scrollY: 0, print() {} };
globalThis.location = { search: '?' + (QUERY === 'start' ? '' : QUERY) };
globalThis.URLSearchParams = class { constructor(s) { this.m = Object.fromEntries(s.replace(/^\?/, '').split('&').filter(Boolean).map((kv) => kv.split('='))); } get(k) { return this.m[k] ?? null; } };
globalThis.confirm = () => true;
const LS = {};
globalThis.localStorage = { getItem: (k) => (k in LS ? LS[k] : null), setItem: (k, v) => { LS[k] = String(v); }, removeItem: (k) => { delete LS[k]; } };
const AI = QUERY.includes('ai=1');
const REPLAY = QUERY.includes('replay=1');
let aiCalls = 0;
const saved = {};
if (AI) LS['srs.mode'] = JSON.stringify('ai');
if (REPLAY) LS['srs.mode'] = JSON.stringify('replay');
const replayCache = { version: 1, scenario: 'vireon', rounds: { budget_sea: { actions: {
  competitors: { action: 'copy', headline: 'Replayed rival copies the spearhead', quote: 'Replayed from a saved AI run.', why_it_benefits_them: 'It was saved.', effects: [{ meter: 'sea', delta: -3 }], reacts_to: ['player'], fact_ids: [], confidence: 0.8 } } } } };
const chatSent = [];
globalThis.fetch = async (url, opts) => {
  if (AI && url.startsWith('api/status')) return { ok: true, json: async () => ({ ai: true, model: 'mock', chat: true, chatModel: 'mock/advisor' }) };
  if (AI && url.startsWith('api/chat')) {
    const b = JSON.parse(opts.body);
    chatSent.push(b);
    return { ok: true, json: async () => ({ reply: `Play **${b.context.cardsOnTheTable?.[0]?.name || 'nothing'}**.\n\n- watch Brno hours` }) };
  }
  if (AI && url.startsWith('api/agent')) {
    aiCalls++;
    const ctx = JSON.parse(opts.body);
    if (aiCalls === 8) return { ok: false, status: 502, json: async () => ({ error: 'mock outage' }) }; // round 2: the rest of the round uses rules
    const lever = ctx.agent.levers.find((l) => l.effects.length) || ctx.agent.levers[0];
    return { ok: true, json: async () => ({ action: lever.id, headline: 'Mock AI agent acts', quote: 'Mock AI says hello.', why_it_benefits_them: 'Because it is mine.',
      effects: lever.effects.length ? [{ meter: lever.effects[0].meter, delta: 9999 * (lever.effects[0].min < 0 ? -1 : 1) }] : [], reacts_to: ['player', 'ghost'], fact_ids: ['not.a.fact'], confidence: 0.5 }) };
  }
  if (AI && url.startsWith('api/cache')) { const b = JSON.parse(opts.body); saved[b.key] = b.actions; return { ok: true, json: async () => ({ saved: Object.keys(saved).length }) }; }
  if (REPLAY && url === 'cache/index.json') return { ok: true, json: async () => ({ vireon: { rounds: 1 } }) };
  if (REPLAY && url === 'cache/vireon.json') return { ok: true, json: async () => replayCache };
  if (url.startsWith('api/') || url.startsWith('cache/')) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, json: async () => JSON.parse(rd('game/' + url)) };
};
globalThis.AbortController = class { constructor() { this.signal = {}; } abort() {} };

// ---------------- run
const $ = (s) => document.querySelector(s);
const strip = (h) => h.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const check = (label, node) => {
  const html = node ? node.innerHTML : '';
  const text = strip(html);
  for (const bad of ['undefined', 'NaN', '[object Object]', 'Infinity', '{company}', '{move}', '{actor}']) if (text.includes(bad)) errors.push(`${label} shows "${bad}": …${text.slice(Math.max(0, text.indexOf(bad) - 100), text.indexOf(bad) + 40)}…`);
};
const wait = async (cond, n = 6000) => { for (let i = 0; i < n && !cond(); i++) await new Promise((r) => realSetTimeout(r, 1)); return cond(); };

await import('../js/main.js');

const SEATS = () => document.querySelectorAll('.seat');
const { currentGame: currentGameNow } = await import('../js/ui/board.js');
if (QUERY === 'start') {
  await wait(() => !$('#screen-game').classList.contains('hidden') && $('[data-opt]'));
  check('opening screen', $('#screen-game'));
  if (!$('#brandName').textContent.includes('Vireon')) errors.push('the app should open on the Vireon simulation');
  if (!$('#commitBtn').disabled) errors.push('Play should be disabled until a card is picked');
  // The case brief opens on start, closes with its button, and reopens from the company name.
  if ($('#modal').classList.contains('hidden') || !$('#modalBox').innerHTML.includes('Case brief')) errors.push('the case brief should open on start');
  check('case brief', $('#modal'));
  $('#briefStart').click();
  if (!$('#modal').classList.contains('hidden')) errors.push('Start the simulation should close the brief');
  $('#briefBtn').click();
  if ($('#modal').classList.contains('hidden')) errors.push('the company name should reopen the brief');
  $('#modalBox').querySelector('.modal-close').click();
  if (!$('#optList').innerHTML.includes('oc-rows')) errors.push('cards should show labelled rows (cost, moves, pushback)');
  check('company strip', $('#kpis'));
  if ($('#kpis').querySelectorAll('.kpi').length !== 4 || !strip($('#kpis').innerHTML).includes('EUR 526.7M')) errors.push('the company strip should show four KPIs starting at EUR 526.7M revenue');
  const info = $('#table').querySelector('[data-info]');
  info.click();
  if ($('#pop').classList.contains('hidden')) errors.push('info popover did not open');
  check('popover', $('#pop'));
  listenersDoc.keydown.forEach((fn) => fn({ key: 'Escape', preventDefault() {} }));
  if (!$('#pop').classList.contains('hidden')) errors.push('Esc did not close the popover');
  if ($('#glossaryBtn')) errors.push('the glossary should be removed');
  $('#settingsBtn').click();
  check('settings', $('#modal'));
  if (!$('#modalBox').innerHTML.includes('disabled')) errors.push('Live AI option should be disabled without a server');
  if ($('[data-preset]') || $('#screen-wizard') || $('#wizBtn')) errors.push('there should be no company selector or setup wizard');
  if (currentGameNow().scn.id !== 'vireon') errors.push('the only company should be Vireon');
  check('meters', $('#meters'));
  check('seats', $('#table'));
  check('options', $('#optList'));
  if (SEATS().length !== 6) errors.push(`expected 6 seats, got ${SEATS().length}`);
  if ($('#seatsOut').querySelectorAll('.seat').length !== 3 || $('#seatsIn').querySelectorAll('.seat').length !== 3) errors.push('three seats outside and three inside');
  const cards = $('#optList').querySelectorAll('[data-opt]');
  if (cards.length < 2 || cards.length > 4) errors.push(`expected 2-4 option cards, got ${cards.length}`);
  $('#optList').querySelector('[data-info]').click();
  check('option popover', $('#pop'));
  if (!$('#pop').innerHTML.includes('Expected direction') || !$('#pop').innerHTML.includes('not shown')) errors.push('option info must show expected direction and say the outcome is not revealed');
  $('#table').querySelector('[data-info]').click();
  check('agent popover', $('#pop'));
  // Play: pick a card, press Play in the toolbar, the round runs.
  const currentGame = currentGameNow;
  $('#optList').querySelector('[data-opt]').click();
  if ($('#commitBtn').disabled) errors.push('Play should be enabled once a card is picked');
  $('#commitBtn').click();
  await wait(() => currentGame().path.length === 1 && !currentGame().busy);
  if (currentGame().path.length !== 1) errors.push('Play did not run the round');
  if (!$('#commitBtn').disabled) errors.push('Play should be disabled again until the next card is picked');
  // Step: runs paused, one agent per press.
  $('#optList').querySelector('[data-opt]').click();
  $('#stepBtn').click();
  await wait(() => currentGame().busy && currentGame().paused && $('#seatsOut').innerHTML.includes('b-headline'));
  if (!currentGame().paused) errors.push('Step should start the round paused');
  $('#pauseBtn').click();
  await wait(() => currentGame().path.length === 2 && !currentGame().busy);
  if (currentGame().path.length !== 2) errors.push('un-pausing should finish the round');
  // Undo: takes back the last move, restores the earlier state and timeline, and the round can be played again.
  const before = JSON.stringify(currentGame().undo[1].s.meters);
  if ($('#undoBtn').disabled) errors.push('Undo should be enabled after a move');
  $('#undoBtn').click();
  if (currentGame().path.length !== 1 || currentGame().s.round !== 2) errors.push('Undo should go back to round 2 with one move played');
  if (JSON.stringify(currentGame().s.meters) !== before) errors.push('Undo should restore the meters from before the move');
  if (strip($('#kpis').innerHTML) === '') errors.push('the company strip should still render after Undo');
  if ($('#timeline').children.filter((c) => c.tag === 'li').length !== 1) errors.push('Undo should remove the move from the timeline');
  check('after undo', $('#table'));
  $('#undoBtn').click();
  if (currentGame().path.length !== 0 || currentGame().s.round !== 1) errors.push('a second Undo should go back to the start');
  if (!$('#undoBtn').disabled) errors.push('Undo should be disabled with nothing to undo');
  $('#optList').querySelector('[data-opt]').click();
  $('#commitBtn').click();
  await wait(() => currentGame().path.length === 1 && !currentGame().busy);
  if (currentGame().path.length !== 1) errors.push('Play should work again after Undo');
  // AI chat without the server: explains how to turn it on; the context it would send describes the board.
  check('chat', $('#chat'));
  const { ask, chatState } = await import('../js/ui/chat.js');
  await ask('Which card should we play next?');
  if (!chatState().messages.some((m) => m.note && m.content.includes('OPENROUTER_API_KEY'))) errors.push('without the server the chat should explain how to set OPENROUTER_API_KEY');
  check('chat panel', $('#chatPanel'));
  const { chatContext } = await import('../js/ui/board.js');
  const cc = chatContext();
  if (!cc.cardsOnTheTable.length || !cc.pathSoFar.length || !cc.pathSoFar[0].reactions.length || cc.companyNumbers.length !== 4 || !cc.tripwires.length) errors.push('chat context should carry cards, the path with reactions, company numbers and tripwires');
  out('start flow: ' + strip($('#optList').innerHTML).slice(0, 300));
} else if (REPLAY) {
  await wait(() => $('[data-opt]'));
  const { commit, currentGame } = await import('../js/ui/board.js');
  currentGame().selection = 'budget_sea';
  await commit();
  const bubble = $('.seat[data-agent="competitors"]').innerHTML;
  if (!bubble.includes('Replayed rival copies the spearhead')) errors.push('replay mode did not use the saved action');
  if (!strip($('.seat[data-agent="sales"]').innerHTML).includes('Sales')) errors.push('agents without a saved action fall back to rules');
  if (!$('#modeBadge').innerHTML.includes('Saved AI run')) errors.push('mode badge should say Saved AI run');
  out('replay: saved action shown, other agents on rules');
} else {
  const ok = await wait(() => document.title.startsWith('AUTOPLAY DONE'));
  if (!ok) errors.push('autoplay did not finish');
  await wait(() => $('#screen-summary').innerHTML.includes('score-num'));
  if ($('#screen-summary').classList.contains('hidden')) errors.push('summary not shown');
  for (const [l, s] of [['summary', '#screen-summary'], ['timeline', '#timeline'], ['meters', '#meters'], ['alerts', '#alerts'], ['event', '#event'], ['signals', '#signals'], ['seats', '#table'], ['domino', '#domino'], ['situation', '#situation'], ['options', '#optList'], ['drawer', '#factList']]) check(l, $(s));
  const sum = strip($('#screen-summary').innerHTML);
  out(`${QUERY}: timeline ${$('#timeline').children.filter((c) => c.tag === 'li').length} rounds · ${sum.slice(0, 1100)}`);
  if (SEATS().length !== 6) errors.push('six seats expected');
  for (const must of ['chain reaction that hurt you most', 'Who gained most at your expense', "Things you didn't see coming", 'Signals to watch', 'Decision points']) if (!sum.includes(must)) errors.push(`summary misses "${must}"`);
  if (!$('#domino').innerHTML.includes('class="chain"')) errors.push('domino chain strip not rendered');
  if ($('#seatsOut').innerHTML.includes('Waiting for your decision')) errors.push('seats still waiting after a full game');
  if (QUERY.includes('vireon') && QUERY.includes('proposed')) {
    const seats = strip($('#table').innerHTML);
    if (!/reacting to/.test(seats)) errors.push('reaction arrows/labels missing on the table');
    if (!$('#arrows').innerHTML.includes('marker-end')) errors.push('no arrow was drawn between agents');
  }
  if (AI) {
    out(`AI calls: ${aiCalls}, saved rounds: ${Object.keys(saved).join(' | ')}`);
    if (aiCalls !== 14) errors.push(`expected 14 AI calls (18 minus the 4 agents after the outage), got ${aiCalls}`);
    if (Object.keys(saved).length !== 3) errors.push('each round of a live run should be saved to the cache');
    if (!$('#modeBadge').innerHTML.includes('Live AI')) errors.push('mode badge should say Live AI');
    // AI chat with the (mocked) server: the question goes out with the game state, the reply is shown formatted.
    const { ask, chatState } = await import('../js/ui/chat.js');
    await ask('What just happened, and why?');
    const sentChat = chatSent[0];
    if (!sentChat || sentChat.messages[sentChat.messages.length - 1].content !== 'What just happened, and why?') errors.push('the chat question should be sent to api/chat');
    if (!sentChat || sentChat.context.pathSoFar.length !== 3 || sentChat.context.company !== 'Vireon') errors.push('the chat should send the game state (three quarters played)');
    const last = chatState().messages[chatState().messages.length - 1];
    if (!last || last.role !== 'assistant' || last.note || last.error) errors.push('the chat should show the advisor reply');
    if (!$('#chatLog').innerHTML.includes('<b>') || !$('#chatLog').innerHTML.includes('<li>')) errors.push('the advisor reply should be formatted (bold, bullets)');
    out(`chat: sent ${chatSent.length} question(s), reply "${strip($('#chatLog').innerHTML).slice(-60)}"`);
    if (!strip($('#seatsOut').innerHTML).includes('Mock AI') && !strip($('#seatsIn').innerHTML).includes('Mock AI') && !strip($('#timeline').innerHTML)) errors.push('AI actions not rendered');
  }
  // ⓘ on the summary opens a popover with content
  const ib = $('#screen-summary').querySelector('[data-info]');
  ib.click();
  check('summary popover', $('#pop'));
  if ($('#pop').classList.contains('hidden')) errors.push('summary popover did not open');
}

if (errors.length) { out('\nERRORS:\n' + errors.join('\n')); throw new Error(errors.length + ' UI errors'); }
out('UI smoke test passed: ' + QUERY);
