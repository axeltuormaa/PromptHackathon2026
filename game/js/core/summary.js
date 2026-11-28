// core/summary.js: the board summary for any scenario: score, an automatically simulated alternative path (exhaustive search),
// the chain reaction that hurt most, the agent that gained most at your expense, what you didn't see coming, signals to watch
// (with thresholds) and decision points. Pure functions.
import {
  createGame, playRound, simulatePath, score, test, meterOf, signalOf, agentOf, roundLabel, band, currentDecision, isOver, agentScore, optionById, bandStatus,
} from './engine.js';
import { impactOfDelta } from './base.js';

// ------------------------------------------------------------------ path search
// Every path through the option menus (at most four options for 3–4 rounds, so a few hundred rule-based simulations).
// Ties keep the earlier option, which is the more urgent one.
export function allPaths(scn) {
  const out = [];
  const dfs = (s, path) => {
    if (isOver(scn, s)) { out.push({ score: score(scn, s.meters).total, path, state: s }); return; }
    for (const o of currentDecision(scn, s).options) dfs(playRound(scn, s, o.id).state, [...path, o.id]);
  };
  dfs(createGame(scn), []);
  return out;
}
const strongest = (paths) => paths.reduce((b, p) => (!b || p.score > b.score ? p : b), null);
const weakest = (paths) => paths.reduce((b, p) => (!b || p.score < b.score ? p : b), null);
export function searchPaths(scn) { return strongest(allPaths(scn)); }

// The scenario in another world: same game, different starting flags (e.g. "no tariff deal").
export function inWorld(scn, world) {
  return { ...scn, initialFlags: { ...(scn.initialFlags || {}), ...(world.flags || {}) } };
}

// ------------------------------------------------------------------ compare and strengthen (step 6 of the challenge)
// For every opening card: the strongest and weakest follow-up in each world, the cards that strengthen it, the
// cards that appear in every strongest path (no-regret moves), and whether the top opening changes between worlds.
export function compareOpenings(scn, playerPath) {
  const worlds = (scn.worlds && scn.worlds.length ? scn.worlds : [{ id: 'base', label: 'As played', flags: {} }]);
  const openings = currentDecision(scn, createGame(scn)).options;
  const perWorld = worlds.map((w) => ({ world: w, paths: allPaths(inWorld(scn, w)) }));
  const name = (id) => optionById(scn, id)?.name || id;
  const rows = openings.map((o) => {
    const cells = perWorld.map(({ world, paths }) => {
      const mine = paths.filter((p) => p.path[0] === o.id);
      const best = strongest(mine);
      const worst = weakest(mine);
      return { world: world.id, best: best && { score: best.score, path: best.path, names: best.path.map(name) }, worst: worst && { score: worst.score, path: worst.path, names: worst.path.map(name) } };
    });
    const asWritten = scn.proposedPath?.[0] === o.id ? simulatePath(scn, scn.proposedPath) : null;
    const strengtheners = [...new Set(cells[0].best.path.slice(1).filter((id) => !['hold', 'review'].includes(id)))].map(name);
    return { id: o.id, name: o.name, alternative: o.alternative || null, cells, strengtheners, proposed: scn.proposedPath?.[0] === o.id, played: playerPath?.[0] === o.id,
      asWritten: asWritten ? { score: score(scn, asWritten.meters).total, names: scn.proposedPath.map(name) } : null };
  });
  // No-regret: cards in the strongest path of every opening, in every world.
  const sets = rows.flatMap((r) => r.cells.map((c) => new Set(c.best.path.slice(1))));
  const noRegret = [...sets[0] || []].filter((id) => !['hold', 'review'].includes(id) && sets.every((st) => st.has(id))).map((id) => ({ id, name: name(id) }));
  const tops = perWorld.map(({ world }, i) => {
    const r = rows.reduce((b, x) => (!b || x.cells[i].best.score > b.cells[i].best.score ? x : b), null);
    return { world, opening: r.name, id: r.id, score: r.cells[i].best.score };
  });
  return { worlds, rows, noRegret, tops, flips: new Set(tops.map((t) => t.id)).size > 1 };
}

