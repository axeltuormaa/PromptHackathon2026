// core/ledger.js: the rehearsal's outcome as a decision record in the case data's own schema
// (decisions.csv, assumptions.csv, instruments.csv), ready for a decision ledger such as Atenos.
// Pure functions: the summary data in, rows and CSV text out.
import { optionById, roundLabel, meterOf, signalOf, bandStatus } from './engine.js';

export const COLUMNS = {
  decisions: ['decision_id', 'title', 'owner', 'description', 'status', 'decided_on', 'impact', 'reversibility', 'rationale', 'information_basis', 'expected_outcome', 'alternative', 'alternative_reason', 'tripwire', 'tripwire_status', 'source'],
  assumptions: ['assumption_id', 'decision_id', 'statement', 'owner', 'load_bearing', 'basis', 'latest_status', 'source'],
  instruments: ['instrument_id', 'assumption_id', 'question', 'look_at', 'unit', 'cadence', 'holding', 'weakened', 'not_holding', 'revisit_when', 'data_file', 'source'],
};
const SOURCE = 'response-simulation';
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fmt = (def, v) => {
  const d = def.decimals ?? 0;
  const n = (Math.round(v * 10 ** d) / 10 ** d).toFixed(d);
  return def.unit === '%' ? `${n}%` : def.unit?.startsWith('/') ? `${n}${def.unit}` : def.unit ? `${n} ${def.unit}` : n;
};

// d: buildSummary() output; mode: 'rules' | 'ai' | 'replay'.
export function decisionRecord(scn, finalState, path, d, mode = 'rules') {
  const led = scn.ledger || {};
  const caseDate = (scn.facts || []).find((f) => f.id === 'case.today')?.value || '';
  const basis = `${led.informationBasis || `Response Simulation rehearsal of "${scn.decision.question}".`} Agents: ${mode === 'ai' ? 'live AI (validated, clamped to lever limits)' : mode === 'replay' ? 'a saved AI run' : 'rule-based'}.`;
  const cmp = d.compare;
  const mine = cmp.rows.find((r) => r.played);
  const rival = cmp.rows.filter((r) => r.alternative !== mine?.alternative).reduce((b, r) => (!b || r.cells[0].best.score > b.cells[0].best.score ? r : b), null);
  const betterTripwires = d.audit.signals.filter((x) => x.better).map((x) => x.better);

  const decisions = [];
  finalState.history.forEach((h, i) => {
    if (['hold', 'review'].includes(h.optionId)) return;
    const o = optionById(scn, h.optionId) || h.option;
    const top = h.situation.moved.slice(0, 3).map((m) => `${meterOf(scn, m.id).name} ${fmt(meterOf(scn, m.id), m.to)}`).join(', ');
    const opening = i === 0;
    const prev = finalState.history[i - 1];
    const others = h.decision.options.filter((x) => x.id !== h.optionId && !['hold', 'review'].includes(x.id)).map((x) => x.name);
    const meterTripwires = scn.assumptions.filter((a) => a.meter && (o.effects || []).some((e) => e.meter === a.meter)).map((a) => a.statement);
    decisions.push({
      decision_id: opening && led.decisionId ? led.decisionId : slug(`${h.optionId}-${roundLabel(scn, h.round)}`),
      title: o.name,
      owner: o.owner || '',
      description: o.description || o.summary || '',
      status: 'proposed',
      decided_on: '',
      impact: o.impact || (opening ? 'high' : 'medium'),
      reversibility: o.reversibility || 'reversible',
      rationale: opening
        ? `Rehearsed against six agents over ${scn.decision.horizon || `${scn.decision.rounds} rounds`}: this path scores ${d.you.score.total}/100${mine?.asWritten ? `; the proposal as written ${mine.asWritten.score}` : ''}; the strongest version of this opening ${mine ? mine.cells[0].best.score : '?'} (${mine ? mine.cells[0].best.names.slice(1).join(' → ') : ''}).`
        : `Chosen for ${roundLabel(scn, h.round)}. Biggest cost in the quarter before: ${prev?.situation.because[0]?.text || 'none'}.`,
      information_basis: basis,
      expected_outcome: `End of ${roundLabel(scn, h.round)} in the rehearsal: ${top || 'little change'}.`,
      alternative: opening ? (rival?.name || '') : others.join('; '),
      alternative_reason: opening && rival ? `Strongest follow-up ${rival.cells.map((c, k) => `${c.best.score} (${cmp.worlds[k].label})`).join(', ')} vs ${mine.cells.map((c) => c.best.score).join(', ')} for this opening.` : '',
      tripwire: opening ? betterTripwires.join(' | ') : meterTripwires.join(' | '),
      tripwire_status: 'Armed (new)',
      source: SOURCE,
    });
  });
  const openingId = decisions[0]?.decision_id || '';

  const assumptions = [
    ...(led.newAssumptions || []).map((a) => ({ assumption_id: a.assumption_id, decision_id: openingId, statement: a.statement, owner: a.owner || '', load_bearing: 'yes', basis: a.basis || '', latest_status: 'new (found in the rehearsal)', source: SOURCE })),
    ...scn.assumptions.map((a) => {
      const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
      const v = a.meter ? finalState.meters[a.meter] : finalState.signals[a.signal];
      const broken = a.direction === 'above' ? v > a.threshold : v < a.threshold;
      const bandNow = a.signal ? bandStatus(def, v) : null;
      const ours = !a.decision || a.decision === led.replacesDecision; // the proposal's own assumptions belong to the new record
      return { assumption_id: a.id, decision_id: ours ? openingId : slug(a.decision), statement: a.statement, owner: a.owner || '', load_bearing: 'yes', basis: `Tripwire ${a.direction} ${fmt(def, a.threshold)} on ${def.name}.`, latest_status: `${bandNow || (broken ? 'not holding' : 'holding')} at the end of the rehearsal (${fmt(def, v)})`, source: SOURCE };
    }),
  ];
  const instruments = (led.instruments || []).map((x) => ({ ...x, source: SOURCE }));
  return { decisions, assumptions, instruments, caseDate };
}

const cell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
// headers: optional renames, e.g. the case data's dated column "tripwire_status_2026_11_23".
export function toCsv(rows, columns, headers = {}) {
  return [columns.map((c) => headers[c] || c).join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}
export function csvFiles(rec) {
  const dated = rec.caseDate ? { tripwire_status: `tripwire_status_${rec.caseDate.replace(/-/g, '_')}` } : {};
  return {
    'decisions.csv': toCsv(rec.decisions, COLUMNS.decisions, dated),
    'assumptions.csv': toCsv(rec.assumptions, COLUMNS.assumptions),
    'instruments.csv': toCsv(rec.instruments, COLUMNS.instruments),
  };
}
