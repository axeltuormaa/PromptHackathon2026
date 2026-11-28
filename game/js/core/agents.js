// core/agents.js: the six fixed agent slots, the generic rule-based behaviour, action validation/clamping, agent scores
// and the context handed to a live AI agent. No DOM, no company-specific code.
//
// An agent ACTION is the one structure every mode produces (rules, templates, live AI, cached AI):
//   { agent, lever, headline, quote, why, effects:[{meter, delta}], reactsTo:[agent ids | "player"], facts:[ids], confidence, source }
// normalizeAction() is the single gate: unknown levers are rejected, effects are limited to the lever's meters and CLAMPED to
// the lever's min/max, text is trimmed, reactsTo is limited to agents that already acted this round.

import { LIMITS } from './limits.js';
import { meterOf, signalOf, agentOf, leverOf, band, norm, impactOfDelta, test, roundLabel } from './base.js';

// ------------------------------------------------------------------ the six slots (fixed order = order of action)
export const CATEGORIES = [
  { id: 'competitors', side: 'outside', label: 'Competitors', icon: 'swords', short: 'Rivals',
    objective: 'Win share and protect their own margin.',
    help: 'Rivals who answer your move: match or undercut price, shorten lead times, poach key accounts, copy what works.',
    kinds: ['undercut', 'match', 'leadtime', 'poach', 'copy'] },
  { id: 'legislation', side: 'outside', label: 'Legislation / regulators', icon: 'scale', short: 'Regulators',
    objective: 'Protect local industry and the public interest.',
    help: 'Governments and regulators: tariffs, local-content rules, approvals, investigations and delays.',
    kinds: ['tariff', 'local_content', 'approvals', 'investigation', 'delay'] },
  { id: 'customers', side: 'outside', label: 'Customers', icon: 'cart', short: 'Customers',
    objective: 'Lowest total cost and supply security.',
    help: 'Customers who ask for price protection, demand discounts, switch supplier, follow a large customer or delay orders.',
    kinds: ['price_protection', 'discount_demand', 'switch', 'follow_leader', 'delay_orders'] },
  { id: 'employees', side: 'inside', label: 'Employees', icon: 'people', short: 'Employees',
    objective: 'Job security, fair pay and a manageable workload.',
    help: 'Your own people: resign, move teams, slow down, leak rumours or refuse relocation. Key people leaving take skills with them.',
    kinds: ['resign', 'move_teams', 'slow_down', 'rumours', 'refuse_relocation'] },
  { id: 'sales', side: 'inside', label: 'Sales teams', icon: 'megaphone', short: 'Sales',
    objective: 'Maximise their own bonus under the current incentive plan.',
    help: 'Sellers follow their pay: discount to hit volume, chase the market that pays best, ignore the one that does not, sandbag forecasts.',
    kinds: ['discount', 'chase_market', 'ignore_market', 'sandbag'] },
  { id: 'operations', side: 'inside', label: 'Operations', icon: 'gear', short: 'Operations',
    objective: 'Protect plant capacity, service quality and delivery promises.',
    help: 'Plants and service: re-allocate hours and engineers, refuse new load, delay shipments, cut service coverage.',
    kinds: ['reallocate', 'refuse_load', 'delay_shipments', 'cut_service'] },
];
export const AGENT_IDS = CATEGORIES.map((c) => c.id);
export const categoryOf = (id) => CATEGORIES.find((c) => c.id === id);
export const HOLD_LEVER = { id: 'hold', kind: 'hold', name: 'Watch and wait', summary: 'No move this round.', effects: [] };

