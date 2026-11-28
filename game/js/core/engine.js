// core/engine.js: the generic, deterministic round engine. No DOM, no company-specific code.
// Everything about a company comes from a scenario object (see schema/scenario.schema.json).
//
// One round, in four phases:
//   1. DECISION      the player picks one option card (currentDecision() → beginRound())
//   2. REACTIONS     the six agents act in the fixed order (actFor() once per agent). Each sees the world as it is NOW:
//                    meters including the effects of the decision and of agents that already acted, plus their actions.
//   3. WORLD UPDATE  finishRound() applies the agents' effects to the real meters (clamped to each lever's limits), then the
//                    scenario's world rules (e.g. "finance tightens approvals"), tripwire alerts and end-of-round events.
//   4. NEW SITUATION the record carries a "what changed" summary, the domino chain and the agents' new moods; currentDecision()
//                    then offers the next decision, whose options depend on what the agents did.
// playRound() runs all four with rule-based agents; simulations and the path search use it.

import {
  clone, roundTo, hash, meterOf, signalOf, agentOf, leverOf, roundLabel, band, worse, norm, impactOfDelta, test, CONDITION_KEYS,
} from './base.js';
import { LIMITS } from './limits.js';
import { agentScore, normalizeAction, ruleAction, playerImpact, categoryOf } from './agents.js';

export { LIMITS, meterOf, signalOf, agentOf, roundLabel, band, worse, norm, roundTo, test, clone, hash, CONDITION_KEYS, agentScore };

export const isOver = (scn, s) => s.round > scn.decision.rounds;

// ------------------------------------------------------------------ game state
export function createGame(scn) {
  const meters = {};
  for (const m of scn.meters) meters[m.id] = m.start;
  const signals = {};
  for (const x of scn.signals || []) signals[x.id] = x.start;
  const eventRounds = {};
  for (const e of scn.events || []) eventRounds[e.id] = e.round === 'random' ? 1 + (hash(scn.id + ':' + e.id) % scn.decision.rounds) : e.round;
  return {
    round: 1, meters, signals, flags: { ...(scn.initialFlags || {}) }, played: [], pending: [], alternative: null,
    fired: { events: [], alerts: [] }, eventRounds, history: [], startMeters: { ...meters }, startSignals: { ...signals },
    usedDecisions: [], lastOffered: [], lastActions: [], actionLog: [],
    startAgentScores: Object.fromEntries(scn.agents.map((a) => [a.id, agentScore(scn, a, meters)])),
  };
}

// ------------------------------------------------------------------ decisions and options
const BUILTIN_OPTIONS = [
  { id: 'hold', name: 'Hold course', category: 'hold', cost: 'No cost', summary: 'Keep current policies and watch the tripwires.', description: 'No new move this round. Policies already in place carry on.', effects: [], pushback: [], fallback: true },
  { id: 'review', name: 'Review the tripwires with their owners', category: 'other', cost: 'Management time', summary: 'Check every assumption and name who owns it.', description: 'No direct effect on the numbers. It makes sure someone is watching each tripwire.', effects: [], pushback: [], fallback: true },
];

function urgency(o, s) {
  let u = o.priority || 0;
  for (const b of o.boost || []) if (test(b.when, s)) u += b.add || 0;
  return u;
}
function optionAvailable(o, s) {
  if (o.once && s.played.some((p) => p.id === o.id)) return false;
  return test(o.requires, s);
}
function decisionOpen(d, s) {
  if (d.round !== undefined && !(Array.isArray(d.round) ? d.round : [d.round]).includes(s.round)) return false;
  if (d.once !== false && s.usedDecisions.includes(d.id)) return false;
  return test(d.when, s);
}

