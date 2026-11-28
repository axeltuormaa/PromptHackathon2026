// ui/board.js: the game screen. Rendering and animation only; all numbers come from js/core.
// Round: decision cards → six agents react one at a time (arrows show who they react to) → world update → what changed + new decision.
import {
  createGame, currentDecision, beginRound, actFor, finishRound, validateChoice, band, meterOf, signalOf, agentOf, roundLabel, isOver, optionById,
  SOURCE_LABEL, breachedAtStart,
} from '../core/engine.js';
import { agentContext, categoryOf } from '../core/agents.js';
import { thresholdText } from '../core/summary.js';
import { $, $$, esc, sleep, withUnit, signed, toast } from './dom.js';
import { icon, AGENT_ICON, CATEGORY_ICON } from './icons.js';
import { infoBtn } from './info.js';
import { chainHtml, outcomeNodes } from './domino.js';

const STEP_MS = 650;
let G = null;     // current game
let CTX = null;   // app context: { mode, aiAvailable, cache, onFinish(state, path), onSave(key, actions) }

export function startGame(scn, ctx) {
  CTX = ctx;
  G = { scn, s: createGame(scn), selection: null, busy: false, path: [], shown: {}, quick: ctx.quickPath || null, links: [], moods: {}, cache: ctx.cache || null, lastRecord: null, view: null };
  G.shown = { ...G.s.meters };
  G.moods = { ...G.s.startAgentScores };
  $('#alerts').innerHTML = '';
  $('#timeline').innerHTML = '';
  $('#domino').className = 'domino muted';
  $('#domino').textContent = 'The domino chain of the round appears here.';
  $('#situation').className = 'situation muted';
  $('#situation').textContent = 'After the agents act, a short summary of what changed appears here.';
  $('#sitTitle').textContent = 'What changed';
  $('#sitSub').textContent = '';
  $('#reactSub').textContent = 'Decide to see how the six agents respond.';
  resetEvent();
  $('#nextBtn').classList.add('hidden');
  $('#tableInfo').innerHTML = infoBtn({
    title: 'The six agents',
    what: 'After every decision six agents act in a fixed order, each in its own interest. They see the world as it is now plus what the agents before them just did, so effects compound. None of them helps you out of loyalty.',
    lines: ['Outside: competitors, legislation, customers. Inside: employees, sales teams, operations.', 'Position (the bar under each name) = how well the game is going for that agent, 0–100, from the meters it cares about.', 'A thin arrow shows who an agent is reacting to.'],
  }, 'How the six agents work');
  renderMeters(true);
  setMetersTag(null);
  renderSeats();
  renderTurns();
  renderDecision();
  renderBriefing();
}