// Default wording per lever kind (used when a scenario lever has no text of its own). Placeholders:
// {agent} {company} {option} (the player's decision) {target} (the agent reacted to) {meter} (first meter touched)
export const KIND_TEXT = {
  hold: { headline: '{agent} watches and waits', quote: 'We hold for now and keep our options open.', why: 'Nothing in this round makes a move worth its cost.' },
  undercut: { headline: '{agent} undercuts on price', quote: 'We will beat their price where it counts.', why: 'A price gap wins deals while {company} is stretched.' },
  match: { headline: '{agent} matches the move', quote: 'Whatever they do on price, we match it.', why: 'Matching keeps their share without starting a bigger fight.' },
  leadtime: { headline: '{agent} promises faster delivery', quote: 'We can deliver faster. Ask them about their lead times.', why: 'Short lead times win deals when {company} cannot deliver.' },
  poach: { headline: '{agent} goes after key accounts', quote: 'Their best accounts are ready to talk.', why: 'Winning a key account now costs less than winning it later.' },
  copy: { headline: '{agent} copies the move', quote: 'Good idea. We will do the same, cheaper.', why: 'Copying a proven move is cheaper than inventing one.' },
  tariff: { headline: '{agent} changes the tariff', quote: 'Our duty stays as it is, or goes up.', why: 'Tariffs protect local industry and give leverage in talks.' },
  local_content: { headline: '{agent} tightens local-content rules', quote: 'Foreign suppliers will need local production.', why: 'Local-content rules move jobs and value to local industry.' },
  approvals: { headline: '{agent} slows the approvals', quote: 'Every application gets a full review.', why: 'A slow review protects local firms and the public interest.' },
  investigation: { headline: '{agent} opens an investigation', quote: 'We are looking into these prices.', why: 'Scrutiny shows the public interest is being watched.' },
  delay: { headline: '{agent} delays the decision', quote: 'Not this quarter. We need more time.', why: 'Delay keeps their options open at no cost to them.' },
  price_protection: { headline: '{agent} ask for price protection', quote: 'We ordered at one price. We want it in writing.', why: 'Price protection lowers their total cost and the risk of a surprise.' },
  discount_demand: { headline: '{agent} demand a discount', quote: 'A rival offers less. Match it or we move.', why: 'A credible alternative is the best leverage on price.' },
  switch: { headline: '{agent} switch supplier', quote: 'We have signed with someone else.', why: 'Switching secures supply at a price they accept.' },
  follow_leader: { headline: '{agent} follow the largest customer', quote: 'If they leave, so do we.', why: 'Following the biggest customer is the safest way to avoid being left behind.' },
  delay_orders: { headline: '{agent} delay their orders', quote: 'We will order when the price is clear.', why: 'Waiting costs them nothing and may lower the price.' },
  resign: { headline: '{agent} lose key people', quote: 'I have another offer, and a better schedule.', why: 'Leaving protects their pay and workload; the skills go with them.' },
  move_teams: { headline: '{agent} move to other teams', quote: 'I would rather work on something with a future.', why: 'A move protects their job security without leaving the company.' },
  slow_down: { headline: '{agent} slow down', quote: 'We are at the limit. No more overtime.', why: 'Protecting their workload is the only lever they have.' },
  rumours: { headline: '{agent} spread rumours', quote: 'Have you heard what they plan for us?', why: 'Rumours push management to clarify job security.' },
  refuse_relocation: { headline: '{agent} refuse to relocate', quote: 'My family stays where it is.', why: 'Refusing protects their life outside work.' },
  discount: { headline: '{agent} discount to hit volume', quote: 'I need the volume. A bigger discount closes it.', why: 'Volume pays their bonus; margin does not.' },
  chase_market: { headline: '{agent} chase the market that pays', quote: 'The plan pays more there, so that is where I sell.', why: 'The incentive plan pays more for that market.' },
  ignore_market: { headline: '{agent} ignore the market that does not pay', quote: 'That market does not pay. My time goes elsewhere.', why: 'Time spent where the plan does not pay is time lost from their bonus.' },
  sandbag: { headline: '{agent} sandbag the forecast', quote: 'Next quarter looks tough. I will keep the forecast low.', why: 'A low forecast makes the target easy to beat and the bonus safe.' },
  reallocate: { headline: '{agent} re-allocate hours and engineers', quote: 'We move the hours to where the orders are.', why: 'Moving hours protects the delivery promise, at a cost elsewhere.' },
  refuse_load: { headline: '{agent} refuse new load', quote: 'We are full. Nothing new until the backlog clears.', why: 'Refusing load protects capacity and service quality.' },
  delay_shipments: { headline: '{agent} delay shipments', quote: 'The last orders will ship late. We cannot do more.', why: 'A late shipment is better than a bad one.' },
  cut_service: { headline: '{agent} cut service coverage', quote: 'We cannot cover everything. Some accounts wait.', why: 'Cutting coverage frees people for the most urgent work.' },
};

