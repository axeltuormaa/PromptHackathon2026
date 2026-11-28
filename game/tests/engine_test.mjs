// Headless engine test (no browser). From the repository root on macOS:
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m game/tests/engine_test.mjs            (add "-- -v" to print every agent action)
import { normalizeScenario } from '../js/core/validate.js';
import { createGame, playRound, beginRound, actFor, finishRound, currentDecision, validateChoice, score, simulatePath, isOver } from '../js/core/engine.js';
import { normalizeAction, agentContext, AGENT_IDS } from '../js/core/agents.js';
import { buildSummary, searchPaths, inWorld, calibration } from '../js/core/summary.js';
import { buildScenarioFromDraft, newDraft } from '../js/wizard/model.js';

const rd = typeof readFile === 'function' ? readFile : read;
const out = print;
const ARGS = Array.from(typeof scriptArgs !== 'undefined' ? scriptArgs : (typeof arguments !== 'undefined' ? arguments : []));
const VERBOSE = ARGS.includes('-v');
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; out('  FAIL: ' + msg); } };

export function load(file) {
  const raw = JSON.parse(rd('game/scenarios/' + file));
  const r = normalizeScenario(raw.draftVersion ? buildScenarioFromDraft(raw.draft) : raw);
  for (const w of r.warnings) { out(`  warn ${w.path}: ${w.msg}`); failures++; }
  if (r.errors.length) { for (const e of r.errors) out(`  ERROR ${e.path}: ${e.msg}`); throw new Error(file + ' invalid'); }
  return r.scenario;
}

const R = (v) => Math.round(v * 10) / 10;
function play(scn, label, path) {
  let s = createGame(scn);
  out(`\n=== ${scn.company.name}: ${label}`);
  const records = [];
  for (const id of path) {
    const err = validateChoice(scn, s, id);
    if (err) throw new Error(`${label} round ${s.round}: ${err} (${id})`);
    const { state, record } = playRound(scn, s, id);
    out(`R${record.round} [${id}]  ${Object.entries(state.meters).map(([k, v]) => `${k} ${R(v)}`).join('  ')}`);
    for (const e of record.startEvents) out(`   ~ ${e.name}`);
    for (const a of record.actions) {
      out(`   - ${a.agent.padEnd(11)} ${a.lever.padEnd(16)} [${a.source}] ${a.effects.map((e) => `${e.meter}${e.delta > 0 ? '+' : ''}${R(e.delta)}`).join(' ')} <- ${a.reactsTo.join(',')}${VERBOSE ? `  "${a.quote}"` : ''}`);
      check(a.headline.split(/\s+/).length <= 12, `headline too long (${a.agent}): ${a.headline}`);
      check(a.quote && a.why && a.lever, `${a.agent} action is incomplete`);
      check(!a.clamped.length, `${a.agent} lever limits clamped a rule/template action: ${a.clamped}`);
    }
    for (const w of record.worldRules) out(`   * WORLD ${w.label}`);
    for (const al of record.alerts) out(`   ! ${al.kind} ${al.assumption || al.meter} ${al.level}`);
    check(record.actions.length === 6 && record.actions.map((a) => a.agent).join() === AGENT_IDS.join(), 'six agents act in the fixed order');
    records.push(record);
    s = state;
  }
  const sc = score(scn, s.meters);
  out(`SCORE ${sc.total}`);
  return { s, sc, records };
}