// The decision the player faces now: the most urgent open decision, with only the options that exist in this state
// (some appear because of what agents did, some disappear), at most four, most urgent first.
export function currentDecision(scn, s) {
  const open = scn.decisions.filter((d) => !d.fallback && decisionOpen(d, s));
  open.sort((a, b) => (b.priority || 0) - (a.priority || 0));
  const base = open[0] || { id: 'steady', question: 'Nothing forces your hand. How do you use the quarter?', context: '', options: [] };
  let opts = base.options.filter((o) => optionAvailable(o, s))
    .map((o, i) => ({ o, i, u: urgency(o, s) })).sort((a, b) => b.u - a.u || a.i - b.i).map((x) => x.o);
  if (opts.length > LIMITS.maxOptions) {
    const fb = opts.find((o) => o.fallback);
    const rest = opts.filter((o) => o !== fb);
    opts = fb ? [...rest.slice(0, LIMITS.maxOptions - 1), fb] : rest.slice(0, LIMITS.maxOptions);
  }
  for (const b of BUILTIN_OPTIONS) if (opts.length < LIMITS.minOptions && !opts.some((o) => o.id === b.id)) opts.push(b);
  const offeredIds = opts.map((o) => o.id);
  const isFirst = s.round === 1 && !s.lastOffered.length;
  const optionsOut = opts.map((o) => ({ ...o, isNew: !isFirst && !s.lastOffered.includes(o.id) }));
  const gone = isFirst ? [] : s.lastOffered.filter((id) => !offeredIds.includes(id)).map((id) => optionById(scn, id)).filter(Boolean);
  const label = roundLabel(scn, Math.min(s.round, scn.decision.rounds));
  return {
    id: base.id, question: String(base.question || '').replace('{round}', label), context: base.context || '', options: optionsOut, gone,
    agent: base.agent || null, round: s.round,
  };
}
export function optionById(scn, id) {
  for (const d of scn.decisions) { const o = d.options.find((x) => x.id === id); if (o) return o; }
  return BUILTIN_OPTIONS.find((o) => o.id === id) || null;
}
export function validateChoice(scn, s, optionId) {
  if (isOver(scn, s)) return 'The game is over.';
  return currentDecision(scn, s).options.some((o) => o.id === optionId) ? null : 'That option is not on the table this round.';
}

// ------------------------------------------------------------------ effects
function applyEffect(scn, w, eff, source) {
  const kind = eff.meter ? 'meter' : 'signal';
  const id = eff.meter || eff.signal;
  const def = kind === 'meter' ? meterOf(scn, id) : signalOf(scn, id);
  if (!def) throw new Error(`Effect targets unknown ${kind} ${id}`);
  const bag = kind === 'meter' ? w.meters : w.signals;
  const before = bag[id];
  let after = eff.set !== undefined ? eff.set : before + eff.delta;
  if (kind === 'meter') after = Math.max(def.min, Math.min(def.max, after));
  bag[id] = after;
  return { kind, id, before, after, delta: after - before, set: eff.set !== undefined, label: eff.label || '', agent: eff.agent || source.agent || null, source: source.type, sourceId: source.id, card: source.card ?? null, facts: eff.facts || [] };
}

// A batch: "set" effects first, then deltas. Delayed effects are scheduled unconditionally; their "when" is tested when they fall due.
function applyBatch(scn, w, items) {
  const out = [];
  for (const pass of ['set', 'delta']) {
    for (const { eff, source } of items) {
      if ((eff.set !== undefined) !== (pass === 'set')) continue;
      if (eff.delay) { w.pending.push({ round: w.round + eff.delay, eff: { ...eff, delay: 0 }, source }); continue; }
      if (!test(eff.when, w)) continue;
      out.push(applyEffect(scn, w, eff, source));
    }
  }
  return out;
}

function fireEvents(scn, w, phase) {
  const fired = [];
  for (const e of scn.events || []) {
    if ((e.phase || 'end') !== phase) continue;
    if (w.eventRounds[e.id] !== w.round || !test(e.when, w) || w.fired.events.includes(e.id)) continue;
    const applied = applyBatch(scn, w, (e.effects || []).map((eff) => ({ eff, source: { type: 'event', id: e.id } })));
    Object.assign(w.flags, e.sets || {});
    w.fired.events.push(e.id);
    fired.push({ id: e.id, name: e.name, summary: e.summary, description: e.description, facts: e.facts || [], applied, phase });
  }
  return fired;
}

