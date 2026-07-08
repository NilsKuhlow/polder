/* ============================================================
   Polder — app logic
   Niederländisch in 40 Tagen: Tagesplan + Leitner (5 Boxen)
   mit zwei Richtungen pro Karte, Schreiben, TTS, Lektionen.
   Vanilla JS, localStorage. Kein Build, keine Dependencies.
   ============================================================ */
'use strict';

const STORAGE_KEY = 'polder-state-v1';
const ONBOARD_KEY = 'polder-onboarded';
const TTS_WARN_KEY = 'polder-tts-warned';
const SCHEMA_VERSION = 1;
const COURSE_DAYS = 40;
const BOX_INTERVAL = [0, 1, 2, 5, 10];  // Tage bis fällig, je Box (1..5)
const MAINT_FACTOR = 2;                 // Erhaltungsphase: Intervalle x 2
const REVIEW_CAP = 150;                 // Session-Deckel für Wiederholungen
const NEW_CAP_DEFAULT = 40;             // neue Karten je Session (inkl. Rückstand)
const WRITE_COUNT = 10;
const WRITE_WRONG_MAX = 50;
const DEFAULT_TRIP = '2026-10-24';

const CARDS = (window.CARDS_CORE || []).concat(window.CARDS_ARCH || []);
const LESSONS = (window.LESSONS || []);
const IMMERSION = (window.IMMERSION || []);
const CARD_BY_ID = {};
const LESSON_BY_DAY = {};

/* ---------- tiny DOM helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* ---------- date helpers (local day numbers) ---------- */
function dayNum(d = new Date()) {
  return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);
}
function todayStr(d = new Date()) {
  const off = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return off.toISOString().slice(0, 10);
}
function strFromDayNum(n) { return todayStr(new Date(n * 86400000)); }
function numFromStr(s) { return dayNum(new Date(s + 'T12:00:00')); }
function formatDate(s) {
  const [y, m, d] = s.split('-');
  return `${d}.${m}.${y}`;
}

/* ---------- simulated day (?simday=N, nur zum Testen) ---------- */
let SIM_DAY = null;

function startNum() { return numFromStr(state.startDate); }
/* Alle Zeitrechnungen laufen über todayN(); mit ?simday verschiebt sich
   das "Heute" konsistent (Fälligkeit, Countdown, Programm). */
function todayN() {
  if (SIM_DAY != null && state.startDate) return startNum() + SIM_DAY - 1;
  return dayNum();
}
function todayS() { return strFromDayNum(todayN()); }
function courseDay() { return todayN() - startNum() + 1; }
function clampedCourseDay() { return Math.max(1, Math.min(COURSE_DAYS, courseDay())); }
function inMaintenance() { return courseDay() > COURSE_DAYS; }
function maintWeek() {
  return Math.max(1, Math.min(IMMERSION.length || 10, Math.floor((courseDay() - COURSE_DAYS - 1) / 7) + 1));
}
function tripDaysLeft() { return numFromStr(state.profile.tripDate || DEFAULT_TRIP) - todayN(); }
function dateOfCourseDay(d) { return strFromDayNum(startNum() + d - 1); }

/* ---------- state ---------- */
let state = null;
let quotaWarned = false;

function defaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    startDate: null,
    cards: {},          // Schlüssel: kartenId + ':r' | ':p'
    lessons: {},        // "12": true (Tag), "w3": true (Immersionswoche)
    typing: { total: 0, correct: 0, days: {}, wrongIds: [] },
    profile: { tripDate: DEFAULT_TRIP, newPerDayCap: null },
    aheadDay: 0,        // vorgezogene Tage (Blättern nach vorn)
    stats: { streak: 0, lastDay: null, totalReviews: 0, knownReviews: 0, sessionDays: {} },
  };
}

function migrate(s) {
  if (!s || typeof s !== 'object') return defaultState();
  if (!s.schemaVersion) s.schemaVersion = SCHEMA_VERSION;
  s.cards = s.cards || {};
  s.lessons = s.lessons || {};
  s.typing = s.typing || { total: 0, correct: 0, days: {}, wrongIds: [] };
  s.typing.days = s.typing.days || {};
  s.typing.wrongIds = s.typing.wrongIds || [];
  s.profile = s.profile || {};
  if (!s.profile.tripDate) s.profile.tripDate = DEFAULT_TRIP;
  if (s.profile.newPerDayCap === undefined) s.profile.newPerDayCap = null;
  s.aheadDay = s.aheadDay || 0;
  s.stats = s.stats || { streak: 0, lastDay: null, totalReviews: 0, knownReviews: 0, sessionDays: {} };
  s.stats.sessionDays = s.stats.sessionDays || {};
  return s;
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    return migrate(JSON.parse(raw));
  } catch (e) {
    console.debug('loadState failed', e);
    return defaultState();
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.debug('saveState failed', e);
    if (e && e.name === 'QuotaExceededError' && !quotaWarned) {
      quotaWarned = true;
      toast('Speicher voll. Bitte Fortschritt exportieren.');
    }
  }
}

/* ---------- card bookkeeping ---------- */
function indexData() {
  const seen = new Set();
  for (const c of CARDS) {
    if (!c || !c.id || seen.has(c.id)) continue;
    seen.add(c.id);
    CARD_BY_ID[c.id] = c;
  }
  for (const l of LESSONS) LESSON_BY_DAY[l.day] = l;
}

function cleanOrphans() {
  if (!CARDS.length) return; // Datendateien fehlen: nichts löschen
  for (const key of Object.keys(state.cards)) {
    const id = key.split(':')[0];
    if (!CARD_BY_ID[id]) delete state.cards[key];
  }
}

function stKey(id, dir) { return id + ':' + dir; }
function getSt(id, dir) { return state.cards[stKey(id, dir)] || null; }
function ensureSt(id, dir) {
  const k = stKey(id, dir);
  if (!state.cards[k]) {
    state.cards[k] = { box: 1, due: todayN(), seen: 0, known: 0, bookmarked: false, last: null };
  }
  return state.cards[k];
}
function intervalFor(box) {
  const base = BOX_INTERVAL[Math.max(0, Math.min(4, box - 1))];
  return inMaintenance() ? base * MAINT_FACTOR : base;
}

