// ui/info.js: the one reusable "ⓘ" component.
// infoBtn(content) returns the button HTML; one shared popover shows:
//   title · what it means (plain language) · why it matters · formula · source facts · extra lines.
// Opens on click (and on hover for mouse users), closes on Esc, click outside, or mouse leave
// (when opened by hover). Keyboard: Tab to the ⓘ, Enter/Space opens and moves focus into the
// popover, Esc closes and returns focus to the ⓘ.
import { esc, factValueText } from './dom.js';

const REG = new Map();
let seq = 0;
let factLookup = () => null;
let current = null; // { btn, byHover }
let hoverTimer = null;
const canHover = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

export function setFactLookup(fn) { factLookup = fn; }

// content: { title, what, why, formula, facts: [ids], lines: [string], html }
export function infoBtn(content, label) {
  const id = 'i' + ++seq;
  REG.set(id, content);
  return `<button type="button" class="info" data-info="${id}" aria-label="${esc(label || `More about ${content.title || 'this'}`)}" aria-haspopup="dialog" aria-expanded="false">i</button>`;
}

function render(c) {
  const facts = (c.facts || []).map((id) => factLookup(id)).filter(Boolean);
  return `
    ${c.title ? `<div class="pop-title" id="pop-title">${esc(c.title)}</div>` : ''}
    ${c.what ? `<p class="pop-what">${esc(c.what)}</p>` : ''}
    ${c.why ? `<p class="pop-why"><b>Why it matters:</b> ${esc(c.why)}</p>` : ''}
    ${c.lines && c.lines.length ? `<ul class="pop-lines">${c.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
    ${c.html || ''}
    ${c.formula ? `<div class="pop-formula"><b>Formula</b><code>${esc(c.formula)}</code></div>` : ''}
    ${facts.length ? `<div class="pop-facts"><b>Source</b>${facts.map((f) => `<div class="pop-fact"><span class="pf-label">${esc(f.label)}</span> <span class="pf-val">${esc(factValueText(f))}</span><span class="pf-src">${esc(f.source || '')}${f.note ? ' · ' + esc(f.note) : ''} · <code>${esc(f.id)}</code></span></div>`).join('')}</div>` : ''}
    <button type="button" class="pop-close" aria-label="Close">×</button>`;
}

function place(pop, btn) {
  const r = btn.getBoundingClientRect();
  pop.style.left = '0px';
  pop.style.top = '0px';
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = Math.min(Math.max(12, r.left + r.width / 2 - w / 2), vw - w - 12);
  let top = r.bottom + 8;
  if (top + h > vh - 12 && r.top - h - 8 > 12) top = r.top - h - 8;
  pop.style.left = `${left + window.scrollX}px`;
  pop.style.top = `${Math.max(12, top) + window.scrollY}px`;
}

export function openInfo(btn, byHover = false) {
  const c = REG.get(btn.dataset.info);
  if (!c) return;
  const pop = document.getElementById('pop');
  if (current && current.btn !== btn) closeInfo(false);
  pop.innerHTML = render(c);
  pop.classList.remove('hidden');
  pop.setAttribute('aria-labelledby', 'pop-title');
  btn.setAttribute('aria-expanded', 'true');
  current = { btn, byHover };
  place(pop, btn);
  pop.querySelector('.pop-close').onclick = () => closeInfo(true);
  if (!byHover) pop.focus();
}

export function closeInfo(returnFocus = true) {
  const pop = document.getElementById('pop');
  if (!current) { pop.classList.add('hidden'); return; }
  pop.classList.add('hidden');
  current.btn.setAttribute('aria-expanded', 'false');
  if (returnFocus && !current.byHover) current.btn.focus();
  current = null;
}

export function initInfo() {
  const pop = document.getElementById('pop');
  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('[data-info]');
    if (btn) {
      e.preventDefault();
      if (current && current.btn === btn && !current.byHover) closeInfo(true);
      else openInfo(btn, false);
      return;
    }
    if (current && !pop.contains(e.target)) closeInfo(false);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) { e.preventDefault(); closeInfo(true); } });
  document.addEventListener('mouseover', (e) => {
    if (!canHover()) return;
    const btn = e.target.closest && e.target.closest('[data-info]');
    if (!btn) return;
    clearTimeout(hoverTimer);
    if (current && current.btn === btn) return;
    if (current && !current.byHover) return; // a clicked popover stays until closed
    hoverTimer = setTimeout(() => openInfo(btn, true), 250);
  });
  document.addEventListener('mouseout', (e) => {
    if (!canHover() || !current || !current.byHover) { clearTimeout(hoverTimer); return; }
    const to = e.relatedTarget;
    if (to && (pop.contains(to) || current.btn.contains(to))) return;
    const leaving = e.target.closest && (e.target.closest('[data-info]') === current.btn || pop.contains(e.target));
    if (leaving) { clearTimeout(hoverTimer); hoverTimer = setTimeout(() => { if (current && current.byHover) closeInfo(false); }, 200); }
  });
  window.addEventListener('resize', () => closeInfo(false));
}
