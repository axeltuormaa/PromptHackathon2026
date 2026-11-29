// core/kpis.js: company-level numbers (revenue, profit, people, orders on time) derived from the operating meters.
// Pure functions. Each KPI starts from a case fact and moves with the meters through documented terms, so every
// change can be traced: value = base + Σ per × (meter now − meter at start). Model estimates, not forecasts.
import { meterOf } from './base.js';

const startMeters = (scn) => Object.fromEntries(scn.meters.map((m) => [m.id, m.start]));

// Orders that miss their ship date when Brno gives `cap` hours a week: the shortfall is covered by letting the
// latest-shipping orders slip first (the same rule the scenario's operations agent uses).
export function lateOrders(k, cap) {
  const short = Math.max(0, k.hoursNeeded - cap * k.weeks);
  const late = [];
  let covered = 0;
  for (const o of k.orders || []) {
    if (covered >= short) break;
    late.push(o);
    covered += o.hours;
  }
  return late;
}

function valueOf(scn, k, meters) {
  const m0 = startMeters(scn);
  if (k.kind === 'ordersOnTime') {
    const late = lateOrders(k, meters[k.meter]);
    return { value: k.total - late.length, parts: [], lateValue: late.reduce((a, o) => a + o.value, 0) };
  }
  const parts = (k.terms || []).filter((t) => meters[t.meter] !== undefined).map((t) => ({ ...t, value: t.per * (meters[t.meter] - m0[t.meter]) }));
  return { value: (k.base || 0) + parts.reduce((a, p) => a + p.value, 0), parts };
}

export function kpiValues(scn, meters) {
  const m0 = startMeters(scn);
  return (scn.kpis || []).map((k) => {
    const now = valueOf(scn, k, meters);
    const start = valueOf(scn, k, m0);
    const d = 10 ** (k.decimals ?? 0);
    const value = Math.round(now.value * d) / d;
    const delta = Math.round((now.value - start.value) * d) / d;
    return { def: k, value, start: Math.round(start.value * d) / d, delta, parts: now.parts, lateValue: now.lateValue, startLateValue: start.lateValue };
  });
}

// Plain-language lines for the ⓘ popover: the base, then each term with its current contribution.
export function kpiLines(scn, kv) {
  const k = kv.def;
  const fmt = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(Math.round(v * 10 ** (k.decimals ?? 0)) / 10 ** (k.decimals ?? 0))}`;
  if (k.kind === 'ordersOnTime') {
    return [`${kv.value} of ${k.total} open US orders ship on time with the Brno hours a week shown below the table.`,
      kv.lateValue ? `Late: EUR ${(kv.lateValue / 1e6).toFixed(1)}M of orders.` : 'None of the open orders is late.',
      `At the start: ${kv.start} of ${k.total} on time.`];
  }
  const lines = [`Start: ${k.base}${k.unit ? ` ${k.unit}` : ''}`];
  for (const p of kv.parts) lines.push(`${meterOf(scn, p.meter)?.name || p.meter} ${fmt(p.value)}: ${p.label}`);
  return lines;
}
