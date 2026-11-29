// ui/board.js: the game screen. Rendering and animation only; all numbers come from js/core.
// Round: decision cards → six agents react one at a time (arrows show who they react to) → world update → what changed + new decision.
import {
  createGame, currentDecision, beginRound, actFor, finishRound, validateChoice, band, meterOf, signalOf, agentOf, roundLabel, isOver, optionById,
} from '../core/engine.js';
import { agentContext, categoryOf } from '../core/agents.js';
import { thresholdText, valueText } from '../core/summary.js';
import { kpiValues, kpiLines } from '../core/kpis.js';
import { $, $$, esc, sleep, withUnit, signed, num, toast } from './dom.js';
import { icon, AGENT_ICON, CATEGORY_ICON } from './icons.js';
import { infoBtn } from './info.js';
import { chainHtml, outcomeNodes } from './domino.js';

const STEP_MS = 650;
let G = null;     // current game
let CTX = null;   // app context: { mode, aiAvailable, cache, onFinish(state, path), onSave(key, actions) }

export function startGame(scn, ctx) {
  CTX = ctx;
  G = { scn, s: createGame(scn), selection: null, busy: false, paused: false, step: false, path: [], shown: {}, quick: ctx.quickPath || null, links: [], moods: {}, cache: ctx.cache || null, lastRecord: null, undo: [], records: [] };
  G.shown = { ...G.s.meters };
  G.moods = { ...G.s.startAgentScores };
  $('#timeline').innerHTML = '';
  emptyRoundView();
  $('#tableInfo').innerHTML = infoBtn({
    title: 'The six agents',
    what: 'After every decision six agents act in a fixed order, each in its own interest. They see the world as it is now plus what the agents before them just did, so effects compound. None of them helps you out of loyalty.',
    lines: ['Outside: competitors, legislation, customers. Inside: employees, sales teams, operations.', 'Mood = how well the round went for that agent, from the meters it cares about.', 'A thin arrow shows who an agent is reacting to.'],
  }, 'How the six agents work');
  renderMeters(true);
  renderSeats();
  renderTurns();
  renderDecision();
}
export function currentGame() { return G; }

// ------------------------------------------------------------------ AI advisor context
// A compact, plain-language snapshot of the game for the AI chat: the frame, the path so far with every agent's
// reaction, where the numbers stand, the tripwires and the cards on the table now. Names match what the screen shows.
export function chatContext() {
  if (!G) return {};
  const { scn, s } = G;
  const mName = (id) => meterOf(scn, id)?.name || signalOf(scn, id)?.name || id;
  const over = isOver(scn, s);
  const kpis = kpiValues(scn, s.meters).map((kv) => ({ name: kv.def.name, value: kpiText(kv), changeSinceStart: kv.delta, unit: kv.def.unit || '' }));
  const meters = scn.meters.map((m) => ({ name: m.name, value: withUnit(s.meters[m.id], m), start: withUnit(m.start, m), status: band(m, s.meters[m.id]) }));
  const path = G.records.map((r) => ({
    quarter: roundLabel(scn, r.round),
    cardPlayed: r.option.name,
    reactions: r.actions.map((a) => ({
      agent: agentLabel(agentOf(scn, a.agent)), role: ROLE[a.agent] || a.agent, did: a.headline, said: a.quote, why: a.why,
      reactingTo: a.reactsTo.map((t) => (t === 'player' ? 'the team' : agentLabel(agentOf(scn, t)))),
      moved: a.effects.map((e) => `${mName(e.meter)} ${e.delta > 0 ? '+' : ''}${Math.round(e.delta * 100) / 100}`),
    })),
    knockOns: r.worldRules.map((w) => `${w.label}: ${w.text}`),
    news: [...r.startEvents, ...r.events].map((e) => `${e.name}: ${e.summary || ''}`.trim()),
  }));
  const tripwires = scn.assumptions.map((a) => {
    const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
    const v = a.meter ? s.meters[a.meter] : s.signals[a.signal];
    const fired = a.direction === 'above' ? v > a.threshold : v < a.threshold;
    return { assumption: a.statement, revisitWhen: `${def?.name} ${thresholdText(scn, a)}`, now: valueText(def, v), tripped: fired, owner: a.owner || 'no owner' };
  });
  const dec = over ? null : currentDecision(scn, s);
  const cards = dec ? dec.options.map((o) => ({
    name: o.name, whatItDoes: o.summary, cost: o.cost, details: o.description,
    moves: optionDirections(o).map((d) => `${d.name} ${d.arrow}`), likelyPushback: (o.pushback || []).map((id) => ROLE[id] || id), new: !!o.isNew,
  })) : [];
  return {
    company: scn.company.name, situation: (scn.company.brief?.story || []).join(' '), question: scn.decision.question,
    quarter: over ? 'game over' : roundLabel(scn, s.round), quartersTotal: scn.decision.rounds,
    companyNumbers: kpis, operatingMeters: meters,
    agentMoods: scn.agents.map((a) => ({ agent: agentLabel(a), role: ROLE[a.id], objective: a.objective, mood: G.moods[a.id] })),
    pathSoFar: path, tripwires,
    cardsOnTheTable: cards, selectedCard: G.selection ? optionById(scn, G.selection)?.name || null : null,
    canUndo: G.undo.length > 0,
  };
}

