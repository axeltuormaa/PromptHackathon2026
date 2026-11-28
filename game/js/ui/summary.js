// ui/summary.js: the board summary (end screen) and its print/PDF export.
import { buildSummary } from '../core/summary.js';
import { decisionRecord, csvFiles } from '../core/ledger.js';
import { meterOf, band, agentOf, optionById } from '../core/engine.js';
import { $, esc, withUnit, num, signed, download } from './dom.js';
import { icon, AGENT_ICON } from './icons.js';
import { infoBtn } from './info.js';
import { chainHtml } from './domino.js';

export function renderSummary(scn, state, path, { onAgain, onBack, onHome, mode }) {
  const root = $('#screen-summary');
  root.innerHTML = `<div class="summary-wrap"><div class="computing">${icon('gear', 'spin')} Simulating the alternatives…</div></div>`;
  // Let the "computing" note paint before the path search runs.
  setTimeout(() => {
    const d = buildSummary(scn, state, path);
    d.record = decisionRecord(scn, state, path, d, mode);
    root.innerHTML = html(scn, d, mode);
    $('#printBtn').onclick = () => window.print();
    const files = csvFiles(d.record);
    root.querySelectorAll('[data-ledger]').forEach((b) => b.addEventListener('click', () => {
      const f = b.dataset.ledger;
      if (f.endsWith('.json')) download(`${scn.id}-${f}`, JSON.stringify({ decisions: d.record.decisions, assumptions: d.record.assumptions, instruments: d.record.instruments }, null, 2));
      else download(`${scn.id}-${f}`, files[f], 'text/csv');
    }));
    $('#againBtn').onclick = onAgain;
    $('#backBtn').onclick = onBack;
    $('#homeBtn2').onclick = onHome;
  }, 30);
}

const label = (a) => a.short || a.name;

function chainSection(scn, c) {
  if (!c) return '<p class="muted">No chain reaction hurt you: no agent action cost you anything.</p>';
  const nodes = [...c.nodes, ...c.moves.map((m) => { const def = meterOf(scn, m.id); return { kind: 'result', icon: def.icon || 'gauge', label: `${def.name} ${signed(m.delta, def.decimals ?? 0)}`, impact: m.impact, reactsTo: [] }; })];
  const steps = c.steps.map((x) => `<li><b>${esc(label(agentOf(scn, x.agent)))}</b>: ${esc(x.headline)}${x.reactsTo.some((t) => t !== 'player') ? ` <span class="muted">(reacting to ${esc(x.reactsTo.filter((t) => t !== 'player').map((t) => label(agentOf(scn, t))).join(', '))})</span>` : ''} <span class="muted">“${esc(x.quote)}”</span></li>`).join('');
  const world = c.world.map((w) => `<li><b>${esc(w.label)}</b>: ${esc(w.text)}</li>`).join('');
  return `<div class="chain-box">
      <div class="cb-head"><b>${esc(c.label)}</b> after “${esc(c.option)}” ${infoBtn({ title: 'The chain reaction that hurt most', what: 'The round in which agents compounded each other the most at your expense. Each step reacted to the one before it.', lines: [...c.steps.map((x) => `${label(agentOf(scn, x.agent))}: ${x.why}`), ...c.world.map((w) => `${w.label}: ${w.text}`)], facts: c.steps.flatMap((x) => x.facts) })}</div>
      ${chainHtml(nodes)}
      <ul class="chain-steps">${steps}${world}</ul></div>`;
}