// ---------------------------------------------------------------- Vireon
const vireon = load('vireon.json');
check(vireon.agents.length === 6 && vireon.agents.map((a) => a.id).join() === AGENT_IDS.join(), 'Vireon has the six fixed agents');
const prop = play(vireon, 'proposal as written', vireon.proposedPath);
const r1 = prop.records[0];
const act = (rec, id) => rec.actions.find((a) => a.agent === id);
check(act(r1, 'sales').lever === 'chase_market' && act(r1, 'sales').effects.some((e) => e.meter === 'sea' && e.delta < 0), 'sales chase the US under the proposal (round 1)');
check(prop.records[0].metersEnd.alignment < 40, 'alignment is red after the SEA decision with the old plan');
check(act(r1, 'operations').lever === 'delay_shipments' && act(r1, 'operations').reactsTo.includes('employees'), 'Brno hours fall short: operations delay shipments, reacting to employees');
check(prop.s.fired.alerts.includes('brno-hours'), 'Brno tripwire fires');
check(prop.s.meters.brno < 400, 'Brno ends below its 400 h tripwire');
check(prop.records[1].actions.some((a) => a.agent === 'customers' && a.kind === 'switch' && a.effects.some((e) => e.meter === 'renewals' && e.delta < 0)), 'customers lapse after the surcharge (round 2)');
check(prop.records[2].actions.some((a) => a.agent === 'customers' && a.kind === 'switch'), 'a second protected customer lapses (round 3): the cascade');
const r2 = prop.records[1];
check(act(r2, 'sales').kind === 'discount' && act(r2, 'sales').reactsTo.includes('competitors'), 'compounding: rival undercuts -> sales discount (reads the earlier action)');
check(act(r2, 'operations').reactsTo.includes('sales'), 'compounding: sales discount -> operations refuse load');
check(r2.worldRules.some((w) => w.id === 'finance_tightens'), 'finance tightens approvals after discounting');
check(r2.chain.length >= 6, 'domino chain has several links');
check(prop.records.every((r) => r.actions.some((a) => a.reactsTo.some((x) => x !== 'player'))), 'every round has at least one action reacting to another agent');
check(prop.s.flags.deal && prop.s.signals.duty === 5 && prop.s.signals.prob === 66, 'tariff deal arrives and the duty falls');
check(prop.s.fired.alerts.indexOf('duty-tripwire') < 0, 'the proposal tripwires do not fire on the deal');

const strong = play(vireon, 'SEA with the plan rewritten and Brno fixed', ['budget_sea', 'incentives', 'brno_fix']);
check(strong.sc.total >= prop.sc.total + 12, `strengthened SEA path should score clearly better (${strong.sc.total} vs ${prop.sc.total})`);
check(!strong.s.history[1].actions.some((a) => a.agent === 'sales' && a.kind === 'discount'), 'a rewritten plan stops the discount spiral');
play(vireon, 'US spearhead then Brno fix', ['budget_us', 'brno_fix', 'ren_discount']);

// The December review is the regular window for pay: the strengthened proposal is a round-1 card, and a mid-year
// rewrite costs a quarter of friction.
const dec = play(vireon, 'SEA with pay rewritten in December, then Brno fixed', ['budget_sea_pay', 'brno_fix', 'hold']);
check(dec.records[0].metersEnd.alignment >= 60, 'pay rewritten in December: alignment is not red after round 1');
check(act(dec.records[0], 'sales').lever === 'chase_market' && dec.records[0].actions.find((a) => a.agent === 'sales').effects.some((e) => e.meter === 'sea' && e.delta > 0), 'with pay rewritten, sales go all in on SEA');
check(dec.sc.total >= prop.sc.total + 12, `the December package scores clearly better than the proposal (${dec.sc.total} vs ${prop.sc.total})`);
check(strong.records[1].decisionApplied.some((ap) => ap.id === 'alignment' && ap.set) && strong.records[2].carried.some((ap) => ap.id === 'alignment' && ap.delta > 0), 'a mid-year rewrite: friction now, settled next quarter');

// Attribution: each meter's change is split by source and the parts add up; news is not read as the agents' doing.
for (const r of [...prop.records, ...strong.records]) {
  for (const m of r.situation.moved) {
    const sum = Object.values(m.parts).reduce((a, b) => a + b, 0);
    check(Math.abs(sum - m.delta) < 1e-6, `${m.id} in round ${r.round}: parts add up to the change`);
  }
}
const ren3 = prop.records[2].situation.moved.find((m) => m.id === 'renewals');
check(ren3 && ren3.parts.news > 0 && ren3.parts.agent < 0, 'Q3 renewals: the new quarter base is news, the lapses are agents');
check(!prop.records[0].situation.chainMoved.some((m) => m.id === 'alignment'), 'the decision itself moving alignment is not a chain result');
check(prop.records[0].situation.because.some((b) => b.cat === 'decision') && prop.records[0].situation.because.some((b) => b.cat === 'news'), 'biggest causes include the decision and the news');