// The right-hand side before any round has been played.
function emptyRoundView() {
  $('#alerts').innerHTML = '';
  $('#domino').className = 'domino muted';
  $('#domino').textContent = 'The domino chain of the round appears here.';
  $('#situation').className = 'situation muted';
  $('#situation').textContent = 'After the agents act, a short summary of what changed appears here.';
  $('#sitSub').textContent = '';
  $('#reactSub').textContent = 'Pick a card and press Play to see how the six agents respond.';
  resetEvent();
  $('#nextBtn').classList.add('hidden');
}

// ------------------------------------------------------------------ undo: take back the last move
// The engine never mutates a state (each round works on a clone), so the state before a move can be restored exactly.
export function undoPressed() {
  if (!G || G.busy || !G.undo.length) return;
  const snap0 = G.undo.pop();
  const undone = G.records.pop();
  G.s = snap0.s;
  G.path = snap0.path;
  G.lastRecord = snap0.lastRecord;
  G.selection = null;
  G.paused = false;
  G.step = false;
  // Meters and moods as they stood before the move.
  G.shown = { ...G.s.meters };
  snap(G.s.meters);
  const rec = G.lastRecord;
  for (const a of G.scn.agents) {
    if (rec) setMood(a.id, rec.agentScores[a.id].after, rec.agentScores[a.id].before);
    else setMood(a.id, G.s.startAgentScores[a.id], null);
  }
  // The board shows the previous round again (or the empty table before the first move).
  resetBubbles();
  if (rec) {
    for (const a of rec.actions) showAction(a);
    $('#alerts').innerHTML = '';
    for (const al of [...rec.alerts, ...rec.eventAlerts]) $('#alerts').appendChild(alertNode(al));
    renderDomino(rec);
    renderSituation(rec);
    renderEvent(rec);
    $('#reactSub').textContent = `${roundLabel(G.scn, rec.round)}: done`;
    $('#nextBtn').classList.add('hidden');
  } else emptyRoundView();
  $('#timeline').innerHTML = '';
  for (const r of G.records) addTimeline(r);
  renderTurns();
  renderDecision();
  toast(`Took back “${undone ? undone.option.name : 'the last move'}”. ${roundLabel(G.scn, G.s.round)} is open again: pick a card and press Play.`);
}

// ------------------------------------------------------------------ play controls (editor-style Play / Pause / Step)
// Play runs the round with the selected card. Pause freezes the round between agents; Step lets exactly one more agent act.
// Pressing Pause before Play arms it: the round starts paused, like entering play mode paused.
export function playPressed() {
  if (!G || G.busy) return;
  if (isOver(G.scn, G.s)) { next(); return; }
  commit();
}
export function pausePressed() {
  if (!G) return;
  G.paused = !G.paused;
  if (!G.paused) G.step = false;
  renderPlaybar();
}
export function stepPressed() {
  if (!G) return;
  if (G.busy) { G.paused = true; G.step = true; renderPlaybar(); return; }
  if (!G.selection || validateChoice(G.scn, G.s, G.selection)) return;
  G.paused = true;
  G.step = true;
  commit();
}
// Waits here while paused; a Step lets one agent through.
async function gate() {
  if (!G.paused) return;
  renderPlaybar();
  while (G.paused && !G.step) await sleep(60);
  G.step = false;
  renderPlaybar();
}
export function renderPlaybar() {
  if (!G) return;
  const { scn, s } = G;
  const over = isOver(scn, s);
  const ready = !!G.selection && !validateChoice(scn, s, G.selection);
  const play = $('#commitBtn');
  play.disabled = G.busy || !(ready || over);
  play.classList.toggle('on', G.busy);
  play.setAttribute('aria-pressed', String(G.busy));
  play.title = over ? 'Play: open the board summary' : 'Play: run the round with the selected card';
  const pause = $('#pauseBtn');
  pause.classList.toggle('on', G.paused);
  pause.setAttribute('aria-pressed', String(G.paused));
  pause.disabled = over && !G.busy;
  $('#stepBtn').disabled = over || !(G.busy || ready);
  const undo = $('#undoBtn');
  if (undo) {
    const last = G.records[G.records.length - 1];
    undo.disabled = G.busy || !G.undo.length;
    undo.title = last ? `Undo “${last.option.name}” and go back to ${roundLabel(scn, last.round)}` : 'Nothing to undo yet';
  }
  $('.topbar').classList.toggle('playing', G.busy);
  const label = roundLabel(scn, s.round);
  const st = G.busy ? (G.paused ? 'Paused · press Step or Pause' : `Running ${roundLabel(scn, G.runningRound || s.round)}…`)
    : over ? 'Done · press Play for the board summary'
      : ready ? `${label} · ready: press Play` : `${label} · pick a card`;
  $('#playStatus').textContent = st;
  $('#playHint').innerHTML = G.busy ? '' : over ? '' : ready ? `Press ${icon('play', 'tiny')} <b>Play</b> at the top to run the round` : '';
}

// ------------------------------------------------------------------ helpers
const meterShort = (scn, id) => (meterOf(scn, id) || signalOf(scn, id) || { name: id }).name;
const agentLabel = (a) => a.short || a.name;
function deltaChip(scn, meterId, delta, label = '', via = false) {
  const def = meterOf(scn, meterId);
  const good = def.higherIsBetter ? delta > 0 : delta < 0;
  const cls = Math.abs(delta) < 1e-9 ? '' : good ? 'good' : 'bad';
  return `<span class="chip ${cls}${via ? ' via' : ''}" title="${esc(label)}">${esc(`${def.name} ${signed(delta, def.decimals ?? 0)}`)}</span>`;
}
function applyChip(scn, ap) {
  if (ap.kind === 'signal') { const def = signalOf(scn, ap.id); return `<span class="chip sig" title="${esc(ap.label)}">${esc(`${def.name} → ${withUnit(ap.after, def)}`)}</span>`; }
  return deltaChip(scn, ap.id, ap.delta, ap.label);
}
const SOURCE_TEXT = { rules: 'Scenario rule table', template: 'Generic rule-based template', ai: 'Live AI (validated, effects clamped to the lever limits)', cache: 'Saved AI run (replayed offline)', 'rules-fallback': 'Rule-based fallback (the AI reply was unusable)' };

