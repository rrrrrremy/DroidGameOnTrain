import React from 'react';

// Small 5×5 board diagram. `cells` is an array of 25 entries; each is either
// null (gap, not part of the shape) or { l, t } where l = letter and t = tile
// type ('hint' | 'correct' | 'wrong' | 'filled' | 'empty').
const MiniBoard = ({ cells }) => (
  <div className="htp-mini-board" aria-hidden="true">
    {cells.map((cell, i) =>
      cell === null ? (
        <span key={i} className="htp-cell htp-cell-gap" />
      ) : (
        <span key={i} className={`htp-cell htp-cell-${cell.t}`}>{cell.l || ''}</span>
      )
    )}
  </div>
);

// Build a 5×5 from a 5-line string template. '.' = gap, ' ' = empty active tile.
// Otherwise the char is the letter; a type map keys off coordinates.
const grid = (rows, typeFor) =>
  rows.flatMap((row, y) =>
    row.split('').map((ch, x) => {
      if (ch === '.') return null;
      const t = typeFor ? typeFor(x, y, ch) : 'filled';
      if (t === null) return null;
      return { l: ch === ' ' ? '' : ch, t };
    })
  );

// The examples use the Greeting shape, so they look like the real board.
// This is a real Greeting grid: across THANK, ORE, LET; down MARE, HOLD,
// NETS. It is the answer, which the player never sees until the round is
// over. '.' marks a square that isn't part of the shape.
const WORDS = ['..M..', 'THANK', '.ORE.', '.LET.', '.D.S.'];

const GOAL = grid(WORDS, () => 'filled');

// Squares given to the player: the two starting letters (T, E) and, in the
// later steps, the first clock clue (M).
const STARTERS = [[0, 1], [2, 3]];
const CLUE_SQUARE = [2, 0];
const isAt = (x, y, squares) => squares.some(([sx, sy]) => sx === x && sy === y);

// What you actually start with: two locked letters, everything else empty.
const START = grid(
  ['.. ..', 'T    ', '.   .', '. E .', '. . .'],
  (x, y, ch) => (ch !== ' ' ? 'hint' : 'empty')
);

// Mid-solve: a few letters placed from the pool, the rest still to go.
const WORKING = grid(
  ['.. ..', 'THANK', '.   .', '. E .', '. . .'],
  (x, y, ch) => {
    if (ch === ' ') return 'empty';
    return isAt(x, y, STARTERS) ? 'hint' : 'filled';
  }
);

// A minute in: the clock has locked in another correct letter, in gold.
const CLUE = grid(
  ['..M..', 'THANK', '.   .', '. E .', '. . .'],
  (x, y, ch) => {
    if (ch === ' ') return 'empty';
    return isAt(x, y, [...STARTERS, CLUE_SQUARE]) ? 'hint' : 'filled';
  }
);

// After submitting: every word real, so solved. Gold marks the clues.
const SOLVED = grid(WORDS, (x, y) =>
  isAt(x, y, [...STARTERS, CLUE_SQUARE]) ? 'hint' : 'correct'
);