// ------------------------------------------------------------------ phase 1: decision
export function beginRound(scn, s, optionId) {
  const w = clone(s);
  const decision = currentDecision(scn, w);
  const option = decision.options.find((o) => o.id === optionId);
  if (!option) throw new Error(`Option "${optionId}" is not on the table in round ${w.round}`);
  w.turnStart = { meters: { ...w.meters }, signals: { ...w.signals } };
  w.now = option.id;
  w.optionObj = clone(option);
  w.optionName = option.name;
  w.played.push({ id: option.id, round: w.round });
  const base = scn.decisions.find((d) => d.id === decision.id);
  if (!base || base.once !== false) w.usedDecisions.push(decision.id);
  if (option.alternative) w.alternative = option.alternative;
  w.actions = [];

  const startEvents = fireEvents(scn, w, 'start');
  // Delayed effects that fall due now, and ongoing effects of options chosen in earlier rounds.
  const due = w.pending.filter((p) => p.round === w.round);
  w.pending = w.pending.filter((p) => p.round !== w.round);
  const carried = applyBatch(scn, w, due.map((p) => ({ eff: p.eff, source: { ...p.source, type: 'delayed' } })));
  const ongoingIds = [...new Set(w.played.filter((p) => p.round < w.round).map((p) => p.id))];
  for (const id of ongoingIds) {
    const o = optionById(scn, id);
    if (o) carried.push(...applyBatch(scn, w, (o.ongoing || []).map((eff) => ({ eff, source: { type: 'ongoing', id } }))));
  }
  // The decision. Conditions see the flags as they were before this option's own "sets".
  const decisionApplied = applyBatch(scn, w, (option.effects || []).map((eff) => ({ eff, source: { type: 'decision', id: option.id } })));
  Object.assign(w.flags, option.sets || {});
  w.view = { meters: { ...w.meters }, signals: { ...w.signals } };
  return { w, decision, option, startEvents, carried, decisionApplied };
}

// ------------------------------------------------------------------ phase 2: one agent acts
// raw: an action from live AI or a cached run (validated here); null = rule-based. Invalid raw actions fall back to rules.
export function actFor(scn, w, agent, raw = null, source = 'ai') {
  let res = raw ? normalizeAction(scn, agent, raw, w, source) : null;
  const problems = res ? [...res.problems] : [];
  let fallback = '';
  if (!res || !res.action) {
    if (raw) fallback = problems.join(' ') || 'Invalid reply.';
    res = { action: ruleAction(scn, w, agent), problems: [] };
  }
  const action = res.action;
  action.problems = problems;
  if (fallback) { action.fallback = fallback; action.source = 'rules-fallback'; }
  const lever = leverOf(agent, action.lever);
  // Project onto the working view so the NEXT agent sees this action's effects. The real meters change in finishRound().
  for (const e of action.effects) {
    const m = meterOf(scn, e.meter);
    w.view.meters[e.meter] = Math.max(m.min, Math.min(m.max, w.view.meters[e.meter] + e.delta));
  }
  if (lever?.sets) Object.assign(w.flags, lever.sets);
  action.signalChanges = [];
  for (const sg of lever?.signals || []) {
    const before = w.signals[sg.signal];
    const after = sg.set !== undefined ? sg.set : before + (sg.delta || 0);
    w.signals[sg.signal] = after;
    w.view.signals[sg.signal] = after;
    action.signalChanges.push({ signal: sg.signal, before, after });
  }
  action.moodAfter = agentScore(scn, agent, w.view.meters);
  w.actions.push(action);
  return action;
}