// ------------------------------------------------------------------ top: rounds + meters
function renderTurns() {
  const { scn, s } = G;
  $('#turns').innerHTML = scn.decision.roundLabels.map((l, i) => `<span class="turnpill ${i + 1 === s.round ? 'active' : i + 1 < s.round ? 'done' : ''}">${esc(l)}</span>`).join('');
  const t = Math.min(s.round, scn.decision.rounds);
  $('#turnSub').textContent = isOver(scn, s) ? 'Game over' : (scn.decision.roundNotes?.[t - 1] || roundLabel(scn, t));
}

// ------------------------------------------------------------------ company strip (revenue, profit, people, orders on time)
function kpiText(kv) {
  const k = kv.def;
  if (k.kind === 'ordersOnTime') return `${kv.value} of ${k.total}`;
  const n = num(Math.abs(kv.value), k.decimals ?? 0);
  const sign = kv.value < 0 ? '−' : k.signed && kv.value > 0 ? '+' : '';
  if (k.unit === 'EUR M') return `${sign}EUR ${n}M`;
  return `${sign}${n}${k.unit ? ` ${k.unit}` : ''}`;
}
function kpiDelta(kv) {
  const k = kv.def;
  if (k.signed && !k.base) return '<span class="kp-d flat">vs plan</span>'; // the value already is the change
  if (!kv.delta) return '<span class="kp-d flat">no change</span>';
  const good = (kv.delta > 0) === (k.higherIsBetter !== false);
  const n = num(Math.abs(kv.delta), k.decimals ?? 0);
  const v = k.unit === 'EUR M' ? `EUR ${n}M` : k.kind === 'ordersOnTime' ? `${n} order${Math.abs(kv.delta) === 1 ? '' : 's'}` : n;
  return `<span class="kp-d ${good ? 'good' : 'bad'}">${kv.delta > 0 ? '▲' : '▼'} ${v}</span>`;
}
function renderKpis() {
  const wrap = $('#kpis');
  if (!wrap) return;
  const list = kpiValues(G.scn, G.shown);
  if (!list.length) { wrap.innerHTML = ''; return; }
  wrap.style.setProperty('--n', list.length);
  wrap.innerHTML = list.map((kv) => `<div class="kpi" data-kpi="${esc(kv.def.id)}">
      <span class="kp-ic">${icon(kv.def.icon || 'gauge')}</span>
      <span class="kp-t"><span class="kp-name">${esc(kv.def.name)} ${infoBtn({ title: kv.def.name, what: kv.def.explanation, lines: [...kpiLines(G.scn, kv), 'An estimate from the operating meters below the table, not a forecast.'], facts: kv.def.facts }, `About ${kv.def.name}`)}</span>
        <span class="kp-v">${esc(kpiText(kv))}</span>${kpiDelta(kv)}</span>
    </div>`).join('');
}

function meterInfo(m) {
  const asm = G.scn.assumptions.filter((a) => a.meter === m.id);
  const lines = [];
  if (m.red !== undefined) lines.push(`Red: ${m.higherIsBetter ? 'below' : 'above'} ${withUnit(m.red, m)}`);
  if (m.amber !== undefined) lines.push(`Amber: ${m.higherIsBetter ? 'below' : 'above'} ${withUnit(m.amber, m)}`);
  lines.push(`Healthy: ${withUnit(m.good, m)} · start ${withUnit(m.start, m)}`);
  for (const a of asm) lines.push(`Tripwire: ${a.statement} (owner: ${a.owner || 'none'})`);
  const carers = G.scn.agents.filter((a) => a.cares.some((c) => c.meter === m.id)).map((a) => `${agentLabel(a)} (${a.cares.find((c) => c.meter === m.id).wants === 'down' ? 'wants it down' : 'wants it up'})`);
  if (carers.length) lines.push(`Agents who care: ${carers.join('; ')}`);
  return infoBtn({ title: m.name, what: m.explanation, why: m.why, lines, formula: m.formula, facts: m.facts }, `About ${m.name}`);
}
function renderMeters(build = false) {
  const { scn } = G;
  const wrap = $('#meters');
  wrap.style.setProperty('--n', scn.meters.length);
  if (build) {
    wrap.innerHTML = scn.meters.map((m) => `
      <div class="meter" data-id="${esc(m.id)}">
        <div class="m-head">${icon(m.icon, 'm-ic')}<span class="m-name" title="${esc(m.name)}">${esc(m.short || m.name)}</span>${meterInfo(m)}</div>
        <div class="m-val"><span data-val></span></div>
        <div class="bar"><div class="fill" data-fill></div>${m.amber !== undefined ? '<div class="tick amber" data-amber></div>' : ''}${m.red !== undefined ? '<div class="tick red" data-red></div>' : ''}</div>
      </div>`).join('');
  }
  for (const m of scn.meters) updateMeter(m.id, G.shown[m.id], false);
  renderKpis();
}
const pos = (m, v) => Math.max(0, Math.min(100, ((v - m.min) / (m.max - m.min)) * 100));
function updateMeter(id, v, pulse = true) {
  const m = meterOf(G.scn, id);
  const d = document.querySelector(`.meter[data-id="${id}"]`);
  if (!d) return;
  const a = d.querySelector('[data-amber]');
  const r = d.querySelector('[data-red]');
  if (a) a.style.left = pos(m, m.amber) + '%';
  if (r) r.style.left = pos(m, m.red) + '%';
  d.querySelector('[data-fill]').style.width = pos(m, v) + '%';
  const b = band(m, v);
  const prev = d.dataset.band;
  d.className = `meter ${b}`;
  d.dataset.band = b;
  d.setAttribute('aria-label', `${m.name}: ${withUnit(v, m)} (${b})`);
  tween(d.querySelector('[data-val]'), m, v);
  if (pulse && prev && prev !== b) { void d.offsetWidth; d.classList.add('pulse'); }
}
function tween(node, m, to) {
  const from = node.dataset.num === undefined || node.dataset.num === '' ? null : Number(node.dataset.num);
  node.dataset.num = String(to);
  if (from === null || from === to) { node.textContent = withUnit(to, m); return; }
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 700);
    const e = 1 - Math.pow(1 - k, 3);
    node.textContent = withUnit(from + (to - from) * e, m);
    if (k < 1 && node.dataset.num === String(to)) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function snap(meters) { for (const k of Object.keys(meters)) { G.shown[k] = meters[k]; updateMeter(k, meters[k]); } renderKpis(); }