/* ---------- queries ---------- */
function maxIntroDay() {
  return Math.min(COURSE_DAYS, Math.max(clampedCourseDay(), state.aheadDay || 0));
}
function newQueue() {
  const lim = maxIntroDay();
  return CARDS
    .filter(c => c.day <= lim && !getSt(c.id, 'r'))
    .sort((a, b) => (a.day - b.day) || a.id.localeCompare(b.id));
}
function dueItems() {
  const t = todayN();
  const items = [];
  for (const key of Object.keys(state.cards)) {
    const st = state.cards[key];
    if (!st || st.due > t) continue;
    const i = key.lastIndexOf(':');
    const id = key.slice(0, i), dir = key.slice(i + 1);
    const card = CARD_BY_ID[id];
    if (!card) continue;
    items.push({ id, dir, card, st });
  }
  const prio = (x) => (x.dir === 'r' && x.st.box <= 2) ? 0 : (x.dir === 'p' && x.st.box <= 2) ? 1 : 2;
  items.sort((a, b) => (prio(a) - prio(b)) || (a.st.due - b.st.due) || a.id.localeCompare(b.id));
  return items;
}
function cardsOfDay(day, module) {
  return CARDS.filter(c => c.day === day && (!module || c.module === module));
}
function introducedOfDay(day) {
  return cardsOfDay(day).filter(c => getSt(c.id, 'r')).length;
}
function dayComplete(day) {
  const cs = cardsOfDay(day);
  return !!state.lessons[day] && cs.length > 0 && cs.every(c => getSt(c.id, 'r'));
}
function dayPartial(day) {
  return !!state.lessons[day] || introducedOfDay(day) > 0;
}
function knownCount() {
  return CARDS.filter(c => (getSt(c.id, 'r') || {}).box >= 4).length;
}
function moduleProgress(module) {
  const cs = CARDS.filter(c => c.module === module);
  if (!cs.length) return 0;
  let sum = 0;
  for (const c of cs) {
    const st = getSt(c.id, 'r');
    if (st) sum += (st.box - 1) / 4;
  }
  return Math.round((sum / cs.length) * 100);
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------- rendering helpers ---------- */
function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(s) { return escapeHtml(s).replace(/"/g, '&quot;'); }
function inlineMd(s) {
  return escapeHtml(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}
function renderAnswer(container, text) {
  container.innerHTML = '';
  const lines = (text || '').split('\n');
  let ul = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { ul = null; continue; }
    if (line.startsWith('- ')) {
      if (!ul) { ul = document.createElement('ul'); container.appendChild(ul); }
      const li = document.createElement('li');
      li.innerHTML = inlineMd(line.slice(2));
      ul.appendChild(li);
    } else {
      ul = null;
      const p = document.createElement('p');
      p.innerHTML = inlineMd(line);
      container.appendChild(p);
    }
  }
}
function chipHtml(card) {
  if (card.type !== 'noun' || !card.article) return '';
  return `<span class="article-chip ${card.article === 'het' ? 'is-het' : ''}">${card.article}</span>`;
}
function sayHtml(text) {
  return `<span class="say" data-say="${escapeAttr(text)}">${escapeHtml(text)}</span>`;
}
function frontHtml(card, dir) {
  if (dir === 'p') return `<span class="q-de">${escapeHtml(card.de)}</span>`;
  return `${chipHtml(card)}${sayHtml(card.nl)}`;
}
function answerHtml(card, dir) {
  let html = dir === 'r'
    ? `<p class="answer-nl">${escapeHtml(card.de)}</p>`
    : `<p class="answer-nl">${chipHtml(card)}${sayHtml(card.nl)}</p>`;
  const meta = [];
  if (card.plural) meta.push(`Plural: ${card.plural}`);
  if (card.forms) meta.push(`${card.forms.pret} · ${card.forms.perf}`);
  if (meta.length) html += `<p class="answer-forms">${escapeHtml(meta.join('   ·   '))}</p>`;
  if (card.exNl) {
    html += `<div class="answer-example"><p class="ex-nl">${sayHtml(card.exNl)}</p>` +
      (card.exDe ? `<p class="ex-de">${escapeHtml(card.exDe)}</p>` : '') + `</div>`;
  }
  if (card.note) html += `<p class="answer-note">${escapeHtml(card.note)}</p>`;
  return html;
}
function typeLabel(t) {
  return { noun: 'Substantiv', verb: 'Verb', adj: 'Adjektiv', adv: 'Adverb', phrase: 'Phrase', num: 'Zahl', func: 'Funktionswort' }[t] || '';
}

/* ---------- navigation ---------- */
function setActiveNav(name) {
  $$('.nav-link').forEach(a => {
    const on = a.dataset.nav === name;
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}
function showScreen(name) {
  $$('.screen').forEach(s => s.classList.toggle('is-active', s.dataset.screen === name));
  setActiveNav(name);
  window.scrollTo(0, 0);
  if (name === 'home') renderHome();
  if (name === 'stats') renderStats();
  if (name === 'browse') renderBrowse();
  if (name === 'test') renderExamSetup();
  if (name === 'more') renderMore();
}

/* ---------- home ---------- */
let viewDay = 1;

function renderHome() {
  const maint = inMaintenance();
  const cd = clampedCourseDay();
  if (viewDay < 1 || viewDay > COURSE_DAYS) viewDay = cd;

  const flag = $('#sim-flag');
  if (SIM_DAY != null) { flag.hidden = false; flag.textContent = `Simulation · Tag ${SIM_DAY}`; }
  else flag.hidden = true;

  // Kopf
  if (maint) {
    const left = tripDaysLeft();
    $('#day-label').textContent = 'Erhaltung';
    $('#day-num').innerHTML = left >= 0
      ? `${left} <span class="of">Tage</span>`
      : `Woche ${maintWeek()}`;
    $('#day-date').textContent = left >= 0
      ? `bis zur Exkursion am ${formatDate(state.profile.tripDate || DEFAULT_TRIP)}`
      : 'Exkursion läuft. Veel plezier!';
    $('#day-nav').hidden = true;
  } else {
    $('#day-label').textContent = viewDay === cd ? 'Tag' : 'Tag (Ansicht)';
    $('#day-num').innerHTML = `${viewDay} <span class="of">/ ${COURSE_DAYS}</span>`;
    $('#day-date').textContent = state.startDate ? formatDate(dateOfCourseDay(viewDay)) : '';
    $('#day-nav').hidden = false;
    $('#day-prev').disabled = viewDay <= 1;
    $('#day-next').disabled = viewDay >= COURSE_DAYS;
  }

  // Countdown + Wochenziel (Erhaltung)
  const cdn = $('#trip-countdown');
  const wg = $('#week-goal');
  if (maint) {
    const left = tripDaysLeft();
    cdn.hidden = left < 0;
    if (left >= 0) {
      cdn.classList.toggle('is-urgent', left <= 7);
      cdn.innerHTML = left === 0
        ? `<span class="label">Exkursion</span><span class="cd-num">heute</span>`
        : `<span class="label">Woche ${maintWeek()}</span><span>Wochenziel: 3 Sessions</span>`;
    }
    const n = weekSessions();
    wg.hidden = false;
    wg.innerHTML = `<span class="wg-cells">${[0, 1, 2].map(i => `<span class="wg-cell ${i < n ? 'is-done' : ''}"></span>`).join('')}</span>
      <p class="small">${n} von 3 Sessions diese Woche</p>`;
  } else {
    cdn.hidden = true;
    wg.hidden = true;
  }

  // 40-Tage-Band
  const band = $('#band');
  band.innerHTML = '';
  for (let d = 1; d <= COURSE_DAYS; d++) {
    const cell = document.createElement('div');
    cell.className = 'band-cell'
      + (dayComplete(d) ? ' is-done' : dayPartial(d) ? ' is-part' : '')
      + (!maint && d === cd ? ' is-today' : '')
      + (!maint && d === viewDay ? ' is-view' : '');
    cell.title = `Tag ${d} · ${formatDate(dateOfCourseDay(d))}`;
    band.appendChild(cell);
  }

  // Programm
  $('#program-label').textContent = maint ? 'Wochenprogramm' : 'Tagesprogramm';
  const prog = $('#program');
  prog.innerHTML = '';
  const due = dueItems();
  const nq = newQueue();

  const rows = [];
  if (maint) {
    const week = maintWeek();
    const tip = IMMERSION[week - 1];
    rows.push({ prog: 'review', n: '01', title: 'Wiederholen', sub: due.length ? `${Math.min(due.length, REVIEW_CAP)} Karten fällig${due.length > REVIEW_CAP ? ` (von ${due.length})` : ''}` : 'Nichts fällig', state: due.length ? `${due.length} fällig` : 'frei', isDue: !!due.length });
    rows.push({ prog: 'write', n: '02', title: 'Schreiben', sub: `${WRITE_COUNT} Aufgaben, Deutsch nach Niederländisch`, state: writeDoneToday() ? 'erledigt' : 'offen', isDone: writeDoneToday() });
    if (tip) rows.push({ prog: 'immersion', n: '03', title: tip.title, sub: `Immersions-Tipp · Woche ${week}`, state: state.lessons['w' + week] ? 'erledigt' : 'neu', isDone: !!state.lessons['w' + week] });
  } else {
    const lesson = LESSON_BY_DAY[viewDay];
    const dayCards = cardsOfDay(viewDay);
    const introduced = introducedOfDay(viewDay);
    const future = viewDay > maxIntroDay();
    const cats = Array.from(new Set(dayCards.map(c => c.cat))).slice(0, 3).join(' · ');

    if (lesson) rows.push({
      prog: 'lesson', n: '01', title: lesson.title,
      sub: `Grammatik · ${lesson.minutes || 3} min`,
      state: state.lessons[viewDay] ? 'gelesen' : 'offen', isDone: !!state.lessons[viewDay],
    });
    rows.push({
      prog: 'new', n: '02', title: 'Neue Karten',
      sub: dayCards.length ? `${dayCards.length} Karten · ${cats}` : 'Keine Karten für diesen Tag',
      state: future ? `ab ${formatDate(dateOfCourseDay(viewDay))}` : (introduced >= dayCards.length && dayCards.length ? 'erledigt' : `${dayCards.length - introduced} offen`),
      isDone: introduced >= dayCards.length && dayCards.length > 0,
      disabled: future || !dayCards.length,
    });
    rows.push({
      prog: 'review', n: '03', title: 'Wiederholen',
      sub: due.length ? `${Math.min(due.length, REVIEW_CAP)} Karten fällig${due.length > REVIEW_CAP ? ` (von ${due.length})` : ''}` : 'Nichts fällig',
      state: due.length ? `${due.length} fällig` : 'frei', isDue: !!due.length,
    });
    rows.push({
      prog: 'write', n: '04', title: 'Schreiben',
      sub: `${WRITE_COUNT} Aufgaben aus den letzten Tagen`,
      state: writeDoneToday() ? 'erledigt' : 'optional', isDone: writeDoneToday(),
    });
  }

  for (const r of rows) {
    const b = document.createElement('button');
    b.className = 'program-row';
    b.dataset.prog = r.prog;
    if (r.disabled) b.disabled = true;
    b.innerHTML = `<span class="pr-index">${r.n}</span>
      <span class="pr-body"><span class="pr-title">${escapeHtml(r.title)}</span>
      <span class="pr-sub">${escapeHtml(r.sub)}</span></span>
      <span class="pr-state ${r.isDone ? 'is-done' : ''} ${r.isDue ? 'is-due' : ''}">${escapeHtml(r.state)}</span>`;
    prog.appendChild(b);
  }

  $('#home-due').textContent = `${due.length} fällig · ${nq.length} neue in der Warteschlange`;

  // Aktionsknöpfe
  $('#action-ahead').hidden = !(!maint && nq.length === 0 && maxIntroDay() < COURSE_DAYS);
  $('#action-trip').hidden = !(maint && tripDaysLeft() <= 7);
}

function weekSessions() {
  const t = todayN();
  const wd = new Date(strFromDayNum(t) + 'T12:00:00').getDay(); // 0 = So
  const monday = t - ((wd + 6) % 7);
  let n = 0;
  for (let d = monday; d <= t; d++) {
    if ((state.stats.sessionDays[strFromDayNum(d)] || 0) > 0) n++;
  }
  return n;
}
function writeDoneToday() {
  const rec = state.typing.days[todayS()];
  return !!rec && rec.done >= WRITE_COUNT;
}

/* ---------- lesson view ---------- */
let lessonCtx = null; // { type: 'day'|'week', key, lesson }

function openLesson(day) {
  const lesson = LESSON_BY_DAY[day];
  if (!lesson) { toast('Für diesen Tag gibt es keine Lektion.'); return; }
  lessonCtx = { type: 'day', key: String(day), lesson };
  $('#ls-label').textContent = `Tag ${day} · Grammatik`;
  $('#ls-title').textContent = lesson.title;
  $('#ls-minutes').textContent = `${lesson.minutes || 3} Minuten Lesezeit`;
  renderAnswer($('#ls-body'), lesson.body);
  const ex = $('#ls-examples');
  ex.innerHTML = '';
  (lesson.examples || []).forEach((e, i) => {
    const row = document.createElement('div');
    row.className = 'lesson-ex';
    row.innerHTML = `<span class="lx-n">${String(i + 1).padStart(2, '0')}</span>
      <span><p class="lx-nl">${sayHtml(e.nl)}</p><p class="lx-de">${escapeHtml(e.de)}</p></span>`;
    ex.appendChild(row);
  });
  updateLessonDoneBtn();
  showScreen('lesson');
  setActiveNav('home');
}

function openImmersion(week) {
  const tip = IMMERSION[week - 1];
  if (!tip) return;
  lessonCtx = { type: 'week', key: 'w' + week, lesson: tip };
  $('#ls-label').textContent = `Woche ${week} · Immersion`;
  $('#ls-title').textContent = tip.title;
  $('#ls-minutes').textContent = 'Diese Woche nebenbei';
  renderAnswer($('#ls-body'), tip.body);
  $('#ls-examples').innerHTML = '';
  updateLessonDoneBtn();
  showScreen('lesson');
  setActiveNav('home');
}

function updateLessonDoneBtn() {
  const done = !!state.lessons[lessonCtx.key];
  const btn = $('#ls-done');
  btn.textContent = done ? 'Gelesen ✓' : (lessonCtx.type === 'week' ? 'Erledigt' : 'Als gelesen markieren');
  btn.disabled = done;
}

function markLessonDone() {
  if (!lessonCtx) return;
  state.lessons[lessonCtx.key] = true;
  saveState();
  updateLessonDoneBtn();
  toast(lessonCtx.type === 'week' ? 'Woche abgehakt.' : 'Lektion gelesen.');
  showScreen('home');
}

/* ---------- learn session ---------- */
let session = null; // { queue:[{id,dir,isNew}], idx, revealed, mode, reviewed, known }

function startSession(mode) {
  let queue;
  if (mode === 'new') {
    const cap = state.profile.newPerDayCap || NEW_CAP_DEFAULT;
    queue = newQueue().slice(0, cap).map(c => ({ id: c.id, dir: 'r', isNew: true }));
    if (!queue.length) {
      session = null;
      showScreen('learn'); setActiveNav('learn');
      renderLearnEmpty('nonew');
      return;
    }
  } else {
    queue = dueItems().slice(0, REVIEW_CAP).map(x => ({ id: x.id, dir: x.dir }));
  }
  session = { queue, idx: 0, revealed: false, mode, reviewed: 0, known: 0 };
  showScreen('learn');
  setActiveNav('learn');
  if (!queue.length) { renderLearnEmpty('due'); return; }
  renderCard();
}

function renderLearnEmpty(kind) {
  $('#learn-active').hidden = true;
  const box = $('#learn-empty');
  box.hidden = false;
  const newBtn = $('#learn-empty-new');
  if (kind === 'done') {
    $('#learn-empty-title').textContent = 'Geschafft.';
    $('#learn-empty-text').textContent = session
      ? `${session.reviewed} Karten gelernt, ${session.known} davon gewusst.`
      : '';
    newBtn.hidden = newQueue().length === 0;
    newBtn.textContent = 'Neue Karten lernen';
  } else if (kind === 'nonew') {
    $('#learn-empty-title').textContent = 'Keine neuen Karten.';
    $('#learn-empty-text').textContent = inMaintenance()
      ? 'Der 40-Tage-Plan ist durch. Jetzt zählt Wiederholen.'
      : 'Alles bis heute ist eingeführt. Du kannst den nächsten Tag vorziehen (Start-Seite).';
    newBtn.hidden = true;
  } else {
    $('#learn-empty-title').textContent = 'Nichts fällig.';
    $('#learn-empty-text').textContent = 'Für heute ist alles wiederholt.';
    newBtn.hidden = newQueue().length === 0;
    newBtn.textContent = 'Neue Karten lernen';
  }
}

function currentItem() { return session ? session.queue[session.idx] : null; }

function renderCard() {
  const card = $('#learn-active');
  $('#learn-empty').hidden = true;
  card.hidden = false;
  const item = currentItem();
  const q = CARD_BY_ID[item.id];
  session.revealed = false;

  $('#lc-dir').textContent = (item.dir === 'p' ? 'DE naar NL' : 'NL naar DE') + (item.isNew ? ' · neu' : '');
  $('#lc-category').textContent = `${q.cat} · ${typeLabel(q.type)}`;
  $('#lc-question').innerHTML = frontHtml(q, item.dir);
  const hint = $('#lc-hint');
  if (item.dir === 'p' && q.type === 'noun') { hint.hidden = false; hint.textContent = 'met lidwoord (de/het)'; }
  else hint.hidden = true;
  const ans = $('#lc-answer');
  ans.hidden = true;
  ans.innerHTML = answerHtml(q, item.dir);
  $('#lc-day').textContent = `Tag ${String(q.day).padStart(2, '0')} · ${q.module === 'arch' ? 'Architektur' : 'Kern'}`;

  $('#reveal-btn').hidden = false;
  $('#grade-buttons').hidden = true;

  const total = session.queue.length;
  $('#lc-counter').textContent = `${Math.min(session.idx + 1, total)} / ${total}`;
  $('#lc-progress').style.width = `${(session.idx / total) * 100}%`;

  const st = getSt(item.id, 'r');
  updateBookmarkBtn($('#bookmark-btn'), !!(st && st.bookmarked));
}

function revealAnswer() {
  if (!session || session.revealed) return;
  session.revealed = true;
  $('#lc-answer').hidden = false;
  $('#reveal-btn').hidden = true;
  $('#grade-buttons').hidden = false;
}

function gradeCard(grade) {
  if (!session || !session.revealed) return;
  const item = currentItem();
  const q = CARD_BY_ID[item.id];
  const st = ensureSt(item.id, item.dir);
  const t = todayN();
  st.seen = (st.seen || 0) + 1;
  st.last = t;
  if (grade === 0) {           // nicht gewusst
    st.box = 1;
    st.due = t;                // heute fällig; in dieser Session erneut
    session.queue.push({ id: item.id, dir: item.dir });
  } else if (grade === 1) {    // teils
    st.due = t + intervalFor(st.box);
  } else {                     // gewusst
    st.box = Math.min(5, st.box + 1);
    st.due = t + intervalFor(st.box);
    st.known = (st.known || 0) + 1;
    session.known++;
    // Produktionsrichtung freischalten, sobald Erkennen sitzt
    if (item.dir === 'r' && st.box >= 3 && q.prod && !getSt(item.id, 'p')) {
      const p = ensureSt(item.id, 'p');
      p.due = t + 1;
    }
  }
  session.reviewed++;
  recordReview(grade === 2);
  saveState();

  session.idx++;
  if (session.idx >= session.queue.length) { renderLearnEmpty('done'); refreshChrome(); }
  else renderCard();
}

function recordReview(known) {
  const ts = todayS();
  state.stats.totalReviews++;
  if (known) state.stats.knownReviews++;
  state.stats.sessionDays[ts] = (state.stats.sessionDays[ts] || 0) + 1;
  const last = state.stats.lastDay;
  if (last !== ts) {
    const y = strFromDayNum(todayN() - 1);
    state.stats.streak = (last === y) ? (state.stats.streak + 1) : 1;
    state.stats.lastDay = ts;
  }
  // sessionDays älter als 60 Tage aufräumen
  const cutoff = todayN() - 60;
  for (const k of Object.keys(state.stats.sessionDays)) {
    if (numFromStr(k) < cutoff) delete state.stats.sessionDays[k];
  }
}

/* ---------- bookmark ---------- */
function updateBookmarkBtn(btn, on) {
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  $('.mark-glyph', btn).textContent = on ? '▪' : '▫';
  $('.mark-text', btn).textContent = on ? 'Gemerkt' : 'Merken';
}
function toggleBookmark(id, btn) {
  const st = ensureSt(id, 'r');
  st.bookmarked = !st.bookmarked;
  updateBookmarkBtn(btn, st.bookmarked);
  saveState();
}

/* ---------- write (typing) ---------- */
let writeRun = null; // { queue:[cards], idx, checked, correct }

function typingPool() {
  const introduced = CARDS.filter(c => c.prod && getSt(c.id, 'r'));
  if (!introduced.length) return [];
  const cd = clampedCourseDay();
  const recent = introduced.filter(c => c.day >= cd - 6);
  const wrong = (state.typing.wrongIds || []).map(id => CARD_BY_ID[id]).filter(c => c && c.prod && getSt(c.id, 'r'));
  const pool = [];
  const seen = new Set();
  for (const c of wrong.concat(shuffle(recent), shuffle(introduced))) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    pool.push(c);
    if (pool.length >= WRITE_COUNT) break;
  }
  return pool;
}

function startWrite() {
  const pool = typingPool();
  showScreen('write');
  setActiveNav('home');
  if (!pool.length) {
    $('#write-empty').hidden = false;
    $('#write-run').hidden = true;
    $('#write-result').hidden = true;
    return;
  }
  writeRun = { queue: pool, idx: 0, checked: false, correct: 0 };
  $('#write-empty').hidden = true;
  $('#write-result').hidden = true;
  $('#write-run').hidden = false;
  renderWrite();
}

function renderWrite() {
  const c = writeRun.queue[writeRun.idx];
  writeRun.checked = false;
  $('#wr-prompt').textContent = c.de;
  $('#wr-hint').textContent = c.type === 'noun'
    ? 'Substantiv, met lidwoord (de/het)'
    : typeLabel(c.type);
  const inp = $('#wr-input');
  inp.value = '';
  inp.disabled = false;
  $('#wr-feedback').hidden = true;
  $('#wr-check').hidden = false;
  $('#wr-next').hidden = true;
  const total = writeRun.queue.length;
  $('#wr-counter').textContent = `${writeRun.idx + 1} / ${total}`;
  $('#wr-progress').style.width = `${(writeRun.idx / total) * 100}%`;
  inp.focus();
}

function checkWrite() {
  if (!writeRun || writeRun.checked) return;
  const c = writeRun.queue[writeRun.idx];
  const res = window.PolderTyping.checkAnswer($('#wr-input').value, c);
  writeRun.checked = true;
  $('#wr-input').disabled = true;

  const v = $('#wr-verdict');
  v.className = 'write-verdict is-' + res.verdict;
  v.textContent = res.verdict === 'right' ? 'Richtig' : res.verdict === 'almost' ? 'Fast richtig' : 'Falsch';
  $('#wr-solution').innerHTML = (c.type === 'noun' ? chipHtml(c) : '') + sayHtml(c.nl);
  $('#wr-example').innerHTML = c.exNl
    ? `<p class="ex-nl">${sayHtml(c.exNl)}</p>` + (c.exDe ? `<p class="ex-de">${escapeHtml(c.exDe)}</p>` : '')
    : '';
  $('#wr-feedback').hidden = false;
  $('#wr-check').hidden = true;
  $('#wr-next').hidden = false;
  $('#wr-next').focus();

  // Statistik + Fehlerliste
  const ok = res.verdict !== 'wrong';
  if (ok) writeRun.correct++;
  state.typing.total++;
  if (ok) state.typing.correct++;
  const ts = todayS();
  const rec = state.typing.days[ts] || { done: 0, correct: 0 };
  rec.done++;
  if (ok) rec.correct++;
  state.typing.days[ts] = rec;
  const wl = state.typing.wrongIds || [];
  const ix = wl.indexOf(c.id);
  if (ix >= 0) wl.splice(ix, 1);
  if (!ok) wl.unshift(c.id);
  state.typing.wrongIds = wl.slice(0, WRITE_WRONG_MAX);
  saveState();
}

function nextWrite() {
  if (!writeRun || !writeRun.checked) return;
  writeRun.idx++;
  if (writeRun.idx >= writeRun.queue.length) {
    $('#write-run').hidden = true;
    const res = $('#write-result');
    res.hidden = false;
    $('#wr-score').textContent = `${writeRun.correct} / ${writeRun.queue.length}`;
    $('#wr-score-sub').textContent = writeRun.correct === writeRun.queue.length
      ? 'Alles richtig geschrieben. Goed zo!'
      : 'Falsch Geschriebenes kommt in der nächsten Runde zuerst.';
    refreshChrome();
  } else {
    renderWrite();
  }
}

/* ---------- test ---------- */
let exam = null;
let examSubject = 'all';
let examCount = 20;

function renderExamSetup() {
  $('#exam-setup').hidden = false;
  $('#exam-run').hidden = true;
  $('#exam-result').hidden = true;
  const row = $('#exam-subjects');
  row.innerHTML = '';
  const opts = [
    { id: 'all', name: 'Alle' },
    { id: 'core', name: 'Kern' },
    { id: 'arch', name: 'Architektur' },
  ];
  opts.forEach(o => {
    const b = document.createElement('button');
    b.className = 'chip' + (o.id === examSubject ? ' is-on' : '');
    b.dataset.examsub = o.id;
    b.textContent = o.name;
    row.appendChild(b);
  });
  $$('#exam-counts .chip').forEach(c => c.classList.toggle('is-on', +c.dataset.count === examCount));
}

function startExam() {
  const all = CARDS.filter(c => examSubject === 'all' || c.module === examSubject);
  if (!all.length) { toast('Keine Karten in diesem Modul.'); return; }
  const queue = shuffle(all).slice(0, Math.min(examCount, all.length)).map(c => c.id);
  exam = { queue, idx: 0, revealed: false, scores: [] };
  $('#exam-setup').hidden = true;
  $('#exam-result').hidden = true;
  $('#exam-run').hidden = false;
  renderExamCard();
}

function renderExamCard() {
  const q = CARD_BY_ID[exam.queue[exam.idx]];
  exam.revealed = false;
  $('#ex-category').textContent = `${q.cat} · ${typeLabel(q.type)}`;
  $('#ex-question').innerHTML = frontHtml(q, 'r');
  const ans = $('#ex-answer');
  ans.hidden = true;
  ans.innerHTML = answerHtml(q, 'r');
  $('#ex-reveal-btn').hidden = false;
  $('#ex-grade-buttons').hidden = true;
  const total = exam.queue.length;
  $('#ex-counter').textContent = `${exam.idx + 1} / ${total}`;
  $('#ex-progress').style.width = `${(exam.idx / total) * 100}%`;
}
function examReveal() {
  if (!exam || exam.revealed) return;
  exam.revealed = true;
  $('#ex-answer').hidden = false;
  $('#ex-reveal-btn').hidden = true;
  $('#ex-grade-buttons').hidden = false;
}
function examGrade(score) {
  if (!exam || !exam.revealed) return;
  exam.scores.push(score);
  exam.idx++;
  if (exam.idx >= exam.queue.length) finishExam();
  else renderExamCard();
}
function finishExam() {
  $('#exam-run').hidden = true;
  $('#exam-result').hidden = false;
  const right = exam.scores.filter(s => s === 2).length;
  const part = exam.scores.filter(s => s === 1).length;
  const wrong = exam.scores.filter(s => s === 0).length;
  const n = exam.scores.length || 1;
  const pct = Math.round(((right + 0.5 * part) / n) * 100);
  $('#ex-grade').textContent = `${pct}%`;
  $('#ex-grade-sub').textContent = `${right} von ${n} gewusst`;
  $('#ex-breakdown').innerHTML = `
    <div class="row"><span>Richtig</span><span class="mono">${right}</span></div>
    <div class="row"><span>Teils</span><span class="mono">${part}</span></div>
    <div class="row"><span>Falsch</span><span class="mono">${wrong}</span></div>`;
}

/* ---------- browse / search ---------- */
let browseFilter = { scope: 'all', q: '' };
function renderBrowse() {
  const chips = $('#filter-chips');
  const opts = [
    { id: 'all', name: 'Alle' },
    { id: 'core', name: 'Kern' },
    { id: 'arch', name: 'Architektur' },
    { id: '__mark', name: 'Gemerkt' },
  ];
  if (inMaintenance() || tripDaysLeft() <= 14) opts.push({ id: '__trip', name: 'Exkursion' });
  chips.innerHTML = '';
  opts.forEach(o => {
    const b = document.createElement('button');
    b.className = 'chip' + (o.id === browseFilter.scope ? ' is-on' : '');
    b.dataset.filter = o.id;
    b.textContent = o.name;
    chips.appendChild(b);
  });
  applyBrowse();
}
function applyBrowse() {
  const term = browseFilter.q.trim().toLowerCase();
  let res = CARDS.slice();
  if (browseFilter.scope === '__mark') res = res.filter(c => (getSt(c.id, 'r') || {}).bookmarked);
  else if (browseFilter.scope === '__trip') res = res.filter(c => c.day >= 36 && c.day <= 39);
  else if (browseFilter.scope !== 'all') res = res.filter(c => c.module === browseFilter.scope);
  if (term) res = res.filter(c =>
    c.nl.toLowerCase().includes(term) ||
    c.de.toLowerCase().includes(term) ||
    (c.cat || '').toLowerCase().includes(term) ||
    (c.note || '').toLowerCase().includes(term) ||
    (c.exNl || '').toLowerCase().includes(term));
  $('#browse-count').textContent = `${res.length} ${res.length === 1 ? 'Karte' : 'Karten'}`;
  const list = $('#browse-results');
  list.innerHTML = '';
  res.slice(0, 300).forEach(c => {
    const b = document.createElement('button');
    b.className = 'browse-item';
    b.dataset.id = c.id;
    const marked = (getSt(c.id, 'r') || {}).bookmarked;
    const nlLabel = c.type === 'noun' && c.article ? `${c.article} ${c.nl}` : c.nl;
    b.innerHTML = `<span class="bi-cat">Tag ${String(c.day).padStart(2, '0')} · ${escapeHtml(c.cat || '')}${marked ? ' · <span class="bi-mark">gemerkt</span>' : ''}</span>
      <span class="bi-q">${escapeHtml(nlLabel)} · ${escapeHtml(c.de)}</span>`;
    list.appendChild(b);
  });
}

function openDetail(id) {
  const c = CARD_BY_ID[id];
  const st = getSt(id, 'r');
  $('#bd-category').textContent = `${c.cat} · ${typeLabel(c.type)}`;
  $('#bd-question').innerHTML = frontHtml(c, 'r');
  $('#bd-answer').innerHTML = answerHtml(c, 'r');
  const pSt = getSt(id, 'p');
  const bits = [`Tag ${String(c.day).padStart(2, '0')}`, c.module === 'arch' ? 'Architektur' : 'Kern'];
  if (st) bits.push(`Box ${st.box}`);
  if (pSt) bits.push(`Produktion Box ${pSt.box}`);
  $('#bd-meta').textContent = bits.join(' · ');
  updateBookmarkBtn($('#bd-bookmark'), !!(st && st.bookmarked));
  $('#bd-bookmark').dataset.id = id;
  $('#browse-detail').hidden = false;
}

/* ---------- stats ---------- */
function renderStats() {
  if (inMaintenance()) {
    $('#stat-streak').textContent = `${weekSessions()}/3`;
    $('#stat-streak-label').textContent = 'Sessions diese Woche';
  } else {
    $('#stat-streak').textContent = state.stats.streak || 0;
    $('#stat-streak-label').textContent = 'Tage in Folge';
  }
  $('#stat-due').textContent = dueItems().length;
  $('#stat-known').textContent = knownCount();
  $('#stat-total').textContent = CARDS.length;

  const sp = $('#subject-progress');
  sp.innerHTML = '';
  [{ id: 'core', name: 'Kernvokabular' }, { id: 'arch', name: 'Architektur und Hafen' }].forEach(m => {
    const n = CARDS.filter(c => c.module === m.id).length;
    if (!n) return;
    const pct = moduleProgress(m.id);
    const row = document.createElement('div');
    row.className = 'sp-row';
    row.innerHTML = `<div class="sp-top"><span>${m.name}</span><span class="mono">${pct}%</span></div>
      <span class="bar"><span class="bar-fill" style="width:${pct}%"></span></span>`;
    sp.appendChild(row);
  });

  const bd = $('#box-dist');
  bd.innerHTML = '';
  const counts = [0, 0, 0, 0, 0];
  let unseen = 0;
  for (const c of CARDS) {
    const st = getSt(c.id, 'r');
    if (st) counts[st.box - 1]++; else unseen++;
  }
  const maxc = Math.max(1, unseen, ...counts);
  const mkRow = (label, n) => {
    const row = document.createElement('div');
    row.className = 'bd-row';
    row.innerHTML = `<span>${label}</span>
      <span class="bd-bar"><span class="bd-fill" style="width:${(n / maxc) * 100}%"></span></span>
      <span class="bd-count">${n}</span>`;
    bd.appendChild(row);
  };
  mkRow('Neu', unseen);
  counts.forEach((n, i) => mkRow(`Box ${i + 1}`, n));

  const ty = $('#typing-stats');
  ty.innerHTML = '';
  const tt = state.typing.total;
  const pct = tt ? Math.round((state.typing.correct / tt) * 100) : 0;
  const row = document.createElement('div');
  row.className = 'sp-row';
  row.innerHTML = tt
    ? `<div class="sp-top"><span>${tt} Aufgaben geschrieben</span><span class="mono">${pct}% richtig</span></div>
       <span class="bar"><span class="bar-fill" style="width:${pct}%"></span></span>`
    : `<div class="sp-top"><span class="small">Noch keine Schreibaufgaben gemacht.</span></div>`;
  ty.appendChild(row);

  const hm = $('#heatmap');
  hm.innerHTML = '';
  const today = todayN();
  for (let i = 29; i >= 0; i--) {
    const ds = strFromDayNum(today - i);
    const n = state.stats.sessionDays[ds] || 0;
    const lvl = n === 0 ? 0 : n < 15 ? 1 : n < 40 ? 2 : n < 80 ? 3 : 4;
    const cell = document.createElement('div');
    cell.className = 'hm-cell' + (lvl ? ' l' + lvl : '');
    cell.title = `${formatDate(ds)}: ${n} Wiederholungen`;
    cell.setAttribute('aria-label', cell.title);
    hm.appendChild(cell);
  }
}

/* ---------- more / settings ---------- */
function renderMore() {
  $('#start-date-input').value = state.startDate || '';
  $('#trip-date-input').value = state.profile.tripDate || '';
  $('#new-cap-select').value = state.profile.newPerDayCap ? String(state.profile.newPerDayCap) : '';
  updateTtsStatus();
}
function updateTtsStatus() {
  const el = $('#tts-status');
  if (!el) return;
  const T = window.PolderTTS;
  if (T.ready) el.textContent = `Stimme: ${T.voiceName}`;
  else if (T.failed) el.textContent = 'Keine niederländische Stimme gefunden. iPhone: Einstellungen, Bedienungshilfen, Vorgelesene Inhalte, Stimmen, Niederländisch laden.';
  else el.textContent = 'Stimme wird gesucht …';
}

/* ---------- backup / restore / reset ---------- */
function backup() {
  const data = { app: 'polder', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(), state };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `polder-backup-${todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
function restore(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data.state) throw new Error('kein state');
      state = migrate(data.state);
      cleanOrphans();
      saveState();
      toast('Fortschritt eingespielt.');
      showScreen('home');
    } catch (e) { toast('Datei konnte nicht gelesen werden.'); }
  };
  reader.readAsText(file);
}
function resetAll() {
  if (!confirm('Wirklich allen Lernfortschritt löschen?')) return;
  localStorage.removeItem(STORAGE_KEY);
  state = defaultState();
  state.startDate = todayStr();
  saveState();
  toast('Zurückgesetzt.');
  showScreen('home');
}

/* ---------- toast ---------- */
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

/* ---------- first visit ---------- */
const FV_STEPS = [
  { title: 'Ein Tag, ein Programm.', body: '<p>Polder führt dich in 40 Tagen durch Niederländisch bis A2/B1: jeden Tag eine kurze Grammatik-Lektion, neue Vokabeln und fällige Wiederholungen nach dem Leitner-Prinzip (5 Boxen).</p>' },
  { title: 'Zwei Richtungen.', body: '<p>Erst erkennst du Niederländisch. Was sicher sitzt (ab Box 3), kommt zusätzlich als Deutsch nach Niederländisch zurück. Schätze dich ehrlich ein, nur dann funktioniert das System.</p>' },
  { title: 'Antippen spricht.', body: '<p>Niederländische Wörter mit gepunkteter Linie kannst du antippen, dann liest dein Gerät sie vor.</p><p class="small">iPhone: Falls keine Stimme installiert ist: Einstellungen, Bedienungshilfen, Vorgelesene Inhalte, Stimmen, Niederländisch laden.</p>' },
  { title: 'Nach Tag 40 geht es weiter.', body: '<p>Bis zur Exkursion läuft der Erhaltungsmodus: drei kurze Wiederhol-Sessions pro Woche plus ein Immersions-Tipp (Videos, Podcasts, Handy auf Niederländisch).</p><p class="small">Dein Fortschritt bleibt nur auf diesem Gerät. Veel succes!</p>' },
];
let fvStep = 0;
function showFirstVisit() {
  fvStep = 0; renderFv(); $('#first-visit').hidden = false;
}
function renderFv() {
  const s = FV_STEPS[fvStep];
  $('#fv-title').textContent = s.title;
  $('#fv-body').innerHTML = s.body;
  $('#fv-back').hidden = fvStep === 0;
  $('#fv-next').textContent = fvStep === FV_STEPS.length - 1 ? 'Los geht’s' : 'Weiter';
  $('#fv-next').focus();
}

/* ---------- service worker + update ---------- */
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
          $('#update-banner').hidden = false;
          $('#update-btn').onclick = () => { nw.postMessage('skipWaiting'); };
        }
      });
    });
  }).catch(() => {});
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return; refreshing = true; window.location.reload();
  });
}

/* ---------- refresh visible chrome ---------- */
function refreshChrome() {
  const active = $('.screen.is-active')?.dataset.screen;
  if (active === 'home') renderHome();
  if (active === 'stats') renderStats();
}

/* ---------- TTS wiring ---------- */
function ttsChanged() {
  const T = window.PolderTTS;
  document.body.classList.toggle('no-tts', T.failed && !T.ready);
  if (T.failed && !T.ready && !localStorage.getItem(TTS_WARN_KEY)) {
    localStorage.setItem(TTS_WARN_KEY, '1');
    toast('Keine niederländische Stimme installiert. Aussprache ist deaktiviert.');
  }
  updateTtsStatus();
}

/* ---------- events ---------- */
function bindEvents() {
  document.addEventListener('click', (e) => {
    const say = e.target.closest('.say');
    if (say) { window.PolderTTS.speak(say.dataset.say || say.textContent); return; }

    const navEl = e.target.closest('[data-nav]');
    if (navEl) {
      e.preventDefault();
      const n = navEl.dataset.nav;
      if (n === 'learn') startSession('due');
      else showScreen(n);
      return;
    }
    const actEl = e.target.closest('[data-action]');
    if (actEl) {
      e.preventDefault();
      handleAction(actEl.dataset.action);
      return;
    }
    const progEl = e.target.closest('[data-prog]');
    if (progEl && !progEl.disabled) {
      const p = progEl.dataset.prog;
      if (p === 'lesson') openLesson(viewDay);
      else if (p === 'new') startSession('new');
      else if (p === 'review') startSession('due');
      else if (p === 'write') startWrite();
      else if (p === 'immersion') openImmersion(maintWeek());
      return;
    }

    if (e.target.closest('#day-prev')) { viewDay = Math.max(1, viewDay - 1); renderHome(); return; }
    if (e.target.closest('#day-next')) { viewDay = Math.min(COURSE_DAYS, viewDay + 1); renderHome(); return; }

    if (e.target.closest('#reveal-btn')) { revealAnswer(); return; }
    const gb = e.target.closest('[data-grade]');
    if (gb) { gradeCard(+gb.dataset.grade); return; }

    if (e.target.closest('#wr-check')) { checkWrite(); return; }
    if (e.target.closest('#wr-next')) { nextWrite(); return; }

    if (e.target.closest('#ex-reveal-btn')) { examReveal(); return; }
    const eg = e.target.closest('[data-exgrade]');
    if (eg) { examGrade(+eg.dataset.exgrade); return; }

    if (e.target.closest('#bookmark-btn')) {
      const item = currentItem();
      if (item) toggleBookmark(item.id, $('#bookmark-btn'));
      return;
    }
    if (e.target.closest('#bd-bookmark')) {
      toggleBookmark($('#bd-bookmark').dataset.id, $('#bd-bookmark'));
      applyBrowse();
      return;
    }
    const bi = e.target.closest('.browse-item');
    if (bi) { openDetail(bi.dataset.id); return; }

    const esub = e.target.closest('[data-examsub]');
    if (esub) { examSubject = esub.dataset.examsub; renderExamSetup(); return; }
    const ecount = e.target.closest('[data-count]');
    if (ecount) { examCount = +ecount.dataset.count; renderExamSetup(); return; }
    const fl = e.target.closest('[data-filter]');
    if (fl) {
      browseFilter.scope = fl.dataset.filter;
      $$('#filter-chips .chip').forEach(c => c.classList.toggle('is-on', c === fl));
      applyBrowse();
      return;
    }
  });

  $('#search-input').addEventListener('input', (e) => { browseFilter.q = e.target.value; applyBrowse(); });
  $('#start-date-input').addEventListener('change', (e) => {
    if (!e.target.value) return;
    state.startDate = e.target.value;
    saveState();
    viewDay = clampedCourseDay();
    toast('Startdatum geändert.');
  });
  $('#trip-date-input').addEventListener('change', (e) => {
    if (!e.target.value) return;
    state.profile.tripDate = e.target.value;
    saveState();
    toast('Exkursionsdatum geändert.');
  });
  $('#new-cap-select').addEventListener('change', (e) => {
    state.profile.newPerDayCap = e.target.value ? +e.target.value : null;
    saveState();
  });
  $('#restore-input').addEventListener('change', (e) => { if (e.target.files[0]) restore(e.target.files[0]); });

  // first visit
  $('#fv-next').addEventListener('click', () => {
    if (fvStep < FV_STEPS.length - 1) { fvStep++; renderFv(); }
    else { localStorage.setItem(ONBOARD_KEY, '1'); $('#first-visit').hidden = true; }
  });
  $('#fv-back').addEventListener('click', () => { if (fvStep > 0) { fvStep--; renderFv(); } });

  // keyboard
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) {
      if (e.key === 'Enter' && e.target.id === 'wr-input' && writeRun && !writeRun.checked) {
        e.preventDefault(); checkWrite();
      }
      return;
    }
    const active = $('.screen.is-active')?.dataset.screen;
    const learning = active === 'learn' && !$('#learn-active').hidden;
    const examing = active === 'test' && !$('#exam-run').hidden;
    const writing = active === 'write' && !$('#write-run').hidden;
    if (learning) {
      if (!session.revealed && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); revealAnswer(); }
      else if (session.revealed && ['1', '2', '3'].includes(e.key)) { e.preventDefault(); gradeCard(+e.key - 1); }
      else if (e.key.toLowerCase() === 'm') { const it = currentItem(); if (it) toggleBookmark(it.id, $('#bookmark-btn')); }
      else if (e.key.toLowerCase() === 'a') { const it = currentItem(); if (it) window.PolderTTS.speak(CARD_BY_ID[it.id].nl); }
    } else if (examing) {
      if (!exam.revealed && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); examReveal(); }
      else if (exam.revealed && ['1', '2', '3'].includes(e.key)) { e.preventDefault(); examGrade(+e.key - 1); }
    } else if (writing) {
      if (e.key === 'Enter' && writeRun && writeRun.checked) { e.preventDefault(); nextWrite(); }
    }
    if (e.key === 'Escape') {
      if (!$('#browse-detail').hidden) $('#browse-detail').hidden = true;
    }
  });

  // cross-tab sync
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    const active = $('.screen.is-active')?.dataset.screen;
    const busy = (active === 'learn' && !$('#learn-active').hidden)
      || (active === 'test' && !$('#exam-run').hidden)
      || (active === 'write' && !$('#write-run').hidden);
    if (busy) return;
    state = loadState();
    cleanOrphans();
    refreshChrome();
  });
}

function handleAction(a) {
  switch (a) {
    case 'review': startSession('due'); break;
    case 'new': startSession('new'); break;
    case 'write': startWrite(); break;
    case 'test': showScreen('test'); break;
    case 'test-start': startExam(); break;
    case 'test-quit': renderExamSetup(); break;
    case 'lesson-done': markLessonDone(); break;
    case 'ahead': {
      state.aheadDay = Math.min(COURSE_DAYS, maxIntroDay() + 1);
      saveState();
      viewDay = state.aheadDay;
      renderHome();
      toast(`Tag ${state.aheadDay} vorgezogen.`);
      break;
    }
    case 'trip-browse': {
      browseFilter.scope = '__trip';
      showScreen('browse');
      break;
    }
    case 'tts-test': {
      const ok = window.PolderTTS.speak('Goedemiddag! Dit is Polder.');
      if (!ok) toast('Keine niederländische Stimme verfügbar.');
      updateTtsStatus();
      break;
    }
    case 'backup': backup(); break;
    case 'reset': resetAll(); break;
    case 'detail-close': $('#browse-detail').hidden = true; break;
  }
}

/* ---------- boot ---------- */
function boot() {
  state = loadState();
  indexData();
  cleanOrphans();
  if (!state.startDate) state.startDate = todayStr();
  saveState();

  const params = new URLSearchParams(location.search);
  const sim = parseInt(params.get('simday'), 10);
  if (!isNaN(sim) && sim >= 1 && sim <= 400) SIM_DAY = sim;

  viewDay = clampedCourseDay();
  window.PolderTTS.onChange(ttsChanged);
  window.PolderTTS.init(null);
  bindEvents();
  renderHome();
  setActiveNav('home');
  registerSW();
  if (!localStorage.getItem(ONBOARD_KEY)) showFirstVisit();
  const a = params.get('action');
  if (a === 'review') startSession('due');
  else if (a === 'write') startWrite();
  else if (a === 'browse') showScreen('browse');
}
document.addEventListener('DOMContentLoaded', boot);