const HowToPlay = ({ onClose }) => (
  <div className="htp-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
    <div className="htp-modal" role="dialog" aria-label="How to play Droid">
      <div className="htp-topbar">
        <h2 className="htp-title">How to Play</h2>
        <button className="htp-close" onClick={onClose} aria-label="Close">×</button>
      </div>

      <div className="htp-scroll">
        {/* The goal */}
        <section className="htp-hero">
          <MiniBoard cells={GOAL} />
          <div className="htp-hero-copy">
            <span className="htp-kicker">Today's Droid</span>
            <p>
              Rebuild the Droid's hidden word grid in <strong>6 minutes</strong>.
              Every <strong>row</strong> and every <strong>column</strong> must
              spell a real word. One puzzle a day, the same for everyone.
            </p>
          </div>
        </section>

        {/* Steps */}
        <div className="htp-steps">
          <div className="htp-step">
            <div className="htp-step-num">1</div>
            <MiniBoard cells={START} />
            <div className="htp-step-text">
              <strong>Two letters and a pool</strong>
              <span>
                You start with two gold letters locked in place. Every other
                letter the Droid used is in the pool below the board. You get
                6 seconds to study it before the clock starts.
              </span>
            </div>
          </div>

          <div className="htp-step">
            <div className="htp-step-num">2</div>
            <MiniBoard cells={WORKING} />
            <div className="htp-step-text">
              <strong>Place the letters</strong>
              <span>
                Tap a letter, then tap a square to place it. Tap a placed letter
                to lift it off again. Use every letter in the pool, no more and
                no fewer.
              </span>
            </div>
          </div>

          <div className="htp-step">
            <div className="htp-step-num">3</div>
            <MiniBoard cells={CLUE} />
            <div className="htp-step-text">
              <strong>A clue every minute</strong>
              <span>
                At 1, 2, 3, 4 and 5 minutes the Droid locks in one more correct
                letter, in gold. Everyone gets the same clues on the same day.
              </span>
            </div>
          </div>

          <div className="htp-step">
            <div className="htp-step-num">4</div>
            <MiniBoard cells={SOLVED} />
            <div className="htp-step-text">
              <strong>Submit</strong>
              <span>
                Fill every square, then Submit. Any grid where every word is
                real counts as solved, even if it isn't the Droid's. If a word
                isn't real, keep going: only time is lost.
              </span>
            </div>
          </div>
        </div>

        {/* Scoring */}
        <section className="htp-section">
          <h3 className="htp-h3">Scoring</h3>
          <ul className="htp-rules">
            <li>You start on <strong>6.0</strong>. Nothing comes off in the first minute.</li>
            <li>From 1:00 the score ticks down by 0.1, a little faster after each clue: 5.4 at 2:00, 4.5 at 3:00, 3.3 at 4:00, 1.8 at 5:00.</li>
            <li>At <strong>6:00</strong> the score reaches 0 and the round ends.</li>
            <li>Solve it and you keep whatever is left on the clock.</li>
          </ul>
        </section>

        {/* Good to know */}
        <section className="htp-section">
          <h3 className="htp-h3">Good to Know</h3>
          <ul className="htp-rules">
            <li>Pause hides the board and stops the clock. Leaving the app pauses it too, and you carry on where you left off.</li>
            <li>When you finish, post your score to the leaderboard with two initials, and see how your averages compare with everyone else's.</li>
            <li>Play every day to build your streak.</li>
            <li>Words are checked against Droid's built-in English dictionary.</li>
          </ul>
        </section>

        {/* Tile key */}
        <section className="htp-section">
          <h3 className="htp-h3">Tile Colours</h3>
          <div className="htp-key">
            <div className="htp-key-item"><span className="htp-swatch htp-cell-hint">A</span> Clue: given to you, locked in place</div>
            <div className="htp-key-item"><span className="htp-swatch htp-cell-filled">B</span> A letter you placed</div>
            <div className="htp-key-item"><span className="htp-swatch htp-cell-correct">C</span> Results: correct</div>
            <div className="htp-key-item"><span className="htp-swatch htp-cell-wrong">D</span> Results: wrong</div>
          </div>
        </section>

        {/* Modes */}
        <section className="htp-section">
          <h3 className="htp-h3">Play Human</h3>
          <div className="htp-modes">
            <div className="htp-mode">
              <span>
                Build your own grid and send it to a friend. They get two
                letters and your pool, and can reveal a letter for a points
                penalty.
              </span>
            </div>
            {/* Ghost Droid temporarily disabled — hidden from players.
            <div className="htp-mode">
              <strong>Ghost Droid</strong>
              <span>Letters appear one at a time — place each as it arrives.</span>
            </div>
            */}
          </div>
        </section>
      </div>

      <button className="button primary htp-got-it" onClick={onClose}>Got it</button>
    </div>
  </div>
);

export default HowToPlay;
