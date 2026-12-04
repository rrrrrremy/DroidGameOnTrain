import { addToDays, everyoneAverages, ownLastSevenDays, ownLastDays, lastSevenDates } from './playerAverages';

jest.mock('../firebase', () => ({ db: {} }));

describe('player averages', () => {
  it('lists the 7 dates ending today, across a month end', () => {
    expect(lastSevenDates('2026-12-03')).toEqual([
      '2026-12-03', '2026-12-02', '2026-12-01', '2026-11-30',
      '2026-11-29', '2026-11-28', '2026-11-27',
    ]);
  });

  it('averages everyone all time and over the last 7 days', () => {
    const days = addToDays({}, [
      { date: '2026-11-01', score: 2, maxScore: 6 },
      { date: '2026-12-01', score: 4, maxScore: 6 },
      { date: '2026-12-03', score: 6, maxScore: 6 },
    ]);
    // 1 Nov is more than 30 days before 3 Dec: counted in all time only.
    expect(everyoneAverages(days, '2026-12-03')).toEqual({ allTime: 4, lastSevenDays: 5, lastThirtyDays: 5 });
    const withNov20 = addToDays(days, [{ date: '2026-11-20', score: 0, maxScore: 6 }]);
    expect(everyoneAverages(withNov20, '2026-12-03').lastThirtyDays).toBe(3.3);
  });

  it('puts old scores out of another maximum onto the 0-6 scale', () => {
    const days = addToDays({}, [{ date: '2026-12-03', score: 10, maxScore: 20 }]);
    expect(everyoneAverages(days, '2026-12-03').allTime).toBe(3);
  });

  it('ignores malformed entries and reports none as null', () => {
    const days = addToDays({}, [{ date: 'bad', score: 3, maxScore: 6 }, { date: '2026-12-03' }]);
    expect(everyoneAverages(days, '2026-12-03')).toEqual({ allTime: null, lastSevenDays: null, lastThirtyDays: null });
  });

  it('adds to existing days without changing them', () => {
    const first = addToDays({}, [{ date: '2026-12-03', score: 3, maxScore: 6 }]);
    const second = addToDays(first, [{ date: '2026-12-03', score: 5, maxScore: 6 }]);
    expect(first['2026-12-03']).toEqual({ sum: 3, count: 1 });
    expect(second['2026-12-03']).toEqual({ sum: 8, count: 2 });
  });

  it("averages the player's own last 7 days, skipping forfeits and older days", () => {
    const history = {
      '2026-11-20': { score: 1, maxScore: 6, seconds: 300, hints: 0, solved: true },
      '2026-12-01': { score: 4, maxScore: 6, seconds: 200, hints: 0, solved: true },
      '2026-12-02': { forfeit: true },
      '2026-12-03': { score: 5, maxScore: 6, seconds: 100, hints: 0, solved: true },
    };
    expect(ownLastSevenDays(history, '2026-12-03')).toBe(4.5);
    expect(ownLastSevenDays({}, '2026-12-03')).toBeNull();
    expect(ownLastDays(history, '2026-12-03', 30)).toBe(3.3);
  });
});

describe('shape averages', () => {
  const { everyoneShapeAverage, ownShapeAverage } = require('./playerAverages');
  const { dailyShapeFor } = require('./computerPlayer');
  // 3 Dec and 9 Dec are six days apart, so they share a shape; 4 Dec doesn't.
  const shape = dailyShapeFor('2026-12-03');

  it('averages only the days that used the shape', () => {
    expect(dailyShapeFor('2026-12-09')).toBe(shape);
    expect(dailyShapeFor('2026-12-04')).not.toBe(shape);
    const days = addToDays({}, [
      { date: '2026-12-03', score: 2, maxScore: 6 },
      { date: '2026-12-09', score: 4, maxScore: 6 },
      { date: '2026-12-04', score: 6, maxScore: 6 },
    ]);
    expect(everyoneShapeAverage(days, shape)).toBe(3);
    const history = {
      '2026-12-03': { score: 5, maxScore: 6, seconds: 100, hints: 0, solved: true },
      '2026-12-04': { score: 1, maxScore: 6, seconds: 100, hints: 0, solved: true },
    };
    expect(ownShapeAverage(history, shape)).toBe(5);
    expect(ownShapeAverage({}, shape)).toBeNull();
  });
});
