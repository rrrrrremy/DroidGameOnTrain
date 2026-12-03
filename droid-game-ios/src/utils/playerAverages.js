/**
 * Average daily scores: the player's own (from this device's history) next
 * to everyone's submitted leaderboard scores, over all time and over the
 * last 7 days.
 *
 * Only submitted scores reach the server, so "all players" means everyone
 * who posted a score to the leaderboard.
 *
 * The security rules refuse any list query over 200 documents, so the
 * scores are read in pages of 200, ordered by date, and kept on the device
 * as a per-day total and count. A day is final once it is two days old (a
 * round started before midnight can still be submitted just after it), so
 * after the first load only the last couple of days are read again.
 */
import { db } from '../firebase';
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getDocs,
} from 'firebase/firestore';
import { previousDay } from './stats';
import { dailyShapeFor } from './computerPlayer';

const COLLECTION = 'daily_scores';
const PAGE_SIZE = 200;
const MAX_PAGES = 100; // 20,000 scores: a ceiling on one load's reads
const CACHE_KEY = 'droid_all_scores_v1';
const RECENT_TTL_MS = 5 * 60 * 1000;
const DAILY_MAX = 6;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A submitted score on the daily's 0-6 scale. */
const normalised = ({ score, maxScore }) => {
  if (typeof score !== 'number' || typeof maxScore !== 'number' || maxScore <= 0) return null;
  return maxScore === DAILY_MAX ? score : (score / maxScore) * DAILY_MAX;
};

/** Add scores into a { date: { sum, count } } map, returning a new map. */
export const addToDays = (days, entries) => {
  const next = { ...days };
  entries.forEach((entry) => {
    const value = normalised(entry);
    if (value === null || !DATE_RE.test(entry.date || '')) return;
    const day = next[entry.date] ? { ...next[entry.date] } : { sum: 0, count: 0 };
    day.sum += value;
    day.count += 1;
    next[entry.date] = day;
  });
  return next;
};

/** The `n` dates ending with `today`, newest first. */
export const lastDates = (today, n) => {
  const dates = [today];
  while (dates.length < n) dates.push(previousDay(dates[dates.length - 1]));
  return dates;
};

/** The 7 dates ending with `today`. */
export const lastSevenDates = (today) => lastDates(today, 7);

const round1 = (n) => Math.round(n * 10) / 10;

const windowAverage = (days, today, n) => {
  let sum = 0;
  let count = 0;
  lastDates(today, n).forEach((date) => {
    if (days[date]) { sum += days[date].sum; count += days[date].count; }
  });
  return count ? round1(sum / count) : null;
};

/** Everyone's average: all time, and for the 7 and 30 days ending `today`. */
export const everyoneAverages = (days, today) => {
  let sum = 0;
  let count = 0;
  Object.values(days).forEach((d) => { sum += d.sum; count += d.count; });
  return {
    allTime: count ? round1(sum / count) : null,
    lastSevenDays: windowAverage(days, today, 7),
    lastThirtyDays: windowAverage(days, today, 30),
  };
};

/** The player's own average for the `n` days ending `today` (finished dailies). */
export const ownLastDays = (history, today, n) => {
  const scores = lastDates(today, n)
    .map((date) => history[date])
    .filter((r) => r && !r.forfeit)
    .map((r) => r.score);
  return scores.length ? round1(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
};

export const ownLastSevenDays = (history, today) => ownLastDays(history, today, 7);

/** Everyone's all-time average on the days whose daily used `shape`. */
export const everyoneShapeAverage = (days, shape) => {
  let sum = 0;
  let count = 0;
  Object.entries(days).forEach(([date, d]) => {
    if (dailyShapeFor(date) === shape) { sum += d.sum; count += d.count; }
  });
  return count ? round1(sum / count) : null;
};

/** The player's own average on the days whose daily used `shape`. */
export const ownShapeAverage = (history, shape) => {
  const scores = Object.entries(history)
    .filter(([date, r]) => r && !r.forfeit && dailyShapeFor(date) === shape)
    .map(([, r]) => r.score);
  return scores.length ? round1(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
};

const readCache = () => {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (cached && cached.days && typeof cached.days === 'object') return cached;
  } catch {
    // Fall through to an empty cache.
  }
  return { finalThrough: null, days: {}, recent: {}, recentSavedAt: 0 };
};

const writeCache = (cache) => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // The cache only saves reads; without it the next load reads again.
  }
};

/** Read every submitted score dated after `afterDate` (or all, if null). */
const fetchScoresAfter = async (afterDate) => {
  const entries = [];
  let last = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const parts = [collection(db, COLLECTION)];
    if (afterDate) parts.push(where('date', '>', afterDate));
    parts.push(orderBy('date'), limit(PAGE_SIZE));
    if (last) parts.push(startAfter(last));
    const snap = await getDocs(query(...parts));
    snap.docs.forEach((doc) => entries.push(doc.data()));
    if (snap.docs.length < PAGE_SIZE) break;
    last = snap.docs[snap.docs.length - 1];
  }
  return entries;
};

/** After the player submits, so the next read includes their score. */
export const forgetRecentScores = () => {
  const cache = readCache();
  if (cache.recentSavedAt) writeCache({ ...cache, recentSavedAt: 0 });
};

let inFlight = null;

/**
 * Per-day totals of every submitted score, as { date: { sum, count } }.
 * Final days come from the device cache; recent ones are re-read at most
 * every five minutes.
 */
export const fetchEveryoneDays = (today) => {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const cache = readCache();
    // Days up to and including this one are final and never re-read.
    const finalThrough = previousDay(previousDay(today));

    const fresh = Date.now() - (cache.recentSavedAt || 0) < RECENT_TTL_MS;
    if (fresh && cache.finalThrough === finalThrough) {
      return { ...cache.days, ...cache.recent };
    }

    const entries = await fetchScoresAfter(cache.finalThrough);
    let days = cache.days;
    const recentEntries = [];
    const finalEntries = [];
    entries.forEach((e) => (e.date > finalThrough ? recentEntries : finalEntries).push(e));
    days = addToDays(days, finalEntries);
    const recent = addToDays({}, recentEntries);

    writeCache({ finalThrough, days, recent, recentSavedAt: Date.now() });
    return { ...days, ...recent };
  })().finally(() => { inFlight = null; });
  return inFlight;
};
