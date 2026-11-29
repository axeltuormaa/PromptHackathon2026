// ui/summary.js: the board summary (end screen) and its print/PDF export.
// Layout: verdict + at-a-glance first, then one section per finding, each opening with a one-line explanation.
import { buildSummary } from '../core/summary.js';
import { meterOf, band, agentOf, optionById } from '../core/engine.js';
import { $, esc, withUnit, num, signed } from './dom.js';
import { icon, AGENT_ICON } from './icons.js';
import { infoBtn } from './info.js';
import { chainHtml } from './domino.js';
import { kpiValues } from '../core/kpis.js';

export function renderSummary(scn, state, path, { onAgain, onBack, mode }) {
  const root = $('#screen-summary');
  root.innerHTML = `<div class="summary-wrap"><div class="computing">${icon('gear', 'spin')} Simulating the alternatives…</div></div>`;
  // Let the "computing" note paint before the path search runs.
  setTimeout(() => {
    const d = buildSummary(scn, state, path);
    root.innerHTML = html(scn, d, mode);
    $('#printBtn').onclick = () => window.print();
    $('#againBtn').onclick = onAgain;
    $('#backBtn').onclick = onBack;
  }, 30);
}

const label = (a) => a.short || a.name;
const agentName = (scn, id) => label(agentOf(scn, id));
const names = (xs) => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
const cmpClass = (d) => (d > 0 ? 'better' : d < 0 ? 'worse' : '');

function section(title, lead, body) {
  return `<section class="sum-sec"><h2>${title}</h2>${lead ? `<p class="sec-lead">${lead}</p>` : ''}${body}</section>`;
}

// ------------------------------------------------------------------ verdict + at a glance
function verdict(scn, d, mode) {
  const you = d.you.score.total;
  const oth = d.other.score.total;
  const gap = you - oth;
  const line = gap < 0 ? `<b>${-gap} points behind</b> the alternative.`
    : gap > 0 ? `<b>${gap} points ahead of</b> the alternative.`
      : 'level with the alternative.';
  const parts = d.you.score.parts.map((p) => `${p.name}: ${num(p.norm * 100)}% of its weight ${num(p.weight, 1)} → ${num(p.points, 1)} pts`);
  const otherInfo = infoBtn({ title: d.other.label, what: d.other.note, lines: ['The search uses the same deterministic rules (rule-based agents), so it can be replayed.', mode === 'ai' ? 'Your own run used live AI agents; the comparison path uses rule-based agents.' : ''].filter(Boolean) });

  const glance = [];
  const div = d.divergence;
  if (div) glance.push(['split', `Paths part ways in <b>${esc(div.round)}</b>: you chose <b>${esc(div.yours)}</b>, the alternative <b>${esc(div.theirs)}</b>.`]);
  if (d.chain) glance.push(['hurt', `Worst chain reaction: <b>${esc(d.chain.label)}</b>, after “${esc(d.chain.option)}”.`]);
  if (d.winner.top) glance.push(['win', `Gained most at your expense: <b>${esc(agentName(scn, d.winner.top.id))}</b> (mood ${d.winner.top.start} → ${d.winner.top.end}).`]);
  const tripped = d.signals.filter((x) => x.fired).length;
  const unowned = d.signals.filter((x) => !x.owned).length;
  glance.push([tripped ? 'hurt' : 'ok', `<b>${tripped} of ${d.signals.length}</b> watched signals tripped${unowned ? `; <b>${unowned}</b> have no owner` : ''}.`]);

  return `<section class="sum-verdict">
      <div class="scores">
        <div class="score-card you"><div class="sc-label">Your path</div><div class="score-big"><span class="score-num">${you}</span><span class="score-of">/100</span>${infoBtn({ title: 'How the score works', what: d.formula, lines: parts }, 'Score formula')}</div></div>
        <div class="score-card other"><div class="sc-label">${esc(d.other.label)} ${otherInfo}</div><div class="score-big"><span class="score-num">${oth}</span><span class="score-of">/100</span></div></div>
      </div>
      <div class="glance">
        <p class="verdict-line ${gap < 0 ? 'worse' : gap > 0 ? 'better' : ''}">You are ${line}</p>
        <ul class="glance-list">${glance.map(([k, t]) => `<li class="gl-${k}">${t}</li>`).join('')}</ul>
      </div>
      <p class="print-only small">${esc(d.formula)} ${esc(parts.join(' · '))}</p>
    </section>`;
}

