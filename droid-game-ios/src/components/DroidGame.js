import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import GameBoard from './GameBoard';
import Button from './Button';
import StartScreen from './StartScreen';
import ShapeSelection from './ShapeSelection';
import LetterSelection from './LetterSelection';
import {
  countLetters,
  preserveRandomLettersForPlayer2,
  checkCorrectTiles,
  getActiveRuns,
  validateWord,
  encodeShareParam,
  decodeShareParam,
} from '../utils/gameLogic';
import { saveDailyProgress, readDailyProgress, clearDailyProgress, saveDailyResult, readDailyResult } from '../utils/dailyProgress';
import { buildDailyBoard } from '../utils/dailyBoardBuilder';
import { shortDate } from '../utils/dates';
import { Wordmark } from './TileD';
import { readHistory, recordDailyResult, computeStats } from '../utils/stats';
import { fetchEveryoneDays, everyoneAverages, ownLastDays, forgetRecentScores, everyoneShapeAverage, ownShapeAverage } from '../utils/playerAverages';
import {
  remindersSupported,
  getReminderSetting,
  getReminderPermission,
  setReminderSetting,
  refreshReminders,
} from '../native/reminders';
import SettingsSheet from './SettingsSheet';
import { CloseIcon, CheckIcon, TrophyIcon, FlameIcon, PauseIcon, PlayIcon } from './Icons';
import {
  generateComputerBoard,
  generateDailyBoard,
  todayString,
  dailyShape,
  BOARD_SHAPES,
  extractFiveLetterWord,
  countBoardCombinations,
} from '../utils/computerPlayer';
import Leaderboard from './Leaderboard';
import { SHARE_BASE_URL } from '../config';
import {
  copyText,
  isNative,
  onShareLinkOpened,
  tapFeedback,
  resultFeedback,
} from '../native/ios';
import HowToPlay from './HowToPlay';
import { shareText } from '../native/share';
import { maybeAskForReview } from '../native/review';
import { buildDailyShareText } from '../utils/shareResult';
import AppStoreLink from './AppStoreLink';
import { TIMED_MAX_SCORE, timedBaseScore, timedRevealCount, AUTO_REVEAL_SECONDS } from '../utils/timedScore';
import { clueOrder } from '../utils/clueOrder';
import { hasSubmittedLeaderboardScore, preloadLeaderboard } from '../utils/leaderboard';

const DAILY_STORAGE_KEY = 'droid_daily_played';
const TIMER_STORAGE_KEY = 'droid_timer_enabled';
const PREPARED_DAILY_CACHE_VERSION = 2;

// Per-shape hint penalty (points subtracted per reveal)
const HINT_PENALTY = { droid: 1.0, cross: 0.9, invader: 0.8, bolt: 0.7 };

// Per-shape time penalty interval (seconds per 0.1pt deduction after 120s)
const TIME_INTERVAL = { droid: 10, cross: 12, invader: 15, bolt: 20 };

const TIMED_COMPUTER_MAX_SCORE = TIMED_MAX_SCORE;
const READING_TIME_SECONDS = 6;
const GHOST_SCORE_MAX = 6;
const GHOST_SHIFT_SWAP_MILESTONES = [8, 11, 14];

const emptyBoard = () =>
  Array(5)
    .fill(null)
    .map(() => Array(5).fill(null));

/** Returns a CSS class name based on score/maxScore ratio (9-tier rainbow). */
const getScoreColorClass = (score, maxScore) => {
  if (maxScore === 0) return 'score-red';
  const r = score / maxScore;
  if (r >= 1)        return 'score-gold';
  if (r >= 11 / 12)  return 'score-purple';
  if (r >= 10 / 12)  return 'score-navy';
  if (r >= 9 / 12)   return 'score-skyblue';
  if (r >= 8 / 12)   return 'score-darkgreen';
  if (r >= 7 / 12)   return 'score-lightgreen';
  if (r >= 6 / 12)   return 'score-yellow';
  if (r >= 5 / 12)   return 'score-orange';
  return 'score-red';
};

/** Compute time penalty given elapsed seconds and shape. */
const calcTimePenalty = (seconds, shapeId) => {
  const interval = TIME_INTERVAL[shapeId] || 10;
  return Math.floor(Math.max(0, seconds - 120) / interval) / 10;
};

// The timed round's clock (score decay and letter reveals) is in utils/timedScore.js.
const calcTimedComputerBaseScore = timedBaseScore;
const timedRevealCountForTime = timedRevealCount;

const formatElapsedTime = (seconds = 0) => {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
};

/** Create a deterministic clue from the hidden 5-letter anchor word. */
const makeWordHint = (word) => {
  if (!word || !/^[A-Z]{5}$/.test(word)) return null;

  const letters = word.split('');
  const vowelCount = letters.filter((letter) => VOWELS.has(letter)).length;
  const repeatedLetters = [...new Set(
    letters.filter((letter, index) => letters.indexOf(letter) !== index)
  )];
  const repeatText = repeatedLetters.length > 0
    ? `repeats ${repeatedLetters.join(', ')}`
    : 'no repeated letters';

  return `Anchor word: ${letters[0]} _ _ _ ${letters[4]} · ${vowelCount} vowel${vowelCount !== 1 ? 's' : ''} · ${repeatText}`;
};

const CopyButton = ({ url, label = 'Copy Link' }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await copyText(url);
    tapFeedback();
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button className={`copy-btn${copied ? ' copied' : ''}`} onClick={handleCopy}>
      {copied ? 'Copied!' : label}
    </button>
  );
};

const NativeShareButton = ({ url, title = 'Droid Challenge', text = 'Can you beat my Droid?' }) => {
  const [shareSupported, setShareSupported] = useState(false);

  useEffect(() => {
    setShareSupported(typeof navigator !== 'undefined' && Boolean(navigator.share));
  }, []);

  const handleShare = async () => {
    if (!navigator.share) return;

    try {
      await navigator.share({ title, text, url });
    } catch (error) {
      if (error?.name !== 'AbortError') {
        console.warn('Native share failed', error);
      }
    }
  };

  if (!shareSupported) return null;

  return (
    <button className="native-share-btn" onClick={handleShare}>
      Share
    </button>
  );
};

/**
 * Shares today's result as a spoiler-free grid. Says "Copied" for a moment
 * where the browser has no share sheet and the text went to the clipboard.
 */
const ShareResultButton = ({ getText }) => {
  const [note, setNote] = useState(null);

  const handleShare = async () => {
    const outcome = await shareText(getText());
    if (outcome === 'copied') {
      setNote('Copied - paste it anywhere');
      setTimeout(() => setNote(null), 2500);
    }
  };

  return (
    <button className="home-play-button result-primary result-share" onClick={handleShare}>
      <span>{note || 'Share result'}</span>
    </button>
  );
};

/** Order letters for ghost mode: vowels first (alphabetical), then consonants (alphabetical). */
const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);
const ghostLetterOrder = (letters) => {
  const vowels = letters.filter((l) => VOWELS.has(l)).sort();
  const consonants = letters.filter((l) => !VOWELS.has(l)).sort();
  return [...vowels, ...consonants];
};

