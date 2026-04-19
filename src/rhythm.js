/**
 * Ultradian / circadian slot calibration from energy check-ins.
 * Blends a fixed heuristic with per-hour energy derived from logged check-ins.
 */

/** @typedef {'peak'|'mid'|'low'} SlotType */

/** Base 30-min slot classification (6:00–24:00), hf = hour + 0|0.5 */
export function baseSlotType(hf) {
  let type = 'low';
  if ((hf >= 9 && hf < 11.5) || (hf >= 14 && hf < 15.5) || (hf >= 17 && hf < 18.5)) type = 'peak';
  else if (
    (hf >= 8 && hf < 9) ||
    (hf >= 11.5 && hf < 13) ||
    (hf >= 15.5 && hf < 17) ||
    (hf >= 18.5 && hf < 20)
  )
    type = 'mid';
  return type;
}

/**
 * Aggregate check-ins into a smoothed 0–1 energy score per clock hour.
 * @param {Array<{ level: string, timestamp: number }>} checkins
 */
export function hourlyEnergyScores(checkins, daysLookback = 21) {
  const cutoff = Date.now() - daysLookback * 24 * 60 * 60 * 1000;
  const sums = Array(24).fill(0);
  const counts = Array(24).fill(0);
  (checkins || []).forEach((c) => {
    if (!c || !c.timestamp || c.timestamp < cutoff) return;
    const h = new Date(c.timestamp).getHours();
    const score = c.level === 'high' ? 3 : c.level === 'mid' ? 2 : 1;
    sums[h] += score;
    counts[h]++;
  });
  const raw = sums.map((s, h) => (counts[h] ? s / counts[h] : null));
  const smooth = raw.map((v, i) => {
    const a = raw[(i + 23) % 24];
    const b = raw[i];
    const c = raw[(i + 1) % 24];
    const vals = [a, b, c].filter((x) => x != null);
    if (!vals.length) return null;
    return vals.reduce((x, y) => x + y, 0) / vals.length;
  });
  const present = smooth.filter((x) => x != null);
  if (!present.length) return { smooth, median: null };
  const sorted = [...present].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)];
  const normalized = smooth.map((v) =>
    v == null || median == null ? null : Math.max(0, Math.min(1, (v - 1) / 2))
  );
  return { smooth, median, normalized };
}

/**
 * Blend base ultradian pattern with check-in-derived hourly energy.
 */
export function calibratedSlotType(hf, checkins) {
  const base = baseSlotType(hf);
  const { smooth, median } = hourlyEnergyScores(checkins);
  const h = Math.floor(hf) % 24;
  const e = smooth[h];
  if (e == null || median == null) return base;

  const delta = e - median;
  if (delta > 0.35) {
    if (base === 'low') return 'mid';
    return 'peak';
  }
  if (delta < -0.35) {
    if (base === 'peak') return 'mid';
    return 'low';
  }
  return base;
}