// ------------------------------------------------------------------ path comparison
function pathSection(scn, d) {
  const you = d.you;
  const oth = d.other;
  const rows = scn.meters.map((m) => {
    const a = you.state.meters[m.id];
    const b = oth.state.meters[m.id];
    const dec = m.decimals ?? 0;
    const diff = Math.round((a - b) * 10 ** dec) / 10 ** dec;
    const good = m.higherIsBetter ? diff : -diff;
    return `<tr><th>${icon(m.icon, 'tiny')} ${esc(m.name)}</th>
      <td class="num"><span class="dot ${band(m, a)}"></span>${esc(withUnit(a, m))}</td>
      <td class="num muted-cell"><span class="dot ${band(m, b)}"></span>${esc(withUnit(b, m))}</td>
      <td class="num ${cmpClass(good)}">${diff ? esc(signed(diff, dec)) : '<span class="muted">same</span>'}</td></tr>`;
  }).join('');
  const ka = kpiValues(scn, you.state.meters);
  const kb = kpiValues(scn, oth.state.meters);
  const kfmt = (kv) => {
    const k = kv.def;
    if (k.kind === 'ordersOnTime') return `${kv.value} of ${k.total}`;
    const n = num(Math.abs(kv.value), k.decimals ?? 0);
    const sign = kv.value < 0 ? '−' : k.signed && kv.value > 0 ? '+' : '';
    return k.unit === 'EUR M' ? `${sign}EUR ${n}M` : `${sign}${n}${k.unit ? ` ${k.unit}` : ''}`;
  };
  const kpiRows = ka.map((a, i) => {
    const b = kb[i];
    const dec = a.def.decimals ?? 0;
    const diff = Math.round((a.value - b.value) * 10 ** dec) / 10 ** dec;
    const good = a.def.higherIsBetter === false ? -diff : diff;
    return `<tr class="kpi-row"><th>${icon(a.def.icon || 'gauge', 'tiny')} ${esc(a.def.name)}</th><td class="num">${esc(kfmt(a))}</td><td class="num muted-cell">${esc(kfmt(b))}</td><td class="num ${cmpClass(good)}">${diff ? esc(signed(diff, dec)) : '<span class="muted">same</span>'}</td></tr>`;
  }).join('');
  const scoreDiff = you.score.total - oth.score.total;
  const moves = scn.decision.roundLabels.map((l, t) => {
    const mine = optionById(scn, you.path[t])?.name || 'No decision';
    const theirs = oth.names[t] || '';
    const same = you.path[t] === oth.path[t];
    return `<li class="${same ? 'same' : 'diff'}"><span class="mv-round">${esc(l)}</span><span class="mv-you">${esc(mine)}</span><span class="mv-other">${same ? '<span class="muted">same choice</span>' : esc(theirs)}</span></li>`;
  }).join('');
  const div = d.divergence;
  const lead = div
    ? `The alternative ends better on ${esc(names(div.better.map((m) => m.name)) || 'nothing that matters')}${div.worse.length ? `; your path ends better on ${esc(names(div.worse.map((m) => m.name)))}` : ''}.`
    : 'Both paths made the same choices.';
  return section(`Your path vs ${esc(oth.label.toLowerCase())}`, lead, `
    <div class="moves"><div class="mv-head"><span></span><span>You chose</span><span>${esc(oth.label)}</span></div><ol class="mv-list">${moves}</ol></div>
    <table class="cmp"><thead><tr><th>End result</th><th class="num">Your path</th><th class="num">Alternative</th><th class="num">You vs alternative</th></tr></thead>
      <tbody><tr class="score-row"><th>Score</th><td class="num">${you.score.total}</td><td class="num muted-cell">${oth.score.total}</td><td class="num ${cmpClass(scoreDiff)}">${scoreDiff ? signed(scoreDiff) : '<span class="muted">same</span>'}</td></tr>${kpiRows ? `${kpiRows}<tr class="group-row"><th colspan="4">Operating meters</th></tr>` : ''}${rows}</tbody></table>`);
}