// Where the score difference between two end states comes from, meter by meter.
export function scoreGap(scn, mine, theirs) {
  const a = score(scn, mine).parts;
  const b = score(scn, theirs).parts;
  return a.map((p, i) => ({ id: p.id, name: p.name, points: b[i].points - p.points })).filter((x) => Math.abs(x.points) >= 0.5).sort((x, y) => Math.abs(y.points) - Math.abs(x.points));
}

// Rough euros: meter differences times the scenario's documented run-rates (scenario.money).
export function inEuros(scn, mine, theirs) {
  const money = scn.money?.meters || {};
  return Object.entries(money).map(([id, m]) => {
    const def = meterOf(scn, id);
    if (!def) return null;
    const delta = theirs[id] - mine[id];
    return { id, name: def.name, delta, eur: delta * m.eurPerUnit * (def.higherIsBetter ? 1 : -1), per: m.per, basis: m.basis, rate: m.eurPerUnit, facts: m.facts || [] };
  }).filter((x) => x && Math.abs(x.eur) >= 1000);
}

// ------------------------------------------------------------------ tripwire audit
// For each signal tripwire with instrument bands: did it warn in time? Plus unowned assumptions and records that
// said "Armed" while the data was already past the line.
export function tripwireAudit(scn, s) {
  const breachedNow = (a, v) => (a.direction === 'above' ? v > a.threshold : v < a.threshold);
  const signals = scn.assumptions.filter((a) => a.signal && signalOf(scn, a.signal)?.bands).map((a) => {
    const def = signalOf(scn, a.signal);
    let firstBad = null;
    let firstFired = null;
    for (const h of s.history) {
      const v = h.signalsEnd[a.signal];
      if (firstBad === null && bandStatus(def, v) === 'not holding') firstBad = h.round;
      if (firstFired === null && breachedNow(a, v)) firstFired = h.round;
    }
    const v = s.signals[a.signal];
    const bandNow = bandStatus(def, v);
    let verdict;
    let tone;
    if (firstBad && !firstFired) { verdict = `Never fired, though its own instrument said "not holding" from ${roundLabel(scn, firstBad)}.`; tone = 'bad'; }
    else if (firstBad && firstFired > firstBad) { verdict = `Fired in ${roundLabel(scn, firstFired)}, after its own instrument said "not holding" in ${roundLabel(scn, firstBad)}.`; tone = 'bad'; }
    else if (firstFired) { verdict = `Fired in ${roundLabel(scn, firstFired)}.`; tone = 'ok'; }
    else if (bandNow === 'weakened') { verdict = 'Quiet while its instrument reads "weakened".'; tone = 'warn'; }
    else { verdict = 'Quiet; its instrument reads "holding".'; tone = 'ok'; }
    return { id: a.id, name: def.name, value: `${fmtVal(def, v)}${def.unit === '%' ? '%' : ` ${def.unit}`}`, band: bandNow, bandText: def.bands.text || '', threshold: thresholdText(scn, a), fired: !!firstFired, verdict, tone, better: a.better || '', owner: a.owner || '', statement: a.statement, facts: [...new Set([...(a.facts || []), ...(def.bands.facts || [])])] };
  });
  const unowned = scn.assumptions.filter((a) => !a.owner).map((a) => a.statement);
  const stale = scn.assumptions.filter((a) => a.meter && /^armed/i.test(a.recordedStatus || '') && s.history[0] && [...s.history[0].alerts, ...s.history[0].eventAlerts].some((al) => al.assumption === a.id))
    .map((a) => ({ name: meterOf(scn, a.meter).name, record: a.recordedStatus, owner: a.owner || '', facts: a.facts || [] }));
  return { signals, unowned, stale };
}