// ------------------------------------------------------------------ alerts (tripwires)
function valueOf(w, a) { return a.meter ? w.meters[a.meter] : w.signals[a.signal]; }
function breached(a, v) { return a.direction === 'above' ? v > a.threshold : v < a.threshold; }
function checkAlerts(scn, w, from, phase) {
  const alerts = [];
  for (const a of scn.assumptions || []) {
    const v0 = a.meter ? from.meters[a.meter] : from.signals[a.signal];
    const v1 = valueOf(w, a);
    const startV = a.meter ? w.startMeters[a.meter] : w.startSignals[a.signal];
    if (!breached(a, v0) && breached(a, v1)) {
      alerts.push({ assumption: a.id, level: a.meter && band(meterOf(scn, a.meter), v1) === 'red' ? 'red' : 'amber', value: v1, kind: 'crossed', phase });
      if (!w.fired.alerts.includes(a.id)) w.fired.alerts.push(a.id);
    } else if (phase === 'reactions' && w.round === 1 && breached(a, startV) && breached(a, v1) && !w.fired.alerts.includes(a.id)) {
      alerts.push({ assumption: a.id, level: 'amber', value: v1, kind: 'already', phase });
      w.fired.alerts.push(a.id);
    }
  }
  for (const m of scn.meters) {
    if ((scn.assumptions || []).some((a) => a.meter === m.id)) continue;
    if (band(m, from.meters[m.id]) !== 'red' && band(m, w.meters[m.id]) === 'red') alerts.push({ meter: m.id, level: 'red', value: w.meters[m.id], kind: 'meter', phase });
  }
  return alerts;
}

// Tripwires already breached before the first decision (shown in the opening briefing, not as round-1 consequences).
export function breachedAtStart(scn) {
  const s = createGame(scn);
  return (scn.assumptions || []).filter((a) => breached(a, valueOf(s, a))).map((a) => ({ assumption: a.id, value: valueOf(s, a) }));
}

// An instrument's own reading of its value, when the signal carries bands (holding / weakened / not holding).
// "below" bands are strict (below 6 = not holding); "above" bands include the line (70 or more = not holding).
export function bandStatus(def, v) {
  const b = def?.bands;
  if (!b || v === null || v === undefined) return null;
  const past = (x) => (b.worsens === 'below' ? v < x : v >= x);
  return past(b.notHolding) ? 'not holding' : past(b.weakened) ? 'weakened' : 'holding';
}

export function signalStatus(scn, w) {
  return (scn.assumptions || []).filter((a) => a.signal).map((a) => ({
    assumption: a.id, signal: a.signal, value: w.signals[a.signal], threshold: a.threshold, direction: a.direction, fired: breached(a, w.signals[a.signal]),
    band: bandStatus(signalOf(scn, a.signal), w.signals[a.signal]),
  }));
}

// ------------------------------------------------------------------ the domino chain and the "what changed" summary
const trimWords = (s, n) => { const w = String(s || '').split(/\s+/).filter(Boolean); return w.length > n ? w.slice(0, n).join(' ') + '…' : w.join(' '); };

function buildChain(scn, option, actions, worldFired) {
  const nodes = [{ id: 'player', kind: 'player', icon: option.icon || 'flag', label: trimWords(option.name, 5), reactsTo: [], impact: 0 }];
  for (const a of actions) {
    if (a.quiet && !a.effects.length) continue;
    const ag = agentOf(scn, a.agent);
    nodes.push({ id: a.agent, kind: 'agent', icon: ag.icon, label: a.chain, reactsTo: a.reactsTo, impact: a.impact });
  }
  for (const r of worldFired) nodes.push({ id: r.id, kind: 'world', icon: 'alert', label: r.label, reactsTo: r.reactsTo || [], impact: r.impact });
  return nodes;
}