// ------------------------------------------------------------------ chain reaction
function chainSection(scn, c) {
  if (!c) return section('The chain reaction that hurt you most', '', '<p class="muted">No chain reaction hurt you: no agent action cost you anything.</p>');
  const nodes = [...c.nodes, ...c.moves.map((m) => { const def = meterOf(scn, m.id); return { kind: 'result', icon: def.icon || 'gauge', label: `${def.name} ${signed(m.delta, def.decimals ?? 0)}`, impact: m.impact, reactsTo: [] }; })];
  const steps = c.steps.map((x) => {
    const to = x.reactsTo.filter((t) => t !== 'player').map((t) => agentName(scn, t));
    return `<li class="step"><span class="st-ic">${icon(AGENT_ICON[x.agent], 'tiny')}</span><div class="st-body">
        <div class="st-who">${esc(agentName(scn, x.agent))}${to.length ? ` <span class="st-react">${icon('arrowLeft', 'tiny')} reacting to ${esc(names(to))}</span>` : ''}</div>
        <div class="st-what">${esc(x.headline)}</div>
        ${x.quote ? `<div class="st-quote">“${esc(x.quote)}”</div>` : ''}</div></li>`;
  }).join('');
  const world = c.world.map((w) => `<li class="step world"><span class="st-ic">${icon('gear', 'tiny')}</span><div class="st-body"><div class="st-who">${esc(w.label)}</div><div class="st-what">${esc(w.text)}</div></div></li>`).join('');
  const info = infoBtn({ title: 'The chain reaction that hurt most', what: 'The round in which agents compounded each other the most at your expense. Each step reacted to the one before it.', lines: [...c.steps.map((x) => `${agentName(scn, x.agent)}: ${x.why}`), ...c.world.map((w) => `${w.label}: ${w.text}`)], facts: c.steps.flatMap((x) => x.facts) });
  return section('The chain reaction that hurt you most',
    `${esc(c.label)}, after you chose <b>“${esc(c.option)}”</b>. ${info}`,
    `<div class="chain-box">${chainHtml(nodes)}<ol class="chain-steps">${steps}${world}</ol></div>`);
}

// ------------------------------------------------------------------ winner
function winnerSection(scn, w) {
  if (!w.top) return section('Who gained most at your expense', '', '<p class="muted">No agent ended better off than it started.</p>');
  const t = w.top;
  const a = agentOf(scn, t.id);
  const moods = w.rows.map((r) => `<li class="${r.gain > 0 ? 'up' : r.gain < 0 ? 'down' : ''}">
      <span class="md-name">${icon(AGENT_ICON[r.agent.id], 'tiny')} ${esc(label(r.agent))}</span>
      <span class="md-bar"><span class="md-fill" style="width:${Math.max(0, Math.min(100, r.end))}%"></span></span>
      <span class="md-val">${r.start} → ${r.end}</span>
      <span class="md-delta">${r.gain > 0 ? '▲' : r.gain < 0 ? '▼' : ''}${Math.abs(r.gain)}</span></li>`).join('');
  return section('Who gained most at your expense', esc(t.objective), `<div class="winner">
      <div class="win-head"><span class="avatar ${esc(a.side)}">${icon(AGENT_ICON[t.id])}</span>
        <div><div class="win-name">${esc(label(a))} ${infoBtn({ title: `${label(a)}: mood ${t.start} → ${t.end}`, what: t.objective, lines: t.move ? [`Biggest move against you (${t.move.round}): ${t.move.headline}`, `Why it benefits them: ${t.move.why}`] : [], facts: t.move ? t.move.facts : [] })}</div>
        <div class="muted">mood ${t.start} → ${t.end} <b class="worse">▲${t.gain}</b></div></div></div>
      ${t.move ? `<div class="win-move"><span class="wm-when">${esc(t.move.round)}</span> <b>${esc(t.move.headline)}</b>${t.move.quote ? `<div class="st-quote">“${esc(t.move.quote)}”</div>` : ''}</div>` : ''}
      <div class="moods"><div class="md-title">All six moods, start → end</div><ul class="md-list">${moods}</ul></div></div>`);
}