// Short labels for the domino chain strip ("rival cuts price → sales discounts → margin falls").
export const KIND_CHAIN = {
  hold: 'stays quiet', undercut: 'rival cuts price', match: 'rival matches', leadtime: 'rival promises speed', poach: 'rival poaches accounts', copy: 'rival copies the move',
  tariff: 'tariff changes', local_content: 'local-content rule', approvals: 'approvals slow down', investigation: 'investigation opens', delay: 'decision delayed',
  price_protection: 'customers want a price lock', discount_demand: 'customers demand a discount', switch: 'customer switches', follow_leader: 'customers follow the leader', delay_orders: 'orders delayed',
  resign: 'key people leave', move_teams: 'people move teams', slow_down: 'team slows down', rumours: 'rumours spread', refuse_relocation: 'relocation refused',
  discount: 'sales discounts', chase_market: 'sales chase the best-paid market', ignore_market: 'sales ignore the weak market', sandbag: 'forecasts sandbagged',
  reallocate: 'hours re-allocated', refuse_load: 'operations refuse load', delay_shipments: 'shipments delayed', cut_service: 'service coverage cut',
};

const fill = (s, v) => String(s || '').replace(/\{(\w+)\}/g, (_, k) => (v[k] !== undefined ? v[k] : `{${k}}`));
const words = (s, n) => { const w = String(s || '').trim().split(/\s+/).filter(Boolean); return w.length > n ? w.slice(0, n).join(' ') : w.join(' '); };
const oneSentence = (s, max) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^.*?[.!?](?=\s|$)/);
  const first = m ? m[0] : t;
  return first.length > max ? first.slice(0, max - 1).trimEnd() + '…' : first;
};
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

// ------------------------------------------------------------------ agent score ("mood")
// score = 100 × Σ wᵢ·nᵢ / Σ wᵢ over the meters the agent cares about; nᵢ is how good the meter is for the PLAYER (0..1),
// mirrored when the agent wants it to go DOWN. So a competitor is happy when your win rate is low.
export function agentScore(scn, agent, meters) {
  const cares = (agent.cares || []).filter((c) => meterOf(scn, c.meter));
  if (!cares.length) return 50;
  const W = cares.reduce((a, c) => a + (c.weight || 0), 0) || 1;
  let sum = 0;
  for (const c of cares) {
    const n = norm(meterOf(scn, c.meter), meters[c.meter]);
    sum += (c.weight || 0) * (c.wants === 'down' ? 1 - n : n);
  }
  return Math.round((100 * sum) / W);
}

// ------------------------------------------------------------------ normalisation (the single gate for every action)
export function playerImpact(scn, effects) {
  return effects.reduce((a, e) => a + (meterOf(scn, e.meter) ? impactOfDelta(meterOf(scn, e.meter), e.delta) : 0), 0);
}