// Every change in a round has one source: the player's decision, an earlier decision still paying or costing (delayed or
// ongoing effects), news (events), an agent's action, or a knock-on (world rule). Each meter's change is split by source,
// so a quarterly reset by news is not read as the agents' doing, and the domino chain shows only what the agents and
// knock-ons did. The deltas are the applied ones (after clamping), so the parts add up to the meter's change.
export const SOURCE_LABEL = { decision: 'your decision', earlier: 'earlier decisions', news: 'news', agent: 'agents', knockon: 'knock-on' };
function roundSources(scn, begun, actions, worldFired, endEvents) {
  const out = [{ cat: 'decision', who: 'Your decision', text: begun.option.name, applied: begun.decisionApplied }];
  const earlier = new Map();
  for (const ap of begun.carried) {
    if (!earlier.has(ap.sourceId)) earlier.set(ap.sourceId, { cat: 'earlier', who: 'Earlier decision', text: optionById(scn, ap.sourceId)?.name || ap.sourceId, applied: [] });
    earlier.get(ap.sourceId).applied.push(ap);
  }
  out.push(...earlier.values());
  for (const e of [...begun.startEvents, ...endEvents]) out.push({ cat: 'news', who: 'News', text: e.name, applied: e.applied });
  for (const a of actions) out.push({ cat: 'agent', who: agentOf(scn, a.agent)?.short || agentOf(scn, a.agent)?.name || a.agent, agent: a.agent, text: a.headline, applied: a.applied || [] });
  for (const f of worldFired) out.push({ cat: 'knockon', who: 'Knock-on', text: f.label, applied: f.applied || [] });
  for (const src of out) {
    src.applied = src.applied.filter((ap) => ap.kind === 'meter');
    src.impact = src.applied.reduce((x, ap) => x + impactOfDelta(meterOf(scn, ap.id), ap.delta), 0);
  }
  return out;
}

function describeChanges(scn, w, startMeters, sources) {
  const all = scn.meters.map((m) => {
    const from = startMeters[m.id];
    const to = w.meters[m.id];
    const parts = {};
    for (const src of sources) for (const ap of src.applied) if (ap.id === m.id) parts[src.cat] = (parts[src.cat] || 0) + ap.delta;
    for (const k of Object.keys(parts)) if (Math.abs(parts[k]) < 1e-9) delete parts[k];
    const chain = (parts.agent || 0) + (parts.knockon || 0);
    return { id: m.id, from, to, delta: to - from, impact: impactOfDelta(m, to - from), band: band(m, to), bandFrom: band(m, from), parts, chain, chainImpact: impactOfDelta(m, chain) };
  });
  const moved = all.filter((x) => Math.abs(x.impact) >= 0.01).sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
  // What the agents and knock-ons did to the meters (the end of the domino chain).
  const chainMoved = all.filter((x) => Math.abs(x.chainImpact) >= 0.01).sort((a, b) => Math.abs(b.chainImpact) - Math.abs(a.chainImpact));
  // Because: what cost the player most this round, whatever its source, with the meter each hit hardest.
  const because = sources.filter((src) => src.impact < -0.001).sort((a, b) => a.impact - b.impact).slice(0, 3).map((src) => {
    const top = [...src.applied].sort((x, y) => Math.abs(impactOfDelta(meterOf(scn, y.id), y.delta)) - Math.abs(impactOfDelta(meterOf(scn, x.id), x.delta)))[0];
    return { cat: src.cat, who: src.who, agent: src.agent || null, text: src.text, meter: top ? top.id : null, delta: top ? top.delta : 0 };
  });
  return { moved, chainMoved, because };
}