// option menus depend on what the agents did
const s0 = createGame(vireon);
const d1 = currentDecision(vireon, s0);
const afterR1 = playRound(vireon, s0, 'budget_sea').state;
const d2 = currentDecision(vireon, afterR1);
check(d1.options.length === 4 && d2.options.length >= 2 && d2.options.length <= 4, 'two to four option cards per round');
check(d2.options.some((o) => o.id === 'brno_fix' && o.isNew) && d2.options.some((o) => o.id === 'us_surcharge'), 'round 2 offers the Brno fix (because operations delayed shipments) and the tariff response');
check(!d2.options.some((o) => o.id === 'brno_fix' && !o.isNew) && d1.options.every((o) => o.id.startsWith('budget_')), 'round 1 cards are the budget decision');
const afterUS = playRound(vireon, s0, 'budget_us').state;
check(!currentDecision(vireon, afterUS).options.some((o) => o.id === 'incentives'), 'no "rewrite the incentive plan" card when pay already points at the US');
check(currentDecision(vireon, afterR1).options.some((o) => o.id === 'incentives') || currentDecision(vireon, afterR1).options.some((o) => o.id === 'pp_grant'), 'sales chasing the US makes pay/protection cards appear');

const best = searchPaths(vireon);
check(best.score >= strong.sc.total && best.score >= prop.sc.total + 15, `best path (${best.score}) beats the proposal (${prop.sc.total}) by 15+`);
const sum = buildSummary(vireon, prop.s, vireon.proposedPath);
out(`summary: you ${sum.you.score.total} vs ${sum.other.label} ${sum.other.score.total}: ${sum.other.names.join(' > ')}`);
out(`   chain: ${sum.chain && sum.chain.nodes.map((n) => n.label).join(' > ')}`);
out(`   winner: ${sum.winner.top && `${sum.winner.top.name} ${sum.winner.top.start} -> ${sum.winner.top.end}`}`);
for (const x of sum.surprises) out(`   ? ${x.title}`);
check(sum.other.score.total > sum.you.score.total, 'the simulated alternative beats the proposal');
check(sum.chain && sum.chain.links >= 1 && sum.chain.nodes.length >= 4, 'summary names a chain reaction that hurt');
check(sum.winner.top && sum.winner.top.gain > 0, 'summary names the agent that gained most');
check(sum.surprises.length === 3 && sum.signals.length >= 6 && sum.decisions.length >= 4 && sum.divergence, 'summary has surprises, signals, decision points, divergence');

// Compare and strengthen, the two worlds, the tripwire audit and the euro view.
const cmp = sum.compare;
out(`   compare: ${cmp.rows.map((r) => `${r.id} ${r.cells.map((c) => `${c.world} ${c.worst.score}-${c.best.score}`).join(' / ')}`).join(' · ')}`);
check(cmp.rows.length === 4 && cmp.worlds.length === 2, 'every opening is compared in both worlds');
check(cmp.noRegret.some((x) => x.id === 'brno_fix'), 'the Brno fix is a no-regret move');
check(cmp.flips, 'the top opening changes without the tariff deal');
check(cmp.rows.find((r) => r.id === 'budget_sea').asWritten.score === prop.sc.total, 'the proposal row shows the proposal as written');
const noDeal = simulatePath(inWorld(vireon, vireon.worlds[1]), vireon.proposedPath);
check(!noDeal.flags.deal && noDeal.signals.duty === 15, 'in the no-deal world the deal is never announced');
const duty = sum.audit.signals.find((x) => x.id === 'duty-tripwire');
check(duty && duty.tone === 'bad' && !duty.fired && duty.band === 'not holding', 'audit: the duty tripwire never fires although its own instrument says not holding');
check(sum.audit.stale.some((x) => x.name === 'Brno capacity'), 'audit: the Brno record said Armed while the data was below the line');
check(sum.before.length === 3 && sum.before[0].kind === 'strengthen', 'three things before you commit');
check(sum.gap.length > 0 && Math.abs(sum.gap.reduce((a, g) => a + g.points, 0) - (sum.other.score.total - sum.you.score.total)) <= 3, 'score gap parts roughly add up to the difference');
check(sum.euros.some((e) => e.id === 'margin') && sum.euros.every((e) => Number.isFinite(e.eur)), 'euro view has finite run-rates');