// raw: any object that looks like an action. Returns { action, problems }; action is null when unusable.
export function normalizeAction(scn, agent, raw, w, source = 'rules') {
  const problems = [];
  if (!raw || typeof raw !== 'object') return { action: null, problems: ['The reply is not an object.'] };
  const lever = leverOf(agent, raw.lever ?? raw.action);
  if (!lever) return { action: null, problems: [`Unknown lever "${raw.lever ?? raw.action}" for ${agent.id}.`] };
  const target = (raw.reactsTo || raw.reacts_to || []).find?.((x) => x !== 'player' && (w.actions || []).some((a) => a.agent === x));
  const vars = {
    agent: agent.name, company: scn.company.name, option: w.optionName || '', target: target ? agentOf(scn, target)?.name || target : 'them',
    meter: meterOf(scn, lever.effects?.[0]?.meter)?.name || '',
  };
  const kt = KIND_TEXT[lever.kind] || KIND_TEXT.hold;
  const headline = words(fill(raw.headline || lever.headline || kt.headline, vars), LIMITS.maxHeadlineWords);
  const quote = oneSentence(fill(raw.quote || lever.quote || kt.quote, vars), LIMITS.maxQuoteChars);
  const why = oneSentence(fill(raw.why ?? raw.why_it_benefits_them ?? lever.why ?? kt.why, vars), LIMITS.maxWhyChars);
  if (!raw.headline) problems.push('No headline: used the lever default.');
  if (!raw.quote) problems.push('No quote: used the lever default.');

  const limits = new Map((lever.effects || []).map((e) => [e.meter, e]));
  const effects = [];
  const clamped = [];
  for (const e of (Array.isArray(raw.effects) ? raw.effects : []).slice(0, LIMITS.maxEffectsPerAction)) {
    const lim = limits.get(e?.meter);
    if (!lim || !isNum(e.delta)) { problems.push(`Effect on "${e?.meter}" is not allowed for lever ${lever.id}; dropped.`); continue; }
    const lo = lim.min ?? 0;
    const hi = lim.max ?? 0;
    const delta = Math.max(lo, Math.min(hi, e.delta));
    if (delta !== e.delta) clamped.push(`${e.meter} ${e.delta} → ${Math.round(delta * 100) / 100}`);
    if (delta !== 0 && !effects.some((x) => x.meter === e.meter)) effects.push({ meter: e.meter, delta });
  }
  const earlier = new Set((w.actions || []).map((a) => a.agent));
  let reactsTo = [...new Set((Array.isArray(raw.reactsTo || raw.reacts_to) ? (raw.reactsTo || raw.reacts_to) : []).filter((x) => x === 'player' || earlier.has(x)))];
  if (!reactsTo.length && lever.kind !== 'hold') reactsTo = ['player'];
  const factIds = new Set((scn.facts || []).map((f) => f.id));
  const facts = (Array.isArray(raw.facts || raw.fact_ids) ? (raw.facts || raw.fact_ids) : []).filter((id) => factIds.has(id)).slice(0, 6);
  const action = {
    agent: agent.id, agentName: agent.name, category: agent.category || agent.id, lever: lever.id, kind: lever.kind, leverName: lever.name,
    headline, quote, why, chain: words(raw.chain || lever.chain || KIND_CHAIN[lever.kind] || lever.name, 6), effects, reactsTo, facts, confidence: isNum(raw.confidence) ? Math.max(0, Math.min(1, raw.confidence)) : 0.7,
    source, clamped, quiet: lever.kind === 'hold' || (!effects.length && !(lever.sets && Object.keys(lever.sets).length)),
  };
  action.impact = playerImpact(scn, effects);
  return { action, problems };
}

// ------------------------------------------------------------------ rule-based behaviour
// Order: the first scenario rule whose "when" holds, else a generic template for the agent's category.
export function ruleAction(scn, w, agent) {
  for (const r of agent.rules || []) {
    if (!test(r.when, w)) continue;
    const { action } = normalizeAction(scn, agent, {
      lever: r.lever, headline: r.headline, quote: r.quote, why: r.why, chain: r.chain, effects: r.effects, reactsTo: r.reactsTo, facts: r.facts, confidence: r.confidence ?? 0.9,
    }, w, 'rules');
    if (action) { action.ruleId = r.id || null; return action; }
  }
  return genericAction(scn, w, agent);
}

function makeCtx(scn, w, agent) {
  const opt = w.optionObj || { category: 'other' };
  const acts = w.actions || [];
  const by = (id) => acts.find((a) => a.agent === id) || null;
  const view = w.view || w;
  const low = (role) => scn.meters.some((m) => m.role === role && band(m, view.meters[m.id]) !== 'green');
  const redOf = (role) => scn.meters.some((m) => m.role === role && band(m, view.meters[m.id]) === 'red');
  const kindIn = (a, ks) => !!a && ks.includes(a.kind);
  const anyOf = (ids, ks) => ids.map(by).find((a) => kindIn(a, ks)) || null;
  return { scn, w, agent, opt, cat: opt.category || 'other', acts, by, low, redOf, kindIn, anyOf, last: (id) => (w.lastActions || []).find((a) => a.agent === id) || null };
}