function nudge(effects) {
  for (const e of effects) {
    const m = meterOf(G.scn, e.meter);
    G.shown[e.meter] = Math.max(m.min, Math.min(m.max, G.shown[e.meter] + e.delta));
    updateMeter(e.meter, G.shown[e.meter]);
  }
}

// ------------------------------------------------------------------ the six seats
function agentProfileInfo(a) {
  const cares = a.cares.map((c) => `${meterShort(G.scn, c.meter)} ${c.weight} (${c.wants === 'down' ? 'wants it down' : 'wants it up'})`);
  const levers = a.levers.filter((l) => l.kind !== 'hold').map((l) => `${l.name}${l.effects.length ? ` → ${l.effects.map((e) => `${meterShort(G.scn, e.meter)} ${e.min || e.max ? `${signed(e.min, 1)}…${signed(e.max, 1)}` : '±0'}`).join(', ')}` : ''}`);
  return infoBtn({
    title: a.name, what: a.objective,
    lines: [`Cares about: ${cares.join('; ') || 'nothing yet'}`, `Can do: ${levers.join(' · ') || 'nothing but watch'}`, ...a.private.notes, 'Always acts in its own interest, even when that hurts you.', 'Facts only this agent sees are listed below.'],
    facts: a.private.facts,
  }, `About ${a.name}`);
}
function seatHtml(a) {
  const cat = categoryOf(a.id);
  return `<div class="seat ${esc(a.side)}" data-agent="${esc(a.id)}">
    <div class="seat-head"><span class="avatar ${esc(a.side)}">${icon(AGENT_ICON[a.id])}</span><span class="seat-who"><span class="seat-name">${esc(agentLabel(a))}</span><span class="seat-cat">${esc(cat.label)}</span></span>${agentProfileInfo(a)}</div>
    <div class="mood" data-mood><span class="mood-bar"><span class="mood-fill" data-mood-fill></span></span><span class="mood-val" data-mood-val></span><span class="mood-delta" data-mood-delta></span>
      ${infoBtn({ title: `${agentLabel(a)}: mood`, what: 'How well the game is going for this agent, 0–100. It is computed from the meters it cares about, so a rival is happy when your win rate is low.', lines: a.cares.map((c) => `${meterShort(G.scn, c.meter)}: weight ${c.weight}, ${c.wants === 'down' ? 'happier when it falls' : 'happier when it rises'}`) }, `How ${agentLabel(a)}'s mood is computed`)}</div>
    <div class="bubble waiting" data-bubble><span class="muted">Waiting for your decision…</span></div>
  </div>`;
}
function renderSeats() {
  const { scn } = G;
  $('#seatsOut').innerHTML = scn.agents.filter((a) => a.side === 'outside').map(seatHtml).join('');
  $('#seatsIn').innerHTML = scn.agents.filter((a) => a.side === 'inside').map(seatHtml).join('');
  for (const a of scn.agents) setMood(a.id, G.moods[a.id], null);
}
const seatEl = (id) => document.querySelector(`.seat[data-agent="${id}"]`);
function setMood(id, value, ref) {
  const seat = seatEl(id);
  if (!seat) return;
  G.moods[id] = value;
  const tone = value >= 60 ? 'good' : value >= 40 ? 'mid' : 'low';
  seat.querySelector('[data-mood]').className = `mood ${tone}`;
  seat.querySelector('[data-mood-fill]').style.width = `${Math.max(0, Math.min(100, value))}%`;
  seat.querySelector('[data-mood-val]').textContent = String(value);
  const d = ref === null || ref === undefined ? 0 : value - ref;
  seat.querySelector('[data-mood-delta]').textContent = d === 0 ? '' : d > 0 ? `▲${d}` : `▼${Math.abs(d)}`;
  seat.querySelector('[data-mood-delta]').className = `mood-delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}`;
}
function resetBubbles() {
  for (const a of G.scn.agents) {
    const b = seatEl(a.id).querySelector('[data-bubble]');
    b.className = 'bubble waiting';
    b.innerHTML = '<span class="muted">Waiting…</span>';
    seatEl(a.id).classList.remove('acting', 'done', 'hurt');
  }
  G.links = [];
  drawArrows();
}
function thinking(id) {
  const seat = seatEl(id);
  seat.classList.add('acting');
  const b = seat.querySelector('[data-bubble]');
  b.className = 'bubble thinking';
  b.innerHTML = `${icon('gear', 'spin')} <span class="muted">Deciding what is best for itself…</span>`;
}
function reactionInfo(a, ag) {
  const lever = ag.levers.find((l) => l.id === a.lever);
  const lim = (lever?.effects || []).map((e) => `${meterShort(G.scn, e.meter)} ${signed(e.min, 1)}…${signed(e.max, 1)}`).join(', ');
  const lines = [
    `Objective: ${ag.objective}`,
    `Action: ${a.leverName}${lever?.summary ? ` (${lever.summary})` : ''}`,
    a.reactsTo.length ? `Reacting to: ${a.reactsTo.map((x) => (x === 'player' ? 'your decision' : agentLabel(agentOf(G.scn, x)))).join(', ')}` : 'Acting on its own initiative.',
    lim ? `This lever can move: ${lim}` : 'This lever has no direct effect on the meters.',
    `Source: ${SOURCE_TEXT[a.source] || a.source}${a.template ? ` (${a.template})` : ''}`,
    a.clamped.length ? `Clamped to the lever limits: ${a.clamped.join('; ')}` : '',
    a.fallback ? `Fallback reason: ${a.fallback}` : '',
  ].filter(Boolean);
  return infoBtn({ title: `Why ${agentLabel(ag)} did this`, what: a.why, lines, facts: a.facts }, `Why ${agentLabel(ag)} did this`);
}
function showAction(a) {
  const { scn } = G;
  const ag = agentOf(scn, a.agent);
  const seat = seatEl(a.agent);
  seat.classList.remove('acting');
  seat.classList.add('done');
  if (a.impact < 0) seat.classList.add('hurt');
  const b = seat.querySelector('[data-bubble]');
  b.className = `bubble spoke ${a.quiet && !a.effects.length ? 'quiet' : ''}`;
  const reacts = a.reactsTo.filter((x) => x !== 'player').map((x) => agentLabel(agentOf(scn, x)));
  const react = a.reactsTo.length ? `<div class="b-react">${icon('arrowRight', 'tiny')} reacting to ${a.reactsTo.includes('player') ? 'you' : ''}${a.reactsTo.includes('player') && reacts.length ? ' and ' : ''}${esc(reacts.join(', '))}</div>` : '';
  b.innerHTML = `<div class="b-head"><span class="b-headline">${esc(a.headline)}</span>${reactionInfo(a, ag)}</div>
    <div class="b-quote">“${esc(a.quote)}”</div>
    <div class="chips">${a.effects.map((e) => deltaChip(scn, e.meter, e.delta)).join('') || '<span class="chip quiet">No meter change</span>'}${(a.signalChanges || []).map((x) => applyChip(scn, { kind: 'signal', id: x.signal, after: x.after, label: '' })).join('')}</div>${react}`;
  for (const t of a.reactsTo) if (t !== 'player') G.links.push({ from: t, to: a.agent });
  drawArrows();
}

// Thin arrows from the agent being reacted to, to the agent that reacts (computed from the seat positions).
function drawArrows() {
  const svg = $('#arrows');
  const table = $('#table');
  if (!svg || !table) return;
  const base = table.getBoundingClientRect();
  const W = base.width || 1;
  const H = base.height || 1;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const rel = (el) => { const r = el.getBoundingClientRect(); return { l: r.left - base.left, t: r.top - base.top, r: r.right - base.left, b: r.bottom - base.top, cx: (r.left + r.right) / 2 - base.left, cy: (r.top + r.bottom) / 2 - base.top }; };
  const paths = G.links.map((k) => {
    const A = rel(seatEl(k.from));
    const B = rel(seatEl(k.to));
    let x1; let y1; let x2; let y2;
    if (Math.abs(A.cy - B.cy) > 20) { // different rows: bottom edge to top edge
      const down = B.cy > A.cy;
      x1 = A.cx; y1 = down ? A.b : A.t; x2 = B.cx; y2 = down ? B.t : B.b;
    } else { // same row: side edges
      const right = B.cx > A.cx;
      x1 = right ? A.r : A.l; y1 = A.cy; x2 = right ? B.l : B.r; y2 = B.cy;
    }
    const my = (y1 + y2) / 2;
    return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} C${x1.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}" marker-end="url(#arr)"/>`;
  });
  svg.innerHTML = `<defs><marker id="arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z"/></marker></defs>${paths.join('')}`;
}