// Live AI memory: earlier quarters are in the context; outside agents do not see the company's internal moves.
const memState = playRound(vireon, playRound(vireon, createGame(vireon), 'budget_sea').state, 'us_surcharge').state;
const ctxOut = agentContext(vireon, memState, vireon.agents.find((a) => a.id === 'competitors'));
const ctxIn = agentContext(vireon, memState, vireon.agents.find((a) => a.id === 'operations'));
check(ctxOut.previousRounds.length === 2 && ctxOut.previousRounds[0].playerDecision === 'SEA spearhead (EUR 6M)', 'agents remember the earlier quarters');
check(!ctxOut.previousRounds.some((r) => r.actions.some((a) => ['employees', 'sales', 'operations'].includes(a.agent))) && !('knockOns' in ctxOut.previousRounds[0]), 'outside agents do not see internal moves');
check(ctxIn.previousRounds.some((r) => r.actions.some((a) => a.agent === 'sales')), 'inside agents see the internal moves');

// Calibration of the calls made before each reveal.
const cal = calibration({ history: [{ round: 1, call: { conf: 90, hitAgent: false, hitMeter: true } }, { round: 2, call: { conf: 90, hitAgent: false, hitMeter: null } }] });
check(cal.n === 3 && cal.hits === 1 && Math.abs(cal.brier - (0.01 + 0.81 + 0.81) / 3) < 1e-9 && cal.over, 'calibration: hit rate, Brier score and overconfidence');

// determinism
check(JSON.stringify(simulatePath(vireon, vireon.proposedPath).meters) === JSON.stringify(prop.s.meters), 'rule-based play is deterministic');