// ------------------------------------------------------------------ opening briefing (before round 1)
// The scenario's own briefing (situation, proposal, decisions in force) plus the tripwires that were already
// breached before the first decision, so they are not read as consequences of round 1.
function renderBriefing() {
  const { scn } = G;
  const b = scn.briefing || null;
  const already = breachedAtStart(scn);
  if (!b && !already.length) return;
  const pts = (b?.points || []).map((p) => `<li>${esc(p)}</li>`).join('');
  const decs = (b?.decisions || []).map((d) => `<li class="bd ${esc(d.tone || '')}"><span class="bd-status">${esc(d.statusLabel || '')}</span><span class="bd-body"><b>${esc(d.title)}</b><span class="bd-line">${esc(d.status || '')}${d.owner ? ` · owner: ${esc(d.owner)}` : ''}</span></span></li>`).join('');
  const off = already.map((x) => {
    const a = scn.assumptions.find((y) => y.id === x.assumption);
    const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
    return `<li><b>${esc(def.name)}</b> already ${esc(thresholdText(scn, a))}: ${esc(withUnit(x.value, def))} · owner: ${esc(a.owner || 'none')}</li>`;
  }).join('');
  $('#sitTitle').textContent = 'Before you decide';
  $('#sitSub').textContent = b?.asOf || '';
  const box = $('#situation');
  box.className = 'situation briefing';
  box.innerHTML = `${b?.title ? `<div class="brief-title">${esc(b.title)} ${infoBtn({ title: 'The opening briefing', what: 'What the leadership team knows before the first decision. Every number comes from the case data.', facts: b.facts || [] }, 'About the briefing')}</div>` : ''}
    ${pts ? `<ul class="brief-points">${pts}</ul>` : ''}
    ${b?.proposal ? `<p class="brief-proposal"><b>On the table:</b> ${esc(b.proposal)}</p>` : ''}
    ${decs ? `<div class="b-title">Decisions already in force</div><ul class="brief-decs">${decs}</ul>` : ''}
    ${off ? `<div class="b-title">Already off track before you start</div><ul class="brief-off">${off}</ul>` : ''}`;
}
export function currentGame() { return G; }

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
const PART_ORDER = ['decision', 'earlier', 'news', 'agent', 'knockon'];
const SOURCE_TEXT = { rules: 'Scenario rule table', template: 'Generic rule-based template', ai: 'Live AI (validated, effects clamped to the lever limits)', cache: 'Saved AI run (replayed offline)', 'rules-fallback': 'Rule-based fallback (the AI reply was unusable)' };

