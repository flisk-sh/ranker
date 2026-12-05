// Star history for a product that was listed after it started gaining stars. Pure, no I/O.
// The CI scripts read GitHub's stargazer timestamps and turn them into one row per past day with historyRows();
// /api/ingest checks what arrives with cleanHistory(). Both live here so the two sides agree on the shape.
import { addDays, dayOf } from './score.js';

export const HISTORY_MAX_DAYS = 35; // most days one product may get in one request (the scripts ask for 30)
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (d) => DAY.test(d) && !Number.isNaN(Date.parse(d + 'T00:00:00Z')) && dayOf(Date.parse(d + 'T00:00:00Z')) === d;

// stamps: starredAt times (ms) of the newest stars, as many as were read. complete: they are every star the repo has.
// Returns [{ day, stars, forks }], oldest first: the star count at the end of each UTC day before `today`.
// Today is never written here; the hourly snapshot owns it. Without a complete list the first day is the day of the
// oldest stamp, the first one whose later stars are all known. With a complete list the day before the first star
// is written too (0 stars), so a repo whose first stars came today still gains from the start.
// A list that never got back past midnight today gives [] rather than a guess.
export function historyRows({ stamps, stars, forks = 0, complete = false, today, days = 30 }) {
  if (!stamps?.length || !(stars >= 0)) return [];
  const oldest = stamps.reduce((a, b) => (b < a ? b : a), Infinity);
  const floor = addDays(today, -Math.min(days, HISTORY_MAX_DAYS));
  let from = complete ? addDays(dayOf(oldest), -1) : dayOf(oldest);
  if (from < floor) from = floor;
  const sorted = [...stamps].sort((a, b) => b - a);
  const out = [];
  let after = 0;
  // Walk from the newest day back, so each day only counts the stamps it has not counted yet.
  const list = [];
  for (let d = addDays(today, -1); d >= from; d = addDays(d, -1)) list.push(d);
  for (const d of list) {
    const end = Date.parse(d + 'T00:00:00Z') + 864e5;
    while (after < sorted.length && sorted[after] >= end) after++;
    out.push({ day: d, stars: Math.max(0, Math.floor(stars) - after), forks: Math.max(0, Math.floor(forks) || 0) });
  }
  return out.reverse();
}

// What /api/ingest accepts as one row's history: real days before today and within the last HISTORY_MAX_DAYS + 25,
// whole non-negative numbers, one row per day, newest HISTORY_MAX_DAYS kept. Anything else is dropped.
export function cleanHistory(history, today) {
  const lo = addDays(today, -(HISTORY_MAX_DAYS + 25)), by = new Map();
  for (const h of Array.isArray(history) ? history : []) {
    if (!h || !realDay(h.day) || h.day >= today || h.day < lo || !Number.isFinite(h.stars) || h.stars < 0) continue;
    by.set(h.day, { day: h.day, stars: Math.floor(h.stars), forks: Math.max(0, Math.floor(Number(h.forks)) || 0) });
  }
  return [...by.values()].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-HISTORY_MAX_DAYS);
}