// ------------------------------------------------------------------ decision cards
function dirText(scn, e) {
  const def = meterOf(scn, e.meter);
  if (e.set !== undefined) return `${def.name} reset`;
  return `${def.name} ${e.delta > 0 ? '↑' : '↓'}`;
}
function optionInfo(o) {
  const { scn } = G;
  const direct = [...new Set([...(o.effects || []), ...(o.ongoing || [])].filter((e) => e.meter).map((e) => dirText(scn, e)))];
  const lines = [];
  if (o.cost) lines.push(`Cost: ${o.cost}`);
  if (direct.length) lines.push(`Expected direction: ${direct.join(', ')} (how much depends on the state and on the agents)`);
  else lines.push('No direct effect on the meters: it changes how others respond.');
  if ((o.ongoing || []).length) lines.push('It keeps costing or paying in every later round.');
  const push = (o.pushback || []).map((id) => { const a = agentOf(scn, id); const why = (o.pushbackWhy || {})[id]; return `${agentLabel(a)}${why ? `: ${why}` : ''}`; });
  if (push.length) lines.push(`Likely to push back: ${push.join(' · ')}`);
  else lines.push('No agent is expected to push back hard, but all six will still act in their own interest.');
  lines.push('The exact outcome is not shown: it depends on how the six agents react.');
  return infoBtn({ title: o.name, what: o.description || o.summary, lines, facts: o.facts }, `About ${o.name}`);
}
// Which way a card pushes each meter it touches directly (direction only, never the amount: that depends on the agents).
// A card that sets a meter counts as up or down from where that meter stands now.
const ROLE = { competitors: 'Competitors', legislation: 'Regulators', customers: 'Customers', employees: 'Employees', sales: 'Sales teams', operations: 'Operations' };
function optionDirections(o) {
  const { scn, s } = G;
  const sum = new Map();
  for (const e of [...(o.effects || []), ...(o.ongoing || [])]) {
    if (!e.meter || !meterOf(scn, e.meter)) continue;
    const cur = sum.get(e.meter) || { delta: 0 };
    cur.delta += e.set !== undefined ? e.set - (s.meters[e.meter] ?? e.set) : (e.delta || 0);
    sum.set(e.meter, cur);
  }
  return [...sum].map(([id, x]) => {
    const def = meterOf(scn, id);
    if (!x.delta) return null;
    const good = (x.delta > 0) === (def.higherIsBetter !== false);
    return { name: def.name, arrow: x.delta > 0 ? '↑' : '↓', tone: good ? 'good' : 'bad' };
  }).filter(Boolean);
}
function optionCard(o) {
  const { scn } = G;
  const sel = G.selection === o.id;
  const dirs = optionDirections(o);
  const push = (o.pushback || []).map((id) => agentOf(scn, id)).filter(Boolean);
  return `<div class="opt ${sel ? 'selected' : ''} ${o.isNew ? 'is-new' : ''}">
      <button type="button" class="opt-main" data-opt="${esc(o.id)}" ${G.busy ? 'disabled' : ''} aria-pressed="${sel}">
        <span class="oc-radio" aria-hidden="true"></span>
        <span class="oc-body">
          <span class="oc-head"><span class="oc-ic">${icon(o.icon || CATEGORY_ICON[o.category] || 'dot')}</span><span class="oc-name">${esc(o.name)}</span>${o.isNew ? '<span class="oc-new">new</span>' : ''}</span>
          <span class="oc-what">${esc(o.summary)}</span>
          <span class="oc-rows">
            ${o.cost ? `<span class="oc-row"><span class="oc-k">Cost</span><span class="oc-v">${esc(o.cost)}</span></span>` : ''}
            ${dirs.length ? `<span class="oc-row"><span class="oc-k">Moves</span><span class="oc-v oc-fx">${dirs.map((d) => `<span class="fx ${d.tone}">${esc(d.name)} ${d.arrow}</span>`).join('')}</span></span>` : ''}
            ${push.length ? `<span class="oc-row"><span class="oc-k">Pushback</span><span class="oc-v oc-push">${push.map((a) => `<span class="pb" title="${esc(agentLabel(a))}">${icon(AGENT_ICON[a.id], 'tiny')} ${esc(ROLE[a.id] || agentLabel(a))}</span>`).join('')}</span></span>` : ''}
          </span>
        </span>
      </button>${optionInfo(o)}</div>`;
}
function renderDecision() {
  const { scn, s } = G;
  const list = $('#optList');
  if (isOver(scn, s)) {
    $('#decTitle').textContent = 'The game is over';
    $('#decContext').textContent = '';
    list.innerHTML = '';
    $('#selInfo').textContent = '';
    renderPlaybar();
    return;
  }
  const dec = currentDecision(scn, s);
  G.dec = dec;
  if (G.selection && !dec.options.some((o) => o.id === G.selection)) G.selection = null;
  if (!G.selection && G.quick && G.quick[s.round - 1] && dec.options.some((o) => o.id === G.quick[s.round - 1])) G.selection = G.quick[s.round - 1];
  $('#decTitle').textContent = dec.question;
  const gone = dec.gone.length ? ` No longer on the table: ${dec.gone.map((o) => o.name).join(', ')}.` : '';
  $('#decContext').innerHTML = `${esc(dec.context)}${esc(gone)}`;
  list.innerHTML = dec.options.map(optionCard).join('');
  $$('[data-opt]', list).forEach((b) => b.addEventListener('click', () => choose(b.dataset.opt)));
  const err = G.selection ? validateChoice(scn, s, G.selection) : 'Pick one card';
  $('#selInfo').textContent = G.selection ? (err || `Selected: ${optionById(scn, G.selection).name}`) : 'Pick one card, then press Play';
  renderPlaybar();
}
function choose(id) {
  if (G.busy) return;
  G.selection = G.selection === id ? null : id;
  renderDecision();
}