function winnerSection(scn, w) {
  if (!w.top) return '<p class="muted">No agent ended better off than it started.</p>';
  const t = w.top;
  const rows = w.rows.map((r) => `<tr><th>${icon(AGENT_ICON[r.agent.id], 'tiny')} ${esc(label(r.agent))}</th><td>${r.start}</td><td>${r.end}</td><td class="${r.gain > 0 ? 'worse' : r.gain < 0 ? 'better' : ''}">${r.gain > 0 ? '▲' : r.gain < 0 ? '▼' : ''}${Math.abs(r.gain)}</td></tr>`).join('');
  return `<div class="winner">
      <div class="win-head"><span class="avatar ${esc(agentOf(scn, t.id).side)}">${icon(AGENT_ICON[t.id])}</span><div><div class="win-name">${esc(label(agentOf(scn, t.id)))} ${infoBtn({ title: `${label(agentOf(scn, t.id))}: position ${t.start} → ${t.end}`, what: t.objective, lines: t.move ? [`Biggest move against you (${t.move.round}): ${t.move.headline}`, `Why it benefits them: ${t.move.why}`] : [], facts: t.move ? t.move.facts : [] })}</div>
        <div class="muted">position ${t.start} → ${t.end} (▲${t.gain}) · ${esc(t.objective)}</div></div></div>
      ${t.move ? `<p class="win-move">${esc(t.move.round)}: <b>${esc(t.move.headline)}</b> <span class="muted">“${esc(t.move.quote)}”</span></p>` : ''}
      <details class="mood-table"><summary>All six positions</summary><table class="cmp"><thead><tr><th>Agent</th><th>Start</th><th>End</th><th>Change</th></tr></thead><tbody>${rows}</tbody></table></details></div>`;
}

// ------------------------------------------------------------------ before you commit
function beforeSection(d) {
  if (!d.before.length) return '';
  return `<section class="before"><h2>Before you commit</h2><ol class="before-list">${d.before.map((x) => `<li class="bc ${esc(x.kind)}"><b>${esc(x.title)}</b><span>${esc(x.line)}</span></li>`).join('')}</ol></section>`;
}

// ------------------------------------------------------------------ compare and strengthen
function compareSection(scn, d) {
  const c = d.compare;
  const w0 = c.worlds[0];
  const w1 = c.worlds[1];
  const pathCell = (cell) => `<b>${cell.score}</b> <span class="small muted">${esc(cell.names.slice(1).join(' → '))}</span>`;
  const rows = c.rows.map((r) => `<tr class="${r.played ? 'played' : ''}">
      <th>${esc(r.name)}${r.proposed ? ' <span class="tag">proposal</span>' : ''}${r.played ? ' <span class="tag you">your opening</span>' : ''}${r.asWritten ? `<div class="small muted">As written: ${r.asWritten.score}</div>` : ''}</th>
      <td>${pathCell(r.cells[0].best)}</td>
      <td>${pathCell(r.cells[0].worst)}</td>
      ${w1 ? `<td>${pathCell(r.cells[1].best)}</td>` : ''}</tr>`).join('');
  const tops = c.tops.map((t) => `${t.world.label}: <b>${esc(t.opening)}</b> (${t.score})`).join(' · ');
  return `<section>
    <h2>Compare and strengthen ${infoBtn({ title: 'Compare and strengthen', what: 'Every opening card is played out with every possible follow-up (rule-based agents), so you see how strong each option can be made, how badly it can go, and whether the ranking survives a different world.', lines: c.worlds.map((w) => `${w.label}: ${w.note || ''}`) }, 'About the comparison')}</h2>
    <p class="lead small">The spread inside each option is usually larger than the gap between options: the follow-up moves decide more than the opening.</p>
    <table class="cmp compare"><thead><tr><th>Opening</th><th>Strongest follow-up<div class="small muted">${esc(w0.label)}</div></th><th>Weakest follow-up</th>${w1 ? `<th>Strongest follow-up<div class="small muted">${esc(w1.label)}</div></th>` : ''}</tr></thead><tbody>${rows}</tbody></table>
    ${c.noRegret.length ? `<p class="noregret">${icon('check', 'tiny')} <b>No-regret move${c.noRegret.length > 1 ? 's' : ''}:</b> ${esc(c.noRegret.map((x) => x.name).join(', '))}. It is in the strongest path of every opening${c.worlds.length > 1 ? ' in every world' : ''}.</p>` : ''}
    ${c.worlds.length > 1 ? `<p class="${c.flips ? 'flips' : 'muted'} small">${c.flips ? `${icon('alert', 'tiny')} <b>The top option changes with the world.</b> ` : 'The top option is the same in every world. '}${tops}</p>` : ''}
  </section>`;
}