// ------------------------------------------------------------------ phase 3: world update
export function finishRound(scn, begun) {
  const { w, option } = begun;
  const r = w.round;
  const actions = w.actions;
  // World rules fire after all agents, on the projected state (later rules see earlier rules).
  const worldFired = [];
  for (const wr of scn.worldRules || []) {
    if (!test(wr.when, w)) continue;
    const effs = (wr.effects || []).filter((e) => test(e.when, w));
    for (const e of effs) {
      const m = meterOf(scn, e.meter);
      const cur = w.view.meters[e.meter];
      const next = e.set !== undefined ? e.set : cur + e.delta;
      w.view.meters[e.meter] = Math.max(m.min, Math.min(m.max, next));
    }
    Object.assign(w.flags, wr.sets || {});
    worldFired.push({ id: wr.id, label: wr.label || wr.id, text: wr.text || '', effects: effs, reactsTo: wr.reactsTo || [], facts: wr.facts || [], impact: playerImpact(scn, effs.filter((e) => e.delta !== undefined)) });
  }

  // Apply for real: agents in order, then each world rule. Same operations in the same order as the projection.
  const items = [];
  actions.forEach((a, i) => { for (const e of a.effects) items.push({ eff: { meter: e.meter, delta: e.delta, agent: a.agent }, source: { type: 'agent', id: a.agent, card: i } }); });
  const applied = applyBatch(scn, w, items);
  for (const a of actions) a.applied = [];
  for (const ap of applied) if (ap.card !== null && actions[ap.card]) actions[ap.card].applied.push(ap);
  for (const f of worldFired) f.applied = applyBatch(scn, w, f.effects.map((eff) => ({ eff: { ...eff, when: undefined }, source: { type: 'world', id: f.id } })));
  const afterAgents = { meters: { ...w.meters }, signals: { ...w.signals } };
  const alerts = checkAlerts(scn, w, w.turnStart, 'reactions');

  const endEvents = fireEvents(scn, w, 'end');
  const eventAlerts = checkAlerts(scn, w, afterAgents, 'event');
  const signals = signalStatus(scn, w);

  const agentScores = {};
  for (const ag of scn.agents) agentScores[ag.id] = { before: agentScore(scn, ag, w.turnStart.meters), after: agentScore(scn, ag, w.meters), start: w.startAgentScores[ag.id] };
  const chain = buildChain(scn, option, actions, worldFired);
  const situation = describeChanges(scn, w, w.turnStart.meters, roundSources(scn, begun, actions, worldFired, endEvents));

  const record = {
    round: r, optionId: option.id, option: { id: option.id, name: option.name, category: option.category, summary: option.summary, icon: option.icon },
    decision: { id: begun.decision.id, question: begun.decision.question, options: begun.decision.options.map((o) => ({ id: o.id, name: o.name, isNew: o.isNew })), gone: begun.decision.gone.map((o) => o.name) },
    startEvents: begun.startEvents, carried: begun.carried, decisionApplied: begun.decisionApplied,
    actions, worldRules: worldFired, chain, situation, alerts, events: endEvents, eventAlerts, signals, afterAgents, agentScores,
    metersStart: { ...w.turnStart.meters }, metersEnd: { ...w.meters }, signalsEnd: { ...w.signals },
  };
  const compact = actions.map((a) => ({ agent: a.agent, lever: a.lever, kind: a.kind, impact: a.impact, round: r }));
  w.lastOffered = begun.decision.options.map((o) => o.id);
  w.lastActions = compact;
  w.actionLog = [...w.actionLog, ...compact];
  delete w.now; delete w.turnStart; delete w.view; delete w.actions; delete w.optionObj; delete w.optionName;
  w.history.push(record);
  w.round = r + 1;
  return { state: w, record };
}

// Whole round with rule-based agents (used by simulations and the path search).
export function playRound(scn, s, optionId) {
  const begun = beginRound(scn, s, optionId);
  for (const agent of scn.agents) actFor(scn, begun.w, agent, null);
  return finishRound(scn, begun);
}

export function simulatePath(scn, path) {
  let s = createGame(scn);
  for (let t = 0; t < scn.decision.rounds; t++) {
    const id = path[t] ?? currentDecision(scn, s).options.find((o) => o.fallback)?.id ?? currentDecision(scn, s).options[0].id;
    s = playRound(scn, s, id).state;
  }
  return s;
}

// ------------------------------------------------------------------ score
// score = 100 × Σ wᵢ·nᵢ / Σ wᵢ, nᵢ = clamp((value − red) / (good − red), 0, 1)  (mirrored when lower is better)
export function score(scn, meters) {
  const parts = scn.meters.map((m) => {
    const v = meters[m.id];
    const red = m.red ?? (m.higherIsBetter ? m.min : m.max);
    const good = m.good ?? (m.higherIsBetter ? m.max : m.min);
    const n = norm(m, v);
    const w = scn.scoring?.weights?.[m.id] ?? 1;
    return { id: m.id, name: m.name, value: v, red, good, norm: n, weight: w };
  });
  const W = parts.reduce((a, p) => a + p.weight, 0) || 1;
  for (const p of parts) p.points = (100 * p.weight * p.norm) / W;
  return { total: Math.round(parts.reduce((a, p) => a + p.points, 0)), parts };
}

export { categoryOf };
