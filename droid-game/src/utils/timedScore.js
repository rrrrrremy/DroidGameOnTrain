// Scoring clock for the timed Droid v Human round (and the daily).
//
// The round starts on 6.0 and runs for exactly six minutes (after the
// reading time). Nothing comes off for the first 59 seconds. From 60 s the
// score drops 0.1 at a time, a little faster after each letter the clock
// reveals, and reaches 0.0 at exactly 360 s:
//
//   0:00-0:59   no change                              6.0
//   1:00        first -0.1                             5.9
//   1:00-2:00   -0.5 more, every 12 s                  5.4 at 2:00
//   2:00-3:00   -0.9, every 6.7 s                      4.5 at 3:00
//   3:00-4:00   -1.2, every 5 s                        3.3 at 4:00
//   4:00-5:00   -1.5, every 4 s                        1.8 at 5:00
//   5:00-6:00   -1.8, every 3.3 s                      0.0 at 6:00
//
// Each minute loses 0.3 more than the one before.

export const TIMED_MAX_SCORE = 6;
export const TIMED_ROUND_SECONDS = 360;

// Seconds at which the clock reveals a letter.
export const AUTO_REVEAL_SECONDS = [60, 120, 180, 240, 300];

// One stage per minute after the first: [start, end, tenths lost in it].
const STAGES = [
  [60, 120, 5],
  [120, 180, 9],
  [180, 240, 12],
  [240, 300, 15],
  [300, 360, 18],
];

/** Tenths of a point lost to the clock after `seconds` of play. */
export const timedDeductionTenths = (seconds) => {
  const t = Math.max(0, Math.floor(seconds));
  if (t < 60) return 0;
  let tenths = 1; // the first 0.1 goes at exactly 60 s
  for (const [start, end, count] of STAGES) {
    if (t <= start) break;
    const into = Math.min(t, end) - start;
    tenths += Math.floor((into * count) / (end - start));
  }
  return tenths;
};

/** Score left on the clock, before any hint penalties. */
export const timedBaseScore = (seconds) =>
  Math.max(0, (TIMED_MAX_SCORE * 10 - timedDeductionTenths(seconds)) / 10);

export const timedRevealCount = (seconds) =>
  AUTO_REVEAL_SECONDS.filter((t) => seconds >= t).length;