// ------------------------------------------------------------------ surprises, signals, decision points
function surprisesSection(d) {
  return section("Things you didn't see coming", 'The three findings most worth raising with the board.',
    `<div class="surprises">${d.surprises.map((x, i) => `<div class="surprise"><div class="sp-n">${i + 1}</div><div class="sp-title">${esc(x.title)} ${infoBtn({ title: x.title, what: x.detail, facts: x.facts })}</div><div class="sp-line">${esc(x.line)}</div><p class="print-only small">${esc(x.detail)}</p></div>`).join('')}</div>`);
}

function signalsSection(d) {
  const tripped = d.signals.filter((x) => x.fired).length;
  const rows = d.signals.map((x) => `<tr class="${x.fired ? 'tripped' : ''}">
      <td><div class="sg-name">${esc(x.name)} ${infoBtn({ title: x.name, what: x.statement, lines: [x.decision ? `Decision: ${x.decision}` : ''].filter(Boolean), facts: x.facts })}</div><div class="sg-stmt">${esc(x.statement)}</div></td>
      <td class="nowrap">${esc(x.threshold)}</td>
      <td class="num nowrap">${esc(x.value)}</td>
      <td><span class="status ${x.fired ? 'fired' : 'quiet'}">${x.fired ? 'Tripped' : 'OK'}</span></td>
      <td class="small">${x.owned ? esc(x.owner) : '<span class="no-owner">No owner</span>'}</td></tr>`).join('');
  return section('Signals to watch',
    `${tripped ? `<b>${tripped}</b> tripped by the end of the game (listed first).` : 'None tripped by the end of the game.'} Each one is an assumption the plan relies on; revisit the decision when it crosses the line.`,
    `<div class="table-scroll"><table class="cmp signals"><thead><tr><th>Signal and assumption</th><th>Revisit when</th><th class="num">End value</th><th>Status</th><th>Owner</th></tr></thead><tbody>${rows}</tbody></table></div>`);
}

const DP_GROUPS = [
  ['plan', 'From the plan', 'Dated decisions that were already on the calendar.'],
  ['tripwire', 'Tripwires that fired', 'Decisions to reopen because an assumption broke during the game.'],
  ['event', 'Be ready for', 'News that hit during the game and may recur.'],
  ['passed', 'Options you passed over', 'Cards that were on the table and were not taken: give each an owner.'],
];
function decisionsSection(d) {
  const groups = DP_GROUPS.map(([k, title, hint]) => {
    const xs = d.decisions.filter((x) => (x.kind || 'plan') === k);
    if (!xs.length) return '';
    return `<div class="dp-group"><h3>${esc(title)} <span class="dp-count">${xs.length}</span></h3><p class="dp-hint">${esc(hint)}</p>
      <ul class="dpoints">${xs.map((x) => `<li><span class="dp-when">${esc(x.when)}</span><span class="dp-what">${esc(x.what)}</span>${x.facts?.length ? infoBtn({ title: x.when, what: x.what, facts: x.facts }) : '<span></span>'}</li>`).join('')}</ul></div>`;
  }).join('');
  return section('Decision points', 'When to come back to this decision, and what to decide then.', groups);
}

function html(scn, d, mode) {
  return `<div class="summary-wrap">
    <div class="sum-head">
      <div><div class="eyebrow">Board summary · ${esc(scn.company.name)}${scn.decision.horizon ? ` · ${esc(scn.decision.horizon)}` : ''}</div>
        <h1>${esc(scn.decision.question)}</h1>
        <p class="lead">Not a forecast: a rehearsal that shows weak spots while there is time to fix them.</p></div>
      <div class="sum-actions no-print">
        <button id="printBtn" class="primary" type="button">${icon('print')} Export summary</button>
      </div>
    </div>
    ${verdict(scn, d, mode)}
    ${pathSection(scn, d)}
    ${chainSection(scn, d.chain)}
    ${winnerSection(scn, d.winner)}
    ${surprisesSection(d)}
    ${signalsSection(d)}
    ${decisionsSection(d)}
    <div class="sum-buttons no-print">
      <button id="againBtn" class="primary big" type="button">${icon('play')} Play again</button>
      <button id="backBtn" class="secondary big" type="button">${icon('arrowLeft')} Back to the board</button>
    </div>
  </div>`;
}