const PRESSURE = ['undercut', 'match', 'leadtime', 'poach', 'copy'];
const GENERIC = {
  competitors: [
    { kind: 'poach', when: (c) => c.low('customer') || c.low('market'), size: (c) => (c.redOf('customer') || c.redOf('market') ? 2 : 1) },
    { kind: 'leadtime', when: (c) => c.low('operations') },
    { kind: 'undercut', when: (c) => ['pricing', 'growth', 'decision', 'partner'].includes(c.cat), size: (c) => (c.low('growth') ? 2 : 1) },
    { kind: 'copy', when: (c) => ['service', 'people', 'operations', 'cost'].includes(c.cat) },
  ],
  legislation: [
    { kind: 'approvals', when: (c) => ['growth', 'decision', 'partner'].includes(c.cat) },
    { kind: 'investigation', when: (c) => c.cat === 'pricing' },
    { kind: 'local_content', when: (c) => ['cost', 'operations'].includes(c.cat) },
    { kind: 'delay', when: (c) => ['service', 'people'].includes(c.cat) && c.low('growth') },
  ],
  customers: [
    { kind: 'discount_demand', when: (c) => !!c.anyOf(['competitors'], PRESSURE), size: (c) => (c.low('customer') ? 2 : 1), reacts: (c) => [c.anyOf(['competitors'], PRESSURE).agent] },
    { kind: 'price_protection', when: (c) => c.kindIn(c.by('legislation'), ['tariff', 'local_content', 'investigation']) || c.cat === 'pricing', reacts: (c) => (c.by('legislation') && !c.by('legislation').quiet ? ['legislation'] : ['player']) },
    { kind: 'follow_leader', when: (c) => c.kindIn(c.last('customers'), ['switch', 'discount_demand', 'follow_leader']), reacts: () => ['customers'], size: () => 1 },
    { kind: 'switch', when: (c) => c.low('customer') && c.low('operations'), size: () => 2 },
    { kind: 'delay_orders', when: (c) => c.cat === 'cost' && c.low('customer') },
  ],
  employees: [
    { kind: 'resign', when: (c) => c.low('people') && ['cost', 'growth'].includes(c.cat), size: (c) => (c.redOf('people') ? 2 : 1) },
    { kind: 'slow_down', when: (c) => ['growth', 'operations', 'cost'].includes(c.cat) },
    { kind: 'rumours', when: (c) => !!c.anyOf(['customers', 'legislation'], ['switch', 'discount_demand', 'tariff', 'local_content']), reacts: (c) => [c.anyOf(['customers', 'legislation'], ['switch', 'discount_demand', 'tariff', 'local_content']).agent] },
    { kind: 'move_teams', when: (c) => c.low('people') },
  ],
  sales: [
    { kind: 'discount', when: (c) => !!c.anyOf(['customers', 'competitors'], ['discount_demand', 'switch', 'undercut', 'match', 'poach']), size: (c) => (c.low('growth') ? 2 : 1), reacts: (c) => [c.anyOf(['customers', 'competitors'], ['discount_demand', 'switch', 'undercut', 'match', 'poach']).agent] },
    { kind: 'chase_market', when: (c) => c.low('people') },
    { kind: 'sandbag', when: (c) => c.low('growth') },
    { kind: 'ignore_market', when: (c) => c.cat === 'growth' && c.redOf('people') },
  ],
  operations: [
    { kind: 'delay_shipments', when: (c) => !!c.anyOf(['employees'], ['resign', 'slow_down', 'move_teams', 'refuse_relocation']), reacts: (c) => [c.anyOf(['employees'], ['resign', 'slow_down', 'move_teams', 'refuse_relocation']).agent], size: (c) => (c.low('operations') ? 2 : 1) },
    { kind: 'refuse_load', when: (c) => !!c.anyOf(['sales'], ['discount']) || (c.cat === 'growth' && c.low('operations')), reacts: (c) => (c.anyOf(['sales'], ['discount']) ? ['sales'] : ['player']) },
    { kind: 'cut_service', when: (c) => c.cat === 'cost' || c.redOf('operations'), size: () => 1 },
    { kind: 'reallocate', when: (c) => c.low('operations') },
  ],
};

function leverFor(agent, kind) { return (agent.levers || []).find((l) => l.kind === kind) || null; }

function leverDefaults(lever, size) {
  return (lever.effects || []).map((e) => {
    const base = isNum(e.delta) ? e.delta : (Math.abs(e.min ?? 0) >= Math.abs(e.max ?? 0) ? (e.min ?? 0) / 2 : (e.max ?? 0) / 2);
    return { meter: e.meter, delta: base * size };
  });
}

export function genericAction(scn, w, agent) {
  const c = makeCtx(scn, w, agent);
  for (const rule of GENERIC[agent.category || agent.id] || []) {
    if (!rule.when(c)) continue;
    const lever = leverFor(agent, rule.kind);
    if (!lever) continue;
    const size = Math.min(LIMITS.genericSize2, rule.size ? rule.size(c) : 1);
    const reacts = rule.reacts ? rule.reacts(c) : ['player'];
    const { action } = normalizeAction(scn, agent, { lever: lever.id, effects: leverDefaults(lever, size), reactsTo: reacts, confidence: 0.6 }, w, 'template');
    if (action) { action.template = `${agent.category || agent.id}/${rule.kind}${size > 1 ? ' ×2' : ''}`; return action; }
  }
  const { action } = normalizeAction(scn, agent, { lever: 'hold', reactsTo: [], confidence: 0.6 }, w, 'template');
  action.template = `${agent.category || agent.id}/hold`;
  return action;
}

