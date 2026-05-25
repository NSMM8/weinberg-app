/* ============================================================
   Weinberg.app — main logic
   - Loads cards.json
   - Builds a daily session queue
   - Handles flashcard / mcq / cloze answering
   - Implements SM-2 spaced repetition
   - Tracks streak, points, and session stats in localStorage
   ============================================================ */

'use strict';

/* ---------- Storage keys (kept in one place so renames are easy) ---------- */
const STORAGE = {
  cards:        'weinberg.cardStates',     // { [cardId]: { ease, interval, repetitions, due } }
  streak:       'weinberg.streak',         // integer
  lastActive:   'weinberg.lastActive',     // ISO date (YYYY-MM-DD)
  todayCount:   'weinberg.todayCount',     // cards completed today
  todayDate:    'weinberg.todayDate',      // YYYY-MM-DD this counter belongs to
  dailyPoints:  'weinberg.dailyPoints',
  lifetimePts:  'weinberg.lifetimePoints',
  sessionsDone: 'weinberg.sessionsCompleted',
  dailyLimit:   'weinberg.dailyLimit',
  theme:        'weinberg.theme',
};

/* ---------- Defaults ---------- */
const DEFAULT_DAILY_LIMIT = 20;
const DEFAULT_EASE = 2.5;
const STREAK_MIN_CARDS = 5;       // cards/day required to keep streak alive

/* ---------- DOM refs (grabbed once on load) ---------- */
const el = {
  // top bar
  streakCount:  document.getElementById('streak-count'),
  progress:     document.getElementById('progress'),
  settingsBtn:  document.getElementById('settings-btn'),
  // screens
  loadingScreen: document.getElementById('loading-screen'),
  cardScreen:    document.getElementById('card-screen'),
  doneScreen:    document.getElementById('done-screen'),
  emptyScreen:   document.getElementById('empty-screen'),
  emptySettings: document.getElementById('empty-settings'),
  // card
  card:          document.getElementById('card'),
  cardTags:      document.getElementById('card-tags'),
  cardFront:     document.getElementById('card-front'),
  cardAnswer:    document.getElementById('card-answer'),
  actions:       document.getElementById('actions'),
  feedback:      document.getElementById('feedback'),
  feedbackResult: document.getElementById('feedback-result'),
  feedbackBack:   document.getElementById('feedback-back'),
  feedbackExpl:   document.getElementById('feedback-explanation'),
  // done screen
  doneReviewed:  document.getElementById('done-reviewed'),
  doneAccuracy:  document.getElementById('done-accuracy'),
  donePoints:    document.getElementById('done-points'),
  doneStreak:    document.getElementById('done-streak'),
  doneStreakMsg: document.getElementById('done-streak-msg'),
  doneRestart:   document.getElementById('done-restart'),
  // settings modal
  settingsModal:    document.getElementById('settings-modal'),
  settingsClose:    document.getElementById('settings-close'),
  dailyLimitInput:  document.getElementById('daily-limit'),
  themeToggle:      document.getElementById('theme-toggle'),
  deckSize:         document.getElementById('deck-size'),
  lifetimePts:      document.getElementById('lifetime-points'),
  sessionsCompleted:document.getElementById('sessions-completed'),
  resetBtn:         document.getElementById('reset-btn'),
};

/* ---------- App state (in-memory, rebuilt each session) ---------- */
const state = {
  allCards: [],            // all cards from cards.json
  queue: [],               // remaining cards in this session
  currentCard: null,
  answered: false,         // has the user answered the current card?
  // session stats
  sessionStats: {
    reviewed: 0,
    correct: 0,
    wrong: 0,
    points: 0,
  },
};

/* ============================================================
   Utility helpers
   ============================================================ */

// ISO date string (YYYY-MM-DD) for "today" in local time.
function todayISO() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