const DroidGame = () => {
  const [gameState, setGameState] = useState('start');
  const [board, setBoard] = useState(emptyBoard());
  const [player1Board, setPlayer1Board] = useState(null);
  const [currentPlayer, setCurrentPlayer] = useState(1);
  const [preservedTiles, setPreservedTiles] = useState([]);
  const [starterPreservedTiles, setStarterPreservedTiles] = useState([]);
  const [letterCounts, setLetterCounts] = useState({});
  const [correctTiles, setCorrectTiles] = useState([]);
  const [selectedLetter, setSelectedLetter] = useState(null);
  // Which tile in the letter pool was tapped. Only used to highlight that
  // one tile when the pool holds several copies of the same letter; a stale
  // value is harmless because the highlight also requires selectedLetter.
  const [selectedPoolIndex, setSelectedPoolIndex] = useState(null);
  const [isValidating, setIsValidating] = useState(false);
  const [validationError, setValidationError] = useState(null);
  const [invalidWordTiles, setInvalidWordTiles] = useState([]);
  const [shareLink, setShareLink] = useState(null);
  const [vsComputer, setVsComputer] = useState(false);
  const [dailyMode, setDailyMode] = useState(false);
  const [dailyPlayed, setDailyPlayed] = useState(
    () => localStorage.getItem(DAILY_STORAGE_KEY) === todayString()
  );
  // True when the app was closed partway through today's round. The home
  // screen then offers to resume it, and never a fresh start.
  const [dailyInProgress, setDailyInProgress] = useState(
    () => readDailyProgress(todayString()) !== null
  );
  // Today's finished round can be reopened from the home screen.
  const [dailyResultSaved, setDailyResultSaved] = useState(
    () => readDailyResult(todayString()) !== null
  );
  // Set while the result screen is a reopened one, so the leaderboard and
  // the rating prompt don't pop up again as if the round had just ended.
  const reopenedResultRef = useRef(false);
  // The date the current daily round began on. A round can run past
  // midnight, and its save must stay tied to the puzzle it belongs to.
  const dailyRoundDateRef = useRef(null);
  // Every daily result on this device, for the streak and stats.
  const [history, setHistory] = useState(() => readHistory());
  const [reminderSetting, setReminderSettingState] = useState(() => getReminderSetting());
  const [reminderNote, setReminderNote] = useState(null);
  const [reminderPermission, setReminderPermission] = useState('prompt');
  const [showSettings, setShowSettings] = useState(false);
  const [dailyScoreSubmitted, setDailyScoreSubmitted] = useState(
    () => hasSubmittedLeaderboardScore(todayString())
  );
  const [preparedDailyGame, setPreparedDailyGame] = useState(null);
  const [isPreparingDaily, setIsPreparingDaily] = useState(false);
  // Which board the result screen shows: the player's, or the answer.
  const [resultView, setResultView] = useState('mine');
  const dailyPrepareTicketRef = useRef(0);
  const [letterHintsUsed, setLetterHintsUsed] = useState(0);
  const [timedAutoReveals, setTimedAutoReveals] = useState(0);
  const [timerSeconds, setTimerSeconds] = useState(0);
  const [appHidden, setAppHidden] = useState(false);
  const [readingSecondsLeft, setReadingSecondsLeft] = useState(0);
  const [timerEnabled, setTimerEnabled] = useState(
    () => localStorage.getItem(TIMER_STORAGE_KEY) !== 'false'
  );
  const [boardShape, setBoardShape] = useState('droid');
  // Who authored the board Player 2 is solving. The turn plays identically
  // either way; this only decides what the answer screen calls the grid.
  const [boardAuthor, setBoardAuthor] = useState('droid'); // 'droid' | 'human'
  const [player2FullValid, setPlayer2FullValid] = useState(false);
  const [pendingMode, setPendingMode] = useState(null); // 'player1' | 'computer' | 'daily' | 'ghost'
  const [isPaused, setIsPaused] = useState(false);
  // Guards against finalizing a timed round more than once (submit + auto-end race)
  const finalizingRef = useRef(false);

  // Session tracking (persists across the 4-droid game)
  const [sessionPlayedShapes, setSessionPlayedShapes] = useState([]); // ordered list
  const [sessionScores, setSessionScores] = useState({}); // shapeId → percent

  // Per-game metadata
  const [combinationCount, setCombinationCount] = useState(null);
  const [hintWord, setHintWord] = useState(null);
  const [wordHintUsed, setWordHintUsed] = useState(false);
  const [challenge, setChallenge] = useState(null);

  // ── Ghost mode state ──────────────────────────────────────────────────────
  const [ghostMode, setGhostMode] = useState(false);
  const [ghostLetterQueue, setGhostLetterQueue] = useState([]); // ordered letters to reveal
  const [ghostCurrentIndex, setGhostCurrentIndex] = useState(0); // which letter is being placed
  const [ghostShiftPromptMilestone, setGhostShiftPromptMilestone] = useState(null);
  const [ghostShiftUsedMilestones, setGhostShiftUsedMilestones] = useState([]);
  const [ghostAction, setGhostAction] = useState(null); // null | 'shift-swap-select-first' | 'shift-swap-select-second'
  const [ghostActionTile, setGhostActionTile] = useState(null); // first tile selected for swap/move

  // ── Leaderboard state ──────────────────────────────────────────────────────
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [confirmQuit, setConfirmQuit] = useState(false);

  // ── How-to-play overlay ────────────────────────────────────────────────────
  const [showHowToPlay, setShowHowToPlay] = useState(false);

  useEffect(() => {
    const setViewportHeight = () => {
      const height = window.visualViewport?.height || window.innerHeight;
      document.documentElement.style.setProperty('--app-height', `${height}px`);
    };

    setViewportHeight();
    window.addEventListener('resize', setViewportHeight);
    window.visualViewport?.addEventListener('resize', setViewportHeight);

    return () => {
      window.removeEventListener('resize', setViewportHeight);
      window.visualViewport?.removeEventListener('resize', setViewportHeight);
    };
  }, []);

  // Finishing the daily round opens the leaderboard on its own: the entry
  // form is at the top of it, and a button in the corner of the results
  // screen was never going to be found by most players. It runs on the
  // round ending rather than on every render of the results screen, so
  // closing it keeps it closed.
  useEffect(() => {
    if (gameState !== 'end' || !dailyMode || reopenedResultRef.current) return;
    setShowLeaderboard(true);
  }, [gameState, dailyMode]);

  // Every result opens on the player's own board.
  useEffect(() => {
    if (gameState === 'end') setResultView('mine');
  }, [gameState]);

  useEffect(() => {
    const preload = () => preloadLeaderboard(todayString());
    const idleId = window.requestIdleCallback
      ? window.requestIdleCallback(preload, { timeout: 2500 })
      : null;
    const timeoutId = idleId ? null : window.setTimeout(preload, 1200);

    return () => {
      if (idleId !== null && window.cancelIdleCallback) window.cancelIdleCallback(idleId);
      if (timeoutId) window.clearTimeout(timeoutId);
    };
  }, []);

  const preparedDailyCacheKey = () =>
    `droid_prepared_daily_${todayString()}_${dailyShape()}_v${PREPARED_DAILY_CACHE_VERSION}`;

  const isPreparedDailyGame = (prepared) =>
    prepared?.date === todayString()
    && prepared?.shape === dailyShape()
    && prepared?.result?.board
    && prepared?.result?.fiveLetterWord
    && Array.isArray(prepared?.result?.preservedLetters);

  const readPreparedDailyGame = () => {
    try {
      const cached = JSON.parse(localStorage.getItem(preparedDailyCacheKey()) || 'null');
      return isPreparedDailyGame(cached) ? cached : null;
    } catch {
      return null;
    }
  };

  // Resolves to today's prepared game, or null. The build itself runs in a
  // worker (utils/dailyBoardBuilder.js) so the home screen stays tappable.
  const prepareDailyGame = async () => {
    if (isPreparedDailyGame(preparedDailyGame)) return preparedDailyGame;

    const cached = readPreparedDailyGame();
    if (cached) {
      setPreparedDailyGame(cached);
      return cached;
    }

    const prepared = await buildDailyBoard();
    if (!prepared.result || !isPreparedDailyGame(prepared)) return null;

    try {
      localStorage.setItem(preparedDailyCacheKey(), JSON.stringify(prepared));
    } catch {
      // Ignore cache write failures; the prepared in-memory result is enough.
    }
    setPreparedDailyGame(prepared);
    return prepared;
  };

  useEffect(() => {
    if (gameState !== 'start') return;
    if (isPreparedDailyGame(preparedDailyGame)) return;

    const timeoutId = window.setTimeout(() => {
      prepareDailyGame();
    }, 350);

    return () => window.clearTimeout(timeoutId);
  }, [gameState, preparedDailyGame]); // eslint-disable-line react-hooks/exhaustive-deps

  const removedSquares = BOARD_SHAPES[boardShape]?.removed ?? BOARD_SHAPES.droid.removed;
  const activeTileCount = 25 - removedSquares.size;
  const maxScore = activeTileCount - 2; // minus 2 preserved tiles

  const hintPenalty = HINT_PENALTY[boardShape] ?? 1.0;
  const isTimedComputerGame = timerEnabled && vsComputer && !ghostMode && currentPlayer === 2;
  const isTimedComputerActive = isTimedComputerGame && gameState === 'player2';
  const isTimedComputerScoring = isTimedComputerGame && gameState === 'end';
  const isReadingTime = isTimedComputerActive && readingSecondsLeft > 0;

  const isPreserved = (x, y) =>
    preservedTiles.some((t) => t.x === x && t.y === y);

  const handleClearBoard = () => {
    if (isReadingTime) return;
    if (isPaused) return;
    setBoard((prev) =>
      prev.map((row, y) => row.map((cell, x) => (isPreserved(x, y) ? cell : null)))
    );
  };

  // Available letters: all 26 for P1; for P2, what P1 used minus what's on board
  const availableLetters = useMemo(() => {
    if (currentPlayer === 1) return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    const boardCounts = countLetters(board);
    const letters = [];
    Object.entries(letterCounts).forEach(([letter, count]) => {
      const avail = Math.max(0, count - (boardCounts[letter] || 0));
      for (let i = 0; i < avail; i++) letters.push(letter);
    });
    return letters.sort();
  }, [currentPlayer, letterCounts, board]);

  // How many tiles the pool holds when full, so it can reserve the space and
  // not shrink as letters are placed. Mirrors how availableLetters is derived.
  const poolCapacity = useMemo(() => {
    if (currentPlayer === 1) return 26;
    const total = Object.values(letterCounts).reduce((sum, n) => sum + n, 0);
    // Preserved letters start on the board and can never return to the pool,
    // so counting them would reserve a row that stays empty all game.
    return Math.max(0, total - preservedTiles.length);
  }, [currentPlayer, letterCounts, preservedTiles]);

  // Clear validation errors whenever the board changes
  useEffect(() => {
    setValidationError(null);
    setInvalidWordTiles([]);
  }, [board]);

  /** Start Player 2's turn on a board somebody else authored.
   *
   * Solving a board is one turn with one set of rules - the same layout, the
   * same reading time, the same clock, the same scoring - whether the Droid
   * built the grid or another person did. The two entry points (opening a
   * shared link, and handing the phone over after building a board) used to
   * set the turn up separately, which is how one of them ended up with a
   * different screen and no timer. Both go through here now.
   *
   * vsComputer is what the rest of the component keys the solving turn off;
   * it means "Player 2 is solving someone else's board", not "the Droid made
   * it". boardAuthor carries the provenance.
   */
  const beginSolvingTurn = ({ author, timed }) => {
    setBoardAuthor(author);
    setVsComputer(true);
    setDailyMode(false);
    setCurrentPlayer(2);
    setSelectedLetter(null);
    setSelectedPoolIndex(null);
    setLetterHintsUsed(0);
    setWordHintUsed(false);
    setTimedAutoReveals(0);
    setTimerSeconds(0);
    setIsPaused(false);
    finalizingRef.current = false;
    setTimerEnabled(timed);
    setReadingSecondsLeft(timed ? READING_TIME_SECONDS : 0);
    setGameState('player2');
  };

  /** Load a shared board token and drop straight into the Player 2 turn. */
  const loadSharedBoard = useCallback((token) => {
    const result = decodeShareParam(token);
    if (!result) return;

    const { board: decoded, preserved, shape, meta } = result;
    const p2StartBoard = Array(5).fill(null).map(() => Array(5).fill(null));
    preserved.forEach(({ x, y }) => { p2StartBoard[y][x] = decoded[y][x]; });

    const shapeId = shape || 'droid';
    const fiveLetterWord = extractFiveLetterWord(decoded, shapeId);
    const combCount = countBoardCombinations(shapeId, fiveLetterWord, countLetters(decoded));
    const incomingChallenge = meta?.type === 'challenge' ? meta : null;

    setBoardShape(shapeId);
    setPlayer1Board(decoded);
    setPreservedTiles(preserved);
    setStarterPreservedTiles(preserved);
    setBoard(p2StartBoard);
    setLetterCounts(countLetters(decoded));
    setCurrentPlayer(2);
    setCombinationCount(combCount);
    setHintWord(makeWordHint(fiveLetterWord));
    setChallenge(incomingChallenge);
    beginSolvingTurn({
      author: 'human',
      timed: incomingChallenge?.scoring === 'timed' ? true : timerEnabled,
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // On mount: detect a ?g= share URL and load Player 2 state directly.
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('g');
    if (!token) return;
    loadSharedBoard(token);
    window.history.replaceState(null, '', window.location.pathname);
  }, [loadSharedBoard]);

  // On iOS the app never launches with a query string. Shared boards arrive
  // instead as a droid://play?g=... link, which can also fire while the app
  // is already open and warm.
  useEffect(() => onShareLinkOpened(loadSharedBoard), [loadSharedBoard]);

  // Timer: runs during player2 and ghost phases
  // The round is scored on elapsed time, so the clock must not keep running
  // while the app is off screen - backgrounded, or the phone locked. Without
  // this a player returns to a round that quietly aged, and a board they
  // solve in four minutes can score as though it took six.
  // Save the daily round as it is played - every placement, every hint and
  // every second of the clock - so that reopening the app resumes it rather
  // than starting it again.
  useEffect(() => {
    if (gameState !== 'player2' || !dailyMode || !dailyRoundDateRef.current) return;
    saveDailyProgress({
      date: dailyRoundDateRef.current,
      board,
      preservedTiles,
      timerSeconds,
      letterHintsUsed,
      wordHintUsed,
      timedAutoReveals,
    });
  }, [gameState, dailyMode, board, preservedTiles, timerSeconds, letterHintsUsed, wordHintUsed, timedAutoReveals]);

  useEffect(() => {
    const onVisibility = () => setAppHidden(document.hidden);
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (!timerEnabled) return;
    if (gameState !== 'player2' && gameState !== 'ghost') return;
    if (isReadingTime) return;
    if (isPaused) return;
    if (appHidden) return;
    if (confirmQuit) return;
    const id = setInterval(() => setTimerSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [gameState, isPaused, timerEnabled, isReadingTime, appHidden, confirmQuit]);

  useEffect(() => {
    if (!isReadingTime || isPaused || confirmQuit) return;
    const id = setInterval(() => {
      setReadingSecondsLeft((seconds) => Math.max(0, seconds - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [isReadingTime, isPaused, confirmQuit]);

  // The squares the clock reveals, in order: fixed by the board (see
  // utils/clueOrder.js), the same for everyone playing it.
  const timedClueSquares = useMemo(
    () => clueOrder(player1Board, starterPreservedTiles).slice(0, AUTO_REVEAL_SECONDS.length),
    [player1Board, starterPreservedTiles]
  );

  useEffect(() => {
    if (!isTimedComputerActive) return;
    const revealTarget = timedRevealCountForTime(timerSeconds);
    if (revealTarget <= timedAutoReveals) return;

    // The clock's clues come in a fixed order per board, so every player of
    // the same daily sees the same letters.
    const square = timedClueSquares[timedAutoReveals];
    if (square && !preservedTiles.some((t) => t.x === square.x && t.y === square.y)) {
      revealCorrectLetter({ countAsHint: false, square });
    }
    setTimedAutoReveals((prev) => prev + 1);
  }, [isTimedComputerActive, timerSeconds, timedAutoReveals]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-end the timed Droid v Human round the moment the live score hits 0.
  useEffect(() => {
    if (!isTimedComputerActive) return;
    const liveTimed =
      calcTimedComputerBaseScore(timerSeconds)
      - Math.round(letterHintsUsed * hintPenalty * 10) / 10
      - (wordHintUsed ? 2 : 0);
    if (liveTimed > 0) return;
    if (finalizingRef.current) return;
    finalizingRef.current = true;
    (async () => {
      const { isFullValid } = await validateSolverBoard();
      applyRoundResult(isFullValid);
    })();
  }, [isTimedComputerActive, timerSeconds, letterHintsUsed, hintPenalty, wordHintUsed]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Interactions ──────────────────────────────────────────────────────────

  const handleBoardTileClick = (x, y) => {
    if (isReadingTime) return;
    if (isPaused) return;
    if (isPreserved(x, y)) return;

    const letter = board[y][x];

    if (selectedLetter) {
      const newBoard = board.map((r) => [...r]);
      newBoard[y][x] = selectedLetter;
      setBoard(newBoard);
      setSelectedLetter(null);
      tapFeedback();
    } else if (letter) {
      const newBoard = board.map((r) => [...r]);
      newBoard[y][x] = null;
      setBoard(newBoard);
      tapFeedback();
    }
  };

  const handleLetterClick = (letter, index) => {
    if (isReadingTime) return;
    if (isPaused) return;
    const isSameTile = selectedLetter === letter && selectedPoolIndex === index;
    setSelectedLetter(isSameTile ? null : letter);
    setSelectedPoolIndex(isSameTile ? null : index);
    tapFeedback();
  };

  const handleRemoveTile = (x, y) => {
    if (isReadingTime) return;
    if (isPaused) return;
    const newBoard = board.map((r) => [...r]);
    newBoard[y][x] = null;
    setBoard(newBoard);
  };

  const handleDragStart = (e, letter, srcX, srcY) => {
    if (isReadingTime || isPaused) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData('letter', letter);
    if (srcX !== undefined) {
      e.dataTransfer.setData('srcX', String(srcX));
      e.dataTransfer.setData('srcY', String(srcY));
    }
  };

  const handleDrop = (targetX, targetY, e) => {
    if (isReadingTime) return;
    if (isPaused) return;
    if (isPreserved(targetX, targetY)) return;

    const letter = e.dataTransfer.getData('letter');
    if (!letter) return;

    const srcXStr = e.dataTransfer.getData('srcX');
    const srcYStr = e.dataTransfer.getData('srcY');
    const hasSrc = srcXStr !== '';
    const srcX = hasSrc ? parseInt(srcXStr) : undefined;
    const srcY = hasSrc ? parseInt(srcYStr) : undefined;

    const newBoard = board.map((r) => [...r]);

    if (hasSrc && !isNaN(srcX) && !isPreserved(srcX, srcY)) {
      newBoard[srcY][srcX] = null;
    }

    newBoard[targetY][targetX] = letter;
    setBoard(newBoard);
    setSelectedLetter(null);
  };

  // ── Mode → Shape selection ─────────────────────────────────────────────────

  // Ghost-mode derived state
  const ghostCurrentLetter = ghostMode && ghostCurrentIndex < ghostLetterQueue.length
    ? ghostLetterQueue[ghostCurrentIndex]
    : null;
  const ghostLetterPlaced = ghostMode && ghostCurrentLetter && (() => {
    // Check if the current letter has been placed on a non-preserved tile
    let placedCount = 0;
    board.forEach((row, y) => row.forEach((letter, x) => {
      if (letter === ghostCurrentLetter && !preservedTiles.some((t) => t.x === x && t.y === y)) placedCount++;
    }));
    // Count how many of this letter should have been placed from previous reveals
    let expectedPrev = 0;
    for (let i = 0; i < ghostCurrentIndex; i++) {
      if (ghostLetterQueue[i] === ghostCurrentLetter) expectedPrev++;
    }
    // Only count hint-locked preserved tiles (not the initial 2 preserved tiles from game start)
    let preservedCount = 0;
    preservedTiles.forEach((t) => { if (t.isHint && board[t.y]?.[t.x] === ghostCurrentLetter) preservedCount++; });
    return placedCount + preservedCount > expectedPrev;
  })();
  const ghostAllPlaced = ghostMode && ghostCurrentIndex >= ghostLetterQueue.length;
  const ghostIsLastLetter = ghostMode && ghostCurrentIndex === ghostLetterQueue.length - 1;
  const ghostCanAdvance = ghostMode && !ghostAllPlaced && ghostLetterPlaced && !ghostAction && !ghostIsLastLetter;
  const ghostPlayedCount = ghostCurrentIndex + (ghostLetterPlaced ? 1 : 0);
  const ghostDueShiftMilestone = ghostCanAdvance
    && GHOST_SHIFT_SWAP_MILESTONES.includes(ghostPlayedCount)
    && !ghostShiftUsedMilestones.includes(ghostPlayedCount)
      ? ghostPlayedCount
      : null;
  const ghostActiveShiftMilestone = ghostShiftPromptMilestone ?? ghostDueShiftMilestone;
  const ghostShiftQuestionVisible = ghostActiveShiftMilestone !== null;
  const ghostShiftSwapActive = ghostAction?.startsWith('shift-swap');
  const ghostCanSubmit = ghostMode && !ghostShiftQuestionVisible && (ghostAllPlaced || (ghostIsLastLetter && ghostLetterPlaced && !ghostAction));

  const handleShapeSelect = (shape, modeOverride, preparedResult = null) => {
    const mode = modeOverride ?? pendingMode ?? 'computer';
    setIsPaused(false);
    setBoardShape(shape);

    if (mode === 'player1') {
      setCombinationCount(null);
      setHintWord(null);
      setBoardAuthor('human');
      setGameState('player1');
      return;
    }

    setBoardAuthor('droid');

    // Computer, daily, or ghost mode — generate the board
    const result = preparedResult || (mode === 'daily'
      ? generateDailyBoard(shape)
      : generateComputerBoard(shape));

    if (!result) {
      setValidationError('Failed to generate board — please try again.');
      setGameState('start');
      return;
    }

    const { board: computerBoardRaw, fiveLetterWord, combinationCount: combCount } = result;

    setVsComputer(true);
    if (mode === 'daily') setDailyMode(true);

    const p1Board = computerBoardRaw.map((r) => [...r]);
    let preservedLetters;
    let newBoard;
    if (result.preservedLetters?.length > 0) {
      preservedLetters = result.preservedLetters.map((tile) => ({ ...tile }));
      newBoard = emptyBoard();
      preservedLetters.forEach(({ x, y, letter }) => {
        newBoard[y][x] = letter;
      });
    } else {
      const preservedStart = preserveRandomLettersForPlayer2(p1Board, 2, shape);
      preservedLetters = preservedStart.preservedLetters;
      newBoard = preservedStart.newBoard;
    }

    setPlayer1Board(p1Board);
    setPreservedTiles(preservedLetters);
    setStarterPreservedTiles(preservedLetters);
    setBoard(newBoard);
    setLetterCounts(countLetters(p1Board));
    setCurrentPlayer(2);
    setCombinationCount(combCount);
    setHintWord(makeWordHint(fiveLetterWord));
    setSelectedLetter(null);
    setTimedAutoReveals(0);
    setTimerSeconds(0);
    finalizingRef.current = false;
    setChallenge(null);
    setReadingSecondsLeft(timerEnabled && (mode === 'computer' || mode === 'daily') ? READING_TIME_SECONDS : 0);

    if (mode === 'ghost') {
      // Build the ghost letter queue: all non-preserved letters, ordered vowels-first
      const removed = BOARD_SHAPES[shape]?.removed ?? BOARD_SHAPES.droid.removed;
      const preservedSet = new Set(preservedLetters.map((t) => `${t.x},${t.y}`));
      const letters = [];
      p1Board.forEach((row, y) =>
        row.forEach((letter, x) => {
          const sq = y * 5 + x + 1;
          if (letter && !removed.has(sq) && !preservedSet.has(`${x},${y}`)) {
            letters.push(letter);
          }
        })
      );
      setGhostMode(true);
      setGhostLetterQueue(ghostLetterOrder(letters));
      setGhostCurrentIndex(0);
      setGhostShiftPromptMilestone(null);
      setGhostShiftUsedMilestones([]);
      setGhostAction(null);
      setGhostActionTile(null);
      setGameState('ghost');
    } else {
      setGameState('player2');
    }
  };

  /** Start today's round, or carry it on if one was left unfinished.
   *
   *  The puzzle is rebuilt from the daily seed exactly as it was the first
   *  time; only what the player had done is laid back over it. Reading time
   *  is not given again - they have already seen the board - and the clock
   *  picks up where it stopped. */
  const startDaily = (shape, result) => {
    handleShapeSelect(shape, 'daily', result);
    dailyRoundDateRef.current = todayString();
    const saved = readDailyProgress(todayString());
    if (!saved) return;
    setBoard(saved.board);
    setPreservedTiles(saved.preservedTiles);
    setTimerSeconds(saved.timerSeconds);
    setLetterHintsUsed(saved.letterHintsUsed);
    setWordHintUsed(saved.wordHintUsed);
    setTimedAutoReveals(saved.timedAutoReveals);
    setReadingSecondsLeft(0);
  };

  const handleModeSelect = (mode) => {
    setPendingMode(mode);
    if (mode === 'daily' || mode === 'dailyResult') {
      // 'dailyResult' reopens today's finished round instead of playing it.
      const begin = mode === 'dailyResult' ? showSavedDailyResult : startDaily;
      setTimerEnabled(true);
      localStorage.setItem(TIMER_STORAGE_KEY, 'true');
      const prepared = isPreparedDailyGame(preparedDailyGame)
        ? preparedDailyGame
        : readPreparedDailyGame();

      if (prepared) {
        setPreparedDailyGame(prepared);
        begin(prepared.shape, prepared.result);
        return;
      }

      // Still building (usually the first open of the day). Wait on the same
      // build rather than starting a second one. Going home from the waiting
      // screen bumps the ticket, so a build that lands later starts nothing.
      const ticket = ++dailyPrepareTicketRef.current;
      setIsPreparingDaily(true);
      setGameState('preparingDaily');
      prepareDailyGame().then((freshPrepared) => {
        if (ticket !== dailyPrepareTicketRef.current) return;
        setIsPreparingDaily(false);
        if (freshPrepared) {
          begin(freshPrepared.shape, freshPrepared.result);
        } else {
          setValidationError('Failed to prepare board — please try again.');
          setGameState('start');
        }
      });
      return;
    }
    setGameState('selectShape');
  };

  // ── Turn management ───────────────────────────────────────────────────────

  // Validate the solver's board: are all active tiles filled, and is every
  // row/column a valid English word?
  const validateSolverBoard = async () => {
    const activeRuns = getActiveRuns(boardShape);
    const allFilled = activeRuns.every((run) => run.every(({ x, y }) => board[y][x]));
    if (!allFilled) return { allFilled: false, isFullValid: false };

    // The original board's words are valid by construction.
    const matchesOriginal =
      player1Board &&
      activeRuns.every((run) =>
        run.every(({ x, y }) => board[y][x] === player1Board[y][x])
      );
    if (matchesOriginal) return { allFilled: true, isFullValid: true };

    const uniqueWords = [
      ...new Set(activeRuns.map((run) => run.map(({ x, y }) => board[y][x]).join(''))),
    ];

    // Alternative answers use the bundled dictionary, including offline.
    setIsValidating(true);
    try {
      const results = await Promise.all(
        uniqueWords.map(async (word) => ({ word, verdict: await validateWord(word) }))
      );
      return {
        allFilled: true,
        isFullValid: results.every((r) => r.verdict === true),
        badWords: results.filter((r) => r.verdict === false).map((r) => r.word),
      };
    } finally {
      setIsValidating(false);
    }
  };

  // Compute correct tiles and transition to the end screen.
  /** Today's daily is over - finished or forfeited - and cannot be started
   *  or resumed again. */
  const markDailySpent = () => {
    localStorage.setItem(DAILY_STORAGE_KEY, todayString());
    setDailyPlayed(true);
    clearDailyProgress();
    setDailyInProgress(false);
  };

  const applyRoundResult = (isFullValid) => {
    finalizingRef.current = true;
    setPlayer2FullValid(isFullValid);
    resultFeedback(isFullValid);

    let correct;
    if (isFullValid) {
      // Every active tile is green on a solved board. There is no longer a
      // per-tile penalty for differing from the Droid's own grid, so a
      // second correct answer is simply correct - no colours to reconcile
      // against a charge that no longer exists.
      const seen = new Set();
      correct = [];
      getActiveRuns(boardShape).flat().forEach(({ x, y }) => {
        const key = `${x},${y}`;
        if (!seen.has(key)) { seen.add(key); correct.push({ x, y }); }
      });
    } else {
      // Only tiles that match player 1's exact placement score
      correct = checkCorrectTiles(board, player1Board);
    }

    setCorrectTiles(correct);
    setValidationError(null);
    setGameState('end');
    setSelectedLetter(null);
    if (dailyMode) {
      saveDailyResult({
        date: dailyRoundDateRef.current || todayString(),
        board,
        preservedTiles,
        timerSeconds,
        letterHintsUsed,
        wordHintUsed,
        timedAutoReveals,
        solved: isFullValid,
      });
      setDailyResultSaved(true);
      markDailySpent();
    }
  };

  /** Put today's finished round back on the results screen. The puzzle is
   *  rebuilt from the daily seed and the saved round laid over it, so the
   *  score, the board and the Droid's answer are exactly as they were. */
  const showSavedDailyResult = (shape, result) => {
    const saved = readDailyResult(todayString());
    if (!saved) {
      setDailyResultSaved(false);
      return;
    }
    reopenedResultRef.current = true;
    handleShapeSelect(shape, 'daily', result);
    dailyRoundDateRef.current = saved.date;
    setBoard(saved.board);
    setPreservedTiles(saved.preservedTiles);
    setTimerSeconds(saved.timerSeconds);
    setLetterHintsUsed(saved.letterHintsUsed);
    setWordHintUsed(saved.wordHintUsed);
    setTimedAutoReveals(saved.timedAutoReveals);
    setReadingSecondsLeft(0);
    finalizingRef.current = true;
    setPlayer2FullValid(saved.solved);
    let correct;
    if (saved.solved) {
      const seen = new Set();
      correct = [];
      getActiveRuns(shape).flat().forEach(({ x, y }) => {
        const key = `${x},${y}`;
        if (!seen.has(key)) { seen.add(key); correct.push({ x, y }); }
      });
    } else {
      correct = checkCorrectTiles(saved.board, result.board);
    }
    setCorrectTiles(correct);
    setValidationError(null);
    setSelectedLetter(null);
    setGameState('end');
  };

  const handleEndTurn = async () => {
    if (currentPlayer === 1) {
      const activeRuns = getActiveRuns(boardShape);

      const fullRuns = [];
      const partialRuns = [];

      for (const run of activeRuns) {
        const filled = run.filter(({ x, y }) => board[y][x]);
        if (filled.length === 0) continue;
        if (filled.length < run.length) {
          partialRuns.push(run);
        } else {
          fullRuns.push(run);
        }
      }

      if (partialRuns.length > 0) {
        const seen = new Set();
        const badTiles = [];
        partialRuns.flat().forEach(({ x, y }) => {
          const key = `${x},${y}`;
          if (!seen.has(key)) { seen.add(key); badTiles.push({ x, y }); }
        });
        setInvalidWordTiles(badTiles);
        setValidationError(
          `Words must fill the entire row or column — complete or remove the highlighted tile${badTiles.length > 1 ? 's' : ''}.`
        );
        return;
      }

      if (fullRuns.length === 0) {
        setValidationError('Place at least one complete word on the board.');
        return;
      }

      setIsValidating(true);
      setValidationError(null);
      setInvalidWordTiles([]);

      try {
        const uniqueWords = [
          ...new Set(
            fullRuns.map((run) => run.map(({ x, y }) => board[y][x]).join(''))
          ),
        ];

        const results = await Promise.all(
          uniqueWords.map(async (word) => ({
            word,
            valid: await validateWord(word),
          }))
        );

        // Every lookup returns a definite local verdict in both game modes.
        const badWords = new Set(results.filter((r) => r.valid === false).map((r) => r.word));

        if (badWords.size > 0) {
          const badTiles = [];
          fullRuns.forEach((run) => {
            const word = run.map(({ x, y }) => board[y][x]).join('');
            if (badWords.has(word)) run.forEach(({ x, y }) => badTiles.push({ x, y }));
          });
          setInvalidWordTiles(badTiles);
          setValidationError(
            badWords.size > 1
              ? `Not valid English words: ${[...badWords].join(', ')}`
              : `Not a valid English word: ${[...badWords][0]}`
          );
          resultFeedback(false);
          return;
        }
      } finally {
        setIsValidating(false);
      }

      const p1Board = board.map((r) => [...r]);
      const fiveLetterWord = extractFiveLetterWord(p1Board, boardShape);
      const combCount = countBoardCombinations(boardShape, fiveLetterWord, countLetters(p1Board));
      const { preservedLetters, newBoard } = preserveRandomLettersForPlayer2(p1Board, 2, boardShape);
      const shareOrigin = isNative()
        ? SHARE_BASE_URL
        : `${window.location.origin}${window.location.pathname}`;
      const url = `${shareOrigin}?g=${encodeShareParam(p1Board, preservedLetters, boardShape)}`;
      setPlayer1Board(p1Board);
      setPreservedTiles(preservedLetters);
      setStarterPreservedTiles(preservedLetters);
      setBoard(newBoard);
      setLetterCounts(countLetters(p1Board));
      setShareLink(url);
      setCombinationCount(combCount);
      setHintWord(makeWordHint(fiveLetterWord));
      setGameState('share');
      setSelectedLetter(null);
    } else {
      const { allFilled, isFullValid, badWords = [] } =
        await validateSolverBoard();

      // In timed Droid v Human, a wrong submission doesn't end the game —
      // the player is told it's incorrect and play resumes until they solve
      // it or the score reaches 0.
      if (isTimedComputerActive && !isFullValid) {
        setValidationError(
          !allFilled
            ? 'Fill every tile with valid words before submitting.'
            : badWords.length > 1
              ? `Not valid English words: ${badWords.join(', ')}`
              : `Not a valid English word: ${badWords[0]}`
        );
        return;
      }

      applyRoundResult(isFullValid);
    }
  };

  const resetGhostState = () => {
    setGhostMode(false);
    setGhostLetterQueue([]);
    setGhostCurrentIndex(0);
    setGhostShiftPromptMilestone(null);
    setGhostShiftUsedMilestones([]);
    setGhostAction(null);
    setGhostActionTile(null);
  };

  // Full reset including session
  const resetGame = () => {
    reopenedResultRef.current = false;
    dailyPrepareTicketRef.current += 1;
    setIsPreparingDaily(false);
    setBoard(emptyBoard());
    setPlayer1Board(null);
    setCurrentPlayer(1);
    setPreservedTiles([]);
    setStarterPreservedTiles([]);
    setLetterCounts({});
    setCorrectTiles([]);
    setSelectedLetter(null);
    setIsValidating(false);
    setValidationError(null);
    setInvalidWordTiles([]);
    setShareLink(null);
    setVsComputer(false);
    setDailyMode(false);
    setLetterHintsUsed(0);
    setTimedAutoReveals(0);
    setTimerSeconds(0);
    setReadingSecondsLeft(0);
    finalizingRef.current = false;
    setBoardShape('droid');
    setBoardAuthor('droid');
    setPendingMode(null);
    setPlayer2FullValid(false);
    setCombinationCount(null);
    setHintWord(null);
    setWordHintUsed(false);
    setChallenge(null);
    setSessionPlayedShapes([]);
    setSessionScores({});
    resetGhostState();
    setIsPaused(false);
    setShowLeaderboard(false);
    setGameState('start');
  };

  /** Is a round actually under way, as opposed to being set up or over? */
  const roundInProgress =
    gameState === 'player1' || gameState === 'player2' || gameState === 'ghost';

  /** The D button. Only interrupts when there is a round to lose. */
  const goHome = () => {
    if (roundInProgress) setConfirmQuit(true);
    else resetGame();
  };

  /** Leaving mid-round spends the daily. Marked before the reset, which
   *  clears dailyMode along with everything else. */
  const quitAndForfeit = () => {
    if (dailyMode) {
      // A forfeit is a day played for the limit but not for the streak.
      setHistory(recordDailyResult(dailyRoundDateRef.current || todayString(), { forfeit: true }));
      markDailySpent();
    }
    setConfirmQuit(false);
    resetGame();
  };

  const revealCorrectLetter = ({ countAsHint = true, square = null } = {}) => {
    if (!player1Board) return;

    let chosen = square;
    if (!chosen) {
      // "Reveal letter" (Play Human only): a letter the player hasn't got right yet.
      const preferredCandidates = [];
      const fallbackCandidates = [];
      player1Board.forEach((row, y) =>
        row.forEach((letter, x) => {
          if (letter && !preservedTiles.some((t) => t.x === x && t.y === y)) {
            const candidate = { x, y, letter };
            if (board[y][x] === letter) fallbackCandidates.push(candidate);
            else preferredCandidates.push(candidate);
          }
        })
      );
      const candidates = preferredCandidates.length > 0 ? preferredCandidates : fallbackCandidates;
      if (candidates.length === 0) return;
      chosen = candidates[Math.floor(Math.random() * candidates.length)];
    }
    const newBoard = board.map((row) => [...row]);
    newBoard[chosen.y][chosen.x] = chosen.letter;

    const maxAllowed = letterCounts[chosen.letter] || 0;
    let countOnBoard = 0;
    newBoard.forEach((row) => row.forEach((l) => { if (l === chosen.letter) countOnBoard++; }));

    if (countOnBoard > maxAllowed) {
      outer: for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 5; x++) {
          if (x === chosen.x && y === chosen.y) continue;
          if (newBoard[y][x] === chosen.letter && !preservedTiles.some((t) => t.x === x && t.y === y)) {
            newBoard[y][x] = null;
            break outer;
          }
        }
      }
    }

    setBoard(newBoard);
    setPreservedTiles((prev) => [...prev, { x: chosen.x, y: chosen.y, letter: chosen.letter }]);
    if (countAsHint) setLetterHintsUsed((prev) => prev + 1);
  };

  const handleLetterHint = () => {
    if (isReadingTime) return;
    if (isPaused) return;
    revealCorrectLetter({ countAsHint: true });
  };

  // ── Ghost mode: place current letter on a tile ─────────────────────────
  const handleGhostTileClick = (x, y) => {
    if (removedSquares.has(y * 5 + x + 1)) return;
    if (preservedTiles.some((t) => t.x === x && t.y === y)) return;
    if (ghostShiftQuestionVisible && !ghostShiftSwapActive) return;

    if (ghostAction === 'shift-swap-select-first') {
      if (!board[y][x]) return;
      setGhostActionTile({ x, y, letter: board[y][x] });
      setGhostAction('shift-swap-select-second');
      return;
    }

    if (ghostAction === 'shift-swap-select-second') {
      const { x: ax, y: ay, letter } = ghostActionTile;
      if (ax === x && ay === y) {
        setGhostAction('shift-swap-select-first');
        setGhostActionTile(null);
        return;
      }

      const newBoard = board.map((r) => [...r]);
      const destinationLetter = newBoard[y][x];
      newBoard[y][x] = letter;
      newBoard[ay][ax] = destinationLetter || null;
      setBoard(newBoard);
      if (ghostShiftPromptMilestone !== null) {
        setGhostShiftUsedMilestones((prev) => [...prev, ghostShiftPromptMilestone]);
      }
      setGhostShiftPromptMilestone(null);
      setGhostAction(null);
      setGhostActionTile(null);
      setGhostCurrentIndex((prev) => prev + 1);
      return;
    }

    // Allow un-placing the current letter by clicking it again (so player can reposition)
    if (ghostLetterPlaced && board[y][x] === ghostCurrentLetter && !preservedTiles.some((t) => t.x === x && t.y === y)) {
      const newBoard = board.map((r) => [...r]);
      newBoard[y][x] = null;
      setBoard(newBoard);
      return;
    }

    // Normal ghost placement: place the current letter on an empty tile
    if (!ghostCurrentLetter || ghostLetterPlaced) return;
    if (board[y][x]) return; // tile already filled

    const newBoard = board.map((r) => [...r]);
    newBoard[y][x] = ghostCurrentLetter;
    setBoard(newBoard);
  };

  // Ghost: advance to next letter
  const handleGhostNextLetter = () => {
    if (!ghostLetterPlaced) return;
    if (ghostDueShiftMilestone !== null) {
      setGhostShiftPromptMilestone(ghostDueShiftMilestone);
      return;
    }
    setGhostCurrentIndex((prev) => prev + 1);
  };

  const handleGhostShiftSwapYes = () => {
    if (ghostActiveShiftMilestone === null) return;
    setGhostShiftPromptMilestone(ghostActiveShiftMilestone);
    setGhostAction('shift-swap-select-first');
    setGhostActionTile(null);
  };

  const handleGhostShiftSwapNo = () => {
    if (ghostActiveShiftMilestone !== null) {
      setGhostShiftUsedMilestones((prev) => [...prev, ghostActiveShiftMilestone]);
    }
    setGhostShiftPromptMilestone(null);
    setGhostAction(null);
    setGhostActionTile(null);
    setGhostCurrentIndex((prev) => prev + 1);
  };

  // Ghost: finish game — trigger scoring
  const handleGhostFinish = async () => {
    const activeRuns = getActiveRuns(boardShape);
    const allFilled = activeRuns.every((run) => run.every(({ x, y }) => board[y][x]));

    let isFullValid = false;
    let validWordSet = new Set();
    if (allFilled) {
      setIsValidating(true);
      try {
        const uniqueWords = [
          ...new Set(activeRuns.map((run) => run.map(({ x, y }) => board[y][x]).join(''))),
        ];
        const results = await Promise.all(uniqueWords.map((w) => validateWord(w)));
        isFullValid = results.every((r) => r === true);
        if (!isFullValid) validWordSet = new Set(uniqueWords.filter((_, i) => results[i] === true));
      } finally {
        setIsValidating(false);
      }
    }

    setPlayer2FullValid(isFullValid);
    resultFeedback(isFullValid);

    const seen = new Set();
    const correct = [];
    const addTile = (x, y) => {
      const key = `${x},${y}`;
      if (!seen.has(key)) { seen.add(key); correct.push({ x, y }); }
    };

    if (isFullValid) {
      activeRuns.flat().forEach(({ x, y }) => addTile(x, y));
    } else {
      // Award tiles in valid English words, plus tiles matching player1's placement
      activeRuns.forEach((run) => {
        if (validWordSet.has(run.map(({ x, y }) => board[y][x]).join('')))
          run.forEach(({ x, y }) => addTile(x, y));
      });
      checkCorrectTiles(board, player1Board).forEach(({ x, y }) => addTile(x, y));
    }

    setCorrectTiles(correct);
    setGameState('end');
  };

  // ── Derived end-screen data ───────────────────────────────────────────────

  const { score, incorrectTiles, timePenalty } = useMemo(() => {
    if (!player1Board || gameState !== 'end') {
      return { score: 0, rawScore: 0, incorrectTiles: [], timePenalty: 0 };
    }
    const preservedSet = new Set(preservedTiles.map((t) => `${t.x},${t.y}`));

    const exactWrongTiles = (() => {
      const arr = [];
      const removed = BOARD_SHAPES[boardShape]?.removed ?? BOARD_SHAPES.droid.removed;
      board.forEach((row, y) =>
        row.forEach((letter, x) => {
          const squareNum = y * 5 + x + 1;
          const isActive = !removed.has(squareNum);
          const isLockedHint = preservedSet.has(`${x},${y}`);
          if (isActive && !isLockedHint && player1Board?.[y]?.[x] && letter !== player1Board[y][x]) {
            arr.push({ x, y });
          }
        })
      );
      return arr;
    })();

    // A solved board is solved: nothing on it is marked wrong. Only an
    // unfinished or invalid one has tiles to call out.
    const incorrect = player2FullValid ? [] : isTimedComputerScoring ? exactWrongTiles : (() => {
      const correctSet = new Set(correctTiles.map((t) => `${t.x},${t.y}`));
      const arr = [];
      board.forEach((row, y) =>
        row.forEach((letter, x) => {
          const squareNum = y * 5 + x + 1;
          const removed = BOARD_SHAPES[boardShape]?.removed ?? BOARD_SHAPES.droid.removed;
          if (!removed.has(squareNum) && !preservedSet.has(`${x},${y}`) && !correctSet.has(`${x},${y}`)) {
            arr.push({ x, y });
          }
        })
      );
      return arr;
    })();

    const hintDeduction = Math.round(letterHintsUsed * hintPenalty * 10) / 10;
    const wordHintDeduction = wordHintUsed ? 2 : 0;

    if (isTimedComputerScoring) {
      // A board whose every word is real is a solved board, and it is scored
      // on the clock alone. Charging per tile that differs from the Droid's
      // own grid punished a second correct answer for not being the first -
      // and since the base score already decays with time, the round is
      // "full marks minus however long you took" and nothing else.
      const raw = calcTimedComputerBaseScore(timerSeconds);
      const s = Math.min(
        TIMED_COMPUTER_MAX_SCORE,
        Math.max(0, Math.round((raw - hintDeduction - wordHintDeduction) * 10) / 10)
      );
      return { score: s, rawScore: raw, incorrectTiles: incorrect, timePenalty: 0 };
    }

    const correctTileCount = player2FullValid
      ? maxScore
      : Math.min(correctTiles.filter((t) => !preservedSet.has(`${t.x},${t.y}`)).length, maxScore);

    if (ghostMode) {
      const raw = Math.round((correctTileCount / Math.max(1, maxScore)) * GHOST_SCORE_MAX * 10) / 10;
      const s = Math.min(GHOST_SCORE_MAX, Math.max(0, Math.round((raw - hintDeduction - wordHintDeduction) * 10) / 10));
      return { score: s, rawScore: raw, incorrectTiles: incorrect, timePenalty: 0 };
    }

    const raw = correctTileCount;
    const tp = timerEnabled ? calcTimePenalty(timerSeconds, boardShape) : 0;
    const s = Math.min(maxScore, Math.max(0, Math.round((raw - hintDeduction - wordHintDeduction - tp) * 10) / 10));

    return { score: s, rawScore: raw, incorrectTiles: incorrect, timePenalty: tp };
  }, [board, player1Board, correctTiles, preservedTiles, gameState, letterHintsUsed, timerSeconds, maxScore, player2FullValid, boardShape, hintPenalty, wordHintUsed, timerEnabled, isTimedComputerScoring, ghostMode]);

  const scoreMax = isTimedComputerScoring || ghostMode ? GHOST_SCORE_MAX : maxScore;

  // A finished daily is recorded once, from the render that first shows its
  // result, when the score is final. Recording ignores a day already saved.
  useEffect(() => {
    if (gameState !== 'end' || !dailyMode || !dailyRoundDateRef.current) return;
    const updated = recordDailyResult(dailyRoundDateRef.current, {
      score,
      maxScore: scoreMax,
      seconds: timerSeconds,
      hints: letterHintsUsed,
      wordHint: wordHintUsed,
      solved: player2FullValid,
    });
    setHistory(updated);
    if (reopenedResultRef.current) return;
    // A good moment to ask for a rating; the iOS app decides whether to.
    maybeAskForReview({
      solved: player2FullValid,
      played: computeStats(updated, todayString()).played,
    });
  }, [gameState, dailyMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // gameState is a dependency so the day rolls over when the player comes
  // back to the home screen after midnight.
  const stats = useMemo(
    () => computeStats(history, todayString()),
    [history, gameState] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Everyone's submitted scores, for the "You v All players" averages on
  // the daily result screen. 'loading' until read, null if the read failed.
  const [everyoneDays, setEveryoneDays] = useState('loading');
  useEffect(() => {
    if (gameState !== 'end' || !dailyMode) return;
    let cancelled = false;
    fetchEveryoneDays(todayString())
      .then((days) => { if (!cancelled) setEveryoneDays(days); })
      .catch((error) => {
        console.warn('Could not load everyone\'s averages.', error);
        if (!cancelled) setEveryoneDays(null);
      });
    return () => { cancelled = true; };
  }, [gameState, dailyMode, dailyScoreSubmitted]);

  const averages = useMemo(() => {
    const today = todayString();
    const everyone = everyoneDays && everyoneDays !== 'loading'
      ? everyoneAverages(everyoneDays, today)
      : null;
    return {
      ownAllTime: stats.averageScore,
      ownWeek: ownLastDays(history, today, 7),
      ownMonth: ownLastDays(history, today, 30),
      allAllTime: everyone ? everyone.allTime : null,
      allWeek: everyone ? everyone.lastSevenDays : null,
      allMonth: everyone ? everyone.lastThirtyDays : null,
      // Today's shape, across every day it has come up.
      shapeName: BOARD_SHAPES[boardShape]?.name || null,
      ownShape: ownShapeAverage(history, boardShape),
      allShape: everyone ? everyoneShapeAverage(everyoneDays, boardShape) : null,
      loading: everyoneDays === 'loading',
    };
  }, [everyoneDays, history, stats.averageScore, boardShape]);

  // Re-plan the week's reminders whenever today's status or the streak
  // changes, and on opening. dailyPlayed covers a day played before results
  // were being recorded. Reminders are on by default; finishing a daily is
  // when iOS gets asked for permission (once), since that is when a
  // reminder to come back tomorrow makes sense.
  const reminderPlayedToday = stats.playedToday || dailyPlayed;
  const askForReminders = gameState === 'end' && dailyMode;
  useEffect(() => {
    refreshReminders({
      playedToday: reminderPlayedToday,
      streak: stats.currentStreak,
      askIfNeeded: askForReminders,
    });
  }, [reminderPlayedToday, stats.currentStreak, reminderSetting, askForReminders]);

  const openSettings = () => {
    setReminderNote(null);
    setShowSettings(true);
    getReminderPermission().then(setReminderPermission);
  };

  const toggleReminders = async () => {
    const turningOn = !(reminderSetting === 'on' && reminderPermission !== 'denied');
    const result = await setReminderSetting(turningOn);
    setReminderSettingState(result === 'off' ? 'off' : 'on');
    setReminderPermission(await getReminderPermission());
    setReminderNote(result === 'denied'
      ? 'Notifications are off for Droid. Turn them on in the Settings app, under Notifications > Droid.'
      : null);
  };
  const scorePercent = scoreMax > 0 ? Math.round(score / scoreMax * 100) : 0;
  const challengeResult = challenge && gameState === 'end'
    ? (() => {
        const targetScore = Number(challenge.score);
        const targetSeconds = Number(challenge.seconds);
        const beatScore = score > targetScore;
        const tiedScore = score === targetScore;
        const beatTime = Number.isFinite(targetSeconds) ? timerSeconds < targetSeconds : false;
        return {
          won: beatScore || (tiedScore && beatTime),
          tiedScore,
          targetScore,
          targetSeconds,
        };
      })()
    : null;
  const challengeScoreLabel = challenge
    ? challenge.scoring === 'timed'
      ? Number(challenge.score).toFixed(1)
      : `${Math.round(challenge.scorePercent ?? (challenge.score / challenge.maxScore) * 100)}%`
    : null;

  // ── Live score (player 2 turn) ────────────────────────────────────────────
  const liveTimePenalty = timerEnabled ? calcTimePenalty(timerSeconds, boardShape) : 0;
  const hintDeductionLive = Math.round(letterHintsUsed * hintPenalty * 10) / 10;
  const wordHintDeductionLive = wordHintUsed ? 2 : 0;
  const ghostPlacedCorrectCount = ghostMode && player1Board
    ? board.reduce((total, row, y) => total + row.reduce((rowTotal, letter, x) => {
        const squareNum = y * 5 + x + 1;
        const isActive = !removedSquares.has(squareNum);
        const isLocked = preservedTiles.some((t) => t.x === x && t.y === y);
        return rowTotal + (isActive && !isLocked && letter && letter === player1Board[y]?.[x] ? 1 : 0);
      }, 0), 0)
    : 0;
  const ghostLiveScore = Math.max(
    0,
    Math.min(
      GHOST_SCORE_MAX,
      Math.round(((ghostPlacedCorrectCount / Math.max(1, maxScore)) * GHOST_SCORE_MAX - hintDeductionLive - wordHintDeductionLive) * 10) / 10
    )
  );
  const liveScoreMax = isTimedComputerActive || gameState === 'ghost' ? GHOST_SCORE_MAX : maxScore;
  const liveScore = gameState === 'ghost'
    ? ghostLiveScore
    : isTimedComputerActive
      ? Math.max(0, Math.round((calcTimedComputerBaseScore(timerSeconds) - hintDeductionLive - wordHintDeductionLive) * 10) / 10)
      : Math.max(0, Math.round((maxScore - hintDeductionLive - wordHintDeductionLive - liveTimePenalty) * 10) / 10);
  const liveScoreClass = getScoreColorClass(liveScore, liveScoreMax);
  const livePercent = liveScoreMax > 0 ? Math.round(liveScore / liveScoreMax * 100) : 0;
  const liveScoreLabel = isTimedComputerActive || gameState === 'ghost' ? liveScore.toFixed(1) : `${livePercent}%`;

  // Session average across completed droids
  const sessionScoreValues = Object.values(sessionScores);
  const sessionTotal = sessionScoreValues.length > 0
    ? Math.round(sessionScoreValues.reduce((a, b) => a + b, 0) / sessionScoreValues.length)
    : 0;
  const sessionCount = sessionPlayedShapes.length;
  // Player 2 solving a board someone else authored - Droid or human alike.
  const isSolvingScreen = gameState === 'player2' && currentPlayer === 2 && vsComputer && !ghostMode;
  const isGhostDroidScreen = gameState === 'ghost';

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="game-container">
      {confirmQuit && (
        <div className="quit-overlay" role="dialog" aria-modal="true" aria-label="Leave this game?">
          <div className="quit-modal">
            <strong className="quit-title">Leave this game?</strong>
            <p className="quit-body">
              {dailyMode
                ? "Today's Droid will count as played. You won't be able to start it again until tomorrow."
                : 'This game will be lost.'}
            </p>
            <div className="quit-actions">
              <button className="button primary" onClick={() => setConfirmQuit(false)}>
                Keep playing
              </button>
              <button className="quit-forfeit" onClick={quitAndForfeit}>
                {dailyMode ? 'Forfeit today\u2019s Droid' : 'Leave game'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leaderboard overlay — sits above everything */}
      {showLeaderboard && (
        <Leaderboard
          date={todayString()}
          shape={boardShape || dailyShape()}
          score={gameState === 'end' && dailyMode ? score : 0}
          maxScore={gameState === 'end' && dailyMode ? scoreMax : 0}
          canSubmit={gameState === 'end' && dailyMode && !dailyScoreSubmitted}
          onSubmitted={() => { forgetRecentScores(); setDailyScoreSubmitted(true); }}
          onClose={() => setShowLeaderboard(false)}
          onHome={resetGame}
          onBack={gameState === 'end' ? () => setShowLeaderboard(false) : undefined}
          backLabel={gameState === 'end' ? '← Back to your result' : '← Back to Menu'}
        />
      )}

      {gameState !== 'start' && gameState !== 'preparingDaily' && gameState !== 'selectShape' && gameState !== 'end' && !isSolvingScreen && !isGhostDroidScreen && (
        <header className="site-header">
          <button className="site-header-title" onClick={goHome}>Droid</button>
        </header>
      )}

      {gameState === 'start' && (
        <StartScreen
          onStart={() => handleModeSelect('player1')}
          onStartVsComputer={() => handleModeSelect('daily')}
          onStartGhost={() => handleModeSelect('ghost')}
          onShowLeaderboard={() => setShowLeaderboard(true)}
          onShowHowToPlay={() => setShowHowToPlay(true)}
          dailyPlayed={dailyPlayed}
          dailyInProgress={dailyInProgress}
          onShowDailyResult={dailyPlayed && dailyResultSaved ? () => handleModeSelect('dailyResult') : undefined}
          streak={stats.currentStreak}
          onShowSettings={remindersSupported() ? openSettings : undefined}
        />
      )}

      {showHowToPlay && <HowToPlay onClose={() => setShowHowToPlay(false)} />}

      {showSettings && (
        <SettingsSheet
          reminderSetting={reminderSetting}
          permission={reminderPermission}
          note={reminderNote}
          onToggleReminder={toggleReminders}
          onClose={() => setShowSettings(false)}
        />
      )}

      {gameState === 'preparingDaily' && (
        <div className="start-screen preparing-droid-screen">
          <div className="dvh-panel preparing-droid-panel">
            <div className="dvh-topbar">
              <button className="dvh-home-button" onClick={resetGame} aria-label="Back to home screen">
                D
              </button>
              <div className="dvh-meta-strip preparing-droid-title">
                <span>DROID v HUMAN</span>
              </div>
            </div>
            <div className="home-tagline">
              {isPreparingDaily ? 'Preparing Droid...' : 'Loading Droid...'}
            </div>
          </div>
        </div>
      )}

      {gameState === 'selectShape' && (
        <ShapeSelection
          onSelect={handleShapeSelect}
          onBack={resetGame}
          sessionPlayedShapes={sessionPlayedShapes}
          sessionScores={sessionScores}
          sessionTotal={sessionTotal}
          sessionCount={sessionCount}
        />
      )}

      {(gameState === 'player1' || gameState === 'player2') && (
        <div className={`game-play${isSolvingScreen ? ' droid-human-play' : ''}${validationError || isValidating ? ' has-validation-message' : ''}`}>
          {isPaused && !isSolvingScreen && (
            <div className="pause-overlay">
              <div className="pause-bg">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className={`pause-silhouette pause-silhouette-${i}`}>
                    {BOARD_SHAPES[boardShape].grid.flat().map((cell, j) => (
                      <div key={j} className={cell ? 'ps-cell ps-cell-on' : 'ps-cell'} />
                    ))}
                  </div>
                ))}
              </div>
              <div className="pause-modal">
                <div className="pause-title">Game Paused</div>
                <button className="button primary" onClick={() => setIsPaused(false)}>Resume</button>
              </div>
            </div>
          )}
          {isValidating && (
            <div className="validation-loading">
              <div className="spinner" />
              Checking words…
            </div>
          )}

          {validationError && !isValidating && (
            <div className="validation-error">{validationError}</div>
          )}

          {isSolvingScreen ? (
            <div className={`dvh-panel${isPaused ? ' is-paused' : ''}`}>
              <div className="dvh-topbar">
                <button className="dvh-home-button" onClick={goHome} aria-label="Back to home screen">
                  D
                </button>
                <div className={`live-score-badge dvh-score ${liveScoreClass}`}>
                  <span className="live-score-grade">{liveScoreLabel}</span>
                  <span className="live-score-pts">score</span>
                </div>
                {/* Says what a tap does: pause, or carry on. It used to read
                    "Restart Game" while paused, which sounds like starting
                    over. */}
                <button
                  className={`dvh-pause-button${isPaused ? ' is-resume' : ''}`}
                  onClick={() => setIsPaused((prev) => !prev)}
                  aria-label={isPaused ? 'Resume game' : 'Pause game'}
                >
                  {isPaused ? <PlayIcon /> : <PauseIcon />}
                  <span>{isPaused ? 'Resume' : 'Pause'}</span>
                </button>
              </div>

              {/* Reading time takes over the strip above the board: it is
                  the one thing to know in those seconds, and the same height
                  as the strip, so the board does not move when it ends. */}
              {isReadingTime ? (
                <div
                  className={`dvh-meta-strip dvh-countdown-strip${isPaused ? ' is-paused' : ''}`}
                  role="timer"
                  aria-live="polite"
                  style={{ '--reading-seconds': `${READING_TIME_SECONDS}s` }}
                >
                  <span className="dvh-countdown-label">
                    {isPaused ? 'Countdown paused' : 'Clock starts in'}
                  </span>
                  {/* Re-keyed each tick so the pop replays every second. */}
                  <span key={readingSecondsLeft} className="dvh-countdown-number">
                    {readingSecondsLeft}
                  </span>
                  <span className="dvh-countdown-bar" aria-hidden="true" />
                </div>
              ) : (
                <div className="dvh-meta-strip">
                  <span>{BOARD_SHAPES[boardShape]?.name || 'Droid'}</span>
                  <span>{todayString()}</span>
                  {/* A timed round is scored on the clock alone, so hiding the
                      clock leaves the player no way to see the score falling. */}
                  {timerEnabled && (
                    <span className="dvh-elapsed">{formatElapsedTime(timerSeconds)}</span>
                  )}
                </div>
              )}

              {challenge && (
                <div className="challenge-target-badge dvh-challenge">
                  <span className="challenge-target-label">Beat</span>
                  <span className="challenge-target-score">{challengeScoreLabel}</span>
                  <span className="challenge-target-time">Time {formatElapsedTime(challenge.seconds)}</span>
                </div>
              )}

              {wordHintUsed && hintWord && (
                <div className="hint-word-display dvh-hint-display">
                  Hint: {hintWord}
                </div>
              )}

              <div className={`dvh-board-frame${isPaused ? ' is-masked' : ''}`}>
                <GameBoard
                  board={board}
                  onTileClick={handleBoardTileClick}
                  preservedTiles={preservedTiles}
                  correctTiles={[]}
                  incorrectTiles={[]}
                  invalidWordTiles={invalidWordTiles}
                  selectedLetter={selectedLetter}
                  selectedTile={null}
                  currentPlayer={currentPlayer}
                  onDragStart={handleDragStart}
                  onDrop={handleDrop}
                  interactive={!isReadingTime && !isPaused}
                  removedSquares={removedSquares}
                />
                {isPaused && (
                  <div className="dvh-pause-card">
                    <span className="dvh-pause-card-icon"><PauseIcon size={28} /></span>
                    <strong>Paused</strong>
                    <span>The clock is stopped and the board is hidden.</span>
                    <button className="dvh-resume-button" onClick={() => setIsPaused(false)}>
                      <PlayIcon size={18} />
                      Resume
                    </button>
                  </div>
                )}
              </div>

              <div className={`dvh-letter-panel${isPaused ? ' is-masked' : ''}`}>
                <div className="dvh-section-title">Letters Displayed</div>
                <LetterSelection
                  availableLetters={availableLetters}
                  selectedLetter={selectedLetter}
                  selectedIndex={selectedPoolIndex}
                  capacity={poolCapacity}
                  onLetterClick={handleLetterClick}
                  onDragStart={handleDragStart}
                  locked={isReadingTime || isPaused}
                />
              </div>

              <Button onClick={handleEndTurn} primary disabled={isValidating || isReadingTime || isPaused}>
                {isValidating ? 'Checking…' : 'Submit'}
              </Button>
            </div>
          ) : (
            <>
              {/* The Droid screen has its own topbar (and its own way home);
                  this branch - Play Human, both turns - had neither, so the
                  only way back to the menu was finishing or reloading. */}
              <div className="play-topbar">
                <button
                  className="play-home-button"
                  onClick={goHome}
                  aria-label="Back to home screen"
                >
                  D
                </button>
                <div className="play-topbar-copy">
                  <span className="play-topbar-title">
                    {currentPlayer === 1 ? 'Build the Grid' : 'Solve the Grid'}
                  </span>
                  <span className="play-topbar-sub">
                    {BOARD_SHAPES[boardShape]?.name || 'Droid'}
                    {' · '}
                    {currentPlayer === 1 ? 'Player 1' : 'Player 2'}
                  </span>
                </div>
              </div>

              {currentPlayer === 2 && (
                <>
                  <div className="live-hud">
                    <div className={`live-score-badge ${liveScoreClass}`}>
                      <span className="live-score-grade">{liveScoreLabel}</span>
                      <span className="live-score-pts">{isTimedComputerActive ? 'current score' : 'max achievable'}</span>
                    </div>
                    {challenge && (
                      <div className="challenge-target-badge">
                        <span className="challenge-target-label">Beat</span>
                        <span className="challenge-target-score">{challengeScoreLabel}</span>
                        <span className="challenge-target-time">Time {formatElapsedTime(challenge.seconds)}</span>
                      </div>
                    )}
                  </div>
                  {isReadingTime && (
                    <div className="reading-time-banner">
                      <span className="reading-time-title">Reading Time</span>
                      <span className="reading-time-count">{readingSecondsLeft}</span>
                    </div>
                  )}
                  {wordHintUsed && hintWord && (
                    <div className="hint-word-display">
                      Hint: {hintWord}
                    </div>
                  )}
                  {combinationCount !== null && (
                    <div className="combo-count">
                      {combinationCount} valid board combination{combinationCount !== 1 ? 's' : ''}
                    </div>
                  )}
                </>
              )}

              <GameBoard
                board={board}
                onTileClick={handleBoardTileClick}
                onRemoveTile={currentPlayer === 1 ? handleRemoveTile : undefined}
                preservedTiles={preservedTiles}
                correctTiles={[]}
                incorrectTiles={[]}
                invalidWordTiles={invalidWordTiles}
                selectedLetter={selectedLetter}
                selectedTile={null}
                currentPlayer={currentPlayer}
                onDragStart={handleDragStart}
                onDrop={handleDrop}
                interactive={!isReadingTime}
                removedSquares={removedSquares}
              />

              <LetterSelection
                availableLetters={availableLetters}
                selectedLetter={selectedLetter}
                selectedIndex={selectedPoolIndex}
                capacity={poolCapacity}
                onLetterClick={handleLetterClick}
                onDragStart={handleDragStart}
                locked={isReadingTime}
              />

              <div className="actions">
                <div className="hint-actions">
                  <button className="hint-btn" onClick={handleClearBoard} disabled={isReadingTime}>
                    Clear board
                  </button>
                  {currentPlayer === 2 && (
                    <button className="hint-btn letter-hint-btn" onClick={handleLetterHint} disabled={isReadingTime}>
                      Reveal letter −{hintPenalty}pt
                    </button>
                  )}
                  {currentPlayer === 2 && !wordHintUsed && hintWord && (
                    <button className="hint-btn letter-hint-btn" onClick={() => setWordHintUsed(true)} disabled={isReadingTime}>
                      Word hint −2pt
                    </button>
                  )}
                  {currentPlayer === 2 && timerEnabled && (
                    <button className="hint-btn pause-btn" onClick={() => setIsPaused(true)}>
                      Pause
                    </button>
                  )}
                </div>
                <Button onClick={handleEndTurn} primary disabled={isValidating || isReadingTime}>
                  {isValidating ? 'Checking…' : currentPlayer === 1 ? 'End Turn' : 'Finish'}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {gameState === 'ghost' && (
        <div className="game-play droid-human-play ghost-droid-play">
          {isValidating && (
            <div className="validation-loading">
              <div className="spinner" />
              Checking words…
            </div>
          )}

          <div className={`dvh-panel ghost-panel${isPaused ? ' is-paused' : ''}`}>
            <div className="dvh-topbar">
              <button className="dvh-home-button" onClick={goHome} aria-label="Back to home screen">
                D
              </button>
              <div className={`live-score-badge dvh-score ${liveScoreClass}`}>
                <span className="live-score-grade">{liveScoreLabel}</span>
                <span className="live-score-pts">score earned</span>
              </div>
              <button className="dvh-pause-button" onClick={() => setIsPaused((prev) => !prev)}>
                {isPaused ? 'Resume' : 'Pause'}
                <small>Game</small>
              </button>
            </div>

            <div className="dvh-meta-strip ghost-meta-strip">
              <span>Ghost Droid</span>
              <span>{todayString()}</span>
            </div>

            {ghostShiftQuestionVisible ? (
              <div className={`ghost-shift-row${ghostShiftSwapActive ? ' is-selecting' : ''}`}>
                <div className="ghost-shift-question">
                  {ghostShiftSwapActive
                    ? ghostAction === 'shift-swap-select-first'
                      ? 'Tap a letter to shift or swap'
                      : 'Tap where it should go'
                    : 'Do you want to shift or swap?'}
                </div>
                <div className="ghost-shift-choice-stack">
                  <button
                    className={`ghost-shift-choice${ghostShiftSwapActive ? ' is-active' : ''}`}
                    onClick={handleGhostShiftSwapYes}
                    disabled={ghostShiftSwapActive}
                  >
                    Yes
                  </button>
                  <button className="ghost-shift-choice" onClick={handleGhostShiftSwapNo}>
                    No
                  </button>
                </div>
              </div>
            ) : (
              <div className={`ghost-next-row${ghostCanAdvance ? ' can-advance' : ''}${ghostAllPlaced ? ' all-placed' : ''}`}>
                <button
                  className="ghost-next-button"
                  onClick={handleGhostNextLetter}
                  disabled={!ghostCanAdvance}
                >
                  {ghostAllPlaced || ghostCanSubmit ? 'Ready to submit' : ghostCanAdvance ? 'Next letter' : 'Next letter'}
                </button>
                <div className={`ghost-current-letter${ghostLetterPlaced ? ' placed' : ''}`}>
                  {ghostAllPlaced ? '✓' : ghostCurrentLetter}
                </div>
              </div>
            )}

            {ghostAction && (
              <div className="ghost-action-prompt">
                {ghostAction === 'shift-swap-select-first' && 'First tap: choose a placed letter'}
                {ghostAction === 'shift-swap-select-second' && 'Second tap: choose an empty space or another letter'}
              </div>
            )}

            <div className={`dvh-board-frame ghost-board-frame${isPaused ? ' is-masked' : ''}`}>
              <GameBoard
                board={board}
                onTileClick={handleGhostTileClick}
                preservedTiles={preservedTiles}
                correctTiles={[]}
                incorrectTiles={[]}
                invalidWordTiles={[]}
                selectedLetter={(!ghostAllPlaced && !ghostLetterPlaced && !ghostAction) ? ghostCurrentLetter : null}
                selectedTile={ghostActionTile}
                currentPlayer={2}
                onDragStart={() => {}}
                onDrop={() => {}}
                interactive={!isPaused && (!ghostShiftQuestionVisible || ghostShiftSwapActive)}
                removedSquares={removedSquares}
              />
              {isPaused && <div className="dvh-pause-ribbon">Game Paused</div>}
            </div>

            <Button
              onClick={handleGhostFinish}
              primary
              disabled={isValidating || isPaused || !ghostCanSubmit}
            >
              {isValidating ? 'Checking…' : 'Submit'}
            </Button>
          </div>
        </div>
      )}

      {gameState === 'share' && (
        <div className="share-panel">
          <button className="back-to-menu-btn back-to-menu-top" onClick={resetGame}>
            ← Back to Menu
          </button>

          <div className="share-header">
            <h2>Turn Complete!</h2>
            <p className="share-subtext">
              Send this link to Player 2. They can open it on any device — no login needed.
            </p>
          </div>
          <div className="share-url-row">
            <span className="share-url-text">{shareLink}</span>
          </div>
          <div className="share-buttons">
            <NativeShareButton
              url={shareLink}
              title="Play this Droid"
              text="I made a Droid board for you to solve."
            />
            <CopyButton url={shareLink} />
          </div>
          <div className="share-actions">
            <Button
              primary
              onClick={() => beginSolvingTurn({ author: 'human', timed: timerEnabled })}
            >
              Play on this device instead
            </Button>
          </div>

        </div>
      )}

      {gameState === 'end' && (() => {
        const hintDeduction = Math.round(letterHintsUsed * hintPenalty * 10) / 10;
        const allPlayed = [...sessionPlayedShapes, boardShape];
        const allScores = { ...sessionScores, [boardShape]: scorePercent };
        const allScoreValues = Object.values(allScores);
        const combinedTotal = allScoreValues.length > 0
          ? Math.round(allScoreValues.reduce((a, b) => a + b, 0) / allScoreValues.length)
          : 0;
        const gamesPlayed = allPlayed.length;
        const answerScoreLabel = isTimedComputerScoring ? score.toFixed(1) : `${scorePercent}%`;
        const shapeName = BOARD_SHAPES[boardShape]?.name || 'Droid';
        const kicker = dailyMode
          ? "Today's Droid"
          : boardAuthor === 'human' ? "Player 1's board" : 'Droid';
        // Same straight apostrophe the Droid heading has always used.
        const answerLabel = boardAuthor === 'human' ? "Player 1's answer" : "Droid's answer";
        const showingAnswer = resultView === 'answer';
        // Six blocks, whatever the scale: a timed round is out of 6 already,
        // and a tile-counted one fills the same bar by its percentage.
        const fraction = scoreMax > 0 ? score / scoreMax : 0;
        const segments = [0, 1, 2, 3, 4, 5].map((i) =>
          Math.max(0, Math.min(1, fraction * 6 - i)));

        return (
          <div className="end-screen result-screen">
            <div className="result-panel">
              <header className="result-topbar">
                <Wordmark />
                <button className="home-help" onClick={resetGame} aria-label="Back to menu">
                  <CloseIcon />
                </button>
              </header>

              <section className="result-card" aria-label="Your score">
                <div className="home-daily-heading">
                  <span className="home-daily-label">{kicker}</span>
                  <span className="home-daily-date">
                    {shapeName}{dailyMode && ` · ${shortDate()}`}
                  </span>
                </div>

                <div className="result-score">
                  <span className="result-score-value">{answerScoreLabel}</span>
                  <span className="result-score-max">
                    {isTimedComputerScoring ? `/ ${scoreMax}` : `${score}/${scoreMax} pts`}
                  </span>
                </div>

                <div className="result-meter" aria-hidden="true">
                  {segments.map((fill, i) => (
                    <span key={i} className="result-meter-seg" style={{ '--fill': `${fill * 100}%` }} />
                  ))}
                </div>

                <div className="result-chips">
                  <span className={`result-chip ${player2FullValid ? 'is-solved' : 'is-unsolved'}`}>
                    {player2FullValid && <CheckIcon />}
                    {player2FullValid ? 'Solved' : 'Not solved'}
                  </span>
                  {timerEnabled && (
                    <span className="result-chip">{formatElapsedTime(timerSeconds)}</span>
                  )}
                  {letterHintsUsed > 0 && (
                    <span className="result-chip">
                      {letterHintsUsed} hint{letterHintsUsed !== 1 ? 's' : ''} (−{hintDeduction.toFixed(1)})
                    </span>
                  )}
                  {wordHintUsed && <span className="result-chip">Word hint (−2.0)</span>}
                  {timePenalty > 0 && (
                    <span className="result-chip">Time (−{timePenalty})</span>
                  )}
                </div>

                {/* A timed round is scored on the clock alone, so a solved
                    board can still score 0.0; without this it reads as the
                    game calling a correct board wrong. */}
                {isTimedComputerScoring && player2FullValid && score === 0 && (
                  <p className="result-note">
                    Your board is correct — the clock ran the score down to 0
                    before you finished.
                  </p>
                )}
                {!dailyMode && gamesPlayed > 1 && (
                  <p className="result-note">
                    Average score ({gamesPlayed} droids): {combinedTotal}%
                  </p>
                )}

                {dailyMode && (
                  <dl className="result-stats" aria-label="Your stats on this device">
                    <div className="result-stat is-streak">
                      <dt>Streak</dt>
                      <dd><FlameIcon />{stats.currentStreak}</dd>
                    </div>
                    <div className="result-stat">
                      <dt>Played</dt>
                      <dd>{stats.played}</dd>
                    </div>
                  </dl>
                )}

                {dailyMode && (
                  <table className="result-averages" aria-label="Average score, you and all players">
                    <thead>
                      <tr>
                        <th scope="col">Average score</th>
                        <th scope="col">You</th>
                        <th scope="col">All players</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ['Last 7 days', averages.ownWeek, averages.allWeek],
                        ['Last 30 days', averages.ownMonth, averages.allMonth],
                        ['All time', averages.ownAllTime, averages.allAllTime],
                        ...(averages.shapeName
                          ? [[`${averages.shapeName} days`, averages.ownShape, averages.allShape]]
                          : []),
                      ].map(([label, own, all]) => (
                        <tr key={label}>
                          <th scope="row">{label}</th>
                          <td>{own === null ? '–' : own.toFixed(1)}</td>
                          <td>{averages.loading ? '…' : all === null ? '–' : all.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>

              {challengeResult && (
                <div className={`challenge-result ${challengeResult.won ? 'challenge-won' : 'challenge-lost'}`}>
                  <span className="challenge-result-kicker">Challenge result</span>
                  <strong>{challengeResult.won ? 'You won' : 'You lost'}</strong>
                  <small>
                    You: {answerScoreLabel} in {formatElapsedTime(timerSeconds)}
                    {' · '}
                    Target: {challengeScoreLabel} in {formatElapsedTime(challengeResult.targetSeconds)}
                  </small>
                </div>
              )}

              {/* One board at a time: a solved board is the same grid twice,
                  and comparing is only worth a tap when it isn't. */}
              <div className="result-toggle">
                <button
                  className={`result-toggle-option${showingAnswer ? '' : ' is-active'}`}
                  aria-pressed={!showingAnswer}
                  onClick={() => setResultView('mine')}
                >
                  Your answer
                </button>
                <button
                  className={`result-toggle-option${showingAnswer ? ' is-active' : ''}`}
                  aria-pressed={showingAnswer}
                  onClick={() => setResultView('answer')}
                >
                  {answerLabel}
                </button>
              </div>

              {/* Both grids show the letters the player was given - the two
                  starting letters and the clock's clues - in yellow, so the
                  result says which letters were theirs to find. */}
              <div className="result-board">
                <GameBoard
                  board={showingAnswer ? player1Board : board}
                  onTileClick={() => {}}
                  preservedTiles={preservedTiles}
                  correctTiles={showingAnswer ? [] : correctTiles.filter(
                    (t) => !preservedTiles.some((p) => p.x === t.x && p.y === t.y)
                  )}
                  incorrectTiles={showingAnswer ? [] : incorrectTiles}
                  selectedLetter={null}
                  selectedTile={null}
                  currentPlayer={showingAnswer ? 1 : 2}
                  onDragStart={() => {}}
                  onDrop={() => {}}
                  interactive={false}
                  removedSquares={removedSquares}
                />
                <div className="legend result-legend">
                  {!showingAnswer && (
                    <div className="legend-item">
                      <div className="legend-dot correct" />
                      Correct
                    </div>
                  )}
                  {/* Every placed tile is green on a solved board, so
                      Wrong only earns its room when something went wrong. */}
                  {!showingAnswer && !player2FullValid && (
                    <div className="legend-item">
                      <div className="legend-dot incorrect" />
                      Wrong
                    </div>
                  )}
                  <div className="legend-item">
                    <div className="legend-dot preserved" />
                    Clue
                  </div>
                </div>
              </div>

              <div className="result-actions">
                {dailyMode && (
                  <ShareResultButton
                    getText={() => buildDailyShareText({
                      dateLabel: shortDate(),
                      shapeName,
                      removed: removedSquares,
                      preservedTiles,
                      correctTiles,
                      solved: player2FullValid,
                      scoreLabel: isTimedComputerScoring ? `${score.toFixed(1)}/${scoreMax}` : `${scorePercent}%`,
                      time: timerEnabled ? formatElapsedTime(timerSeconds) : null,
                      hints: letterHintsUsed + (wordHintUsed ? 1 : 0),
                      streak: stats.currentStreak,
                    })}
                  />
                )}
                {dailyMode && (
                  <button className="home-leaderboard-btn" onClick={() => setShowLeaderboard(true)}>
                    <TrophyIcon />
                    <span>Daily Leaderboard</span>
                  </button>
                )}
                <button
                  className={dailyMode ? 'home-leaderboard-btn' : 'home-play-button result-primary'}
                  onClick={resetGame}
                >
                  Back to menu
                </button>
                {dailyMode && <AppStoreLink />}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

export default DroidGame;
