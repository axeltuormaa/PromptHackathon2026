// ui/dom.js: tiny DOM and formatting helpers shared by the UI modules.
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Number formatting (display only; all arithmetic lives in js/core).
export function num(v, d = 0) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  const x = Math.round(v * 10 ** d) / 10 ** d;
  return x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
export function withUnit(v, def, d) {
  const s = num(v, d ?? def.decimals ?? 0);
  const u = def.unit || '';
  if (!u) return s;
  return u === '%' ? `${s}%` : u.startsWith('/') ? `${s}${u}` : `${s} ${u}`;
}
export function signed(v, d = 0) { const s = num(Math.abs(v), d); return (Math.round(Math.abs(v) * 10 ** d) === 0 ? '±' : v > 0 ? '+' : '−') + s; }
export function factValueText(f) {
  if (f.value === null || f.value === undefined) return '';
  const v = typeof f.value === 'number' ? (Number.isInteger(f.value) ? f.value.toLocaleString('en-US') : String(Math.round(f.value * 10000) / 10000)) : String(f.value);
  return f.unit && f.unit !== 'date' ? `${v} ${f.unit}` : v;
}

// Persistent settings (wrapped: storage can be unavailable in private windows or previews).
export const store = {
  get(k, fallback = null) { try { const v = localStorage.getItem(k); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

let toastTimer = null;
export function toast(msg, kind = '') {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 4200);
}

export function download(filename, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.onchange = () => {
      const f = inp.files && inp.files[0];
      if (!f) return resolve(null);
      const r = new FileReader();
      r.onload = () => resolve({ name: f.name, text: String(r.result) });
      r.readAsText(f);
    };
    inp.click();
  });
}