// ------------------------------------------------------------------ alerts
function alertNode(al) {
  const { scn } = G;
  const n = document.createElement('div');
  if (al.assumption) {
    const a = scn.assumptions.find((x) => x.id === al.assumption);
    const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
    n.className = `alert ${al.level}`;
    const head = al.kind === 'already' ? `${def.name} already ${thresholdText(scn, a)}` : `${def.name} ${thresholdText(scn, a)}`;
    n.innerHTML = `${icon('alert', 'al-ic')}<span class="al-text"><b>${esc(head)}</b><span class="al-sub">${esc(withUnit(al.value, def))} · owner: ${esc(a.owner || 'none')}</span></span>${infoBtn({
      title: 'Tripwire: ' + def.name, what: a.statement,
      lines: [`Breaks decision: ${a.decision || 'not recorded'}`, `Assumption owner: ${a.owner || 'no owner recorded'}`, `Now: ${withUnit(al.value, def)} · threshold ${thresholdText(scn, a)}`, a.recordedStatus ? `The decision record says: "${a.recordedStatus}"` : '', al.kind === 'already' ? 'It was already breached when the game started.' : ''].filter(Boolean),
      facts: a.facts }, `Tripwire details for ${def.name}`)}`;
  } else {
    const m = meterOf(scn, al.meter);
    n.className = 'alert red';
    n.innerHTML = `${icon('alert', 'al-ic')}<span class="al-text"><b>${esc(m.name)} in the red</b><span class="al-sub">${esc(withUnit(al.value, m))}</span></span>${infoBtn({ title: m.name, what: `${m.name} crossed its red line (${withUnit(m.red, m)}).`, facts: m.facts })}`;
  }
  return n;
}