// ------------------------------------------------------------------ live AI: what ONE agent is allowed to know
// Only this agent's private information, the state, the player's decision and the actions already taken this round.
export function agentContext(scn, w, agent) {
  const view = w.view || w;
  const facts = (agent.private?.facts || []).map((id) => (scn.facts || []).find((f) => f.id === id)).filter(Boolean)
    .map((f) => ({ id: f.id, label: f.label, value: f.value, unit: f.unit || '' }));
  const opt = w.optionObj || {};
  return {
    company: { name: scn.company.name, industry: scn.company.industry || '', description: scn.company.description || '' },
    round: w.round, roundLabel: roundLabel(scn, w.round), rounds: scn.decision.rounds,
    agent: {
      id: agent.id, category: agent.category || agent.id, name: agent.name, side: agent.side, objective: agent.objective,
      cares: (agent.cares || []).map((c) => ({ meter: c.meter, weight: c.weight, wants: c.wants || 'up' })),
      levers: (agent.levers || []).map((l) => ({ id: l.id, name: l.name, summary: l.summary || '', effects: (l.effects || []).map((e) => ({ meter: e.meter, min: e.min ?? 0, max: e.max ?? 0 })) })),
    },
    private: { notes: agent.private?.notes || [], facts },
    state: {
      meters: scn.meters.map((m) => ({ id: m.id, name: m.name, unit: m.unit || '', value: view.meters[m.id], red: m.red, amber: m.amber, good: m.good, higherIsBetter: m.higherIsBetter, min: m.min, max: m.max })),
      signals: (scn.signals || []).map((s) => ({ id: s.id, name: s.name, unit: s.unit || '', value: view.signals[s.id] })),
      flags: w.flags,
    },
    playerDecision: { id: opt.id, name: opt.name, summary: opt.summary || '', category: opt.category || 'other' },
    actionsSoFar: (w.actions || []).map((a) => ({ agent: a.agent, name: a.agentName, lever: a.lever, headline: a.headline, quote: a.quote, effects: a.effects })),
    canReactTo: ['player', ...(w.actions || []).map((a) => a.agent)],
    previousRounds: previousRounds(scn, w, agent),
  };
}

// Memory across quarters: the player's earlier decisions, the news, and the earlier actions this agent could have
// seen. Outside agents (competitors, regulators, customers) see only outside moves and their own; the company's
// internal moves (employees, sales, operations, knock-ons) stay inside it.
function previousRounds(scn, w, agent) {
  const inside = agent.side === 'inside';
  return (w.history || []).map((h) => ({
    round: roundLabel(scn, h.round),
    playerDecision: h.option?.name || h.optionId,
    news: [...(h.startEvents || []), ...(h.events || [])].map((e) => e.name),
    actions: (h.actions || []).filter((a) => inside || a.agent === agent.id || agentOf(scn, a.agent)?.side === 'outside')
      .filter((a) => !a.quiet || a.effects.length)
      .map((a) => ({ agent: a.agent, you: a.agent === agent.id, lever: a.lever, headline: a.headline })),
    ...(inside ? { knockOns: (h.worldRules || []).map((r) => r.label) } : {}),
  }));
}

// JSON schema the live-AI server asks the model to follow for ONE agent (structured outputs).
export const AI_ACTION_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['action', 'headline', 'quote', 'why_it_benefits_them', 'effects', 'reacts_to', 'fact_ids', 'confidence'],
  properties: {
    action: { type: 'string', description: 'The id of exactly one lever.' },
    headline: { type: 'string' }, quote: { type: 'string' }, why_it_benefits_them: { type: 'string' },
    effects: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['meter', 'delta'], properties: { meter: { type: 'string' }, delta: { type: 'number' } } } },
    reacts_to: { type: 'array', items: { type: 'string' } },
    fact_ids: { type: 'array', items: { type: 'string' } },
    confidence: { type: 'number' },
  },
};
export { signalOf };