// ------------------------------------------------------------------ calibration: the team's calls before each reveal
// Each call is a forecast that it happens with the stated confidence; Brier = mean((p − outcome)²), 0 is perfect.
export function calibration(s) {
  const calls = [];
  for (const h of s.history) {
    const c = h.call;
    if (!c) continue;
    if (c.hitAgent !== null && c.hitAgent !== undefined) calls.push({ round: h.round, kind: 'agent', p: c.conf / 100, hit: c.hitAgent });
    if (c.hitMeter !== null && c.hitMeter !== undefined) calls.push({ round: h.round, kind: 'meter', p: c.conf / 100, hit: c.hitMeter });
  }
  if (!calls.length) return null;
  const hits = calls.filter((c) => c.hit).length;
  const conf = calls.reduce((a, c) => a + c.p, 0) / calls.length;
  const brier = calls.reduce((a, c) => a + (c.p - (c.hit ? 1 : 0)) ** 2, 0) / calls.length;
  const rate = hits / calls.length;
  return { n: calls.length, hits, rate, conf, brier, over: conf - rate >= 0.15, under: rate - conf >= 0.15 };
}

// ------------------------------------------------------------------ before you commit (the three things to do)
function beforeCommit(scn, playerPath, cmp, audit) {
  const out = [];
  const mine = cmp.rows.find((r) => r.played) || cmp.rows.find((r) => r.proposed);
  if (mine) {
    const family = cmp.rows.filter((r) => r.alternative && r.alternative === mine.alternative);
    const best = (family.length ? family : [mine]).reduce((b, r) => (!b || r.cells[0].best.score > b.cells[0].best.score ? r : b), null);
    const cards = best.cells[0].best.names.filter((n, i) => !['hold', 'review'].includes(best.cells[0].best.path[i]));
    out.push({ title: `Play the strongest version of ${best.alternative ? 'this market choice' : 'your opening'}`, line: `${cards.join(' → ')}: ${best.cells[0].best.score}/100 in this model.`, kind: 'strengthen' });
  }
  if (cmp.noRegret.length) out.push({ title: `Do in every case: ${cmp.noRegret.map((x) => x.name).join(', ')}`, line: `It is in the strongest path of every opening${cmp.worlds.length > 1 ? `, in ${cmp.worlds.length === 2 ? 'both worlds' : 'every world'} tested (${cmp.worlds.map((w) => w.label).join(' / ')})` : ''}.`, kind: 'noregret' });
  const quiet = audit.signals.filter((x) => x.tone === 'bad');
  if (quiet.length || audit.unowned.length) {
    out.push({ title: `Fix the tripwires before the money is spent`, line: [quiet.length ? `${quiet.length} of ${audit.signals.length} would not have warned you in time (${quiet.map((x) => x.name).join(', ')})` : '', audit.unowned.length ? `${audit.unowned.length} tripwire${audit.unowned.length > 1 ? 's have' : ' has'} no owner` : ''].filter(Boolean).join('; ') + '.', kind: 'tripwires' });
  }
  return out.slice(0, 3);
}
export const bestPath = (scn) => searchPaths(scn).path;
const samePath = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);

// The path that always holds course (or takes the first option when there is nothing to hold).
function holdPath(scn) {
  let s = createGame(scn);
  const path = [];
  while (!isOver(scn, s)) {
    const opts = currentDecision(scn, s).options;
    const o = s.round === 1 ? opts[0] : (opts.find((x) => x.fallback) || opts[0]);
    path.push(o.id);
    s = playRound(scn, s, o.id).state;
  }
  return path;
}

