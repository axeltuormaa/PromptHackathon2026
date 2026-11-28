// ui/domino.js: the "domino chain" strip: a short sequence of icons that shows how one round compounded
// (rival cuts price → sales discounts → margin falls → finance tightens approvals). Used on the board and in the summary.
import { meterOf } from '../core/engine.js';
import { esc, signed } from './dom.js';
import { icon } from './icons.js';

// Result nodes: what the agents and knock-ons did to the meters this round. The decision's own effects and news
// (e.g. a quarterly reset) are not consequences of the chain, so they are left out here and shown in "What changed".
export function outcomeNodes(scn, situation, n = 2) {
  const chainOnly = Array.isArray(situation.chainMoved); // older saved records have only "moved"
  return (chainOnly ? situation.chainMoved : situation.moved || []).slice(0, n).map((m) => {
    const def = meterOf(scn, m.id);
    const delta = chainOnly ? m.chain : m.delta;
    return { kind: 'result', icon: def.icon || 'gauge', label: `${def.name} ${signed(delta, def.decimals ?? 0)}`, impact: chainOnly ? m.chainImpact : m.impact, reactsTo: [] };
  });
}

export function chainHtml(nodes) {
  if (!nodes.length) return '<span class="muted">Nothing compounded this round.</span>';
  return `<ol class="chain" aria-label="Domino chain">${nodes.map((n, i) => {
    const tone = n.kind === 'player' ? 'player' : n.impact < 0 ? 'hurt' : n.impact > 0 ? 'help' : 'flat';
    return `${i ? `<li class="cn-arrow" aria-hidden="true">${icon('arrowRight', 'tiny')}</li>` : ''}<li class="cn ${esc(n.kind)} ${tone}"><span class="cn-ic">${icon(n.icon || 'dot')}</span><span class="cn-l">${esc(n.label)}</span></li>`;
  }).join('')}</ol>`;
}
