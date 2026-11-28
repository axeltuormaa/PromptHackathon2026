// ui/wizard.js: "Set up your own company" in eight short steps. Drafts autosave to localStorage.
import {
  newDraft, buildScenarioFromDraft, validateStep, defaultAssumptions, moveEffectsPreview, stepsToEffects, parseFactsCsv, resolveCare,
  ALT_PROFILES, AGENT_TEMPLATES, slug,
} from '../wizard/model.js';
import { normalizeScenario, METER_ROLES } from '../core/validate.js';
import { CATEGORIES, AGENT_IDS } from '../core/agents.js';
import { $, $$, esc, store, toast, download, pickFile, signed } from './dom.js';
import { icon, AGENT_ICON, CATEGORY_ICON } from './icons.js';
import { infoBtn } from './info.js';

export const WIZARD_KEY = 'srs.wizardDraft.v2';
const KEY = WIZARD_KEY;
const MOVE_CATEGORIES = ['pricing', 'growth', 'service', 'operations', 'people', 'partner', 'cost', 'other'];
const STEPS = ['Company', 'Decision', 'Meters', 'Six agents', 'Later cards', 'Tripwires', 'Events', 'Review'];
const STEP_HELP = [
  'Who is playing. Only the name is required.',
  'The move you want to test and its alternatives. Round 1 starts with this choice; later rounds offer new cards.',
  'What you will watch. Pick 3 to 6. Red line = where it hurts; amber = where you would revisit the decision.',
  'Fill the six agents. Each acts in its own interest after your decision: three outside (competitors, legislation, customers), three inside (employees, sales teams, operations).',
  'The cards offered after round 1. A card moves up the menu when the agent it answers has just hurt you. Effects come from templates; edit them if you know better.',
  'The assumptions your plan rests on. When a meter crosses one, an alert names the decision it breaks and its owner.',
  'Surprises that hit at the end of a round. "Random" picks a round deterministically.',
  'Check, export, and start.',
];

let W = null; // { draft, step, errors, visited, cb }

export function openWizard(cb) {
  const saved = store.get(KEY);
  W = { draft: saved && saved.draft ? saved.draft : newDraft(), step: saved?.step || 1, errors: {}, visited: new Set([1]), cb };
  for (let i = 1; i <= W.step; i++) W.visited.add(i);
  render();
}

function save() { store.set(KEY, { draft: W.draft, step: W.step }); }

// ------------------------------------------------------------------ field helpers
function getPath(o, p) { return p.split('.').reduce((a, k) => (a == null ? a : a[k]), o); }
function setPath(o, p, v) { const ks = p.split('.'); const last = ks.pop(); const t = ks.reduce((a, k) => a[k], o); t[last] = v; }
const errFor = (p) => W.errors[p] ? `<span class="f-err" role="alert">${esc(W.errors[p])}</span>` : '';
function field(label, path, { type = 'text', help = '', ph = '', req = false, numeric = false, wide = false, rows = 0 } = {}) {
  const v = getPath(W.draft, path) ?? '';
  const id = 'f_' + path.replace(/\./g, '_');
  const input = rows
    ? `<textarea id="${id}" data-path="${path}" rows="${rows}" placeholder="${esc(ph)}">${esc(v)}</textarea>`
    : `<input id="${id}" data-path="${path}" ${numeric ? 'data-num="1" inputmode="decimal"' : ''} type="${type}" value="${esc(v)}" placeholder="${esc(ph)}" ${W.errors[path] ? 'aria-invalid="true"' : ''}>`;
  return `<div class="field ${wide ? 'wide' : ''} ${W.errors[path] ? 'has-err' : ''}"><label for="${id}" class="f-label">${esc(label)}${req ? ' <span class="req">*</span>' : ''}</label>${help ? infoBtn({ title: label, what: help }) : ''}${input}${errFor(path)}</div>`;
}
function select(label, path, options, { help = '' } = {}) {
  const v = String(getPath(W.draft, path) ?? '');
  const id = 'f_' + path.replace(/\./g, '_');
  return `<div class="field"><label for="${id}" class="f-label">${esc(label)}</label>${help ? infoBtn({ title: label, what: help }) : ''}<select id="${id}" data-path="${path}" data-rerender="1">${options.map(([val, txt]) => `<option value="${esc(val)}" ${String(val) === v ? 'selected' : ''}>${esc(txt)}</option>`).join('')}</select></div>`;
}
function toggleBox(path, on, label) {
  return `<label class="toggle-on"><input type="checkbox" data-path="${path}" data-bool="1" data-rerender="1" ${on ? 'checked' : ''}> ${esc(label)}</label>`;
}
function liveMeters() {
  return W.draft.meters.filter((m) => m.on !== false).map((m) => ({ ...m, start: Number(m.start), min: Number(m.min), max: Number(m.max), higherIsBetter: m.higherIsBetter !== false }));
}
function effectChips(effects) {
  const ms = liveMeters();
  return effects.length ? effects.map((e) => { const m = ms.find((x) => x.id === e.meter); if (!m) return ''; const good = m.higherIsBetter ? e.delta > 0 : e.delta < 0; return `<span class="chip ${good ? 'good' : 'bad'}">${esc(m.name)} ${signed(e.delta, 1)}${e.delay ? ' later' : ''}</span>`; }).join('') : '<span class="chip quiet">No meter effect</span>';
}
function effectEditor(basePath, item) {
  const ms = liveMeters();
  const prev = item.deltas || Object.fromEntries((moveEffectsPreview(ms, item)).map((e) => [e.meter, e.delta]));
  return `<details class="fx-edit" ${item.deltas ? 'open' : ''}><summary>Edit effects</summary><div class="fx-grid">
    ${ms.map((m) => `<label class="fx-row"><span>${esc(m.name)}</span><input type="text" inputmode="decimal" data-fx="${basePath}" data-meter="${esc(m.id)}" value="${esc(prev[m.id] ?? '')}" placeholder="0"></label>`).join('')}
    </div><p class="hint">Change per turn when played (positive = the meter goes up). Leave empty for no effect.</p></details>`;
}