// ------------------------------------------------------------------ helpers
export function impactOf(scn, ap) {
  if (ap.kind !== 'meter') return 0;
  return impactOfDelta(meterOf(scn, ap.id), ap.delta);
}
function fmtVal(def, v) { return v === null || v === undefined ? '—' : (Math.round(v * 10 ** (def.decimals ?? 0)) / 10 ** (def.decimals ?? 0)).toFixed(def.decimals ?? 0); }
export function thresholdText(scn, a) {
  const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
  return `${a.direction === 'above' ? 'above' : 'below'} ${fmtVal(def, a.threshold)}${def.unit && def.unit.length < 4 ? def.unit : ' ' + def.unit}`;
}
const meterMoves = (scn, from, to) => scn.meters.map((m) => ({ id: m.id, name: m.name, from: from[m.id], to: to[m.id], delta: to[m.id] - from[m.id], impact: impactOfDelta(m, to[m.id] - from[m.id]) }));

// ------------------------------------------------------------------ findings
// The round whose agents compounded: the largest damage from actions that reacted to other agents (not just to the player).
function biggestChain(scn, s) {
  let best = null;
  for (const h of s.history) {
    const linked = [...h.actions.filter((a) => a.reactsTo.some((x) => x !== 'player') && a.impact < 0), ...h.worldRules.filter((r) => r.impact < 0)];
    const all = [...h.actions.filter((a) => a.impact < 0), ...h.worldRules.filter((r) => r.impact < 0)];
    const hurt = all.reduce((x, a) => x + a.impact, 0);
    const linkedHurt = linked.reduce((x, a) => x + a.impact, 0);
    const key = linkedHurt * 2 + (hurt - linkedHurt); // compounding counts double
    if (hurt < 0 && (!best || key < best.key)) best = { key, h, hurt, linked: linked.length };
  }
  if (!best) return null;
  const h = best.h;
  const nodes = h.chain.filter((n) => n.kind === 'player' || n.impact < 0 || n.reactsTo.some((x) => x !== 'player') || n.kind === 'world');
  // What the chain itself did: agents and knock-ons only (not the decision's own effects or news).
  const moves = (h.situation.chainMoved || meterMoves(scn, h.metersStart, h.metersEnd))
    .map((m) => (h.situation.chainMoved ? { id: m.id, name: meterOf(scn, m.id).name, delta: m.chain, impact: m.chainImpact } : m))
    .filter((m) => m.impact < -0.01).sort((a, b) => a.impact - b.impact).slice(0, 3);
  return {
    round: h.round, label: roundLabel(scn, h.round), option: h.option.name, nodes, moves, links: best.linked,
    steps: h.actions.filter((a) => a.impact < 0 || a.reactsTo.some((x) => x !== 'player')).map((a) => ({ agent: a.agent, headline: a.headline, reactsTo: a.reactsTo, quote: a.quote, why: a.why, effects: a.effects, facts: a.facts })),
    world: h.worldRules.filter((r) => r.impact < 0).map((r) => ({ label: r.label, text: r.text })),
  };
}

// The agent whose own score rose most over the game, with the move that cost you most.
function biggestWinner(scn, s) {
  const rows = scn.agents.map((a) => ({ agent: a, start: s.startAgentScores[a.id], end: agentScore(scn, a, s.meters) }));
  for (const r of rows) r.gain = r.end - r.start;
  rows.sort((a, b) => b.gain - a.gain);
  const top = rows[0];
  if (!top || top.gain <= 0) return { rows, top: null };
  let worst = null;
  for (const h of s.history) for (const a of h.actions) if (a.agent === top.agent.id && (!worst || a.impact < worst.a.impact)) worst = { a, h };
  return {
    rows,
    top: { id: top.agent.id, name: top.agent.name, start: top.start, end: top.end, gain: top.gain, objective: top.agent.objective,
      move: worst && worst.a.impact < 0 ? { round: roundLabel(scn, worst.h.round), headline: worst.a.headline, quote: worst.a.quote, why: worst.a.why, effects: worst.a.effects, facts: worst.a.facts } : null },
  };
}

