// The order in which the clock reveals letters in a timed round.
//
// It used to pick a random square each time, so two players on the same
// daily got different clues. The order is now worked out from the board
// itself (its letters and its starting locked tiles), so everyone playing
// the same board - every player of a given day's daily - gets the same
// letters revealed, in the same order, at the same times. It does not
// depend on what the player has placed.

const mulberry32 = (seed) => () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
  // eslint-disable-next-line no-mixed-operators
  let t = Math.imul((seed ^ (seed >>> 15)), 1 | seed);
  // eslint-disable-next-line no-mixed-operators
  t = (t + Math.imul((t ^ (t >>> 7)), 61 | t)) ^ t;
  return (((t ^ (t >>> 14)) >>> 0) / 4294967296);
};

// FNV-1a: a stable 32-bit number from a string.
const hashString = (text) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
};

/**
 * Every square the clock may reveal, in reveal order: each lettered square
 * that is not one of the starting locked tiles, shuffled by a seed taken
 * from the board.
 */
export const clueOrder = (solutionBoard, starterTiles = []) => {
  if (!solutionBoard) return [];
  const starter = new Set(starterTiles.map((t) => `${t.x},${t.y}`));
  const squares = [];
  solutionBoard.forEach((row, y) =>
    row.forEach((letter, x) => {
      if (letter && !starter.has(`${x},${y}`)) squares.push({ x, y, letter });
    })
  );

  const key = solutionBoard.map((row) => row.map((l) => l || '.').join('')).join('/')
    + '|' + [...starter].sort().join(';');
  const rng = mulberry32(hashString(key));
  for (let i = squares.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [squares[i], squares[j]] = [squares[j], squares[i]];
  }
  return squares;
};