// ------------------------------------------------------------------ steps
function step1() {
  return `<div class="fgrid">
    ${field('Company name', 'company.name', { req: true, help: 'Shown on every screen.', ph: 'e.g. Acme Robotics' })}
    ${field('Industry', 'company.industry', { help: 'One line, e.g. "B2B software" or "Food retail".' })}
    ${field('Size', 'company.size', { help: 'Revenue, employees, or both.', ph: 'e.g. EUR 120M revenue, 600 people' })}
    ${field('Countries or markets', 'company.markets', { help: 'Comma-separated.', ph: 'Finland, Sweden, Germany' })}
    ${field('Short description', 'company.description', { wide: true, rows: 2, help: 'What the company does, in a sentence or two.' })}
  </div>`;
}
function step2() {
  const alts = W.draft.decision.alternatives;
  return `<div class="fgrid">
    ${field('The decision, as a question', 'decision.question', { req: true, wide: true, help: 'What the leadership team must decide.', ph: 'Should we enter Germany next year?' })}
    ${field('The move being tested', 'decision.move', { wide: true, help: 'The proposal on the table, in one line.', ph: 'Launch in Germany with a local sales team' })}
    ${field('Time horizon', 'decision.horizon', { help: 'e.g. "2027" or "Next 12 months".' })}
    ${field('Number of rounds', 'decision.rounds', { numeric: true, help: 'Each round is one decision followed by six agent reactions. 3 or 4 work best.' })}
    ${field('Round labels', 'decision.roundLabels', { help: 'Comma-separated, e.g. "Q1, Q2, Q3". Empty = Round 1, Round 2…', ph: 'Q1 2027, Q2 2027, Q3 2027' })}
  </div>
  <h3 class="wz-sub">Alternatives (2–4) ${infoBtn({ title: 'Alternatives', what: 'The options for the opening decision. The team picks one in round 1. The effect template gives each a sensible default; choose "Custom" for no default effects.' })}</h3>
  ${errFor('decision.alternatives')}
  <div class="alts">${alts.map((a, i) => `<div class="alt-row">
      ${field(`Option ${i + 1}`, `decision.alternatives.${i}.name`, { ph: 'Name' })}
      ${field('One line', `decision.alternatives.${i}.summary`, { ph: 'What it means' })}
      ${select('Effect template', `decision.alternatives.${i}.profile`, Object.entries(ALT_PROFILES).map(([k, v]) => [k, v.label]), { help: 'Default effects when this option is chosen.' })}
      <button type="button" class="iconbtn danger" data-act="del-alt" data-i="${i}" aria-label="Remove option ${i + 1}" ${alts.length <= 2 ? 'disabled' : ''}>${icon('trash')}</button>
    </div>`).join('')}</div>
  ${alts.length < 4 ? `<button type="button" class="ghost" data-act="add-alt">${icon('plus')} Add an option</button>` : ''}`;
}
function step3() {
  const ms = W.draft.meters;
  return `${errFor('meters')}<div class="cardgrid">${ms.map((m, i) => `<div class="wcard ${m.on === false ? 'off' : ''}">
      <div class="wc-head">${icon(m.icon || 'gauge')}<b>${esc(m.name || 'New meter')}</b>${toggleBox(`meters.${i}.on`, m.on !== false, 'Use')}</div>
      ${m.on === false ? `<p class="hint">${esc(m.explanation || '')}</p>` : `<div class="fgrid small">
        ${field('Name', `meters.${i}.name`)}${field('Unit', `meters.${i}.unit`, { help: '%, EUR M, months, /100…' })}
        ${field('Start', `meters.${i}.start`, { numeric: true, help: 'Value today.' })}${field('Red line', `meters.${i}.red`, { numeric: true, help: 'Beyond this it really hurts.' })}
        ${field('Amber', `meters.${i}.amber`, { numeric: true, help: 'Where you would revisit the decision (optional).' })}${field('Healthy', `meters.${i}.good`, { numeric: true, help: 'A good end value; scoring gives full points here.' })}
        ${field('Min', `meters.${i}.min`, { numeric: true, help: 'Bottom of the bar.' })}${field('Max', `meters.${i}.max`, { numeric: true, help: 'Top of the bar.' })}
        ${field('Weight', `meters.${i}.weight`, { numeric: true, help: 'Importance in the final score (default 1).' })}
        ${select('Direction', `meters.${i}.higherIsBetter`, [['true', 'Higher is better'], ['false', 'Lower is better']])}
        ${select('Kind', `meters.${i}.role`, METER_ROLES.map((r) => [r, r]), { help: 'Lets the generic agent behaviour find the meter an agent cares about.' })}
      </div>`}</div>`).join('')}</div>
    <button type="button" class="ghost" data-act="add-meter">${icon('plus')} Add a custom meter</button>`;
}
function careRows(i, a) {
  const ms = liveMeters();
  const rows = (a.cares || []).map((c, j) => {
    const cur = resolveCare(ms, c) || '';
    return `<div class="care-row">
      <label class="care-meter"><span class="sr-only">Meter</span><select data-path="agents.${i}.cares.${j}.meter" data-rerender="1" aria-label="Meter it cares about">${ms.map((m) => `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
      <label class="care-w"><span class="sr-only">Weight</span><input type="text" inputmode="decimal" data-path="agents.${i}.cares.${j}.weight" data-num="1" value="${esc(c.weight ?? '')}" aria-label="Weight"></label>
      <label class="care-d"><span class="sr-only">Wants</span><select data-path="agents.${i}.cares.${j}.wants" data-rerender="1" aria-label="Wants it to go"><option value="up" ${c.wants !== 'down' ? 'selected' : ''}>wants it up</option><option value="down" ${c.wants === 'down' ? 'selected' : ''}>wants it down</option></select></label>
      <button type="button" class="iconbtn danger" data-act="del-care" data-i="${i}" data-j="${j}" aria-label="Remove">${icon('trash')}</button>
      ${errFor(`agents.${i}.cares.${j}.weight`)}</div>`;
  }).join('');
  return `<div class="cares">${rows || '<p class="hint">Nothing yet: their position will stay at 50.</p>'}<button type="button" class="ghost small" data-act="add-care" data-i="${i}">${icon('plus')} Add a meter it cares about</button></div>`;
}
function leverRows(i, a) {
  const ms = liveMeters();
  return `<div class="levers">${(a.levers || []).map((l, j) => `<div class="lever-row ${l.on === false ? 'off' : ''}">
      <div class="lv-head">${toggleBox(`agents.${i}.levers.${j}.on`, l.on !== false, '')}<b>${esc(l.name || l.kind)}</b><span class="tag">${esc(l.kind)}</span></div>
      ${l.on === false ? '' : `${field('Name', `agents.${i}.levers.${j}.name`)}<div class="chips">${effectChips(moveEffectsPreview(ms, l))}</div>${effectEditor(`agents.${i}.levers.${j}`, l)}`}
    </div>`).join('')}${errFor(`agents.${i}.levers`)}</div>`;
}
function step4() {
  return `<p class="hint">Exactly six agents, one per slot. Use real names: "Tallgrass", "Our 12 key accounts", "Works council". The templates give sensible objectives and levers.</p>
    <div class="agentgrid">${W.draft.agents.map((a, i) => {
      const cat = CATEGORIES.find((c) => c.id === a.category);
      return `<div class="wcard agentcard ${esc(cat.side)}">
        <div class="wc-head">${icon(AGENT_ICON[a.category])}<b>${esc(cat.label)}</b><span class="tag">${esc(cat.side)}</span>${infoBtn({ title: cat.label, what: cat.help })}
          <button type="button" class="ghost small" data-act="reset-agent" data-i="${i}" title="Reset this agent to its template">Reset</button></div>
        <div class="fgrid small">
          ${field('Name', `agents.${i}.name`, { help: 'Who exactly this is in your company\'s world.' })}
          ${field('Objective', `agents.${i}.objective`, { wide: true, help: 'One sentence. The agent picks the action that best serves this, even when it hurts you.' })}
          ${field('What it can see (one line each)', `agents.${i}.notes`, { wide: true, rows: 2, help: 'Private information only this agent knows. In live AI mode it is the only company knowledge the agent gets, plus the state and the actions before it.' })}
          ${field('Fact ids it can use (comma-separated)', `agents.${i}.factIds`, { wide: true, help: 'Optional: ids from the facts you import in the last step.', ph: 'e.g. churn_2026, rival_price_gap' })}
        </div>
        <h4 class="wz-mini">Cares about ${infoBtn({ title: 'Cares about', what: 'Weighted meters. The position bar on the table is 100 × the weighted average of how good each meter is for this agent. Rivals want your win rate down; your own people want morale up.' })}</h4>
        ${careRows(i, a)}
        <h4 class="wz-mini">Levers ${infoBtn({ title: 'Levers', what: 'What the agent can do. Each lever moves its meters by at most 2.5× the effect shown (that is the limit enforced in code, also for live AI).' })}</h4>
        ${leverRows(i, a)}
        ${errFor(`agents.${i}.name`)}${errFor(`agents.${i}.objective`)}
      </div>`;
    }).join('')}</div>`;
}
function step5() {
  const ms = liveMeters();
  return `${errFor('moves')}<div class="cardgrid">${W.draft.moves.map((m, i) => `<div class="wcard ${m.on === false ? 'off' : ''}">
      <div class="wc-head">${icon(m.icon || CATEGORY_ICON[m.category] || 'dot')}<b>${esc(m.name || 'New card')}</b><span class="tag">${esc(m.category)}</span>${toggleBox(`moves.${i}.on`, m.on !== false, 'Use')}</div>
      ${m.on === false ? `<p class="hint">${esc(m.summary || '')}</p>` : `<div class="fgrid small">
        ${field('Name', `moves.${i}.name`)}${field('Cost', `moves.${i}.cost`, { help: 'Shown on the card, e.g. "EUR 2M" or "Customer goodwill".' })}
        ${field('One line', `moves.${i}.summary`, { wide: true })}
        ${select('Category', `moves.${i}.category`, MOVE_CATEGORIES.map((c) => [c, c]), { help: 'Used for the likely push-back shown in the card\'s ⓘ.' })}
        ${select('Answers', `moves.${i}.answers`, [['', 'No one in particular'], ...CATEGORIES.map((c) => [c.id, c.label])], { help: 'The card moves up the menu when this agent hurt you in the previous round.' })}
      </div><div class="chips">${effectChips(moveEffectsPreview(ms, m).concat(m.deltas ? [] : stepsToEffects(ms, m.later, { delay: 1 })))}</div>${effectEditor(`moves.${i}`, m)}`}</div>`).join('')}</div>
    <button type="button" class="ghost" data-act="add-move">${icon('plus')} Add a custom card</button>`;
}
function step6() {
  const ms = liveMeters();
  const rows = W.draft.assumptions;
  return `<p class="hint">One assumption per meter is suggested. Name an owner: an assumption nobody owns is a finding in itself.</p>
    <div class="asm-list">${rows.map((a, i) => `<div class="asm-row">
      ${field('Assumption', `assumptions.${i}.statement`, { wide: true, help: 'What must stay true for the plan to work.' })}
      ${select('Meter', `assumptions.${i}.meterId`, ms.map((m) => [m.id, m.name]))}
      ${field('Threshold', `assumptions.${i}.threshold`, { numeric: true, help: 'The tripwire: crossing it raises an alert.' })}
      ${field('Owner', `assumptions.${i}.owner`, { help: 'Who will say when it breaks.', ph: 'Name (role)' })}
      <button type="button" class="iconbtn danger" data-act="del-asm" data-i="${i}" aria-label="Remove assumption">${icon('trash')}</button>
    </div>`).join('')}</div>
    <button type="button" class="ghost" data-act="add-asm">${icon('plus')} Add an assumption</button>`;
}
function step7() {
  const ms = liveMeters();
  const n = Number(W.draft.decision.rounds) || 3;
  return `<div class="cardgrid">${W.draft.events.map((e, i) => `<div class="wcard ${e.on === false ? 'off' : ''}">
      <div class="wc-head">${icon('news')}<b>${esc(e.name || 'New event')}</b>${toggleBox(`events.${i}.on`, e.on !== false, 'Use')}</div>
      ${e.on === false ? `<p class="hint">${esc(e.summary || '')}</p>` : `<div class="fgrid small">
        ${field('Name', `events.${i}.name`)}${select('When', `events.${i}.turn`, [...Array.from({ length: n }, (_, t) => [String(t + 1), `End of round ${t + 1}`]), ['random', 'Random round']])}
        ${field('One line', `events.${i}.summary`, { wide: true })}
      </div><div class="chips">${effectChips(moveEffectsPreview(ms, e))}</div>${effectEditor(`events.${i}`, e)}`}</div>`).join('')}</div>
    <button type="button" class="ghost" data-act="add-event">${icon('plus')} Add an event</button>`;
}
function step8() {
  const scn = buildScenarioFromDraft(W.draft);
  const r = normalizeScenario(scn);
  W.lastBuilt = r;
  const count = (k) => (scn[k] || []).length;
  return `<div class="review">
    <div class="rv-grid">
      <div class="rv"><span class="rv-n">${esc(scn.company.name)}</span><span class="rv-l">${esc(scn.decision.question || 'No question yet')}</span></div>
      <div class="rv"><span class="rv-n">${scn.decisions[0].options.length}</span><span class="rv-l">alternatives</span></div>
      <div class="rv"><span class="rv-n">${count('meters')}</span><span class="rv-l">meters</span></div>
      <div class="rv"><span class="rv-n">${count('agents')}</span><span class="rv-l">agents</span></div>
      <div class="rv"><span class="rv-n">${(scn.decisions[1]?.options.length || 1) - 1}</span><span class="rv-l">later cards</span></div>
      <div class="rv"><span class="rv-n">${count('assumptions')}</span><span class="rv-l">tripwires</span></div>
      <div class="rv"><span class="rv-n">${count('events')}</span><span class="rv-l">events</span></div>
      <div class="rv"><span class="rv-n">${(W.draft.facts || []).length}</span><span class="rv-l">imported facts</span></div>
    </div>
    ${r.errors.length ? `<div class="msgbox err"><b>Fix before starting:</b><ul>${r.errors.map((e) => `<li>${esc(e.msg)}</li>`).join('')}</ul></div>` : `<div class="msgbox ok">${icon('check')} Ready to play.</div>`}
    ${r.warnings.length ? `<div class="msgbox warn"><b>Worth a look:</b><ul>${r.warnings.map((e) => `<li>${esc(e.msg)}</li>`).join('')}</ul></div>` : ''}
    <div class="rv-actions">
      <button type="button" class="ghost" data-act="csv">${icon('upload')} Import facts (CSV)</button>
      ${infoBtn({ title: 'Facts CSV', what: 'A CSV with columns id,label,value,unit,source. Facts appear in the fact drawer and in ⓘ popovers.', lines: ['Example row: churn_2026,Customer churn 2026,8.5,%,CRM export'] })}
      <button type="button" class="ghost" data-act="export">${icon('download')} Export scenario JSON</button>
      <button type="button" class="ghost" data-act="export-draft">${icon('download')} Save draft file</button>
    </div>
  </div>`;
}
const STEP_FN = [null, step1, step2, step3, step4, step5, step6, step7, step8];

// ------------------------------------------------------------------ render + events
function render() {
  const root = $('#screen-wizard');
  const st = W.step;
  if (st === 6 && !W.draft.assumptions.length) W.draft.assumptions = defaultAssumptions(W.draft);
  if (st === 6) { const ids = new Set(liveMeters().map((m) => m.id)); W.draft.assumptions = W.draft.assumptions.filter((a) => ids.has(a.meterId)); }
  const pct = Math.round(((st - 1) / (STEPS.length - 1)) * 100);
  root.innerHTML = `<div class="wizard">
    <div class="wz-top">
      <div class="wz-progress" role="progressbar" aria-valuemin="1" aria-valuemax="8" aria-valuenow="${st}" aria-label="Setup progress"><div class="wz-bar" style="width:${pct}%"></div></div>
      <ol class="wz-steps">${STEPS.map((s, i) => `<li><button type="button" class="wz-step ${i + 1 === st ? 'active' : W.visited.has(i + 1) ? 'done' : ''}" data-act="goto" data-i="${i + 1}" ${W.visited.has(i + 1) ? '' : 'disabled'}><span class="wz-n">${i + 1}</span><span class="wz-l">${s}</span></button></li>`).join('')}</ol>
    </div>
    <div class="wz-body panel">
      <div class="wz-title"><h2>${st}. ${STEPS[st - 1]}</h2><span class="sub">${esc(STEP_HELP[st - 1])}</span></div>
      <div class="wz-content">${STEP_FN[st]()}</div>
    </div>
    <div class="wz-foot">
      <div class="wz-left"><button type="button" class="ghost" data-act="cancel">${icon('home')} Exit</button><button type="button" class="ghost" data-act="import">${icon('upload')} Import JSON</button><button type="button" class="ghost danger" data-act="reset">Start over</button><span class="muted small" id="wzSaved"></span></div>
      <div class="wz-right">${st > 1 ? `<button type="button" class="secondary" data-act="back">${icon('arrowLeft')} Back</button>` : ''}
        ${st < 8 ? `<button type="button" class="primary" data-act="next">Next ${icon('arrowRight')}</button>${st > 1 ? `<button type="button" class="ghost" data-act="goto" data-i="8">Skip to review</button>` : ''}` : `<button type="button" class="primary big" data-act="start" ${W.lastBuilt?.errors.length ? 'disabled' : ''}>${icon('play')} Start the game</button>`}</div>
    </div></div>`;
  bind(root);
}

function bind(root) {
  root.oninput = (e) => {
    const t = e.target;
    if (t.dataset.fx) {
      const item = getPath(W.draft, t.dataset.fx);
      const base = item.deltas || Object.fromEntries(moveEffectsPreview(liveMeters(), item).map((x) => [x.meter, x.delta]));
      item.deltas = { ...base, [t.dataset.meter]: t.value === '' ? '' : Number(t.value) };
      save();
      return;
    }
    if (!t.dataset.path || t.dataset.rerender) return;
    let v = t.value;
    if (t.dataset.num) v = v === '' ? '' : (Number.isFinite(Number(v)) ? Number(v) : v);
    setPath(W.draft, t.dataset.path, v);
    if (W.errors[t.dataset.path]) { delete W.errors[t.dataset.path]; const box = t.closest('.field'); box.classList.remove('has-err'); box.querySelector('.f-err')?.remove(); t.removeAttribute('aria-invalid'); }
    save();
    flashSaved();
  };
  root.onchange = (e) => {
    const t = e.target;
    if (!t.dataset.path || !t.dataset.rerender) return;
    let v = t.dataset.bool ? t.checked : t.value;
    if (t.dataset.path.endsWith('.higherIsBetter')) v = t.value === 'true';
    setPath(W.draft, t.dataset.path, v);
    if (t.dataset.path.endsWith('.on') && t.dataset.path.startsWith('meters')) W.draft.assumptions = [];
    save();
    render();
  };
  root.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    const i = Number(b.dataset.i);
    const d = W.draft;
    if (act === 'next') return go(W.step + 1, true);
    if (act === 'back') return go(W.step - 1, false);
    if (act === 'goto') return go(i, i > W.step);
    if (act === 'add-alt') d.decision.alternatives.push({ name: '', summary: '', profile: 'custom' });
    if (act === 'del-alt') d.decision.alternatives.splice(i, 1);
    if (act === 'add-meter') d.meters.push({ id: uniq('meter', d.meters), name: 'New meter', icon: 'gauge', role: 'growth', unit: '', start: 50, min: 0, max: 100, red: 30, amber: 40, good: 70, higherIsBetter: true, on: true });
    if (act === 'add-care') { const ag = d.agents[i]; ag.cares = ag.cares || []; ag.cares.push({ meter: liveMeters()[0]?.id, weight: 0.2, wants: 'up' }); }
    if (act === 'del-care') d.agents[i].cares.splice(Number(b.dataset.j), 1);
    if (act === 'reset-agent') { if (!confirm('Reset this agent to its template?')) return; const fresh = newDraft().agents.find((x) => x.category === d.agents[i].category); d.agents[i] = fresh; }
    if (act === 'add-move') d.moves.push({ id: uniq('card', d.moves), category: 'other', icon: 'dot', name: 'New card', cost: '', summary: '', answers: '', fx: {}, deltas: {}, on: true });
    if (act === 'add-asm') d.assumptions.push({ meterId: liveMeters()[0]?.id, statement: '', owner: '', threshold: '' });
    if (act === 'del-asm') d.assumptions.splice(i, 1);
    if (act === 'add-event') d.events.push({ id: uniq('event', d.events), name: 'New event', turn: 2, summary: '', fx: {}, deltas: {}, on: true });
    if (act === 'cancel') { W.cb.onCancel(); return; }
    if (act === 'reset') { if (!confirm('Start over with a fresh draft? Your current draft will be cleared.')) return; W.draft = newDraft(); W.step = 1; W.visited = new Set([1]); W.errors = {}; }
    if (act === 'export') { const r = normalizeScenario(buildScenarioFromDraft(d)); download(`${slug(d.company.name || 'scenario')}.scenario.json`, JSON.stringify(r.draft, null, 2)); return; }
    if (act === 'export-draft') { download(`${slug(d.company.name || 'draft')}.draft.json`, JSON.stringify({ draftVersion: 1, draft: d }, null, 2)); return; }
    if (act === 'import') return importJson();
    if (act === 'csv') {
      const f = await pickFile('.csv,text/csv');
      if (!f) return;
      const r = parseFactsCsv(f.text);
      if (r.error) { toast(r.error, 'warn'); return; }
      const ids = new Set(r.facts.map((x) => x.id));
      d.facts = [...(d.facts || []).filter((x) => !ids.has(x.id)), ...r.facts];
      toast(`Imported ${r.facts.length} facts.`);
    }
    if (act === 'start') {
      const r = normalizeScenario(buildScenarioFromDraft(d));
      if (r.errors.length) { toast('Fix the listed problems first.', 'warn'); return; }
      W.cb.onStart(r.scenario);
      return;
    }
    save();
    render();
  };
}
function uniq(base, list) { let n = list.length + 1; while (list.some((x) => x.id === `${base}${n}`)) n++; return `${base}${n}`; }
function go(step, validate) {
  if (step < 1 || step > 8) return;
  if (validate) {
    for (let s = W.step; s < step; s++) {
      const errs = validateStep(W.draft, s);
      if (Object.keys(errs).length) { W.step = s; W.errors = errs; render(); const first = $('.has-err input, .has-err select, .f-err'); if (first && first.focus) first.focus(); toast('A few fields need attention.', 'warn'); return; }
    }
  }
  W.errors = {};
  W.step = step;
  for (let i = 1; i <= step; i++) W.visited.add(i);
  save();
  render();
  window.scrollTo({ top: 0 });
}
let savedTimer = null;
function flashSaved() { const n = $('#wzSaved'); if (!n) return; n.textContent = 'Draft saved'; clearTimeout(savedTimer); savedTimer = setTimeout(() => { n.textContent = ''; }, 1200); }

async function importJson() {
  const f = await pickFile('.json,application/json');
  if (!f) return;
  let obj;
  try { obj = JSON.parse(f.text); } catch { toast('That file is not valid JSON.', 'warn'); return; }
  if (obj.draftVersion && obj.draft) { W.draft = obj.draft; W.step = 1; W.visited = new Set([1, 2, 3, 4, 5, 6, 7, 8]); save(); render(); toast('Draft loaded.'); return; }
  const r = normalizeScenario(obj);
  if (r.errors.length) { toast(`Scenario has ${r.errors.length} problem(s): ${r.errors[0].msg}`, 'warn'); return; }
  W.cb.onStart(r.scenario);
}

// test hook
export function wizardState() { return W; }
export { STEPS };