function surprises(scn, s) {
  const out = [];
  for (const x of scn.insights || []) if (test(x.when, s)) out.push({ title: x.title, line: x.line || '', detail: x.detail || '', facts: x.facts || [], weight: 10 + (x.priority || 0) });
  for (const h of s.history) {
    for (const al of [...h.alerts, ...h.eventAlerts]) {
      if (!al.assumption) continue;
      const a = scn.assumptions.find((x) => x.id === al.assumption);
      const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
      out.push({
        title: `${def.name} broke a tripwire in ${roundLabel(scn, h.round)}`,
        line: `${a.statement}`,
        detail: `Threshold: ${thresholdText(scn, a)}. Value: ${fmtVal(def, al.value)}. Decision affected: ${a.decision || 'not recorded'}. Owner: ${a.owner || 'no owner recorded'}.${a.recordedStatus ? ` The record said: "${a.recordedStatus}".` : ''}`,
        facts: a.facts, weight: al.kind === 'already' ? 3 : al.level === 'red' ? 6 : 5,
      });
    }
  }
  // The single most damaging agent action.
  let worst = null;
  for (const h of s.history) for (const a of h.actions) if (!worst || a.impact < worst.a.impact) worst = { a, h };
  if (worst && worst.a.impact < 0) {
    out.push({ title: `${worst.a.agentName} hurt more than expected`, line: `“${worst.a.quote}”`, detail: `${roundLabel(scn, worst.h.round)}: ${worst.a.headline}. ${worst.a.why}`, facts: worst.a.facts || [], weight: 4 });
  }
  for (const h of s.history) for (const e of h.events) {
    const imp = e.applied.reduce((a, ap) => a + impactOf(scn, ap), 0);
    if (imp < -0.02) out.push({ title: `${e.name}`, line: e.summary || '', detail: e.description || '', facts: e.facts, weight: 4 + Math.min(3, -imp * 20) });
  }
  for (const a of scn.assumptions.filter((x) => x.signal)) {
    const v = s.signals[a.signal];
    const fired = a.direction === 'above' ? v > a.threshold : v < a.threshold;
    const moved = v !== s.startSignals[a.signal];
    if (!fired && moved) out.push({ title: `The ${signalOf(scn, a.signal).name.toLowerCase()} tripwire never fired`, line: `It moved to ${fmtVal(signalOf(scn, a.signal), v)} but the rule waits for ${thresholdText(scn, a)}.`, detail: a.statement, facts: a.facts, weight: 3.5 });
  }
  const unowned = scn.assumptions.filter((a) => !a.owner);
  if (unowned.length) out.push({ title: `${unowned.length} assumption${unowned.length > 1 ? 's have' : ' has'} no owner`, line: 'Nobody is charged with saying when it breaks.', detail: unowned.map((a) => a.statement).join(' · '), facts: unowned.flatMap((a) => a.facts), weight: 2 });
  const seen = new Set();
  return out.sort((a, b) => b.weight - a.weight).filter((x) => (seen.has(x.title) ? false : seen.add(x.title))).slice(0, 3);
}

function signalsToWatch(scn, s) {
  return scn.assumptions.map((a) => {
    const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
    const v = a.meter ? s.meters[a.meter] : s.signals[a.signal];
    const fired = a.direction === 'above' ? v > a.threshold : v < a.threshold;
    return { name: def.name, statement: a.statement, threshold: thresholdText(scn, a), value: `${fmtVal(def, v)} ${def.unit}`.trim(), fired, owner: a.owner || 'No owner', facts: a.facts, decision: a.decision || '', band: a.signal ? bandStatus(def, v) : null, better: a.better || '' };
  });
}