// ------------------------------------------------------------------ one agent action (rules, live AI or saved run)
const cacheKey = (path) => path.join('>');
async function fetchAgent(context) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 70000);
  try {
    const r = await fetch('api/agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(context), signal: ctrl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `server returned ${r.status}`);
    return j;
  } finally { clearTimeout(timer); }
}

// ------------------------------------------------------------------ commit
export async function commit() {
  const { scn, s } = G;
  const optionId = G.selection;
  if (G.busy || !optionId || validateChoice(scn, s, optionId)) return null;
  G.undo.push({ s, path: [...G.path], lastRecord: G.lastRecord });
  G.busy = true;
  G.runningRound = s.round;
  renderDecision();
  $('#alerts').innerHTML = '';
  $('#domino').className = 'domino muted';
  $('#domino').textContent = 'The agents are acting…';
  resetBubbles();
  resetEvent('Waiting for the agents…');
  const path = [...G.path, optionId];
  const key = cacheKey(path);
  const live = CTX.mode === 'ai' && CTX.aiAvailable;
  const replay = CTX.mode === 'replay' && G.cache?.rounds?.[key];
  if (CTX.mode === 'replay' && !replay) toast('No saved AI run for this path: using rule-based agents for this round.', 'warn');
  const begun = beginRound(scn, s, optionId);
  const { w } = begun;
  const roundNo = w.round;
  $('#reactSub').textContent = `${roundLabel(scn, roundNo)}: you chose “${begun.option.name}”`;

  // The decision lands first; news and carried effects with it.
  for (const e of begun.startEvents) toast(`${e.name}: ${e.summary || ''}`);
  const direct = [...begun.carried, ...begun.decisionApplied];
  for (const ap of begun.startEvents.flatMap((e) => e.applied)) if (ap.kind === 'meter') { G.shown[ap.id] = ap.after; updateMeter(ap.id, ap.after); }
  for (const ap of direct) if (ap.kind === 'meter') { G.shown[ap.id] = ap.after; updateMeter(ap.id, ap.after); }
  await sleep(300);

  const raws = {};
  let aiFailed = false;
  for (const agent of scn.agents) {
    await gate();
    thinking(agent.id);
    let raw = null;
    let source = 'ai';
    if (live && !aiFailed) {
      try { raw = await fetchAgent(agentContext(scn, w, agent)); raws[agent.id] = raw; } catch (e) { aiFailed = true; toast(`Live AI unavailable (${e.message}). The remaining agents use their rules.`, 'warn'); }
    } else if (replay) { raw = replay.actions?.[agent.id] || null; source = 'cache'; }
    const action = actFor(scn, w, agent, raw, source);
    if (action.fallback) console.info(`Agent ${agent.id}: ${action.fallback}`);
    await sleep(STEP_MS * 0.55);
    showAction(action);
    setMood(agent.id, action.moodAfter, G.moods[agent.id]);
    nudge(action.effects);
    await sleep(STEP_MS);
  }

  // World update: deterministic code applies the effects; world rules (e.g. finance tightening) follow.
  await gate();
  $('#reactSub').textContent = `${roundLabel(scn, roundNo)}: world update`;
  const { state, record } = finishRound(scn, begun);
  for (const f of record.worldRules) { toast(`${f.label}: ${f.text}`); await sleep(STEP_MS * 0.6); }
  snap(record.afterAgents.meters);
  for (const a of scn.agents) setMood(a.id, record.agentScores[a.id].after, record.agentScores[a.id].before);
  for (const al of record.alerts) { $('#alerts').appendChild(alertNode(al)); await sleep(250); }
  await sleep(300);

  G.s = state;
  G.path = path;
  G.lastRecord = record;
  G.records.push(record);
  if (live && Object.keys(raws).length && CTX.onSave) CTX.onSave(key, raws);
  snap(state.meters);
  for (const a of scn.agents) setMood(a.id, record.agentScores[a.id].after, record.agentScores[a.id].before);
  renderDomino(record);
  renderSituation(record);
  renderEvent(record);
  for (const al of record.eventAlerts) $('#alerts').appendChild(alertNode(al));
  addTimeline(record);
  renderTurns();
  $('#reactSub').textContent = `${roundLabel(scn, roundNo)}: done`;
  G.busy = false;
  G.paused = false;
  G.step = false;
  G.selection = null;
  const nb = $('#nextBtn');
  if (isOver(scn, state)) {
    nb.innerHTML = `See the board summary ${icon('arrowRight')}`;
    nb.classList.remove('hidden');
  } else nb.classList.add('hidden');
  renderDecision();
  return record;
}

