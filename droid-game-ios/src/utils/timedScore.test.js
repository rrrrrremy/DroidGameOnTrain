import { timedBaseScore, timedRevealCount, TIMED_ROUND_SECONDS } from './timedScore';

describe('timed round clock', () => {
  it('takes nothing off for the first 59 seconds', () => {
    expect(timedBaseScore(0)).toBe(6);
    expect(timedBaseScore(59)).toBe(6);
  });

  it('takes the first 0.1 at exactly 60 seconds', () => {
    expect(timedBaseScore(60)).toBe(5.9);
  });

  it('hits the planned score at each clue', () => {
    expect(timedBaseScore(120)).toBe(5.4);
    expect(timedBaseScore(180)).toBe(4.5);
    expect(timedBaseScore(240)).toBe(3.3);
    expect(timedBaseScore(300)).toBe(1.8);
  });

  it('reaches zero at exactly six minutes, not before', () => {
    expect(timedBaseScore(TIMED_ROUND_SECONDS - 1)).toBeGreaterThan(0);
    expect(timedBaseScore(TIMED_ROUND_SECONDS)).toBe(0);
    expect(timedBaseScore(400)).toBe(0);
  });

  it('never goes up and drops faster each minute', () => {
    const lostPerMinute = [];
    for (let m = 1; m < 6; m++) {
      lostPerMinute.push(Math.round((timedBaseScore(m * 60) - timedBaseScore(m * 60 + 60)) * 10));
    }
    for (let i = 1; i < lostPerMinute.length; i++) {
      expect(lostPerMinute[i]).toBeGreaterThan(lostPerMinute[i - 1]);
    }
    for (let s = 1; s <= 360; s++) {
      expect(timedBaseScore(s)).toBeLessThanOrEqual(timedBaseScore(s - 1));
    }
  });

  it('reveals a letter at 1, 2, 3, 4 and 5 minutes', () => {
    expect(timedRevealCount(59)).toBe(0);
    expect(timedRevealCount(60)).toBe(1);
    expect(timedRevealCount(240)).toBe(4);
    expect(timedRevealCount(300)).toBe(5);
    expect(timedRevealCount(359)).toBe(5);
  });
});