function decisionPoints(scn, s) {
  const out = (scn.decisionPoints || []).map((x) => ({ ...x, facts: x.facts || [] }));
  for (const h of s.history) {
    for (const al of h.alerts.filter((x) => x.assumption && x.kind === 'crossed')) {
      const a = scn.assumptions.find((x) => x.id === al.assumption);
      out.push({ when: roundLabel(scn, h.round), what: `Revisit ${a.decision || 'the linked decision'}: ${a.statement}`, facts: a.facts });
    }
    for (const e of h.events) out.push({ when: `End of ${roundLabel(scn, h.round)}`, what: `Be ready for: ${e.name}.`, facts: e.facts });
  }
  // Cards that were on the table and passed over.
  const chosen = new Set(s.played.map((p) => p.id));
  const passed = new Map();
  for (const h of s.history) for (const o of h.decision.options) if (!chosen.has(o.id) && !['hold', 'review'].includes(o.id) && !passed.has(o.id)) passed.set(o.id, { round: h.round, name: o.name });
  for (const [id, p] of [...passed].slice(0, 3)) out.push({ when: roundLabel(scn, p.round), what: `"${p.name}" was on the table and was not taken: decide who owns it now.`, facts: optionById(scn, id)?.facts || [] });
  const seen = new Set();
  return out.filter((x) => (seen.has(x.when + x.what) ? false : seen.add(x.when + x.what))).slice(0, 10);
}

// ------------------------------------------------------------------ summary
export function buildSummary(scn, finalState, playerPath) {
  const you = { path: playerPath, state: finalState, score: score(scn, finalState.meters) };
  const found = searchPaths(scn);
  let other;
  if (!samePath(found.path, playerPath)) other = { label: 'Strongest path in this model', note: 'Every path through the option menus is simulated with the same rule-based agents; this is the one that ends with the highest score. It is the strongest under this model\'s assumptions, not a prediction: the comparison below shows what changes the ranking.', path: found.path };
  else if (scn.proposedPath && !samePath(scn.proposedPath, playerPath)) other = { label: 'The move as proposed', note: 'Your path is the best the search found; compared with the proposal as written.', path: scn.proposedPath };
  else other = { label: 'Holding course', note: 'Your path is the best the search found; compared with a game where you only make the opening decision and then hold course.', path: holdPath(scn) };
  other.state = simulatePath(scn, other.path);
  other.score = score(scn, other.state.meters);
  other.names = other.path.map((id) => optionById(scn, id)?.name || id);
  // Where the two paths first part ways, and what that changed.
  const idx = other.path.findIndex((id, i) => id !== playerPath[i]);
  const gaps = meterMoves(scn, you.state.meters, other.state.meters).filter((m) => Math.abs(m.impact) >= 0.02).sort((a, b) => b.impact - a.impact);
  const divergence = idx >= 0 ? { round: roundLabel(scn, idx + 1), yours: optionById(scn, playerPath[idx])?.name || playerPath[idx], theirs: optionById(scn, other.path[idx])?.name || other.path[idx], better: gaps.filter((g) => g.impact > 0).slice(0, 3) } : null;

  const compare = compareOpenings(scn, playerPath);
  const audit = tripwireAudit(scn, finalState);
  return {
    you, other, divergence, compare, audit, calibration: calibration(finalState),
    before: beforeCommit(scn, playerPath, compare, audit),
    gap: scoreGap(scn, you.state.meters, other.state.meters),
    euros: inEuros(scn, you.state.meters, other.state.meters),
    chain: biggestChain(scn, finalState),
    winner: biggestWinner(scn, finalState),
    surprises: surprises(scn, finalState),
    signals: signalsToWatch(scn, finalState),
    decisions: decisionPoints(scn, finalState),
    formula: formulaText(scn),
  };
}

export function formulaText(scn) {
  const w = scn.meters.map((m) => `${m.name} ×${scn.scoring?.weights?.[m.id] ?? 1}`).join(', ');
  return `Score = 100 × Σ(weight × n) ÷ Σ weight, where n = clamp((end value − red line) ÷ (healthy value − red line), 0, 1). Weights: ${w}.`;
}

export { band };