// ---------------------------------------------------------------- live-AI actions: validated and clamped in code
{
  const s = createGame(vireon);
  const b = beginRound(vireon, s, 'budget_sea');
  const cust = vireon.agents.find((a) => a.id === 'customers');
  const comp = vireon.agents.find((a) => a.id === 'competitors');
  actFor(vireon, b.w, comp, null);
  const ctx = agentContext(vireon, b.w, cust);
  check(JSON.stringify(ctx).indexOf('Harbor Ridge reports') >= 0 && !JSON.stringify(ctx).includes('Tallgrass Pump Works opens a second US plant') && ctx.actionsSoFar.length === 1 && ctx.canReactTo.includes('competitors'), 'an agent gets only its own private facts, the state and the actions so far');
  check(!ctx.agent.levers.some((l) => l.rules), 'no rule table leaks into the AI context');
  const ai = normalizeAction(vireon, cust, { action: 'switch', headline: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen', quote: 'We leave. And again. And again.', why_it_benefits_them: 'Cheaper elsewhere. Really.', effects: [{ meter: 'renewals', delta: -999 }, { meter: 'margin', delta: 5 }, { meter: 'nope', delta: 1 }], reacts_to: ['competitors', 'ghost', 'sales', 'player'], fact_ids: ['pp.C0006', 'made.up'], confidence: 7 }, b.w, 'ai');
  const a = ai.action;
  check(a && a.effects.length === 1 && a.effects[0].meter === 'renewals' && a.effects[0].delta === -10, 'AI effect clamped to the lever limit and foreign meters dropped');
  check(a.headline.split(' ').length === 12 && !a.quote.includes('And again') && a.reactsTo.join() === 'competitors,player' && a.facts.join() === 'pp.C0006' && a.confidence === 1, 'AI text trimmed, reactsTo limited to agents that acted, facts filtered');
  check(normalizeAction(vireon, cust, { action: 'conquer_world' }, b.w, 'ai').action === null, 'unknown lever rejected');
  const fb = actFor(vireon, b.w, cust, { action: 'conquer_world' }, 'ai');
  check(fb.source === 'rules-fallback' && fb.fallback, 'invalid AI reply falls back to the rule-based action');
  actFor(vireon, b.w, vireon.agents[1], null);
  for (const ag of vireon.agents.slice(3)) actFor(vireon, b.w, ag, null);
  const done = finishRound(vireon, b);
  check(done.record.actions.length === 6 && done.state.round === 2, 'a round built from AI + fallback actions finishes');
}

// ---------------------------------------------------------------- the other presets (stored as wizard drafts)
const index = JSON.parse(rd('game/scenarios/index.json'));
for (const p of index.presets.filter((x) => x.id !== 'vireon')) {
  const scn = load(p.file);
  const a = play(scn, 'proposed path', scn.proposedPath);
  const sm = buildSummary(scn, a.s, scn.proposedPath);
  out(`summary: you ${sm.you.score.total} vs ${sm.other.label} ${sm.other.score.total}`);
  check(sm.surprises.length >= 1 && sm.signals.length >= 3, `${scn.id}: summary content`);
  check(a.records.every((r) => r.actions.length === 6), `${scn.id}: six agents every round`);
  check(a.records.some((r) => r.actions.some((x) => x.source === 'template' && x.lever !== 'hold')), `${scn.id}: generic templates produce actions`);
  check(a.records.some((r) => r.actions.some((x) => x.reactsTo.some((t) => t !== 'player'))), `${scn.id}: agents react to each other`);
  check(sm.other.score.total >= sm.you.score.total, `${scn.id}: alternative is at least as good`);
  const b = simulatePath(scn, sm.other.path);
  check(score(scn, b.meters).total === sm.other.score.total, `${scn.id}: alternative path reproducible`);
}

// ---------------------------------------------------------------- wizard: minimal draft (name + question only)
const d = newDraft();
d.company.name = 'Testco';
d.decision.question = 'Should Testco open a second store?';
const nz = normalizeScenario(buildScenarioFromDraft(d));
for (const e of nz.errors) out(`  wizard ERROR ${e.path}: ${e.msg}`);
for (const w of nz.warnings) out(`  wizard warn ${w.path}: ${w.msg}`);
check(nz.errors.length === 0 && nz.warnings.length === 0, 'minimal wizard scenario is valid');
if (nz.scenario) {
  const w = nz.scenario;
  const first = w.decisions[0].options[0].id;
  const r = play(w, 'minimal wizard scenario', [first, currentDecision(w, playRound(w, createGame(w), first).state).options[0].id, 'hold']);
  const sm = buildSummary(w, r.s, [first, 'hold', 'hold']);
  out(`summary: you ${sm.you.score.total} vs ${sm.other.label} ${sm.other.score.total}`);
  check(r.records.every((x) => x.actions.length === 6), 'wizard scenario: six agents every round');
  check(r.records.some((x) => x.actions.some((a) => a.lever !== 'hold')), 'wizard scenario: generic templates act');
}
// export -> import round trip (Settings > Export scenario, then "Open a scenario file") and the schema file parses
{
  const again = normalizeScenario(JSON.parse(JSON.stringify(vireon)));
  check(again.errors.length === 0 && again.warnings.length === 0, 'an exported scenario imports cleanly');
  check(JSON.parse(rd('game/schema/scenario.schema.json')).properties.agents.minItems === 6, 'schema file is valid JSON and requires six agents');
}
// old v1 files are rejected with a friendly message
check(normalizeScenario({ company: { name: 'x' }, moves: [], actors: [] }).errors[0].msg.includes('old format'), 'v1 files get a friendly error');

out(failures ? `\n${failures} FAILURES` : '\nAll engine checks passed.');
if (failures) throw new Error(failures + ' failures');