// Add N days to an ISO date string, returning a new ISO date string.
function addDays(isoDate, days) {
  const d = new Date(isoDate);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// Days between two ISO dates (a - b, positive means a is later).
function daysBetween(aIso, bIso) {
  const a = new Date(aIso);
  const b = new Date(bIso);
  return Math.round((a - b) / (1000 * 60 * 60 * 24));
}

// localStorage helpers with JSON encoding + sane defaults.
function lsGet(key, fallback) {
  const v = localStorage.getItem(key);
  if (v === null) return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
}
function lsSet(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

/* ============================================================
   Card state (SM-2 per-card progress)
   ============================================================ */

function getAllCardStates() {
  return lsGet(STORAGE.cards, {});
}
function saveAllCardStates(states) {
  lsSet(STORAGE.cards, states);
}
function getCardState(cardId) {
  const states = getAllCardStates();
  return states[cardId] || null;
}
function setCardState(cardId, cardState) {
  const states = getAllCardStates();
  states[cardId] = cardState;
  saveAllCardStates(states);
}

/* ============================================================
   SM-2 algorithm
   - Wrong / Again: reps=0, interval=1, ease unchanged
   - Hard: interval = max(1, round(interval * 1.2)), ease -= 0.15
   - Good: standard SM-2 progression
   - Easy: interval = round(interval * ease * 1.3), ease += 0.15
   ============================================================ */
function applySM2(prevState, grade) {
  // grade ∈ 'again' | 'hard' | 'good' | 'easy'
  const s = prevState
    ? { ...prevState }
    : { ease: DEFAULT_EASE, interval: 0, repetitions: 0, due: todayISO() };

  if (grade === 'again') {
    s.repetitions = 0;
    s.interval = 1;
    // ease unchanged
  } else if (grade === 'hard') {
    s.interval = Math.max(1, Math.round(s.interval * 1.2));
    s.ease = Math.max(1.3, s.ease - 0.15);
    s.repetitions += 1;
  } else if (grade === 'good') {
    if (s.repetitions === 0) s.interval = 1;
    else if (s.repetitions === 1) s.interval = 6;
    else s.interval = Math.round(s.interval * s.ease);
    s.repetitions += 1;
  } else if (grade === 'easy') {
    if (s.repetitions === 0) s.interval = Math.max(1, Math.round(s.ease * 1.3));
    else s.interval = Math.round(s.interval * s.ease * 1.3);
    s.ease += 0.15;
    s.repetitions += 1;
  }

  s.due = addDays(todayISO(), s.interval);
  return s;
}

/* ============================================================
   Streak handling
   - Streak += 1 on the first session of a NEW day, if previous day had >= 5 cards.
   - Streak resets to 0 if more than one day has passed since lastActive.
   ============================================================ */
function updateStreakOnSessionStart() {
  const today = todayISO();
  const last = lsGet(STORAGE.lastActive, null);
  let streak = lsGet(STORAGE.streak, 0);

  if (last === today) {
    // Already counted today — nothing to do.
    return streak;
  }

  if (last === null) {
    // First-ever session: streak starts when they finish 5+ cards (handled on card-complete).
    return streak;
  }

  const gap = daysBetween(today, last);
  if (gap === 1) {
    // Yesterday — keep streak alive only if yesterday hit the minimum.
    // We snapshot yesterday's count when the day rolled over (see ensureDayBucket()).
    // For simplicity, we increment here optimistically and let card-complete logic
    // decide whether today's session "earns" the streak by hitting STREAK_MIN_CARDS.
    // (See incrementTodayCount.)
  } else if (gap > 1) {
    // Missed at least one full day — reset.
    streak = 0;
    lsSet(STORAGE.streak, streak);
  }
  return streak;
}

// Called each time a card is reviewed. Bumps the day counter, and
// when it crosses STREAK_MIN_CARDS for the first time today, advances the streak.
function incrementTodayCount() {
  const today = todayISO();
  const bucketDate = lsGet(STORAGE.todayDate, null);

  let count = lsGet(STORAGE.todayCount, 0);
  if (bucketDate !== today) {
    // New day — start a fresh counter.
    count = 0;
    lsSet(STORAGE.todayDate, today);
  }
  count += 1;
  lsSet(STORAGE.todayCount, count);

  if (count === STREAK_MIN_CARDS) {
    // Crossed threshold for the first time today — advance streak.
    const last = lsGet(STORAGE.lastActive, null);
    let streak = lsGet(STORAGE.streak, 0);
    if (last !== today) {
      streak = (last === null) ? 1 : streak + 1;
      lsSet(STORAGE.streak, streak);
      lsSet(STORAGE.lastActive, today);
    }
    renderTopBar();
  }
}

/* ============================================================
   Points
   ============================================================ */
function addPoints(n) {
  state.sessionStats.points += n;

  const today = todayISO();
  // Reset daily points if it's a new day.
  const dailyDate = lsGet(STORAGE.todayDate, null); // todayDate is the day bucket
  let daily = lsGet(STORAGE.dailyPoints, 0);
  if (dailyDate !== today) daily = 0;
  daily += n;
  lsSet(STORAGE.dailyPoints, daily);

  let lifetime = lsGet(STORAGE.lifetimePts, 0);
  lifetime += n;
  lsSet(STORAGE.lifetimePts, lifetime);
}

/* ============================================================
   Session queue building
   - Up to dailyLimit cards: due reviews first, then new cards
   ============================================================ */
function buildSessionQueue() {
  const today = todayISO();
  const limit = lsGet(STORAGE.dailyLimit, DEFAULT_DAILY_LIMIT);
  const states = getAllCardStates();

  const due = [];
  const fresh = [];
  for (const c of state.allCards) {
    const st = states[c.id];
    if (!st) {
      fresh.push(c);
    } else if (st.due <= today) {
      due.push(c);
    }
  }

  // Shuffle each pool so order isn't always deterministic.
  shuffleInPlace(due);
  shuffleInPlace(fresh);

  const queue = due.slice(0, limit);
  if (queue.length < limit) {
    const need = limit - queue.length;
    queue.push(...fresh.slice(0, need));
  }
  return queue;
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

/* ============================================================
   Re-insertion for wrong answers within the session
   Drops the card back into the queue 5-15 positions ahead.
   ============================================================ */
function reinsertCard(card) {
  const min = 5;
  const max = 15;
  const offset = min + Math.floor(Math.random() * (max - min + 1));
  const pos = Math.min(state.queue.length, offset);
  state.queue.splice(pos, 0, card);
}

/* ============================================================
   Rendering — top bar, card, feedback, screens
   ============================================================ */
function renderTopBar() {
  el.streakCount.textContent = lsGet(STORAGE.streak, 0);
  const total = state.sessionStats.reviewed + state.queue.length;
  const done = state.sessionStats.reviewed;
  el.progress.textContent = `${done}/${total}`;
}

function showScreen(name) {
  ['loading', 'card', 'done', 'empty'].forEach(s => {
    const node = document.getElementById(`${s}-screen`);
    if (node) node.classList.toggle('hidden', s !== name);
  });
}

function renderCard(card) {
  state.currentCard = card;
  state.answered = false;

  // Reset card UI
  el.cardTags.innerHTML = '';
  (card.tags || []).forEach(t => {
    const pill = document.createElement('span');
    pill.className = 'tag';
    pill.textContent = t;
    el.cardTags.appendChild(pill);
  });

  el.cardFront.textContent = card.front;
  el.cardAnswer.innerHTML = '';
  el.actions.innerHTML = '';
  el.feedback.classList.add('hidden');
  el.feedbackResult.className = 'feedback-result';
  el.feedbackResult.textContent = '';
  el.feedbackBack.textContent = '';
  el.feedbackExpl.textContent = '';

  if (card.type === 'flashcard') renderFlashcard(card);
  else if (card.type === 'mcq') renderChoiceCard(card);
  else if (card.type === 'cloze') renderChoiceCard(card);
  else renderUnknown(card);

  renderTopBar();
}

function renderFlashcard(card) {
  // "Show answer" button — then SM-2 grade buttons
  const showBtn = document.createElement('button');
  showBtn.className = 'btn primary';
  showBtn.textContent = 'Show answer';
  showBtn.onclick = () => {
    el.feedbackBack.textContent = card.back || '';
    el.feedbackExpl.textContent = card.explanation || '';
    el.feedback.classList.remove('hidden');
    showGradeButtons(card);
  };
  el.actions.appendChild(showBtn);
}

function showGradeButtons(card) {
  el.actions.innerHTML = '';
  const grades = [
    { key: 'again', label: 'Again', cls: 'grade-again', points: 0 },
    { key: 'hard',  label: 'Hard',  cls: 'grade-hard',  points: 5 },
    { key: 'good',  label: 'Good',  cls: 'grade-good',  points: 10 },
    { key: 'easy',  label: 'Easy',  cls: 'grade-easy',  points: 15 },
  ];
  for (const g of grades) {
    const b = document.createElement('button');
    b.className = `btn ${g.cls}`;
    b.textContent = g.label;
    b.onclick = () => onFlashcardGrade(card, g.key, g.points);
    el.actions.appendChild(b);
  }
}

function renderChoiceCard(card) {
  // mcq / cloze: same UI — tap an option, get feedback, then Continue
  (card.options || []).forEach((opt, idx) => {
    const b = document.createElement('button');
    b.className = 'option';
    b.textContent = opt;
    b.onclick = () => onChoicePick(card, idx, b);
    el.cardAnswer.appendChild(b);
  });
}

function renderUnknown(card) {
  el.cardAnswer.textContent = `(Unknown card type: ${card.type})`;
  const skip = document.createElement('button');
  skip.className = 'btn';
  skip.textContent = 'Skip';
  skip.onclick = () => nextCard();
  el.actions.appendChild(skip);
}

/* ============================================================
   Answer handlers
   ============================================================ */
function onFlashcardGrade(card, gradeKey, points) {
  if (state.answered) return;
  state.answered = true;

  // Update SR state
  const prev = getCardState(card.id);
  const newState = applySM2(prev, gradeKey);
  setCardState(card.id, newState);

  // Stats
  state.sessionStats.reviewed += 1;
  if (gradeKey === 'again') {
    state.sessionStats.wrong += 1;
    reinsertCard(card);
  } else {
    state.sessionStats.correct += 1;
  }
  addPoints(points);
  incrementTodayCount();

  // Reveal explanation if not already shown (Show answer was already pressed,
  // so feedback section is visible — just queue next).
  setTimeout(nextCard, 250);
}

function onChoicePick(card, pickedIdx, btn) {
  if (state.answered) return;
  state.answered = true;

  const correctIdx = card.correct;
  const isCorrect = pickedIdx === correctIdx;

  // Visual feedback on the buttons
  const allOpts = el.cardAnswer.querySelectorAll('.option');
  allOpts.forEach((o, i) => {
    o.disabled = true;
    if (i === correctIdx) o.classList.add('correct');
    else if (i === pickedIdx) o.classList.add('wrong');
  });

  // Explanation panel
  el.feedbackResult.classList.add(isCorrect ? 'correct' : 'wrong');
  el.feedbackResult.textContent = isCorrect ? '✓ Correct' : '✗ Not quite';
  el.feedbackBack.textContent = card.back || (card.options ? card.options[correctIdx] : '');
  el.feedbackExpl.textContent = card.explanation || '';
  el.feedback.classList.remove('hidden');

  // Apply SR + stats
  const prev = getCardState(card.id);
  const newState = applySM2(prev, isCorrect ? 'good' : 'again');
  setCardState(card.id, newState);

  state.sessionStats.reviewed += 1;
  if (isCorrect) {
    state.sessionStats.correct += 1;
    addPoints(10);
  } else {
    state.sessionStats.wrong += 1;
    reinsertCard(card);
  }
  incrementTodayCount();

  // Continue button
  el.actions.innerHTML = '';
  const next = document.createElement('button');
  next.className = 'btn primary';
  next.textContent = 'Continue →';
  next.onclick = nextCard;
  el.actions.appendChild(next);
}

/* ============================================================
   Session flow
   ============================================================ */
function nextCard() {
  if (state.queue.length === 0) {
    finishSession();
    return;
  }
  const card = state.queue.shift();
  renderCard(card);
}

function finishSession() {
  // Bump sessions counter (if we actually reviewed anything)
  if (state.sessionStats.reviewed > 0) {
    const n = lsGet(STORAGE.sessionsDone, 0);
    lsSet(STORAGE.sessionsDone, n + 1);
  }

  // Render stats
  const { reviewed, correct, wrong, points } = state.sessionStats;
  const total = correct + wrong;
  const pct = total === 0 ? 0 : Math.round((correct / total) * 100);
  el.doneReviewed.textContent = reviewed;
  el.doneAccuracy.textContent = `${pct}%`;
  el.donePoints.textContent = lsGet(STORAGE.dailyPoints, 0);
  el.doneStreak.textContent = `${lsGet(STORAGE.streak, 0)}🔥`;

  const todayCount = lsGet(STORAGE.todayCount, 0);
  if (todayCount >= STREAK_MIN_CARDS) {
    el.doneStreakMsg.textContent = `Streak secured for today ✓ (${todayCount} cards)`;
  } else {
    const need = STREAK_MIN_CARDS - todayCount;
    el.doneStreakMsg.textContent = `${need} more card${need === 1 ? '' : 's'} today to keep your streak going.`;
  }

  showScreen('done');
}

/* ============================================================
   Settings
   ============================================================ */
function openSettings() {
  el.dailyLimitInput.value = lsGet(STORAGE.dailyLimit, DEFAULT_DAILY_LIMIT);
  el.themeToggle.value = lsGet(STORAGE.theme, 'dark');
  el.deckSize.textContent = `${state.allCards.length} cards`;
  el.lifetimePts.textContent = lsGet(STORAGE.lifetimePts, 0);
  el.sessionsCompleted.textContent = lsGet(STORAGE.sessionsDone, 0);
  el.settingsModal.classList.remove('hidden');
}
function closeSettings() {
  // Persist edited values
  const limit = parseInt(el.dailyLimitInput.value, 10);
  if (!isNaN(limit) && limit >= 5) lsSet(STORAGE.dailyLimit, limit);
  const theme = el.themeToggle.value;
  lsSet(STORAGE.theme, theme);
  applyTheme(theme);
  el.settingsModal.classList.add('hidden');
}
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
}

function resetAllProgress() {
  if (!confirm('Reset ALL progress, points, streak, and per-card state? This cannot be undone.')) return;
  // Wipe every weinberg.* key.
  Object.values(STORAGE).forEach(k => localStorage.removeItem(k));
  // Re-apply theme default
  applyTheme('dark');
  alert('Progress reset. Starting a fresh session.');
  closeSettingsSilently();
  startSession();
}
function closeSettingsSilently() {
  el.settingsModal.classList.add('hidden');
}

/* ============================================================
   Bootstrapping
   ============================================================ */
async function loadCards() {
  // Fetch the cards file. When served from disk via file://, fetch can fail
  // in some browsers — README explains how to run a tiny local server.
  const res = await fetch('cards.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`cards.json HTTP ${res.status}`);
  return res.json();
}

function startSession() {
  // Reset in-memory session stats
  state.sessionStats = { reviewed: 0, correct: 0, wrong: 0, points: 0 };

  // Roll daily counters/points to today if the day has changed.
  const today = todayISO();
  if (lsGet(STORAGE.todayDate, null) !== today) {
    lsSet(STORAGE.todayDate, today);
    lsSet(STORAGE.todayCount, 0);
    lsSet(STORAGE.dailyPoints, 0);
  }

  updateStreakOnSessionStart();
  state.queue = buildSessionQueue();

  if (state.queue.length === 0) {
    renderTopBar();
    showScreen('empty');
    return;
  }
  showScreen('card');
  nextCard();
}

async function init() {
  // Theme
  applyTheme(lsGet(STORAGE.theme, 'dark'));

  // Wire up event listeners (once)
  el.settingsBtn.onclick = openSettings;
  el.settingsClose.onclick = closeSettings;
  el.resetBtn.onclick = resetAllProgress;
  el.doneRestart.onclick = startSession;
  el.emptySettings.onclick = openSettings;

  // Clicking the modal backdrop also closes settings.
  el.settingsModal.addEventListener('click', (e) => {
    if (e.target === el.settingsModal) closeSettings();
  });

  // Load cards then start
  try {
    state.allCards = await loadCards();
  } catch (err) {
    console.error(err);
    el.loadingScreen.innerHTML =
      `<p class="muted">Couldn't load <code>cards.json</code>. ` +
      `If you opened this file directly, try running a local server — see README.</p>`;
    return;
  }
  startSession();

  // Register service worker for offline / PWA install
  if ('serviceWorker' in navigator) {
    // Defer slightly so first paint isn't blocked.
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js').catch(err =>
        console.warn('Service worker registration failed:', err)
      );
    });
  }
}

// Go.
init();