// ------------------------------------------------------------------ top: rounds + meters
// Played quarters are buttons that open the history view; the current quarter is marked with
// aria-current; quarters not played yet are grey and inert.
function renderTurns() {
  const { scn, s } = G;
  const over = isOver(scn, s);
  const off = G.busy ? 'disabled' : '';
  const pills = scn.decision.roundLabels.map((l, i) => {
    const r = i + 1;
    if (r < s.round) {
      const viewed = G.view === r;
      return `<button type="button" class="turnpill done${viewed ? ' viewed' : ''}" data-view-round="${r}" aria-pressed="${viewed}" title="${viewed ? 'Back to now' : `Look back at ${esc(l)}`}" ${off}>${esc(l)}</button>`;
    }
    if (r === s.round && !over) return `<button type="button" class="turnpill active" data-now aria-current="step" title="The quarter you are deciding now" ${off}>${esc(l)}</button>`;
    return `<span class="turnpill future" aria-disabled="true" title="Not played yet">${esc(l)}</span>`;
  }).join('');
  const note = G.view ? `<span class="viewnote" role="status">Viewing ${esc(roundLabel(scn, G.view))} · <button type="button" class="linkbtn" data-now>Back to now</button></span>` : '';
  $('#turns').innerHTML = pills + note;
  const t = Math.min(s.round, scn.decision.rounds);
  $('#turnSub').textContent = over ? 'Game over' : (scn.decision.roundNotes?.[t - 1] || roundLabel(scn, t));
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
// Meters are shown in three groups (by their role) so seven numbers read as three questions.
const METER_GROUPS = [
  { label: 'Money', roles: ['finance', 'cash', 'customer'] },
  { label: 'Market', roles: ['market', 'growth'] },
  { label: 'Capacity & people', roles: ['operations', 'people'] },
];
function meterGroups(meters) {
  const out = METER_GROUPS.map((g) => ({ label: g.label, meters: meters.filter((m) => g.roles.includes(m.role)) }));
  const rest = meters.filter((m) => !METER_GROUPS.some((g) => g.roles.includes(m.role)));
  if (rest.length) out.push({ label: 'Other', meters: rest });
  return out.filter((g) => g.meters.length);
}
function renderMeters(build = false) {
  const { scn } = G;
  const wrap = $('#meters');
  wrap.style.setProperty('--n', scn.meters.length);
  if (build) {
    const groups = meterGroups(scn.meters);
    wrap.innerHTML = '<div class="meters-tag hidden" id="metersTag" aria-live="polite"></div>'
      + (groups.length > 1 ? groups.map((g) => `<div class="m-grouplabel" style="grid-column: span ${g.meters.length}">${esc(g.label)}</div>`).join('') : '')
      + groups.flatMap((g) => g.meters).map((m) => `
      <div class="meter" data-id="${esc(m.id)}">
        <div class="m-head">${icon(m.icon, 'm-ic')}<span class="m-name">${esc(m.name)}</span>${meterInfo(m)}</div>
        <div class="m-val"><span data-val></span><span class="m-delta" data-delta></span></div><div class="m-from" data-from></div>${m.hint ? `<div class="m-hint">${esc(m.hint)}</div>` : ''}
        <div class="bar"><div class="fill" data-fill></div>${m.amber !== undefined ? '<div class="tick amber" data-amber></div>' : ''}${m.red !== undefined ? '<div class="tick red" data-red></div>' : ''}</div>
      </div>`).join('');
  }
  for (const m of scn.meters) updateMeter(m.id, G.shown[m.id], false);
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
function snap(meters) { for (const k of Object.keys(meters)) { G.shown[k] = meters[k]; updateMeter(k, meters[k]); } }
// History view: each meter shows its value at the end of the viewed quarter, the change during it
// and, on a line of its own, where it started; the strip gets a label. "Q1 2027" is shortened to "Q1".
const shortRound = (label) => label.replace(/\s+\d{4}$/, '');
function setMeterDeltas(from, to, quarter = '') {
  for (const m of G.scn.meters) {
    const d = document.querySelector(`.meter[data-id="${m.id}"]`);
    const node = d?.querySelector('[data-delta]');
    if (!node) continue;
    const start = d.querySelector('[data-from]');
    if (!from || !to) { node.textContent = ''; node.className = 'm-delta'; if (start) start.textContent = ''; continue; }
    const delta = to[m.id] - from[m.id];
    const flat = Math.abs(delta) < 10 ** -((m.decimals ?? 0) + 1);
    const good = m.higherIsBetter ? delta > 0 : delta < 0;
    node.textContent = flat ? '±0' : `${delta > 0 ? '▲' : '▼'} ${signed(delta, m.decimals ?? 0)}`;
    node.className = `m-delta ${flat ? 'flat' : good ? 'good' : 'bad'}`;
    if (start) start.textContent = `Start of ${quarter}: ${withUnit(from[m.id], m)}`;
    d.setAttribute('aria-label', `${d.getAttribute('aria-label')}, start of ${quarter} ${withUnit(from[m.id], m)}, change during ${quarter} ${flat ? 'none' : signed(delta, m.decimals ?? 0)}`);
  }
}
function setMetersTag(text, quarter = '') {
  const tag = $('#metersTag');
  $('#meters').classList.toggle('viewing', !!text);
  if (!tag) return;
  tag.classList.toggle('hidden', !text);
  tag.innerHTML = text ? `${icon('clock', 'tiny')} ${esc(text)} <span class="muted">· arrows show the change during ${esc(quarter)}</span>` : '';
}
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
    <div class="seat-head"><span class="avatar ${esc(a.side)}">${icon(AGENT_ICON[a.id])}</span><span class="seat-who"><span class="seat-name">${esc(agentLabel(a))}</span><span class="seat-cat">${esc(cat.label)}</span></span><button type="button" class="askbtn" data-ask="${esc(a.id)}" aria-label="Ask ${esc(agentLabel(a))} a question" title="Ask this agent a question">Ask</button>${agentProfileInfo(a)}</div>
    <div class="mood" data-mood><span class="mood-bar"><span class="mood-fill" data-mood-fill></span></span><span class="mood-val" data-mood-val></span><span class="mood-delta" data-mood-delta></span>
      ${infoBtn({ title: `${agentLabel(a)}: their position`, what: 'How well the game is going for this agent, 0–100. It is computed from the meters it cares about, so a rival is happy when your win rate is low.', lines: a.cares.map((c) => `${meterShort(G.scn, c.meter)}: weight ${c.weight}, ${c.wants === 'down' ? 'happier when it falls' : 'happier when it rises'}`) }, `How ${agentLabel(a)}'s position is computed`)}</div>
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
function optionCard(o) {
  const sel = G.selection === o.id;
  return `<div class="opt ${sel ? 'selected' : ''}">
      <button type="button" class="opt-main" data-opt="${esc(o.id)}" ${G.busy || G.view ? 'disabled' : ''} aria-pressed="${sel}">
        <span class="mv-ic">${icon(o.icon || CATEGORY_ICON[o.category] || 'dot')}</span>
        <span class="mv-body"><span class="mv-name">${esc(o.name)}</span><span class="mv-cost">${esc(o.cost)}</span><span class="mv-line">${esc(o.summary)}</span></span>
        ${o.isNew ? '<span class="badge new">new</span>' : ''}
      </button>${optionInfo(o)}</div>`;
}
function renderDecision() {
  const { scn, s } = G;
  renderPredict();
  const list = $('#optList');
  if (isOver(scn, s)) {
    $('#decTitle').textContent = 'The game is over';
    $('#decContext').textContent = '';
    list.innerHTML = '';
    $('#commitBtn').disabled = true;
    $('#selInfo').textContent = '';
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
  list.classList.toggle('locked', !!G.view);
  if (G.view) {
    $('#selInfo').innerHTML = `Viewing ${esc(roundLabel(scn, G.view))}: the cards are locked. <button type="button" class="linkbtn" data-now>Back to now</button>`;
    $('#commitBtn').disabled = true;
    return;
  }
  const err = G.selection ? validateChoice(scn, s, G.selection) : 'Pick one card';
  $('#selInfo').textContent = G.selection ? (err || optionById(scn, G.selection).name) : 'Pick one card to decide';
  $('#commitBtn').disabled = !!err || G.busy;
}
// ------------------------------------------------------------------ predict before the reveal (calibration)
// Optional: before the agents act, the team calls who will cost them most and which meter takes the biggest hit,
// with a confidence. The calls are scored after the reveal and summed up at the end (hit rate, Brier score).
const CONF = [50, 70, 90];
function renderPredict() {
  const box = $('#predict');
  if (!box) return;
  const { scn, s } = G;
  if (isOver(scn, s) || G.view) { box.innerHTML = ''; return; }
  const p = G.pred || (G.pred = { agent: '', meter: '', conf: 70, open: true });
  const off = G.busy ? 'disabled' : '';
  box.innerHTML = `<details class="predict" ${p.open ? 'open' : ''}><summary>Call it first <span class="muted small">(optional)</span> ${infoBtn({ title: 'Call it before the reveal', what: 'Write down what you expect before the agents act. After the reveal you see whether you were right, and the board summary scores your calls (hit rate and Brier score).', lines: ['In a leadership team, everyone calls it alone first and the spread is shown before anyone talks: it counters anchoring and groupthink, and shows whose mental model differs.'] }, 'About calling it first')}</summary>
    <div class="pr-grid">
      <label>Who will cost you most this round?<select id="prAgent" ${off}><option value="">No call</option>${scn.agents.map((a) => `<option value="${esc(a.id)}" ${p.agent === a.id ? 'selected' : ''}>${esc(agentLabel(a))}</option>`).join('')}</select></label>
      <label>Which meter takes the biggest hit?<select id="prMeter" ${off}><option value="">No call</option>${scn.meters.map((m) => `<option value="${esc(m.id)}" ${p.meter === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      <fieldset class="pr-conf"><legend>How sure are you?</legend>${CONF.map((c) => `<label><input type="radio" name="prConf" value="${c}" ${p.conf === c ? 'checked' : ''} ${off}> ${c}%</label>`).join('')}</fieldset>
    </div></details>`;
  const d = box.querySelector('details');
  d.addEventListener('toggle', () => { p.open = d.open; });
  $('#prAgent').onchange = (e) => { p.agent = e.target.value; };
  $('#prMeter').onchange = (e) => { p.meter = e.target.value; };
  box.querySelectorAll('input[name="prConf"]').forEach((r) => r.addEventListener('change', () => { p.conf = Number(r.value); }));
}
// Score this round's call against what happened: the most damaging agent action and the meter that fell most for you.
function scoreCall(record) {
  const p = G.pred;
  if (!p || (!p.agent && !p.meter)) return null;
  const worstAct = record.actions.filter((a) => a.impact < 0).sort((a, b) => a.impact - b.impact)[0];
  const worstMeter = record.situation.moved.filter((m) => m.impact < 0).sort((a, b) => a.impact - b.impact)[0];
  const call = { conf: p.conf, agent: p.agent || null, meter: p.meter || null, actualAgent: worstAct?.agent || null, actualMeter: worstMeter?.id || null };
  call.hitAgent = call.agent ? call.agent === call.actualAgent : null;
  call.hitMeter = call.meter ? call.meter === call.actualMeter : null;
  G.pred = { agent: '', meter: '', conf: p.conf, open: p.open };
  return call;
}
function callHtml(scn, c) {
  if (!c) return '';
  const name = (id, kind) => (id ? (kind === 'agent' ? agentLabel(agentOf(scn, id)) : meterOf(scn, id).name) : 'nothing');
  const part = (label, mine, actual, hit, kind) => (mine ? `<li class="${hit ? 'hit' : 'miss'}">${hit ? icon('check', 'tiny') : icon('close', 'tiny')} ${label}: you said <b>${esc(name(mine, kind))}</b>${hit ? '' : `, it was <b>${esc(name(actual, kind))}</b>`}</li>` : '');
  return `<div class="callres"><div class="b-title">Your call (${c.conf}% sure)</div><ul>${part('Costliest agent', c.agent, c.actualAgent, c.hitAgent, 'agent')}${part('Biggest hit', c.meter, c.actualMeter, c.hitMeter, 'meter')}</ul></div>`;
}

function choose(id) {
  if (G.busy || G.view) return;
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
  if (G.busy || G.view || !optionId || validateChoice(scn, s, optionId)) return null;
  G.busy = true;
  renderDecision();
  renderTurns();
  markTimeline();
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
  $('#table').classList.add('spotlight'); // one agent at a time: the others are dimmed while it decides
  for (const agent of scn.agents) {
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

  $('#table').classList.remove('spotlight');
  // World update: deterministic code applies the effects; world rules (e.g. finance tightening) follow.
  $('#reactSub').textContent = `${roundLabel(scn, roundNo)}: world update`;
  const { state, record } = finishRound(scn, begun);
  record.call = scoreCall(record);
  for (const f of record.worldRules) { toast(`${f.label}: ${f.text}`); await sleep(STEP_MS * 0.6); }
  snap(record.afterAgents.meters);
  for (const a of scn.agents) setMood(a.id, record.agentScores[a.id].after, record.agentScores[a.id].before);
  for (const al of record.alerts.filter((x) => x.kind !== 'already')) { $('#alerts').appendChild(alertNode(al)); await sleep(250); } // pre-game breaches are in the briefing
  await sleep(300);

  G.s = state;
  G.path = path;
  G.lastRecord = record;
  if (live && Object.keys(raws).length && CTX.onSave) CTX.onSave(key, raws);
  snap(state.meters);
  for (const a of scn.agents) setMood(a.id, record.agentScores[a.id].after, record.agentScores[a.id].before);
  renderDomino(record);
  renderSituation(record);
  renderEvent(record);
  for (const al of record.eventAlerts) $('#alerts').appendChild(alertNode(al));
  addTimeline(record);
  $('#reactSub').textContent = `${roundLabel(scn, roundNo)}: done`;
  G.busy = false;
  renderTurns();
  markTimeline();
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
  $('#sitTitle').textContent = 'What changed';
  const rows = sit.moved.map((m) => {
    const def = meterOf(scn, m.id);
    const good = m.impact > 0;
    const parts = m.parts ? PART_ORDER.filter((k) => m.parts[k] !== undefined && Math.round(Math.abs(m.parts[k]) * 10 ** (def.decimals ?? 0)) > 0).map((k) => `${SOURCE_LABEL[k]} ${signed(m.parts[k], def.decimals ?? 0)}`) : [];
    return `<li class="${good ? 'up' : 'down'}"><span class="dot ${m.band}"></span><span><b>${esc(def.name)}</b> ${good ? 'rose' : 'fell'} ${esc(withUnit(m.from, def))} → ${esc(withUnit(m.to, def))}${parts.length ? `<span class="parts">${esc(parts.join(' · '))}</span>` : ''}</span></li>`;
  }).join('');
  const because = sit.because.map((b) => {
    const who = b.who || agentLabel(agentOf(scn, b.agent) || { name: b.agent }); // older saved records carry only "agent"
    return `<li><span class="cause ${esc(b.cat || 'agent')}">${esc(who)}</span> ${esc(b.text)}${b.meter ? ` → ${esc(meterShort(scn, b.meter))} ${esc(signed(b.delta, meterOf(scn, b.meter).decimals ?? 0))}` : ''}</li>`;
  }).join('');
  $('#sitSub').textContent = roundLabel(scn, record.round);
  box.innerHTML = `${callHtml(scn, record.call)}${rows ? `<ul class="changes">${rows}</ul>` : '<p class="muted">The meters barely moved.</p>'}
    ${because ? `<div class="because"><div class="b-title">Biggest causes ${infoBtn({ title: 'Biggest causes', what: 'What cost you most this round, whatever the source: your decision, news, an agent or a knock-on effect, with the meter each one hit hardest.', lines: ['Each meter above shows its change split by source, so a new quarter that resets a number is not read as the agents\' doing.'] })}</div><ul>${because}</ul></div>` : ''}`;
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
    $('#signals').innerHTML = `<div class="signals"><div class="sig-title">Tripwires on watched signals ${infoBtn({ title: 'Watched signals', what: 'Indicators the plan said to watch, with the level at which to revisit the decision. They are not scored.', lines: ['The coloured chip is the instrument\'s own reading (holding, weakened, not holding). The last column is the plan\'s tripwire: it can stay quiet while its own instrument already says "not holding".'] })}</div>
      ${record.signals.map((x) => {
    const d = signalOf(scn, x.signal);
    const a = scn.assumptions.find((y) => y.id === x.assumption);
    const gap = x.band === 'not holding' && !x.fired;
    const bandChip = x.band ? `<span class="band ${x.band.replace(' ', '-')}" title="${esc(d.bands?.text || '')}">${esc(x.band)}</span>` : '<span></span>';
    return `<div class="sig ${x.fired ? 'fired' : ''} ${gap ? 'gap' : ''}"><span class="sig-name">${esc(d.name)}</span><span class="sig-val">${esc(withUnit(x.value, d))}</span>${bandChip}<span class="sig-rule">revisit ${esc(thresholdText(scn, a))}</span><span class="status">${x.fired ? 'FIRED' : 'quiet'}</span>${gap ? `<span class="sig-gap">Its own instrument says not holding, but the tripwire waits for ${esc(thresholdText(scn, a))}.</span>` : ''}</div>`;
  }).join('')}</div>`;
  } else $('#signals').innerHTML = '';
}
function addTimeline(record) {
  const { scn } = G;
  const li = document.createElement('li');
  const alerts = [...record.alerts, ...record.eventAlerts].filter((a) => a.kind !== 'already');
  const hot = record.actions.filter((a) => a.impact < 0).sort((a, b) => a.impact - b.impact)[0];
  li.innerHTML = `<button type="button" class="tl-row" data-view-round="${record.round}" aria-pressed="false" title="Look back at ${esc(roundLabel(scn, record.round))}">
    <span class="tl-turn">${esc(roundLabel(scn, record.round))}</span>
    <span class="tl-moves">${esc(record.option.name)}</span>
    <span class="tl-meta">${hot ? `<span class="tl-hit">${esc(agentLabel(agentOf(scn, hot.agent)))}: ${esc(hot.chain)}</span>` : ''}${alerts.length ? `<span class="tl-alert">${icon('alert')} ${alerts.length} tripwire${alerts.length > 1 ? 's' : ''}</span>` : ''}${record.events.map((e) => `<span class="tl-event">${icon('news')} ${esc(e.name)}</span>`).join('')}</span></button>`;
  $('#timeline').appendChild(li);
}
function markTimeline() {
  for (const b of $$('#timeline [data-view-round]')) {
    b.setAttribute('aria-pressed', String(Number(b.dataset.viewRound) === G.view));
    b.disabled = G.busy;
  }
}

// ------------------------------------------------------------------ history: look back at a played quarter
// Everything shown comes from the round's saved record; nothing is recomputed. While viewing, the
// decision cards are locked. "Now" is the board as it stood after the last played round.
function renderRecordView(record, now = false) {
  const { scn } = G;
  resetBubbles();
  for (const a of record.actions) showAction(a);
  for (const a of scn.agents) setMood(a.id, record.agentScores[a.id].after, record.agentScores[a.id].before);
  $('#alerts').innerHTML = '';
  for (const al of [...record.alerts, ...record.eventAlerts].filter((x) => x.kind !== 'already')) $('#alerts').appendChild(alertNode(al));
  renderDomino(record);
  renderSituation(record);
  renderEvent(record);
  $('#reactSub').textContent = now ? `${roundLabel(scn, record.round)}: done` : `${roundLabel(scn, record.round)}: you chose “${record.option.name}”`;
}
function viewRound(r) {
  if (!G || G.busy) return;
  const record = G.s.history.find((h) => h.round === r);
  if (!record) return;
  G.view = r;
  renderRecordView(record);
  snap(record.metersEnd);
  const label = roundLabel(G.scn, r);
  setMeterDeltas(record.metersStart, record.metersEnd, shortRound(label));
  setMetersTag(`End of ${label}`, shortRound(label));
  renderTurns();
  markTimeline();
  renderDecision();
}
function backToNow() {
  if (!G || !G.view) return false;
  G.view = null;
  if (G.lastRecord) renderRecordView(G.lastRecord, true);
  snap(G.s.meters);
  setMeterDeltas(null);
  setMetersTag(null);
  renderTurns();
  markTimeline();
  renderDecision();
  return true;
}
// Esc from main.js: leave the history view (true if there was one to leave).
export function exitHistory() {
  if (!backToNow()) return false;
  ($('#turns .turnpill[data-now]') || $('#turns .turnpill'))?.focus();
  return true;
}

// ------------------------------------------------------------------ ask an agent
// One question to one agent, answered in character from that agent's own context (its private facts, the state and
// what it could observe in earlier quarters). Live AI answers are cached by the server, so a demo replays them offline.
const ASK_SUGGESTIONS = ['What would make you change course?', 'What do you expect us to do next quarter, and how would you answer?', 'What do you know that we do not?'];
async function fetchAnswer(agent, question) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 70000);
  try {
    const r = await fetch('api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
      body: JSON.stringify({ scenario: G.scn.id, question, context: agentContext(G.scn, G.s, agent) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `server returned ${r.status}`);
    return j.answer;
  } finally { clearTimeout(timer); }
}
function openAsk(agentId) {
  const agent = agentOf(G.scn, agentId);
  const cached = () => G.cache?.asks || {};
  const live = !!CTX.aiAvailable;
  $('#modalBox').innerHTML = `<h2 id="modalTitle">Ask ${esc(agentLabel(agent))}</h2>
    <p class="muted small">${esc(agent.objective)} The answer comes in character, from this agent's own facts and what it has seen so far. ${live ? 'Live AI.' : 'Live AI is off here: saved answers replay; new questions need <code>python3 game/server.py</code> with Claude Code logged in.'}</p>
    <div class="ask-suggest">${ASK_SUGGESTIONS.map((q) => `<button type="button" class="ghost small" data-q="${esc(q)}">${esc(q)}${cached()[`${agentId}::${q}`] ? ' ✓' : ''}</button>`).join('')}</div>
    <form class="ask-form"><input id="askInput" type="text" maxlength="300" placeholder="Type a question for ${esc(agentLabel(agent))}" aria-label="Your question"><button type="submit" class="primary">Ask</button></form>
    <div id="askLog" class="ask-log" aria-live="polite"></div>
    <button type="button" class="modal-close" aria-label="Close">${icon('close')}</button>`;
  $('#modal').classList.remove('hidden');
  const close = () => $('#modal').classList.add('hidden');
  $('#modalBox').querySelector('.modal-close').onclick = close;
  $('#modal').onclick = (e) => { if (e.target.id === 'modal') close(); };
  const ask = async (question) => {
    const q = question.trim();
    if (!q) return;
    const log = $('#askLog');
    const item = document.createElement('div');
    item.className = 'ask-item';
    item.innerHTML = `<div class="ask-q">${esc(q)}</div><div class="ask-a muted">${icon('gear', 'spin')} Thinking in its own interest…</div>`;
    log.prepend(item);
    const saved = cached()[`${agentId}::${q}`];
    let answer = saved || null;
    let note = saved ? 'Saved answer' : '';
    if (!answer && live) {
      try { answer = await fetchAnswer(agent, q); note = 'Live AI'; G.cache = G.cache || {}; G.cache.asks = { ...(G.cache.asks || {}), [`${agentId}::${q}`]: answer }; } catch (err) { note = `Live AI unavailable (${err.message})`; }
    }
    item.querySelector('.ask-a').className = `ask-a${answer ? '' : ' muted'}`;
    item.querySelector('.ask-a').innerHTML = answer ? `“${esc(answer)}”<span class="ask-src">${esc(note)}</span>` : esc(note || 'No saved answer for this question. Start the local server with Claude Code logged in to ask new questions.');
  };
  $('#modalBox').querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => ask(b.dataset.q)));
  $('#modalBox').querySelector('.ask-form').addEventListener('submit', (e) => { e.preventDefault(); const inp = $('#askInput'); ask(inp.value); inp.value = ''; });
  $('#askInput').focus();
}

document.addEventListener('click', (e) => {
  if (!G || G.busy) return;
  const askB = e.target.closest('[data-ask]');
  if (askB) { openAsk(askB.dataset.ask); return; }
  const fromTurns = !!e.target.closest('#turns');
  if (e.target.closest('[data-now]')) {
    if (!backToNow()) return;
    (fromTurns ? ($('#turns .turnpill[data-now]') || $('#turns .turnpill')) : $('#optList [data-opt]'))?.focus();
    return;
  }
  const q = e.target.closest('[data-view-round]');
  if (!q || q.disabled) return;
  const r = Number(q.dataset.viewRound);
  if (G.view === r) backToNow(); else viewRound(r);
  // The pills are redrawn: keep keyboard focus on the quarter that was pressed.
  if (fromTurns) $(`#turns [data-view-round="${r}"]`)?.focus();
});

window.addEventListener('resize', () => { if (G) drawArrows(); });