export function next() {
  $('#nextBtn').classList.add('hidden');
  if (G && isOver(G.scn, G.s)) CTX.onFinish(G.s, G.path);
}

// ------------------------------------------------------------------ domino, situation, events, timeline
function renderDomino(record) {
  const box = $('#domino');
  box.className = 'domino';
  box.innerHTML = `<div class="dm-head">Domino chain ${infoBtn({ title: 'The domino chain', what: 'How this round compounded: your decision, then each agent that acted, then the knock-on effects, then what it did to the meters. Each agent reads the actions before it, so one move can set off the next.', lines: record.actions.filter((a) => !a.quiet || a.effects.length).map((a) => `${agentLabel(agentOf(G.scn, a.agent))}: ${a.headline}`) }, 'About the domino chain')}</div>
    ${chainHtml([...record.chain, ...outcomeNodes(G.scn, record.situation)])}`;
}
function renderSituation(record) {
  const { scn } = G;
  const sit = record.situation;
  const box = $('#situation');
  box.className = 'situation';
  const rows = sit.moved.map((m) => {
    const def = meterOf(scn, m.id);
    const good = m.impact > 0;
    return `<li class="${good ? 'up' : 'down'}"><span class="dot ${m.band}"></span><b>${esc(def.name)}</b> ${good ? 'rose' : 'fell'} ${esc(withUnit(m.from, def))} → ${esc(withUnit(m.to, def))}</li>`;
  }).join('');
  const because = sit.because.map((b) => `<li>${esc(agentLabel(agentOf(scn, b.agent) || { name: b.agent }))}: ${esc(b.text)}${b.meter ? ` → ${esc(meterShort(scn, b.meter))} ${esc(signed(b.delta, meterOf(scn, b.meter).decimals ?? 0))}` : ''}</li>`).join('');
  const gone = record.decision.gone.length ? '' : '';
  $('#sitSub').textContent = roundLabel(scn, record.round);
  box.innerHTML = `${rows ? `<ul class="changes">${rows}</ul>` : '<p class="muted">The meters barely moved.</p>'}
    ${because ? `<div class="because"><div class="b-title">Biggest causes ${infoBtn({ title: 'Biggest causes', what: 'The agent actions that cost you most this round, with the meter each one hit hardest.' })}</div><ul>${because}</ul></div>` : ''}${gone}`;
}
function resetEvent(text = '') {
  $('#event').className = text ? 'event muted' : 'event';
  $('#event').textContent = text;
  $('#signals').innerHTML = '';
}
function renderEvent(record) {
  const { scn } = G;
  const box = $('#event');
  box.className = 'event';
  const news = [...record.startEvents.map((e) => ({ ...e, news: true })), ...record.events];
  box.innerHTML = news.length ? news.map((e) => `<div class="eventcard">
      <div class="ev-head">${icon('news', 'ev-ic')}<span class="ev-title">${esc(e.name)}</span>${infoBtn({ title: e.name, what: e.description, facts: e.facts }, `About ${e.name}`)}</div>
      <div class="ev-line">${esc(e.summary || '')}</div>
      <div class="chips">${e.applied.map((ap) => applyChip(scn, ap)).join('')}</div></div>`).join('') : '';
  if (record.signals.length) {
    $('#signals').innerHTML = `<div class="signals"><div class="sig-title">Tripwires on watched signals ${infoBtn({ title: 'Watched signals', what: 'Indicators the plan said to watch, with the level at which to revisit the decision. They are not scored.' })}</div>
      ${record.signals.map((x) => { const d = signalOf(scn, x.signal); return `<div class="sig ${x.fired ? 'fired' : ''}"><span class="sig-name">${esc(d.name)}</span><span class="sig-val">${esc(withUnit(x.value, d))}</span><span class="sig-rule">revisit ${esc(thresholdText(scn, scn.assumptions.find((a) => a.id === x.assumption)))}</span><span class="status">${x.fired ? 'FIRED' : 'quiet'}</span></div>`; }).join('')}</div>`;
  } else $('#signals').innerHTML = '';
}
function addTimeline(record) {
  const { scn } = G;
  const li = document.createElement('li');
  const alerts = [...record.alerts, ...record.eventAlerts].filter((a) => a.kind !== 'already');
  const hot = record.actions.filter((a) => a.impact < 0).sort((a, b) => a.impact - b.impact)[0];
  li.innerHTML = `<span class="tl-turn">${esc(roundLabel(scn, record.round))}</span>
    <span class="tl-moves">${esc(record.option.name)}</span>
    <span class="tl-meta">${hot ? `<span class="tl-hit">${esc(agentLabel(agentOf(scn, hot.agent)))}: ${esc(hot.chain)}</span>` : ''}${alerts.length ? `<span class="tl-alert">${icon('alert')} ${alerts.length} tripwire${alerts.length > 1 ? 's' : ''}</span>` : ''}${record.events.map((e) => `<span class="tl-event">${icon('news')} ${esc(e.name)}</span>`).join('')}</span>`;
  $('#timeline').appendChild(li);
}

window.addEventListener('resize', () => { if (G) drawArrows(); });