// ------------------------------------------------------------------ tripwire audit
function auditSection(scn, d) {
  const a = d.audit;
  if (!a.signals.length && !a.stale.length && !a.unowned.length) return '';
  const rows = a.signals.map((x) => `<tr class="${esc(x.tone)}"><td>${esc(x.name)} ${infoBtn({ title: x.name, what: x.statement, lines: [`Its instrument: ${x.bandText}`, `Owner: ${x.owner || 'none'}`], facts: x.facts })}</td>
      <td>${esc(x.value)} ${x.band ? `<span class="band ${x.band.replace(' ', '-')}">${esc(x.band)}</span>` : ''}</td>
      <td>${esc(x.threshold)}</td><td>${esc(x.verdict)}</td><td class="small">${esc(x.better || '—')}</td></tr>`).join('');
  const stale = a.stale.map((x) => `<li><b>${esc(x.name)}:</b> the decision record said "${esc(x.record)}" while the data was already below the line in the first quarter.</li>`).join('');
  return `<section>
    <h2>Tripwire audit ${infoBtn({ title: 'Tripwire audit', what: 'Would the plan\'s own tripwires have warned the leadership team in time? Each signal is read against its instrument\'s bands (holding, weakened, not holding) from the case data, and against the trigger written into the decision.' }, 'About the tripwire audit')}</h2>
    ${rows ? `<table class="cmp audit"><thead><tr><th>Tripwire</th><th>End value · its own instrument</th><th>Trigger</th><th>Did it warn in time?</th><th>Better tripwire</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
    ${stale || a.unowned.length ? `<ul class="audit-notes">${stale}${a.unowned.length ? `<li><b>${a.unowned.length} tripwire${a.unowned.length > 1 ? 's have' : ' has'} no owner:</b> ${esc(a.unowned.join(' · '))}</li>` : ''}</ul>` : ''}
  </section>`;
}

// ------------------------------------------------------------------ your calls (calibration)
function callsSection(d) {
  const c = d.calibration;
  if (!c) return '';
  const verdict = c.over ? 'You were more sure than right: that is overconfidence, the bias the rehearsal exists to catch.'
    : c.under ? 'You were right more often than you were sure: trust your read a little more.'
      : 'Your confidence matched your hit rate: well calibrated.';
  return `<section>
    <h2>Your calls before each reveal ${infoBtn({ title: 'Calibration', what: 'Each call is a forecast that it happens, with your stated confidence. The Brier score is the mean of (confidence − outcome)²: 0 is perfect, 0.25 is what always saying 50% earns.', lines: ['In a real leadership meeting, keep these calls and score them again against what actually happens.'] }, 'About calibration')}</h2>
    <div class="calib"><span><span class="big">${c.hits}/${c.n}</span> right (${num(c.rate * 100)}%)</span><span>average confidence <b>${num(c.conf * 100)}%</b></span><span>Brier score <b>${num(c.brier, 2)}</b></span></div>
    <p class="muted">${esc(verdict)}</p>
  </section>`;
}

// ------------------------------------------------------------------ decision record (case-data schema)
function ledgerSection(rec) {
  if (!rec.decisions.length) return '';
  const rows = rec.decisions.map((x) => `<tr><td><b>${esc(x.title)}</b><div class="small muted">${esc(x.decision_id)}</div></td><td class="small">${esc(x.owner || 'No owner')}</td><td class="small">${esc(x.impact)} · ${esc(x.reversibility)}</td><td class="small">${esc(x.expected_outcome)}</td></tr>`).join('');
  return `<section class="ledger">
    <h2>Decision record ${infoBtn({ title: 'Decision record', what: 'The rehearsal written out in the case data\'s own schema: decisions.csv, assumptions.csv and instruments.csv, with the same columns as the Vireon mock data. Each decision has an owner, impact and reversibility, the rationale from the rehearsal, the alternative, and tripwires; the assumptions include the ones the rehearsal surfaced; the instruments carry the better triggers from the tripwire audit.', lines: ['Status is "proposed": nothing is decided until the leadership team signs it off.'] }, 'About the decision record')}</h2>
    <p class="lead small">Ready for a decision ledger: ${rec.decisions.length} decision${rec.decisions.length > 1 ? 's' : ''}, ${rec.assumptions.length} assumptions, ${rec.instruments.length} instruments.</p>
    <table class="cmp"><thead><tr><th>Decision</th><th>Owner</th><th>Impact · reversibility</th><th>Expected in the rehearsal</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="ledger-btns no-print">${Object.keys(csvFiles(rec)).map((f) => `<button type="button" class="ghost small" data-ledger="${esc(f)}">${icon('download', 'tiny')} ${esc(f)}</button>`).join('')}<button type="button" class="ghost small" data-ledger="decision-record.json">${icon('download', 'tiny')} All as JSON</button></div>
  </section>`;
}

// ------------------------------------------------------------------ in euros
function eurosSection(scn, d) {
  if (!d.euros.length) return '';
  const fmt = (v) => `${v >= 0 ? '+' : '−'}EUR ${num(Math.abs(v) / 1e6, 2)}M`;
  const rows = d.euros.map((e) => `<tr><th>${esc(e.name)}</th><td>${esc(signed(e.delta, meterOf(scn, e.id).decimals ?? 0))}</td><td class="${e.eur > 0 ? 'better' : 'worse'}">${esc(fmt(e.eur))} a year</td><td class="small muted">${esc(`EUR ${num(e.rate / 1e3)}k per ${e.per}; ${e.basis}`)}</td></tr>`).join('');
  return `<div class="euros"><h3>In euros: ${esc(d.other.label.toLowerCase())} minus your path ${infoBtn({ title: 'In euros', what: scn.money?.note || '', lines: ['Only meters with a euro basis in the case data are translated. Index meters (traction, alignment) and capacity hours have none, so read this next to the table above, not instead of it.'], facts: d.euros.flatMap((e) => e.facts) }, 'About the euro view')}</h3>
    <table class="cmp"><thead><tr><th>Meter</th><th>Difference</th><th>Run-rate</th><th>Basis</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function html(scn, d, mode) {
  const you = d.you;
  const oth = d.other;
  const rows = scn.meters.map((m) => {
    const a = you.state.meters[m.id];
    const b = oth.state.meters[m.id];
    const better = (x, y) => (m.higherIsBetter ? x > y + 1e-9 : x < y - 1e-9);
    return `<tr><th>${icon(m.icon, 'tiny')} ${esc(m.name)}</th>
      <td class="${better(a, b) ? 'better' : better(b, a) ? 'worse' : ''}"><span class="dot ${band(m, a)}"></span>${esc(withUnit(a, m))}</td>
      <td class="${better(b, a) ? 'better' : better(a, b) ? 'worse' : ''}"><span class="dot ${band(m, b)}"></span>${esc(withUnit(b, m))}</td></tr>`;
  }).join('');
  const moveRows = scn.decision.roundLabels.map((l, t) => `<tr><th>${esc(l)}</th><td class="small">${esc(optionById(scn, you.path[t])?.name || 'No decision')}</td><td class="small">${esc(oth.names[t] || '')}</td></tr>`).join('');
  const parts = you.score.parts.map((p) => `${p.name}: ${num(p.norm * 100)}% of its weight ${num(p.weight, 1)} → ${num(p.points, 1)} pts`);
  const div = d.divergence;

  return `<div class="summary-wrap">
    <div class="sum-head">
      <div><div class="eyebrow">Board summary · ${esc(scn.company.name)} · ${esc(scn.decision.horizon || '')}</div>
        <h1>${esc(scn.decision.question)}</h1>
        <p class="lead">Not a forecast: a rehearsal that shows weak spots while there is time to fix them.</p></div>
      <div class="sum-actions no-print">
        <button id="printBtn" class="primary" type="button">${icon('print')} Export summary</button>
      </div>
    </div>

    ${beforeSection(d)}

    <section class="sum-score">
      <div class="score-big"><span class="score-num">${you.score.total}</span><span class="score-of">/100</span>${infoBtn({ title: 'How the score works', what: d.formula, lines: parts }, 'Score formula')}</div>
      <div class="score-vs"><div><b>Your path</b></div><div class="muted">vs ${esc(oth.label)}: <b>${oth.score.total}</b> ${infoBtn({ title: oth.label, what: oth.note, lines: ['The search uses the same deterministic rules (rule-based agents), so it can be replayed.', mode === 'ai' ? 'Your own run used live AI agents; the comparison path uses rule-based agents.' : ''].filter(Boolean) })}</div>
        ${d.gap.length ? `<div class="gap small">Points by meter, ${esc(oth.label.toLowerCase())} minus your path: ${d.gap.map((g) => `<span class="gap-part ${g.points > 0 ? 'pos' : 'neg'}">${esc(g.name)} ${g.points > 0 ? '+' : '−'}${num(Math.abs(g.points))}</span>`).join(' ')}</div>` : ''}</div>
      <p class="print-only small">${esc(d.formula)} ${esc(parts.join(' · '))}</p>
    </section>

    ${compareSection(scn, d)}

    ${auditSection(scn, d)}

    ${callsSection(d)}

    <section>
      <h2>Your path vs ${esc(oth.label.toLowerCase())}</h2>
      ${div ? `<p class="lead small">The paths part ways in ${esc(div.round)}: you chose <b>${esc(div.yours)}</b>, the alternative chose <b>${esc(div.theirs)}</b>.${div.better.length ? ` It ends better on ${esc(div.better.map((m) => m.name).join(', '))}.` : ''}</p>` : ''}
      <table class="cmp"><thead><tr><th></th><th>Your path</th><th>${esc(oth.label)}</th></tr></thead>
        <tbody><tr><th>Score</th><td class="${you.score.total > oth.score.total ? 'better' : you.score.total < oth.score.total ? 'worse' : ''}">${you.score.total}</td><td class="${oth.score.total > you.score.total ? 'better' : oth.score.total < you.score.total ? 'worse' : ''}">${oth.score.total}</td></tr>
        ${rows}${moveRows}</tbody></table>
      ${eurosSection(scn, d)}
    </section>

    <section>
      <h2>The chain reaction that hurt you most</h2>
      ${chainSection(scn, d.chain)}
    </section>

    <section>
      <h2>Who gained most at your expense</h2>
      ${winnerSection(scn, d.winner)}
    </section>

    <section>
      <h2>Things you didn't see coming</h2>
      <div class="surprises">${d.surprises.map((x, i) => `<div class="surprise"><div class="sp-n">${i + 1}</div><div class="sp-title">${esc(x.title)} ${infoBtn({ title: x.title, what: x.detail, facts: x.facts })}</div><div class="sp-line">${esc(x.line)}</div><p class="print-only small">${esc(x.detail)}</p></div>`).join('')}</div>
    </section>

    <section>
      <h2>Signals to watch</h2>
      <table class="cmp"><thead><tr><th>Signal</th><th>Revisit when</th><th>End value</th><th>Status</th><th>Owner</th></tr></thead><tbody>
      ${d.signals.map((x) => `<tr><td>${esc(x.name)} ${infoBtn({ title: x.name, what: x.statement, lines: [x.decision ? `Decision: ${x.decision}` : '', x.better ? `Better tripwire: ${x.better}` : ''].filter(Boolean), facts: x.facts })}<span class="print-only small"> ${esc(x.statement)}</span></td><td>${esc(x.threshold)}</td><td>${esc(x.value)}${x.band ? ` <span class="band ${x.band.replace(' ', '-')}">${esc(x.band)}</span>` : ''}</td><td><span class="status ${x.fired ? 'fired' : 'quiet'}">${x.fired ? 'Tripped' : 'OK'}</span></td><td class="small">${esc(x.owner)}</td></tr>`).join('')}
      </tbody></table>
    </section>

    <section>
      <h2>Decision points</h2>
      <ul class="dpoints">${d.decisions.map((x) => `<li><span class="dp-when">${esc(x.when)}</span><span class="dp-what">${esc(x.what)}</span>${x.facts?.length ? infoBtn({ title: x.when, what: x.what, facts: x.facts }) : ''}</li>`).join('')}</ul>
    </section>

    ${ledgerSection(d.record)}

    <div class="sum-buttons no-print">
      <button id="againBtn" class="primary big" type="button">${icon('play')} Play again</button>
      <button id="backBtn" class="secondary big" type="button">${icon('arrowLeft')} Back to the board</button>
      <button id="homeBtn2" class="ghost big" type="button">${icon('home')} Choose another company</button>
    </div>
  </div>`;
}
