// =====================================================================
// Zenith — application (interface, données, synchro). Module ES chargé par src/main.js.
// Le cœur sans interface est dans core.ts, les sons dans sounds.js.
// =====================================================================
import * as idb from 'idb';
import Sortable from 'sortablejs';
import Fuse from 'fuse.js';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import relativeTime from 'dayjs/plugin/relativeTime';
import animeLib from 'animejs/lib/anime.es.js';
import confettiLib from 'canvas-confetti';
import {
  uid, dateKey, todayStr, parseKey, addDays, isoWeek, nowIso, escHtml,
  normalizeChecklist, normalizeTask, normalizeNote, normalizeSession,
  isExpiredTombstone, validateImportData, autoQuadrant, nextOccurrenceDate, safeMarkdown,
  parseQuickAdd, parseSyncFile, buildSyncFile, mergeSync, planReminders, morningSummary, snoozeTarget, accentFromHex, resolveTheme, todayPlan, greeting, postponeToTomorrow, pickFocusTask, onAccentColor, eventColor
} from './core';
import { SoundBank } from './sounds.js';
import { APP_VERSION, IS_NATIVE, NativePlugins, PHONE_CAL } from './platform/native.js';
import { registerPwa } from './platform/pwa.js';
import { haptic, setHapticsEnabled } from './platform/haptics.js';
import { initKeyboard } from './platform/keyboard.js';
import { showToast, showUndoToast } from './ui/toast.js';
import { groqConfig, smartParse, groqChat, assistantPlan, transcribe } from './ai/groq.js';
import { findSyncFile, readSyncFile, writeSyncFile } from './sync/drive.js';

// Animations et confettis : désactivés (undefined) si le système demande moins d'animations
let anime = animeLib;
let confetti = confettiLib;


// FIX 1 — Sortable instance unique (évite accumulation sur renderTasks)
let _sortableInstance = null;

// ===================== CONSTANTS =====================
const DB_NAME = 'zenith_v3';
const DB_VERSION = 3; // voir DB_MIGRATIONS (3 = updatedAt/deletedAt, 3.5.0)
const LS_SETTINGS = 'zenith_v3_settings';
const RING_C = 2 * Math.PI * 96; // ≈603.2

// Matrice d'Eisenhower : urgent × important
const QUADRANTS = {
  do:       { label: 'Faire maintenant', hint: 'Urgent et important',       icon: 'ph-fire' },
  plan:     { label: 'Planifier',        hint: 'Important, pas urgent',     icon: 'ph-calendar-plus' },
  delegate: { label: 'Déléguer',         hint: 'Urgent, pas important',     icon: 'ph-users-three' },
  drop:     { label: 'Plus tard',        hint: 'Ni urgent ni important',    icon: 'ph-archive' }
};
const QUADRANT_KEYS = Object.keys(QUADRANTS);

// (imports en tête de fichier)


const ACCENT_PRESETS = [
  { dark: [26,100,50],  light: [262,84,50] },  // Orange / Violet
  { dark: [194,100,40], light: [188,90,35] },  // Cyan
  { dark: [142,70,40],  light: [134,61,32] },  // Green
  { dark: [340,82,52],  light: [336,78,48] },  // Rose
  { dark: [270,72,56],  light: [270,65,42] },  // Purple
  { dark: [16,90,52],   light: [14,80,44] },   // Deep Orange
];

const DEFAULT_SETTINGS = {
  theme: 'auto',                // 'dark' | 'light' | 'auto' (suit le téléphone)
  trueBlack: false,             // fond noir pur en thème sombre (écrans AMOLED)
  accentPreset: 0,
  fontSize: 16,                 // 16 = 100 % de la taille de texte du système (ne descend jamais en dessous)
  pomoDurations: { focus: 25, short: 5, long: 15 },
  currentSort: 'manual',
  filterPriority: ['high','med','low'],
  filterCategory: '',
  filterStatus: '',
  filterTags: [],
  notesTagFilter: 'all',
  notesView: 'grid',
  streak: 0,
  lastActiveDate: null,
  completionDates: [],
  pomoDailyGoal: 4,
  activeTab: 'tasks',
  agendaView: 'week',
  agendaDate: null,
  voiceEnabled: true,
  voiceTextFocus: "Session de focus terminée. C'est l'heure de la pause !",
  voiceTextBreak: "Pause terminée. C'est reparti !",
  tasksView: 'list',            // 'list' | 'matrix' (Eisenhower)
  haptics: true,                // vibrations (Capacitor Haptics ou navigator.vibrate)
  sound: {
    enabled: true,              // interrupteur général (alarme, son de tâche, voix)
    alarm: 'bell',              // son de fin de session Pomodoro
    alarmVolume: 70,
    taskComplete: true,         // petit son quand on coche une tâche
    voiceVolume: 100,
    ambientVolume: 40
  },
  reminders: {
    enabled: true,              // rappels Android des tâches avec une heure
    offset: 0,                  // minutes avant l'échéance
    morning: true,              // résumé du matin
    morningTime: '08:00'
  },
  backup: {
    auto: true,                 // instantané local quotidien
    keep: 10,                   // nombre d'instantanés conservés
    driveAuto: false,           // envoi automatique sur Google Drive après modification
    lastAuto: null,
    lastDrive: null
  },
  sync: {
    auto: true,                 // synchro entre appareils via Google Drive (si connecté)
    last: null
  }
};

// ===================== STATE =====================
let db = null;
let tasks = [];
let notes = [];
let sessions = [];
let settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
let undoStack = [];
let chartsInitialized = false;
let chartCat, chartComp, chartFocus7;
let fuseTasksInstance = null;
let currentPriority = 'high';
let editSubtasks = [];
let editNoteChecklist = [];
let currentQuadrant = null;   // null = automatique
const expandedCards = new Set(); // cartes dont toute la checklist est dépliée
let editTaskTags = [];
let editNoteTags = [];
let selectedNoteColor = 'default';

// ===================== UTILS =====================
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
function relDate(d) { return dayjs(d).fromNow(); }

// ===================== SETTINGS (localStorage) =====================
function loadSettings() {
  try {
    const raw = localStorage.getItem(LS_SETTINGS);
    if (raw) {
      const saved = JSON.parse(raw);
      settings = { ...DEFAULT_SETTINGS, ...saved };
      settings.pomoDurations = { ...DEFAULT_SETTINGS.pomoDurations, ...(saved.pomoDurations || {}) };
      settings.filterPriority = saved.filterPriority || DEFAULT_SETTINGS.filterPriority;
      settings.filterTags = saved.filterTags || [];
      settings.completionDates = saved.completionDates || [];
      settings.sound = { ...DEFAULT_SETTINGS.sound, ...(saved.sound || {}) };
      settings.backup = { ...DEFAULT_SETTINGS.backup, ...(saved.backup || {}) };
      settings.reminders = { ...DEFAULT_SETTINGS.reminders, ...(saved.reminders || {}) };
      settings.sync = { ...DEFAULT_SETTINGS.sync, ...(saved.sync || {}) };
      settings.fontSize = Math.max(16, Number(settings.fontSize) || 16);   // l'ancien défaut (15) devient 16 = 100 %
    }
  } catch(e) {}
}
function saveSettings() {
  try { localStorage.setItem(LS_SETTINGS, JSON.stringify(settings)); } catch(e) {}
}

// ===================== THEME & APPEARANCE =====================
// Thème : sombre, clair, ou automatique (suit le réglage du téléphone / de l'ordinateur)
const darkQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
const THEME_ICONS = { dark: 'ph-moon', light: 'ph-sun', auto: 'ph-circle-half' };
const THEME_LABELS = { dark: 'Thème sombre', light: 'Thème clair', auto: 'Thème automatique' };
// Couleur de la barre système : celle du fond de l'app (variable CSS --bg), lue une fois le thème appliqué
function syncThemeColor() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (bg) document.getElementById('metaThemeColor').content = bg;
}
function applyTheme(theme) {
  const resolved = resolveTheme(theme, !!darkQuery?.matches);
  const root = document.documentElement;
  root.classList.add('theme-anim');
  root.setAttribute('data-theme', resolved);
  root.toggleAttribute('data-black', resolved === 'dark' && !!settings.trueBlack);
  const themeBtn = document.getElementById('themeToggleBtn');
  themeBtn.innerHTML = `<i class="ph ${THEME_ICONS[theme] || THEME_ICONS.dark}"></i>`;
  themeBtn.setAttribute('aria-label', `${THEME_LABELS[theme] || THEME_LABELS.dark} (changer)`);
  themeBtn.title = THEME_LABELS[theme] || '';
  syncThemeColor();
  document.querySelectorAll('#themeChoice [data-theme-choice]').forEach(b => b.classList.toggle('active', b.dataset.themeChoice === theme));
  setTimeout(() => root.classList.remove('theme-anim'), 500);
  if (chartsInitialized) setTimeout(renderCharts, 100);
}
darkQuery?.addEventListener?.('change', () => {
  if (settings.theme === 'auto') { applyTheme('auto'); applyAccent(settings.accentPreset); renderAccentPresets(); }
});
function setTheme(theme) {
  settings.theme = theme;
  applyTheme(theme); applyAccent(settings.accentPreset); renderAccentPresets(); saveSettings();
}
function applyFontSize(sz) {
  // 16 → 100 % : on écrit un pourcentage pour suivre la taille de texte du système ; jamais sous 100 %
  sz = Math.min(22, Math.max(16, Number(sz) || 16));
  document.documentElement.style.fontSize = (sz / 16 * 100) + '%';
  const preview = document.getElementById('fontSizePreview');
  if (preview) preview.textContent = sz + 'px';
  const slider = document.getElementById('fontSizeSlider');
  if (slider) slider.value = sz;
}

// Couleurs dynamiques d'Android 12+ (Material You), lues une fois par le plugin natif ZenithTheme
let systemColors = null;
async function loadSystemColors() {
  try {
    const c = await NativePlugins.ZenithTheme?.getColors?.();
    if (c?.supported && c.accent) systemColors = c;
  } catch (e) {}
  renderAccentPresets();
  if (settings.accentPreset === 'system') applyAccent('system');
}
function accentHsl(presetIdx, isDark) {
  if (presetIdx === 'system' && systemColors) return accentFromHex(systemColors.accent, isDark);
  const preset = ACCENT_PRESETS[presetIdx] || ACCENT_PRESETS[0];
  return isDark ? preset.dark : preset.light;
}
function applyAccent(presetIdx) {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const [h, s, l] = accentHsl(presetIdx, isDark);
  document.documentElement.style.setProperty('--accent-h', h);
  document.documentElement.style.setProperty('--accent-s', s + '%');
  document.documentElement.style.setProperty('--accent-l', l + '%');
  // Texte posé sur l'accent : blanc ou encre sombre selon le meilleur contraste
  document.documentElement.style.setProperty('--on-accent', onAccentColor(h, s, l));
  document.querySelectorAll('.accent-preset').forEach(el => {
    el.classList.toggle('active', el.dataset.i === String(presetIdx));
  });
}
function renderAccentPresets() {
  const container = document.getElementById('accentPresets');
  if (!container) return;
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const dot = (key, label, [h, s, l], extra = '') => `<button class="accent-preset ${String(settings.accentPreset) === String(key) ? 'active' : ''} ${extra}"
      style="background:hsl(${h},${s}%,${l}%)" data-act="accent" data-i="${key}" aria-label="${label}" title="${label}"></button>`;
  const names = ['Orange', 'Cyan', 'Vert', 'Rose', 'Violet', 'Orange profond'];
  container.innerHTML = (systemColors ? dot('system', 'Couleurs du téléphone (Material You)', accentHsl('system', isDark), 'system') : '')
    + ACCENT_PRESETS.map((p, i) => dot(i, names[i] || `Couleur ${i + 1}`, isDark ? p.dark : p.light)).join('');
}
const selectAccentPreset = (i) => {
  settings.accentPreset = i;
  applyAccent(i);
  renderAccentPresets();
  saveSettings();
};

// ===================== INDEXEDDB =====================
// Migrations numérotées : la migration N fait passer la base de la version N-1 à N.
// Pour changer le schéma : ajouter une entrée ici et augmenter DB_VERSION (jamais modifier une migration publiée).
const SYNCED_STORES = ['tasks', 'notes', 'sessions'];
const DB_MIGRATIONS = {
  1: (db) => {
    for (const name of SYNCED_STORES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
  },
  2: (db) => {
    if (!db.objectStoreNames.contains('backups')) db.createObjectStore('backups', { keyPath: 'id' });
  },
  // 3 (3.5.0) : horodatage updatedAt (ISO) et deletedAt sur tâches, notes et sessions
  3: async (db, tx) => {
    const normalize = { tasks: normalizeTask, notes: normalizeNote, sessions: normalizeSession };
    for (const name of SYNCED_STORES) {
      let cursor = await tx.objectStore(name).openCursor();
      while (cursor) { await cursor.update(normalize[name](cursor.value)); cursor = await cursor.continue(); }
    }
  }
};

async function openDatabase() {
  try {
    db = await idb.openDB(DB_NAME, DB_VERSION, {
      async upgrade(db, oldVersion, newVersion, tx) {
        for (let v = oldVersion + 1; v <= newVersion; v++) await DB_MIGRATIONS[v]?.(db, tx);
      }
    });
  } catch(e) { console.warn('IndexedDB open failed:', e); db = null; }
}

async function dbGetAll(store) {
  if (!db) return [];
  try { return await db.getAll(store); } catch(e) { return []; }
}

// Chaque écriture d'une tâche, note ou session met à jour son horodatage :
// c'est ce qui dira quelle version garder quand deux appareils seront synchronisés.
function stamp(store, item) {
  if (SYNCED_STORES.includes(store)) { item.updatedAt = nowIso(); item.deletedAt = null; }
  return item;
}

async function dbPut(store, item) {
  if (!db) return;
  try { await db.put(store, stamp(store, item)); } catch(e) { console.warn('dbPut error', e); }
  markDataChanged(store);
}

// Suppression logique : l'élément reste en base avec deletedAt (pour que la suppression
// se propage à la synchro), il est masqué partout et effacé pour de bon après 30 jours.
async function dbDelete(store, id) {
  if (!db) return;
  try {
    if (SYNCED_STORES.includes(store)) {
      const cur = await db.get(store, id);
      if (cur) { const t = nowIso(); await db.put(store, { ...cur, updatedAt: t, deletedAt: t }); }
    } else {
      await db.delete(store, id);
    }
  } catch(e) { console.warn('dbDelete error', e); }
  markDataChanged(store);
}

async function dbClear(store) {
  if (!db) return;
  try { await db.clear(store); } catch(e) {}
  markDataChanged(store);
}

async function dbBulkPut(store, items) {
  if (!db) return;
  const tx = db.transaction(store, 'readwrite');
  await Promise.all(items.map(item => tx.store.put(stamp(store, item))));
  await tx.done;
  markDataChanged(store);
}

// Remplace tout le contenu d'un store (import « remplacer », restauration) :
// sans le clear, les anciens éléments absents du fichier réapparaissaient au rechargement.
async function dbReplaceAll(store, items) {
  if (!db) return;
  const tx = db.transaction(store, 'readwrite');
  await tx.store.clear();
  await Promise.all(items.map(item => tx.store.put(item)));
  await tx.done;
  markDataChanged(store);
}

async function loadAllData() {
  let [t, n, se] = await Promise.all([
    dbGetAll('tasks'),
    dbGetAll('notes'),
    dbGetAll('sessions')
  ]);
  await purgeTombstones({ tasks: t, notes: n, sessions: se });
  // Les éléments supprimés (deletedAt) restent en base mais ne sont jamais chargés.
  const alive = x => !x.deletedAt;
  // Complète les champs ajoutés par les nouvelles versions (quadrant, checklist des notes…)
  tasks = t.filter(alive).map(normalizeTask);
  notes = n.filter(alive).map(normalizeNote);
  sessions = se.filter(alive);
  // Restore manual sort order (sortOrder field, ascending)
  tasks.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
}

// Efface pour de bon les suppressions de plus de 30 jours
async function purgeTombstones(all) {
  if (!db) return;
  for (const [store, items] of Object.entries(all)) {
    const old = items.filter(x => isExpiredTombstone(x));
    if (!old.length) continue;
    try {
      const tx = db.transaction(store, 'readwrite');
      await Promise.all(old.map(x => tx.store.delete(x.id)));
      await tx.done;
    } catch (e) { console.warn('[db] purge', e); }
  }
}

// ===================== FUSE.JS =====================
function buildFuseIndexes() {
  fuseTasksInstance = new Fuse(tasks, {
    keys: ['title', 'notes', 'category', 'tags'],
    threshold: 0.35, includeMatches: true, minMatchCharLength: 2
  });
}

const debouncedRenderTasks = debounce(() => renderTasks(), 150);

// ===================== ÉTAT VIDE =====================
// Un seul composant pour tous les écrans vides : icône Phosphor, une phrase, un bouton d'action facultatif.
// `action` = clé de ACTIONS (data-act) ; `data` = attributs data-* passés à l'action. Tout le texte est échappé.
function emptyState({ icon = 'tray', text = '', actionLabel = '', action = '', data = {}, compact = false } = {}) {
  const attrs = Object.entries(data).map(([k, v]) => ` data-${escHtml(k)}="${escHtml(v)}"`).join('');
  const btn = actionLabel && action
    ? `<button type="button" class="btn-ghost" data-act="${escHtml(action)}"${attrs}><i class="ph ph-plus"></i> ${escHtml(actionLabel)}</button>`
    : '';
  return `<div class="empty-state${compact ? ' compact' : ''}"><div class="empty-icon"><i class="ph ${escHtml(icon.startsWith('ph-') ? icon : 'ph-' + icon)}"></i></div><p>${escHtml(text)}</p>${btn}</div>`;
}

// ===================== NAVIGATION =====================
const MORE_TABS = ['notes', 'dashboard'];   // onglets rangés derrière « Plus » sur mobile
function navigateTo(tab) {
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const panel = document.getElementById('panel-' + tab);
  if (!panel) return;
  panel.classList.add('active');
  document.querySelector(`.nav-item[data-tab="${tab}"]`)?.classList.add('active');
  document.getElementById('navMoreBtn')?.classList.toggle('active', MORE_TABS.includes(tab));
  if (anime) anime({ targets: panel, opacity:[0,1], translateY:[10,0], duration:280, easing:'easeOutCubic' });
  const fab = document.getElementById('fabBtn');
  const showFab = ['today','tasks','notes','agenda'].includes(tab);
  fab.style.opacity = showFab ? '1' : '0';
  fab.style.transform = showFab ? 'scale(1)' : 'scale(0.7)';
  fab.style.pointerEvents = showFab ? 'all' : 'none';
  settings.activeTab = tab;
  if (tab === 'today') renderToday();
  if (tab === 'dashboard') renderDashboard();
  if (tab === 'agenda') { renderAgenda(); gcalRefresh(); }
  if (tab === 'pomodoro') { renderPomoHistory(); updatePomoTaskSelect(); }
  saveSettings();
}

document.querySelectorAll('.nav-item[data-tab]').forEach(btn => btn.addEventListener('click', () => navigateTo(btn.dataset.tab)));

// Feuille « Plus » : Notes et Stats (sur mobile, 5 entrées dans la barre du bas) ; les réglages = engrenage de l'en-tête
document.getElementById('navMoreBtn').addEventListener('click', () => openModal('moreModal'));
document.querySelectorAll('[data-more-tab]').forEach(btn => btn.addEventListener('click', () => {
  closeModal('moreModal');
  navigateTo(btn.dataset.moreTab);
}));

// ===================== MODAL =====================
// Fenêtres : le focus va dans la fenêtre à l'ouverture, y reste (Tab), Échap ferme,
// et le focus revient sur le bouton qui l'a ouverte.
const modalOpeners = {};
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const closeModal = function(id) {
  document.getElementById(id).classList.remove('open');
  if (!document.querySelector('.modal-overlay.open')) document.body.style.overflow = '';
  const opener = modalOpeners[id]; delete modalOpeners[id];
  if (opener?.isConnected) opener.focus({ preventScroll: true });
}
function openModal(id) {
  const mo = document.getElementById(id);
  modalOpeners[id] = document.activeElement;
  mo.classList.add('open');
  document.body.style.overflow = 'hidden';
  // Sur mobile on ne force pas le clavier : on vise le bouton de fermeture
  setTimeout(() => mo.querySelector('.sheet-close-btn, #closeSettingsBtn')?.focus({ preventScroll: true }) || mo.querySelector(FOCUSABLE)?.focus({ preventScroll: true }), 60);
}
document.addEventListener('keydown', e => {
  const mo = [...document.querySelectorAll('.modal-overlay.open')].pop();
  if (!mo) return;
  if (e.key === 'Escape') { e.preventDefault(); closeModal(mo.id); return; }
  if (e.key !== 'Tab') return;
  const list = [...mo.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
  if (!list.length) return;
  const first = list[0], last = list[list.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
document.querySelectorAll('.modal-overlay').forEach(mo => {
  mo.addEventListener('click', e => { if (e.target === mo) closeModal(mo.id); });
});

// ===================== DRAWER =====================
document.getElementById('filterDrawerBtn').addEventListener('click', () => {
  updateDrawerTagFilters();
  document.getElementById('filterDrawer').classList.add('open');
  document.getElementById('drawerOverlay').classList.add('open');
});
document.getElementById('closeDrawerBtn').addEventListener('click', closeDrawer);
document.getElementById('drawerOverlay').addEventListener('click', closeDrawer);
function closeDrawer() {
  document.getElementById('filterDrawer').classList.remove('open');
  document.getElementById('drawerOverlay').classList.remove('open');
}
document.querySelectorAll('[data-filter-p]').forEach(cb => {
  cb.addEventListener('change', () => {
    settings.filterPriority = Array.from(document.querySelectorAll('[data-filter-p]:checked')).map(c => c.dataset.filterP);
    renderTasks(); saveSettings();
  });
});
document.getElementById('filterCategory').addEventListener('change', e => { settings.filterCategory = e.target.value; renderTasks(); saveSettings(); });
document.getElementById('filterStatus').addEventListener('change', e => { settings.filterStatus = e.target.value; renderTasks(); saveSettings(); });
document.getElementById('resetFiltersBtn').addEventListener('click', () => {
  settings.filterPriority = ['high','med','low'];
  settings.filterCategory = '';
  settings.filterStatus = '';
  settings.filterTags = [];
  document.querySelectorAll('[data-filter-p]').forEach(cb => cb.checked = true);
  document.getElementById('filterCategory').value = '';
  document.getElementById('filterStatus').value = '';
  updateDrawerTagFilters();
  renderTasks(); saveSettings(); closeDrawer();
  showToast('<i class="ph ph-check" style="font-size:13px"></i> Filtres réinitialisés');
});

function updateDrawerTagFilters() {
  const allTags = [...new Set(tasks.flatMap(t => t.tags || []))].sort();
  const container = document.getElementById('drawerTagFilters');
  if (!allTags.length) {
    container.innerHTML = '<span style="font-size:var(--fs-sm);color:var(--text-3)">Aucun tag défini</span>';
    return;
  }
  container.innerHTML = allTags.map(tag =>
    `<span class="chip ${settings.filterTags.includes(tag) ? 'active' : ''}" data-tag="${escHtml(tag)}" data-act="tagFilter">#${escHtml(tag)}</span>`
  ).join('');
}
const toggleTagFilter = (tag) => {
  const idx = settings.filterTags.indexOf(tag);
  if (idx === -1) settings.filterTags.push(tag);
  else settings.filterTags.splice(idx, 1);
  updateDrawerTagFilters();
  renderTasks(); saveSettings();
};

// ===================== FAB =====================
document.getElementById('fabBtn').addEventListener('click', () => {
  if (anime) anime({ targets:'#fabBtn', rotate:[0,90,0], duration:350, easing:'easeOutBack' });
  if (settings.activeTab === 'today') openAssistant(todayStr());
  else if (settings.activeTab === 'tasks') openAssistant();
  else if (settings.activeTab === 'agenda') openAssistant(agendaState.date);
  else if (settings.activeTab === 'notes') openNoteModal();
});

// ===================== ASSISTANT (bouton +) =====================
// On écrit (ou on dicte avec le micro du clavier) ; le texte est nettoyé (cleanDictation) puis Groq découpe
// en tâches + sous-tâches (ménage → aspirateur, lave-vaisselle), devine date, heure, priorité et case de la
// matrice, et pose au plus 3 questions avec réponses en un geste (choices). Aperçu modifiable avant de créer.
// Sans clé ou hors ligne : découpage local (localPlan). « Ce que l'IA a compris » montre le texte envoyé.
const ASST_MAX_QUESTIONS = 3;
const asst = { history: [], plan: null, questions: 0, presetDate: null, busy: false, source: 'local', rec: null, choices: [], debug: null };

function openAssistant(presetDate = null) {
  Object.assign(asst, { history: [], plan: null, questions: 0, presetDate, busy: false, choices: [], debug: null });
  document.getElementById('asstInput').value = '';
  renderAssistant();
  openModal('assistantModal');
  // Le champ prend le focus : le clavier s'ouvre avec son micro (dictée Google) à portée de pouce
  setTimeout(() => document.getElementById('asstInput').focus({ preventScroll: true }), 90);
}
function asstCategories() { return taskCategories(); }
function renderAssistant() {
  const chat = document.getElementById('asstChat');
  chat.innerHTML = asst.history.map(t => `<div class="asst-bubble ${t.role}">${t.role === 'assistant' ? '<i class="ph ph-sparkle" aria-hidden="true"></i>' : ''}<span>${escHtml(t.content)}</span></div>`).join('')
    + (asst.busy ? '<div class="asst-bubble assistant busy"><i class="ph ph-sparkle" aria-hidden="true"></i><span>Je réfléchis…</span></div>' : '');
  const input = document.getElementById('asstInput');
  const waitingAnswer = asst.history.at(-1)?.role === 'assistant';
  // Réponses en un geste sous la dernière question
  if (waitingAnswer && !asst.busy && asst.choices.length) {
    chat.insertAdjacentHTML('beforeend', `<div class="asst-choices" role="group" aria-label="Réponses rapides">${asst.choices.map((c, i) =>
      `<button class="chip asst-choice" type="button" data-choice="${i}"><span>${escHtml(c)}</span></button>`).join('')}</div>`);
  }
  input.placeholder = waitingAnswer ? 'Ta réponse…' : asst.plan ? 'Ajouter ou corriger quelque chose…' : 'Dis ou écris ce que tu dois faire… ex. « Ménage demain matin : aspirateur, lave-vaisselle »';
  document.getElementById('asstSend').disabled = asst.busy || !input.value.trim();
  document.querySelector('#asstSend span').textContent = waitingAnswer ? 'Répondre' : asst.plan ? 'Mettre à jour' : 'Analyser';
  const hint = document.getElementById('asstHint');
  const mic = micMode();
  document.getElementById('asstMic').style.display = mic ? '' : 'none';
  hint.textContent = !groqConfig.key
    ? 'Sans clé Groq (Paramètres › IA Groq), découpage simple : « Titre : élément, élément ». Dicte avec le micro du clavier.'
    : 'Dicte avec le micro du clavier Google, relis, puis Analyser. Tu peux tout dire d\'un coup : « ménage demain, aspirateur et vaisselle ».';
  renderAssistantDebug();
  renderAssistantPreview();
}
// « Ce que l'IA a compris » : texte réellement envoyé, modèle, durée, réponse brute (tout échappé)
function renderAssistantDebug() {
  const box = document.getElementById('asstDebug');
  const d = asst.debug;
  if (!d) { box.hidden = true; return; }
  box.hidden = false;
  const label = asst.source === 'ai' ? `${d.model || 'Groq'} · ${(d.ms / 1000).toFixed(1)} s` : 'analyse locale (sans IA)';
  let raw = d.raw || '';
  try { raw = JSON.stringify(JSON.parse(raw), null, 2); } catch { /* texte brut */ }
  document.getElementById('asstDebugBody').innerHTML = `
    <div class="asst-debug-row"><span class="asst-debug-k">Texte envoyé</span><span class="asst-debug-v">${escHtml(d.sent || '—')}</span></div>
    <div class="asst-debug-row"><span class="asst-debug-k">Moteur</span><span class="asst-debug-v">${escHtml(label)}</span></div>
    ${raw ? `<pre class="asst-debug-raw">${escHtml(raw)}</pre>` : ''}`;
}
function renderAssistantPreview() {
  const box = document.getElementById('asstPreview');
  const plan = asst.plan;
  const create = document.getElementById('asstCreateBtn');
  if (!plan?.tasks.length) { box.innerHTML = ''; create.style.display = 'none'; return; }
  const prio = p => ['high', 'med', 'low'].map(v => `<option value="${v}" ${(p || 'med') === v ? 'selected' : ''}>${QA_PRIORITY[v]}</option>`).join('');
  box.innerHTML = `<div class="asst-preview-title">${plan.tasks.length > 1 ? `${plan.tasks.length} tâches` : 'Aperçu'} · modifie avant de créer</div>` + plan.tasks.map((t, i) => `
    <div class="asst-card" data-i="${i}">
      <div class="asst-card-head">
        <input class="input asst-title" data-f="title" value="" aria-label="Titre de la tâche">
        <button class="icon-btn asst-del" type="button" data-asst="delTask" data-i="${i}" aria-label="Retirer cette tâche"><i class="ph ph-trash"></i></button>
      </div>
      <div class="asst-fields">
        <input type="date" class="input" data-f="dueDate" aria-label="Date">
        <input type="time" class="input" data-f="dueTime" aria-label="Heure">
        <select class="input" data-f="priority" aria-label="Priorité">${prio(t.priority)}</select>
      </div>
      ${t.quadrant ? `<div class="asst-meta"><i class="ph ${QUADRANTS[t.quadrant].icon}"></i><span>${QUADRANTS[t.quadrant].label}</span></div>` : ''}
      <ul class="asst-subs">${t.subtasks.map((st, j) => `
        <li><i class="ph ph-check-square" aria-hidden="true"></i><input class="input asst-sub" data-j="${j}" aria-label="Sous-tâche ${j + 1}"><button class="icon-btn asst-sub-del" type="button" data-asst="delSub" data-i="${i}" data-j="${j}" aria-label="Retirer"><i class="ph ph-x"></i></button></li>`).join('')}
      </ul>
      <button class="asst-add-sub" type="button" data-asst="addSub" data-i="${i}"><i class="ph ph-plus"></i><span>Sous-tâche</span></button>
    </div>`).join('');
  // Valeurs posées en JS (jamais dans le HTML) : aucun échappement à gérer
  box.querySelectorAll('.asst-card').forEach(card => {
    const t = plan.tasks[Number(card.dataset.i)];
    card.querySelector('[data-f="title"]').value = t.title;
    card.querySelector('[data-f="dueDate"]').value = t.dueDate || '';
    card.querySelector('[data-f="dueTime"]').value = t.dueTime || '';
    card.querySelectorAll('.asst-sub').forEach(inp => { inp.value = t.subtasks[Number(inp.dataset.j)]; });
  });
  create.style.display = '';
  document.getElementById('asstCreateLabel').textContent = plan.tasks.length > 1 ? `Créer ${plan.tasks.length} tâches` : 'Créer la tâche';
}
async function assistantSend() {
  const input = document.getElementById('asstInput');
  const text = input.value.trim();
  if (!text || asst.busy) return;
  input.value = '';
  asst.history.push({ role: 'user', content: text });
  asst.busy = true; renderAssistant();
  const allowQuestion = asst.questions < ASST_MAX_QUESTIONS;
  const { plan, source, error, debug } = await assistantPlan(asst.history, { categories: asstCategories(), allowQuestion });
  asst.busy = false; asst.source = source; asst.debug = debug || null; asst.choices = [];
  if (asst.presetDate) plan.tasks.forEach(t => { if (!t.dueDate) t.dueDate = asst.presetDate; });
  if (plan.tasks.length) asst.plan = plan;
  if (source === 'ai' && plan.question && allowQuestion) {
    asst.questions++; asst.history.push({ role: 'assistant', content: plan.question });
    asst.choices = plan.choices || [];
  }
  if (error) showToast({ icon: 'ph-warning', title: 'Analyse locale', detail: error });
  renderAssistant();
  if (asst.history.at(-1)?.role === 'assistant') input.focus({ preventScroll: true });
}
async function assistantCreate() {
  const plan = asst.plan;
  if (!plan?.tasks.length) return;
  const created = [];
  for (const t of plan.tasks) {
    if (!t.title.trim()) continue;
    const task = normalizeTask({
      id: uid(), title: t.title.trim(), priority: t.priority || 'med', category: t.category || 'Autre', tags: t.tags, notes: t.notes,
      dueDate: t.dueDate, dueTime: t.dueTime, recurrence: t.recurrence, quadrant: t.quadrant, createdAt: todayStr(), sortOrder: -1,
      subtasks: t.subtasks.filter(x => x.trim()).map(text => ({ id: uid(), text: text.trim(), done: false }))
    });
    tasks.unshift(task); created.push(task);
    await dbPut('tasks', task);
  }
  closeModal('assistantModal');
  buildFuseIndexes(); renderTasks(); renderAgenda(); updatePomoTaskSelect(); renderDashboard();
  SoundBank.playUi('tick');
  const first = created[0];
  const subs = created.reduce((n, t) => n + t.subtasks.length, 0);
  showUndoToast({
    icon: asst.source === 'ai' ? 'ph-sparkle' : 'ph-check',
    title: created.length > 1 ? `${created.length} tâches ajoutées` : first.title,
    detail: [created.length > 1 ? created.map(t => t.title).join(', ') : 'Ajoutée', subs ? `${subs} sous-tâche${subs > 1 ? 's' : ''}` : '', first.dueDate ? fmtDayShort(first.dueDate) : ''].filter(Boolean).join(' · ')
  }, async () => {
    const ids = new Set(created.map(t => t.id));
    tasks = tasks.filter(t => !ids.has(t.id));
    for (const t of created) await dbDelete('tasks', t.id);
    buildFuseIndexes(); renderTasks(); renderAgenda(); updatePomoTaskSelect();
  });
}

// ── Dictée : Whisper (Groq) si clé + micro, sinon reconnaissance vocale du navigateur ──
function micMode() {
  if (groqConfig.key && navigator.mediaDevices?.getUserMedia && window.MediaRecorder) return 'whisper';
  if (window.SpeechRecognition || window.webkitSpeechRecognition) return 'browser';
  return null;
}
function setMicState(state) {
  const btn = document.getElementById('asstMic');
  btn.classList.toggle('recording', state === 'recording');
  btn.classList.toggle('is-busy', state === 'busy');
  btn.setAttribute('aria-pressed', state === 'recording' ? 'true' : 'false');
  document.getElementById('asstMicLabel').textContent = state === 'recording' ? 'Terminer' : state === 'busy' ? 'Écoute…' : 'Dicter';
}
// La dictée est déposée dans le champ pour relecture : jamais d'envoi automatique
function appendDictation(text) {
  if (!text) return;
  const input = document.getElementById('asstInput');
  input.value = (input.value.trim() ? input.value.trim() + ' ' : '') + text;
  renderAssistant();
  input.focus({ preventScroll: true });
  input.setSelectionRange(input.value.length, input.value.length);
  showToast({ icon: 'ph-microphone', title: 'Dictée ajoutée', detail: 'Relis ou corrige, puis Analyser' });
}
async function toggleDictation() {
  if (asst.rec) { asst.rec.stop(); return; }
  const mode = micMode();
  if (mode === 'browser') {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const r = new SR(); r.lang = 'fr-FR'; r.interimResults = false; r.continuous = true;
    let said = '';
    r.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) said += e.results[i][0].transcript + ' '; };
    r.onerror = e => showToast({ icon: 'ph-microphone-slash', title: 'Micro indisponible', detail: e.error || 'Utilise le micro du clavier' });
    r.onend = () => { asst.rec = null; setMicState('idle'); appendDictation(said.trim()); };
    asst.rec = r; r.start(); setMicState('recording');
    return;
  }
  if (mode !== 'whisper') return;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { showToast({ icon: 'ph-microphone-slash', title: 'Micro refusé', detail: 'Autorise le micro, ou utilise celui du clavier' }); return; }
  const chunks = [];
  const mr = new MediaRecorder(stream);
  mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  mr.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    asst.rec = null; setMicState('busy');
    try {
      const text = await transcribe(new Blob(chunks, { type: mr.mimeType || 'audio/webm' }));
      setMicState('idle');
      if (!text) { showToast({ icon: 'ph-microphone', title: 'Rien entendu', detail: 'Réessaie un peu plus près du micro' }); return; }
      appendDictation(text);
    } catch (e) {
      setMicState('idle');
      showToast({ icon: 'ph-warning', title: 'Transcription impossible', detail: e?.name === 'AbortError' ? 'Groq trop lent' : (e?.message || 'Réessaie') });
    }
  };
  // Sécurité : 2 minutes max
  setTimeout(() => { if (asst.rec === mr && mr.state === 'recording') mr.stop(); }, 120000);
  asst.rec = mr; mr.start(); setMicState('recording');
}

function initAssistant() {
  const input = document.getElementById('asstInput');
  input.addEventListener('input', () => { document.getElementById('asstSend').disabled = asst.busy || !input.value.trim(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); assistantSend(); } });
  document.getElementById('asstSend').addEventListener('click', assistantSend);
  document.getElementById('asstMic').addEventListener('click', toggleDictation);
  document.getElementById('asstCreateBtn').addEventListener('click', assistantCreate);
  document.getElementById('asstChat').addEventListener('click', e => {
    const b = e.target.closest('[data-choice]'); if (!b || asst.busy) return;
    const choice = asst.choices[Number(b.dataset.choice)]; if (!choice) return;
    input.value = choice;
    assistantSend();
  });
  document.getElementById('asstManualBtn').addEventListener('click', () => {
    const t = asst.plan?.tasks[0];
    closeModal('assistantModal');
    openTaskModal(null, t?.dueDate || asst.presetDate);
    if (t) {
      document.getElementById('taskTitleInput').value = t.title;
    }
  });
  const box = document.getElementById('asstPreview');
  box.addEventListener('input', e => {
    const card = e.target.closest('.asst-card'); if (!card || !asst.plan) return;
    const t = asst.plan.tasks[Number(card.dataset.i)];
    if (e.target.classList.contains('asst-sub')) t.subtasks[Number(e.target.dataset.j)] = e.target.value;
    else if (e.target.dataset.f) t[e.target.dataset.f] = e.target.value || null;
    if (e.target.dataset.f === 'title') t.title = e.target.value;
  });
  box.addEventListener('change', e => { if (e.target.dataset.f === 'priority') { const t = asst.plan.tasks[Number(e.target.closest('.asst-card').dataset.i)]; t.priority = e.target.value; } });
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-asst]'); if (!b || !asst.plan) return;
    const i = Number(b.dataset.i), t = asst.plan.tasks[i];
    if (b.dataset.asst === 'delTask') asst.plan.tasks.splice(i, 1);
    else if (b.dataset.asst === 'delSub') t.subtasks.splice(Number(b.dataset.j), 1);
    else if (b.dataset.asst === 'addSub') { t.subtasks.push(''); renderAssistantPreview(); [...box.querySelectorAll(`.asst-card[data-i="${i}"] .asst-sub`)].at(-1)?.focus(); return; }
    else return;
    renderAssistantPreview();
  });
}

// ===================== TAG INPUT WIDGET =====================
function initTagsInput(wrapId, inputId, tagsArray, onChange) {
  const wrap = document.getElementById(wrapId);
  const input = document.getElementById(inputId);
  if (!wrap || !input) return;

  function renderPills() {
    wrap.querySelectorAll('.tag-pill').forEach(p => p.remove());
    tagsArray.forEach((tag, i) => {
      const pill = document.createElement('span');
      pill.className = 'tag-pill';
      pill.innerHTML = `${escHtml(tag)}<button class="tag-pill-del" data-i="${i}">×</button>`;
      wrap.insertBefore(pill, input);
    });
    wrap.querySelectorAll('.tag-pill-del').forEach(btn => {
      btn.addEventListener('click', () => {
        tagsArray.splice(parseInt(btn.dataset.i), 1);
        renderPills(); if (onChange) onChange();
      });
    });
  }

  function addTag(val) {
    const trimmed = val.trim().toLowerCase().replace(/[^a-z0-9àâäéèêëîïôùûüÿ\-_]/g, '');
    if (!trimmed || tagsArray.includes(trimmed)) return;
    tagsArray.push(trimmed);
    renderPills(); input.value = ''; if (onChange) onChange();
  }

  input.addEventListener('keydown', e => {
    if (['Enter','Tab',','].includes(e.key) && input.value.trim()) {
      e.preventDefault(); addTag(input.value);
    }
    if (e.key === 'Backspace' && !input.value && tagsArray.length) {
      tagsArray.pop(); renderPills(); if (onChange) onChange();
    }
  });
  input.addEventListener('blur', () => { if (input.value.trim()) addTag(input.value); });
  wrap.addEventListener('click', () => input.focus());
  renderPills();
}

// ===================== TASKS =====================
function openTaskModal(task = null, presetDate = null) {
  const isEdit = !!task;
  document.getElementById('taskDueDateInput').value = isEdit ? (task.dueDate || '') : (presetDate || '');
  document.getElementById('taskDueTimeInput').value = isEdit ? (task.dueTime || '') : '';
  document.getElementById('taskDurationInput').value = String(isEdit ? (task.duration || 30) : 30);
  document.getElementById('taskRecurrenceInput').value = isEdit ? (task.recurrence || '') : '';
  document.getElementById('gcalPushRow').style.display = calOn() ? 'flex' : 'none';
  document.getElementById('taskGcalPush').checked = isEdit ? !!linkedEventId(task) : false;
  document.getElementById('taskGcalPushLabel').textContent = isEdit && linkedEventId(task) ? `Synchronisée avec ${CAL_NAME}` : `Ajouter à ${CAL_NAME}`;
  document.getElementById('taskModalTitle').innerHTML = isEdit
    ? '<i class="ph ph-pencil-simple"></i> Modifier la tâche'
    : '<i class="ph ph-sparkle"></i> Nouvelle tâche';
  document.getElementById('taskEditId').value = isEdit ? task.id : '';
  document.getElementById('taskTitleInput').value = isEdit ? task.title : '';
  document.getElementById('taskCategoryInput').value = isEdit ? task.category : 'Travail';
  document.getElementById('taskNotesInput').value = isEdit ? (task.notes || '') : '';
  document.getElementById('deleteTaskBtn').style.display = isEdit ? 'flex' : 'none';
  currentPriority = isEdit ? task.priority : 'high';
  document.querySelectorAll('.priority-btn').forEach(b => b.classList.toggle('active', b.dataset.p === currentPriority));
  editSubtasks = isEdit ? JSON.parse(JSON.stringify(task.subtasks || [])) : [];
  editTaskTags = isEdit ? [...(task.tags || [])] : [];
  currentQuadrant = isEdit ? (task.quadrant || null) : null;
  renderQuadrantPicker();
  document.getElementById('taskToNoteBtn').style.display = isEdit ? 'flex' : 'none';
  renderSubtasksEditor();
  initTagsInput('taskTagsWrap', 'taskTagInput', editTaskTags);
  openModal('taskModal');
  setTimeout(() => document.getElementById('taskTitleInput').focus(), 420);
}

document.querySelectorAll('#dueQuick .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    const t = todayStr();
    const map = { today: t, tomorrow: addDays(t, 1), nextweek: addDays(t, 7 - ((parseKey(t).getDay() + 6) % 7)), none: '' };
    document.getElementById('taskDueDateInput').value = map[chip.dataset.due];
    if (chip.dataset.due === 'none') document.getElementById('taskDueTimeInput').value = '';
    renderQuadrantPicker();
  });
});

document.querySelectorAll('.priority-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    currentPriority = btn.dataset.p;
    document.querySelectorAll('.priority-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    renderQuadrantPicker();
    if (anime) anime({ targets: btn, scale:[1.08,1], duration:200, easing:'easeOutBack' });
  });
});

// ── Éditeur de checklist (sous-tâches d'une tâche, cases d'une note) ──
// Appui long (ou double-clic) sur le texte d'un élément pour le modifier.
const CHECKLIST_EDITORS = {
  task: { list: () => editSubtasks,      el: 'subtasksList' },
  note: { list: () => editNoteChecklist, el: 'noteChecklistList' }
};
function renderChecklistEditor(kind) {
  const cfg = CHECKLIST_EDITORS[kind];
  document.getElementById(cfg.el).innerHTML = cfg.list().map((st,i) => `
    <div class="subtask-item">
      <div class="subtask-check ${st.done?'checked':''}" data-act="editSubToggle" data-kind="${kind}" data-i="${i}">${st.done?'<i class="ph-fill ph-check" style="font-size:10px"></i>':''}</div>
      <div class="subtask-text ${st.done?'done':''}" data-longpress="edit:${kind}:${i}" title="Appui long pour modifier">${escHtml(st.text)}</div>
      <button class="subtask-del" data-act="editSubEdit" data-kind="${kind}" data-i="${i}" aria-label="Modifier"><i class="ph ph-pencil-simple" style="font-size:14px"></i></button>
      <button class="subtask-del" data-act="editSubRemove" data-kind="${kind}" data-i="${i}" aria-label="Supprimer"><i class="ph ph-x-circle" style="font-size:14px"></i></button>
    </div>`).join('');
}
function renderSubtasksEditor() { renderChecklistEditor('task'); }
const wToggleEditSub = (kind, i) => { const l = CHECKLIST_EDITORS[kind].list(); l[i].done = !l[i].done; renderChecklistEditor(kind); };
const wRemoveEditSub = (kind, i) => { CHECKLIST_EDITORS[kind].list().splice(i,1); renderChecklistEditor(kind); };
const wEditSubInline = (kind, i) => {
  const el = document.querySelector(`#${CHECKLIST_EDITORS[kind].el} [data-longpress="edit:${kind}:${i}"]`);
  if (el) handleLongPress(el);
};
function bindChecklistAdd(kind, inputId, btnId) {
  document.getElementById(btnId).addEventListener('click', () => {
    const inp = document.getElementById(inputId);
    const val = inp.value.trim(); if (!val) return;
    CHECKLIST_EDITORS[kind].list().push({ id: uid(), text: val, done: false });
    inp.value = ''; renderChecklistEditor(kind); inp.focus();
  });
  document.getElementById(inputId).addEventListener('keydown', e => { if (e.key==='Enter') { e.preventDefault(); document.getElementById(btnId).click(); } });
}
bindChecklistAdd('task', 'subtaskInput', 'addSubtaskBtn');
bindChecklistAdd('note', 'noteChecklistInput', 'addNoteChecklistBtn');

// ── Matrice d'Eisenhower ──
// Sans choix explicite, classement automatique (autoQuadrant, core.js).
function taskQuadrant(t) { return t.quadrant || autoQuadrant(t); }

function renderQuadrantPicker() {
  const auto = { priority: currentPriority, dueDate: document.getElementById('taskDueDateInput').value || null };
  const autoQ = autoQuadrant(auto);
  document.getElementById('quadrantPicker').innerHTML =
    `<button type="button" class="quad-pick auto ${currentQuadrant===null?'active':''}" data-q="">
       <i class="ph ph-magic-wand"></i> Auto <small>(${QUADRANTS[autoQ].label})</small></button>` +
    QUADRANT_KEYS.map(k => `<button type="button" class="quad-pick q-${k} ${currentQuadrant===k?'active':''}" data-q="${k}">
       <i class="ph ${QUADRANTS[k].icon}"></i> ${QUADRANTS[k].label}<small>${QUADRANTS[k].hint}</small></button>`).join('');
  document.querySelectorAll('#quadrantPicker .quad-pick').forEach(b => b.addEventListener('click', () => {
    currentQuadrant = b.dataset.q || null; renderQuadrantPicker();
  }));
}
document.getElementById('taskDueDateInput').addEventListener('change', () => renderQuadrantPicker());

// Lit le formulaire de tâche (null si le titre manque)
function collectTaskFromModal() {
  const title = document.getElementById('taskTitleInput').value.trim();
  if (!title) { showToast('<i class="ph ph-warning" style="font-size:13px"></i> Titre requis !'); return null; }
  const id = document.getElementById('taskEditId').value;
  const existing = tasks.find(t => t.id === id);
  const taskData = {
    id: id || uid(), title,
    priority: currentPriority,
    category: document.getElementById('taskCategoryInput').value,
    notes: document.getElementById('taskNotesInput').value.trim(),
    tags: [...editTaskTags],
    subtasks: editSubtasks,
    done: existing ? existing.done : false,
    createdAt: existing ? existing.createdAt : todayStr(),
    completedAt: existing ? existing.completedAt : null,
    sortOrder: existing ? existing.sortOrder : 9999,
    dueDate: document.getElementById('taskDueDateInput').value || null,
    dueTime: document.getElementById('taskDueTimeInput').value || null,
    duration: parseInt(document.getElementById('taskDurationInput').value) || 30,
    recurrence: document.getElementById('taskRecurrenceInput').value || null,
    gcalEventId: existing ? existing.gcalEventId : null,
    phoneEventId: existing ? existing.phoneEventId : null,
    gtaskId: existing ? existing.gtaskId : null,
    spawnedNext: existing ? !!existing.spawnedNext : false,
    quadrant: currentQuadrant,
    noteMeta: existing ? existing.noteMeta || null : null
  };
  if (!taskData.dueDate) { taskData.dueTime = null; taskData.recurrence = null; }
  taskData.subtasks = normalizeChecklist(taskData.subtasks);
  return taskData;
}

document.getElementById('saveTaskBtn').addEventListener('click', async () => {
  const taskData = collectTaskFromModal();
  if (!taskData) return;
  const id = document.getElementById('taskEditId').value;
  const wantGcal = calOn() && document.getElementById('taskGcalPush').checked;
  if (id) {
    const idx = tasks.findIndex(t => t.id === id);
    if (idx !== -1) tasks[idx] = taskData; else tasks.push(taskData);
  } else {
    tasks.push(taskData);
  }
  await dbPut('tasks', taskData);
  buildFuseIndexes(); renderTasks(); renderAgenda(); closeModal('taskModal'); updatePomoTaskSelect();
  if (wantGcal && taskData.dueDate) gcalPushTask(taskData);
  else if (calOn() && linkedEventId(taskData) && (!wantGcal || !taskData.dueDate)) gcalUnlinkTask(taskData);
  showToast(id ? '<i class="ph ph-check" style="font-size:13px"></i> Tâche mise à jour' : '<i class="ph ph-party" style="font-size:13px"></i> Tâche créée !');
});

document.getElementById('deleteTaskBtn').addEventListener('click', async () => {
  const id = document.getElementById('taskEditId').value;
  const task = tasks.find(t => t.id === id);
  if (!task) return;
  tasks = tasks.filter(t => t.id !== id);
  await dbDelete('tasks', id);
  buildFuseIndexes(); renderTasks(); renderAgenda(); closeModal('taskModal'); updatePomoTaskSelect();
  showUndoToast('<i class="ph ph-trash" style="font-size:13px"></i> Tâche supprimée', async () => {
    tasks.push(task);
    await dbPut('tasks', task);
    buildFuseIndexes(); renderTasks(); renderAgenda(); updatePomoTaskSelect();
    showToast('<i class="ph ph-arrow-counter-clockwise" style="font-size:13px"></i> Tâche restaurée !');
  });
});

function getFilteredTasks(searchVal = '') {
  let result;
  if (searchVal && fuseTasksInstance) {
    result = fuseTasksInstance.search(searchVal).map(r => r.item);
  } else {
    result = [...tasks];
  }
  result = result.filter(t => settings.filterPriority.includes(t.priority));
  if (settings.filterCategory) result = result.filter(t => t.category === settings.filterCategory);
  if (settings.filterStatus === 'active') result = result.filter(t => !t.done);
  if (settings.filterStatus === 'done') result = result.filter(t => t.done);
  if (settings.filterTags.length) result = result.filter(t => settings.filterTags.every(tag => (t.tags||[]).includes(tag)));
  const sort = settings.currentSort;
  if (sort === 'priority') { const o={high:0,med:1,low:2}; result.sort((a,b)=>o[a.priority]-o[b.priority]); }
  else if (sort === 'category') { result.sort((a,b)=>a.category.localeCompare(b.category)); }
  else if (sort === 'alpha') { result.sort((a,b)=>a.title.localeCompare(b.title)); }
  else if (sort === 'done') { result.sort((a,b)=>Number(a.done)-Number(b.done)); }
  else if (sort === 'due') { const k = t => (t.dueDate ? t.dueDate + (t.dueTime || '99:99') : '9999'); result.sort((a,b)=>Number(a.done)-Number(b.done) || k(a).localeCompare(k(b))); }
  return result;
}

// Checklist visible directement sur la carte (tâche ou note), façon Trello :
// on coche sans ouvrir la fiche, appui long sur un élément pour le modifier.
const CARD_CHECKLIST_MAX = 5;
function cardChecklistHtml(kind, owner, items) {
  if (!items?.length) return '';
  const key = kind + ':' + owner.id;
  const open = expandedCards.has(key);
  const shown = open ? items : items.slice(0, CARD_CHECKLIST_MAX);
  const rest = items.length - shown.length;
  const done = items.filter(s => s.done).length;
  return `<div class="card-checklist" data-act="noop">
    <div class="card-checklist-head"><i class="ph ph-check-square-offset"></i> ${done}/${items.length}
      <div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${Math.round(done/items.length*100)}%"></div></div></div>
    ${shown.map(st => `<div class="card-sub ${st.done?'done':''}">
      <div class="subtask-check ${st.done?'checked':''}" data-act="cardSub" data-kind="${kind}" data-owner="${escHtml(owner.id)}" data-sub="${escHtml(st.id)}">${st.done?'<i class="ph-fill ph-check" style="font-size:10px"></i>':''}</div>
      <span class="card-sub-text" data-longpress="card:${kind}:${owner.id}:${st.id}">${escHtml(st.text)}</span>
    </div>`).join('')}
    ${rest > 0 ? `<button class="card-sub-more" data-act="cardExpand" data-key="${escHtml(key)}">+ ${rest} autre${rest>1?'s':''}</button>`
      : (open && items.length > CARD_CHECKLIST_MAX ? `<button class="card-sub-more" data-act="cardExpand" data-key="${escHtml(key)}">Réduire</button>` : '')}
  </div>`;
}
function checklistOwner(kind, ownerId) {
  if (kind === 'task') { const t = tasks.find(x => x.id === ownerId); return t ? { item: t, list: t.subtasks, store: 'tasks' } : null; }
  const n = notes.find(x => x.id === ownerId); return n ? { item: n, list: n.checklist, store: 'notes' } : null;
}
async function saveChecklistOwner(kind, o) {
  if (kind === 'note') o.item.updatedAt = nowIso();
  await dbPut(o.store, o.item);
  if (kind === 'task') { renderTasks(); buildFuseIndexes(); } else renderNotes();
}
const wToggleCardSub = async (kind, ownerId, subId, event) => {
  event?.stopPropagation();
  const o = checklistOwner(kind, ownerId); if (!o) return;
  const st = o.list.find(s => s.id === subId); if (!st) return;
  st.done = !st.done;
  if (st.done) { SoundBank.playUi('tick'); haptic('light'); }
  await saveChecklistOwner(kind, o);
};
const wToggleCardExpand = key => {
  if (expandedCards.has(key)) expandedCards.delete(key); else expandedCards.add(key);
  if (key.startsWith('task:')) renderTasks(); else renderNotes();
};

function renderTasks() {
  const searchVal = document.getElementById('taskSearch').value;
  const filtered = getFilteredTasks(searchVal);
  const list = document.getElementById('taskList');
  const matrix = document.getElementById('taskMatrix');
  const empty = document.getElementById('taskEmptyState');
  const isMatrix = settings.tasksView === 'matrix';
  document.getElementById('tasksViewList').classList.toggle('active', !isMatrix);
  document.getElementById('tasksViewMatrix').classList.toggle('active', isMatrix);
  document.getElementById('sortChips').style.display = isMatrix ? 'none' : '';
  list.style.display = isMatrix ? 'none' : '';
  matrix.style.display = isMatrix ? '' : 'none';
  if (isMatrix) { empty.style.display = 'none'; renderMatrix(filtered); return; }
  if (!filtered.length) {
    list.innerHTML = '';
    empty.innerHTML = emptyState({ icon: 'clipboard-text', text: 'Aucune tâche pour l\'instant.', actionLabel: 'Ajouter une tâche', action: 'addTask' });
    empty.style.display = 'block'; return;
  }
  empty.style.display = 'none';
  const pIcons = { high:'ph-arrow-up', med:'ph-minus', low:'ph-arrow-down' };
  const pLabels = { high:'Haute', med:'Moyenne', low:'Basse' };
  const focusMins = focusMinutesByTask();
  list.innerHTML = filtered.map(t => {
    const tagsHtml = (t.tags||[]).map(tag => `<span class="task-tag">#${escHtml(tag)}</span>`).join('');
    return `<div class="task-item ${t.priority} ${t.done?'done':''}" data-id="${t.id}">
      <div class="task-check ${t.done?'checked':''}" id="chk-${t.id}" data-act="toggleTask" data-id="${escHtml(t.id)}" role="checkbox" aria-checked="${!!t.done}" aria-label="Terminer ${escHtml(t.title)}" tabindex="0">
        ${t.done?'<i class="ph-fill ph-check" style="font-size:11px"></i>':''}
      </div>
      <div class="task-body">
        <div class="task-title" data-act="openTask" data-id="${escHtml(t.id)}">${escHtml(t.title)}</div>
        <div class="task-meta">
          <span class="task-badge"><i class="ph-fill ${pIcons[t.priority]}" style="font-size:11px"></i> ${pLabels[t.priority]}</span>
          <span class="task-badge"><i class="ph ph-folder-simple" style="font-size:11px"></i> ${escHtml(t.category)}</span>
          ${t.dueDate?dueBadge(t):''}
          ${t.recurrence?`<span class="task-badge" title="Répétition"><i class="ph ph-repeat" style="font-size:11px"></i> ${RECURRENCE_LABELS[t.recurrence]}</span>`:''}
          ${linkedEventId(t)?`<span class="task-badge" title="Dans ${CAL_NAME}"><i class="ph ${PHONE_CAL ? 'ph-calendar-check' : 'ph-google-logo'}" style="font-size:11px"></i></span>`:''}
          ${t.notes?'<span class="task-badge"><i class="ph ph-paperclip" style="font-size:11px"></i> Note</span>':''}
          ${focusMins[t.id]?`<span class="task-badge focus-time" title="Temps de focus"><i class="ph ph-timer" style="font-size:11px"></i> ${fmtMinutes(focusMins[t.id])}</span>`:''}
        </div>
        ${tagsHtml?`<div class="task-tags-row">${tagsHtml}</div>`:''}
        ${cardChecklistHtml('task', t, t.subtasks)}
        <div class="task-date">${relDate(t.createdAt)}</div>
      </div>
      <div class="task-actions">
        ${t.done ? '' : `<button class="task-action-btn" data-act="focusTask" data-id="${escHtml(t.id)}" title="Lancer un focus" aria-label="Lancer un focus sur cette tâche"><i class="ph ph-timer" style="font-size:14px"></i></button>`}
        <button class="task-action-btn" data-act="openTask" data-id="${escHtml(t.id)}" aria-label="Modifier"><i class="ph ph-pencil-simple" style="font-size:14px"></i></button>
        ${settings.currentSort==='manual'?'<div class="task-drag-handle" title="Déplacer"><i class="ph ph-dots-six-vertical" style="font-size:16px"></i></div>':''}
      </div>
    </div>`;
  }).join('');
  if (anime) anime({ targets:'#taskList .task-item', opacity:[0,1], translateY:[10,0], delay:anime.stagger(30), duration:280, easing:'easeOutCubic' });
  if (settings.currentSort === 'manual' && Sortable) {
    // FIX 1 — Détruire l'instance précédente avant d'en créer une nouvelle
    if (_sortableInstance) {
      try { _sortableInstance.destroy(); } catch(e) {}
      _sortableInstance = null;
    }
    _sortableInstance = new Sortable(list, {
      animation: 200,
      ghostClass: 'sortable-ghost',
      dragClass: 'sortable-drag',
      handle: '.task-drag-handle',
      onStart: () => haptic('selection'),
      // ── Mobile touch fixes ──────────────────────────────
      delay: 120,                  // ms avant activation (évite conflit scroll)
      delayOnTouchOnly: true,      // délai uniquement sur touch
      touchStartThreshold: 3,      // pixels de tolérance
      forceFallback: true,         // utilise le fallback JS (plus fiable sur mobile)
      fallbackTolerance: 5,        // seuil de déplacement avant drop
      fallbackOnBody: true,        // attache le clone au body pour éviter clipping
      // ────────────────────────────────────────────────────
      onEnd: async () => {
        // Rebuild tasks array in new DOM order
        const ids = Array.from(list.querySelectorAll('.task-item')).map(el => el.dataset.id);
        const reordered = ids.map(id => tasks.find(t => t.id === id)).filter(Boolean);
        // Assign sortOrder based on new position
        reordered.forEach((t, i) => { t.sortOrder = i; });
        // Keep non-visible tasks (filtered out) at end
        const visibleIds = new Set(ids);
        tasks.forEach(t => { if (!visibleIds.has(t.id)) t.sortOrder = 9999; });
        tasks = [...reordered, ...tasks.filter(t => !visibleIds.has(t.id))];
        // Persist all reordered tasks to IDB
        await dbBulkPut('tasks', tasks);
      }
    });
  }
}

let _matrixSortables = [];
function renderMatrix(filtered) {
  const matrix = document.getElementById('taskMatrix');
  const active = filtered.filter(t => !t.done);
  const doneCount = filtered.length - active.length;
  matrix.innerHTML = QUADRANT_KEYS.map(k => {
    const items = active.filter(t => taskQuadrant(t) === k);
    return `<div class="quad q-${k}">
      <div class="quad-head"><i class="ph ${QUADRANTS[k].icon}"></i> <b>${QUADRANTS[k].label}</b> <span class="quad-count">${items.length}</span>
        <div class="quad-hint">${QUADRANTS[k].hint}</div></div>
      <div class="quad-list" data-q="${k}">${items.map(t => `
        <div class="quad-item ${t.priority}" data-id="${t.id}" data-act="openTask" data-id="${escHtml(t.id)}">
          <div class="task-check" data-act="toggleTask" data-id="${escHtml(t.id)}" id="chk-${t.id}" role="checkbox" aria-checked="false" aria-label="Terminer ${escHtml(t.title)}" tabindex="0"></div>
          <div class="quad-item-body"><div class="quad-item-title">${escHtml(t.title)}</div>
            ${t.dueDate ? dueBadge(t) : ''}${t.subtasks?.length ? `<span class="task-badge"><i class="ph ph-check-square-offset" style="font-size:11px"></i> ${t.subtasks.filter(s=>s.done).length}/${t.subtasks.length}</span>` : ''}
          </div>
        </div>`).join('') || '<div class="quad-empty">Glisse une tâche ici</div>'}</div>
    </div>`;
  }).join('') + `<div class="quad-foot"><i class="ph ph-info"></i> Glisse une tâche d'une case à l'autre pour la reclasser. Auto : priorité haute = important, échéance d'ici demain = urgent.${doneCount ? ` ${doneCount} tâche${doneCount>1?'s':''} terminée${doneCount>1?'s':''} masquée${doneCount>1?'s':''}.` : ''}</div>`;
  _matrixSortables.forEach(sb => { try { sb.destroy(); } catch(e) {} });
  _matrixSortables = [];
  matrix.querySelectorAll('.quad-list').forEach(el => {
    _matrixSortables.push(new Sortable(el, {
      group: 'eisenhower', animation: 180, draggable: '.quad-item',
      onStart: () => haptic('selection'),
      delay: 220, delayOnTouchOnly: true, touchStartThreshold: 4,
      forceFallback: true, fallbackOnBody: true, fallbackTolerance: 5,
      ghostClass: 'sortable-ghost',
      onAdd: async evt => {
        const task = tasks.find(t => t.id === evt.item.dataset.id);
        if (!task) return;
        task.quadrant = evt.to.dataset.q;
        // Une tâche classée « importante » remonte en priorité haute, et inversement
        if (['do','plan'].includes(task.quadrant) && task.priority !== 'high') task.priority = 'high';
        else if (['delegate','drop'].includes(task.quadrant) && task.priority === 'high') task.priority = 'med';
        await dbPut('tasks', task);
        showToast(`<i class="ph ${QUADRANTS[task.quadrant].icon}" style="font-size:13px"></i> ${QUADRANTS[task.quadrant].label}`);
        renderTasks();
      }
    }));
  });
}
document.getElementById('tasksViewList').addEventListener('click', () => { settings.tasksView = 'list'; saveSettings(); renderTasks(); });
document.getElementById('tasksViewMatrix').addEventListener('click', () => { settings.tasksView = 'matrix'; saveSettings(); renderTasks(); });

const wGetTask = id => tasks.find(t => t.id === id);
window.openTaskModal = openTaskModal;

// Micro-interaction de complétion (≤ 400 ms) : case qui se coche, titre barré, puis la ligne se replie
// si elle va quitter la liste. Aucune animation avec « réduire les animations ».
let completingUntil = 0;   // fin de l'animation en cours : renderToday attend jusque-là
function playCompleteAnim(row, collapse) {
  if (!row || reduceMotion() || row.classList.contains('completing')) return Promise.resolve(false);
  completingUntil = Date.now() + 420;
  const chk = row.querySelector('.task-check, .ag-check');
  if (chk) { chk.classList.add('checked'); chk.innerHTML = '<i class="ph-fill ph-check" style="font-size:11px"></i>'; }
  row.classList.add('completing');
  return new Promise(resolve => {
    setTimeout(() => {
      if (!collapse) { resolve(true); return; }
      row.style.height = row.offsetHeight + 'px';
      void row.offsetHeight;
      row.classList.add('collapsing');
      row.style.height = '0px';
      setTimeout(() => resolve(true), 180);
    }, 220);
  });
}
// La ligne sort-elle de la liste une fois la tâche terminée ?
const rowLeavesOnDone = row => !!row.closest('#todayBody') || (settings.filterStatus === 'active' && !row.closest('#taskMatrix'));

const wToggleTask = async (id, event) => {
  const task = tasks.find(t => t.id === id);
  if (!task) return;
  // L'animation tourne pendant l'écriture en base ; l'affichage de la liste attend sa fin (≤ 400 ms).
  let anim = null;
  if (!task.done) {
    const row = (event?.target?.closest?.('.task-item, .today-task')) || document.getElementById('chk-' + id)?.closest('.task-item, .today-task');
    if (row) anim = playCompleteAnim(row, rowLeavesOnDone(row));
  }
  const animated = !!anim && !reduceMotion();
  const wasSpawned = !!task.spawnedNext;
  task.done = !task.done;
  task.completedAt = task.done ? todayStr() : null;
  const chkEl = document.getElementById('chk-' + id);
  if (!animated && chkEl && anime) anime({ targets: chkEl, scale:[1,1.45,1], duration:380, easing:'easeOutBack' });
  let spawned = null;
  if (task.done) {
    haptic('success');
    settings.completionDates.push(todayStr());
    updateStreak(); saveSettings();
    if (confetti) {
      const rect = event?.target?.getBoundingClientRect();
      const origin = rect ? { x:(rect.left+rect.width/2)/window.innerWidth, y:(rect.top+rect.height/2)/window.innerHeight } : {x:.5,y:.7};
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      const h = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--accent-h'));
      confetti({ particleCount:55, spread:65, origin, colors:[`hsl(${h},100%,55%)`,`hsl(${h},100%,70%)`,`hsl(${h-15},100%,60%)`], ticks:180, gravity:1.1, scalar:.9 });
    }
    SoundBank.playUi('complete');
    showToast('<i class="ph ph-confetti" style="font-size:13px"></i> Tâche accomplie !');
    const next = spawnNextOccurrence(task);
    if (next) {
      spawned = next;
      tasks.push(next);
      await dbPut('tasks', next);
      showToast(`<i class="ph ph-repeat" style="font-size:13px"></i> Prochaine occurrence : ${fmtDayShort(next.dueDate)}`);
    }
  }
  await dbPut('tasks', task);
  if (anim) await anim;
  renderTasks(); renderAgenda(); buildFuseIndexes(); updatePomoTaskSelect();
  return { task, spawned, wasSpawned };
};

// Annule une complétion (geste glisser ou « Annuler ») : rouvre la tâche et retire l'occurrence créée.
async function undoComplete({ task, spawned, wasSpawned }) {
  if (spawned) { tasks = tasks.filter(t => t.id !== spawned.id); await dbDelete('tasks', spawned.id); }
  task.done = false; task.completedAt = null; task.spawnedNext = wasSpawned;
  const i = settings.completionDates.lastIndexOf(todayStr());
  if (i !== -1) { settings.completionDates.splice(i, 1); saveSettings(); }
  await dbPut('tasks', task);
  renderTasks(); renderAgenda(); buildFuseIndexes(); updatePomoTaskSelect();
}

// =====================================================================
// GESTES SUR LES CARTES — glisser à droite = terminer, à gauche = reporter à demain.
// Pointer events ; l'axe se verrouille après 10 px (vertical = on laisse défiler la page).
// Sans effet sur la poignée Sortable, les boutons, les cases, l'appui long et pendant un glisser-déposer.
// =====================================================================
const SWIPE_SEL = '#taskList .task-item:not(.done), #todayBody .today-task:not(.done)';
const SWIPE_SKIP = 'button, a, input, select, textarea, .task-check, .task-drag-handle, .task-actions, .card-checklist, [data-longpress]';
const SWIPE_RATIO = 0.35;
const swipe = { endedAt: 0, row: null, id: '', x: 0, y: 0, dx: 0, axis: '', bg: null, w: 0, pid: 0, parent: null };

function swipeEnd(reset = true) {
  const r = swipe.row;
  if (r && reset) {
    r.style.transition = 'transform .2s ease';
    r.style.transform = '';
    setTimeout(() => { r.classList.remove('swiping'); r.style.transition = ''; }, 200);
  } else r?.classList.remove('swiping');
  swipe.bg?.remove();
  if (swipe.parent) swipe.parent.style.overflowX = '';
  Object.assign(swipe, { row: null, axis: '', bg: null, dx: 0, parent: null });
}
const dragging = row => !!row.closest('.sortable-chosen, .sortable-drag, .sortable-ghost') || !!document.querySelector('.sortable-fallback');
document.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const row = e.target.closest?.(SWIPE_SEL);
  if (!row || e.target.closest(SWIPE_SKIP) || dragging(row)) return;
  if (swipe.row) swipeEnd(false);
  const taskEl = row.querySelector('[data-id]');
  Object.assign(swipe, { row, id: row.dataset.id || taskEl?.dataset.id || '', x: e.clientX, y: e.clientY, dx: 0, axis: '', pid: e.pointerId, w: row.offsetWidth });
});
document.addEventListener('pointermove', e => {
  const row = swipe.row; if (!row || e.pointerId !== swipe.pid) return;
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
  if (!swipe.axis) {
    if (Math.hypot(dx, dy) < 10) return;
    if (Math.abs(dy) >= Math.abs(dx) || dragging(row)) { swipeEnd(false); return; }   // défilement vertical : on s'efface
    swipe.axis = 'x';
    lpCancel();
    // Fond coloré posé derrière la carte (frère absolu) : révélé par le déplacement
    const parent = row.parentElement;
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    parent.style.overflowX = 'clip'; swipe.parent = parent;
    const bg = document.createElement('div');
    bg.className = 'swipe-bg';
    bg.innerHTML = '<span class="swipe-act right"><i class="ph-fill ph-check-circle"></i><b>Terminer</b></span><span class="swipe-act left"><b>Demain</b><i class="ph-fill ph-calendar-plus"></i></span>';
    Object.assign(bg.style, { top: row.offsetTop + 'px', left: row.offsetLeft + 'px', width: row.offsetWidth + 'px', height: row.offsetHeight + 'px', borderRadius: getComputedStyle(row).borderRadius });
    parent.insertBefore(bg, row);
    swipe.bg = bg;
    row.classList.add('swiping');
    try { row.setPointerCapture(e.pointerId); } catch {}
  }
  swipe.dx = Math.max(-swipe.w, Math.min(swipe.w, dx));
  row.style.transform = `translateX(${swipe.dx}px)`;
  const ratio = Math.abs(swipe.dx) / swipe.w;
  swipe.bg.dataset.dir = swipe.dx > 0 ? 'right' : 'left';
  swipe.bg.classList.toggle('armed', ratio >= SWIPE_RATIO);
  if (swipe.armed !== (ratio >= SWIPE_RATIO)) { swipe.armed = ratio >= SWIPE_RATIO; if (swipe.armed) haptic('selection'); }
});
async function swipeRelease() {
  const row = swipe.row; if (!row) return;
  const { axis, dx, w, id } = swipe;
  if (axis !== 'x') { swipeEnd(false); return; }
  swipe.endedAt = Date.now();   // le clic qui suit un glissement ne doit pas ouvrir la tâche (voir plus bas)
  if (Math.abs(dx) / w < SWIPE_RATIO) { swipeEnd(true); return; }
  const task = tasks.find(t => t.id === id);
  swipeEnd(true);
  swipe.armed = false;
  if (!task || task.done) return;
  if (dx > 0) {
    const res = await wToggleTask(id, { target: row });
    if (res) showUndoToast({ icon: 'ph-check-circle', title: task.title, detail: 'Terminée' }, () => undoComplete(res));
  } else {
    const before = task.dueDate;
    Object.assign(task, postponeToTomorrow(task, new Date()));
    haptic('medium');
    await dbPut('tasks', task);
    renderTasks(); renderAgenda(); buildFuseIndexes();
    showUndoToast({ icon: 'ph-calendar-plus', title: task.title, detail: 'Reportée à demain' }, async () => {
      task.dueDate = before;
      await dbPut('tasks', task);
      renderTasks(); renderAgenda(); buildFuseIndexes();
    });
  }
}
// Clic fantôme après un glissement : étouffé seulement dans les listes (le bouton « Annuler » du toast reste cliquable)
document.addEventListener('click', e => {
  if (Date.now() - swipe.endedAt < 400 && e.target.closest?.('#taskList, #todayBody')) { e.stopPropagation(); e.preventDefault(); }
}, true);
document.addEventListener('pointerup', e => { if (swipe.row && e.pointerId === swipe.pid) swipeRelease(); });
document.addEventListener('pointercancel', e => { if (swipe.row && e.pointerId === swipe.pid) { if (swipe.axis === 'x') swipe.endedAt = Date.now(); swipeEnd(swipe.axis === 'x'); } });

const RECURRENCE_LABELS = { daily:'Quotidienne', weekdays:'Lun → ven', weekly:'Hebdo', monthly:'Mensuelle' };

// Quand une tâche récurrente est cochée, on crée la suivante (la tâche faite reste dans l'historique).
// Le marqueur spawnedNext évite les doublons si on décoche puis recoche.
function spawnNextOccurrence(task) {
  if (!task.recurrence || !task.dueDate || task.spawnedNext) return null;
  let nextDate = nextOccurrenceDate(task.dueDate, task.recurrence);
  while (nextDate < todayStr()) nextDate = nextOccurrenceDate(nextDate, task.recurrence);
  task.spawnedNext = true;
  return {
    ...JSON.parse(JSON.stringify(task)),
    id: uid(), done: false, completedAt: null, createdAt: todayStr(), spawnedNext: false,
    dueDate: nextDate, gcalEventId: null, phoneEventId: null, gtaskId: null,
    subtasks: (task.subtasks || []).map(st => ({ ...st, id: uid(), done: false }))
  };
}

function fmtDayShort(key) {
  return parseKey(key).toLocaleDateString('fr-FR', { weekday:'short', day:'numeric', month:'short' });
}

function dueBadge(t) {
  const today = todayStr();
  let label;
  if (t.dueDate === today) label = "Aujourd'hui";
  else if (t.dueDate === addDays(today, 1)) label = 'Demain';
  else if (t.dueDate === addDays(today, -1)) label = 'Hier';
  else label = fmtDayShort(t.dueDate);
  if (t.dueTime) label += ' · ' + t.dueTime;
  const cls = !t.done && t.dueDate < today ? ' overdue' : (t.dueDate === today ? ' today' : '');
  return `<span class="task-badge due-badge${cls}"><i class="ph ph-calendar-blank" style="font-size:11px"></i> ${label}</span>`;
}

function updateStreak() {
  const dates = [...new Set(settings.completionDates || [])].sort().reverse();
  if (!dates.length) { settings.streak = 0; return; }
  const t = todayStr();
  if (!dates.includes(t)) { settings.streak = 0; return; }
  let streak = 1, d = parseKey(t);
  for (let i=1; i<365; i++) {
    d.setDate(d.getDate()-1);
    if (dates.includes(dateKey(d))) streak++;
    else break;
  }
  settings.streak = streak;
}

// Sort chips
document.querySelectorAll('#sortChips .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('#sortChips .chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    settings.currentSort = chip.dataset.sort;
    renderTasks(); saveSettings();
  });
});

// Search with debounce
const taskSearchInput = document.getElementById('taskSearch');
const taskSearchClear = document.getElementById('taskSearchClear');
taskSearchInput.addEventListener('input', e => {
  taskSearchClear.classList.toggle('visible', e.target.value.length > 0);
  debouncedRenderTasks();
});
taskSearchClear.addEventListener('click', () => { taskSearchInput.value = ''; taskSearchClear.classList.remove('visible'); renderTasks(); });

// ===================== POMODORO =====================
const RING_CIRCUMFERENCE = 2 * Math.PI * 96;
const IMMERSIVE_RING_C = 2 * Math.PI * 92;   // anneau SVG du mode immersif (rayon 92)
let pomo = {
  mode: 'focus', running: false,
  remaining: 0, total: 0,
  sessionCount: 0, intervalId: null, linkedTask: ''
};

function pomoGetDuration(mode) {
  return (settings.pomoDurations[mode] || DEFAULT_SETTINGS.pomoDurations[mode]) * 60;
}

function pomoSetMode(mode) {
  if (pomo.running) stopPomo();
  pomo.mode = mode;
  pomo.remaining = pomoGetDuration(mode);
  pomo.total = pomo.remaining;
  document.querySelectorAll('.pomo-mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === mode));
  const lbl = { focus:'FOCUS', short:'PAUSE COURTE', long:'PAUSE LONGUE' };
  document.getElementById('pomoModeLabel').textContent = lbl[mode];
  document.getElementById('immersiveModeLabel').textContent = lbl[mode];
  updatePomoDisplay();
}

document.querySelectorAll('.pomo-mode-tab').forEach(t => t.addEventListener('click', () => pomoSetMode(t.dataset.mode)));
document.getElementById('pomoPlayBtn').addEventListener('click', () => pomo.running ? pausePomo() : startPomo());
document.getElementById('pomoResetBtn').addEventListener('click', () => { stopPomo(); pomoSetMode(pomo.mode); });

function startPomo() {
  SoundBank.unlock(); // débloque l'audio pendant le geste de l'utilisateur, pour l'alarme de fin
  pomo.running = true;
  document.getElementById('pomoPlayIcon').className = 'ph-fill ph-pause';
  document.getElementById('pomoPlayIcon').style.fontSize = '26px';
  document.getElementById('immersivePlayIcon').className = 'ph-fill ph-pause';
  pomo.intervalId = setInterval(tickPomo, 1000);
}
function pausePomo() {
  pomo.running = false;
  document.getElementById('pomoPlayIcon').className = 'ph-fill ph-play';
  document.getElementById('pomoPlayIcon').style.fontSize = '26px';
  document.getElementById('immersivePlayIcon').className = 'ph-fill ph-play';
  clearInterval(pomo.intervalId);
}
function stopPomo() { pausePomo(); }

function tickPomo() {
  if (pomo.remaining <= 0) { onPomoComplete(); return; }
  pomo.remaining--;
  updatePomoDisplay();
}

async function onPomoComplete() {
  stopPomo();
  const session = { id:uid(), type:pomo.mode, duration:settings.pomoDurations[pomo.mode]||25, date:todayStr(), ts:Date.now(), taskId:pomo.linkedTask };
  sessions.push(session);
  await dbPut('sessions', session);
  if (pomo.mode === 'focus') pomo.sessionCount++;
  updateSessionDots(); renderPomoHistory();
  haptic('medium');
  SoundBank.announce(pomo.mode === 'focus' ? settings.voiceTextFocus : settings.voiceTextBreak);
  if (pomo.mode === 'focus' && confetti) confetti({ particleCount:40, spread:50, origin:{x:.5,y:.4}, ticks:150 });
  showToast(pomo.mode==='focus' ? '<i class="ph ph-star" style="font-size:13px"></i> Session terminée !' : '<i class="ph ph-coffee" style="font-size:13px"></i> Pause terminée !');
  if (pomo.mode === 'focus') { if (pomo.sessionCount%4===0) pomoSetMode('long'); else pomoSetMode('short'); }
  else pomoSetMode('focus');
}

function updatePomoDisplay() {
  const m = Math.floor(pomo.remaining/60);
  const s = pomo.remaining%60;
  const str = `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  document.getElementById('pomoTime').textContent = str;
  document.getElementById('immersiveTime').textContent = str;
  const pct = 1 - (pomo.remaining / Math.max(pomo.total, 1));
  const offset = RING_CIRCUMFERENCE - pct * RING_CIRCUMFERENCE;
  document.getElementById('immersiveRing').style.strokeDashoffset = String(IMMERSIVE_RING_C * (1 - pct));
  if (anime) anime({ targets:'#pomoRing', strokeDashoffset:offset, duration:500, easing:'easeOutQuart' });
  else document.getElementById('pomoRing').style.strokeDashoffset = offset;
}

function updateSessionDots() {
  document.getElementById('sessionDots').innerHTML = [0,1,2,3].map(i =>
    `<div class="session-dot ${i<(pomo.sessionCount%4)?'filled':''}"></div>`).join('');
}

function renderPomoHistory() {
  const recent = sessions.slice(-12).reverse();
  const container = document.getElementById('pomoHistory');
  const focusCount = sessions.filter(s => s.type==='focus').length;
  document.getElementById('pomoSessionCount').textContent = `${focusCount} session${focusCount!==1?'s':''}`;
  if (!recent.length) { container.innerHTML = '<div style="color:var(--text-3);font-size:var(--fs-sm);text-align:center;padding:14px">Aucune session encore</div>'; return; }
  const labels = {focus:'Focus',short:'Pause courte',long:'Pause longue'};
  const badges = {focus:'badge-focus',short:'badge-short',long:'badge-long'};
  container.innerHTML = recent.map(s => {
    const task = s.taskId ? tasks.find(t=>t.id===s.taskId) : null;
    return `<div class="session-history-item">
      <div style="display:flex;align-items:center;gap:7px">
        <span class="session-type-badge ${badges[s.type]}">${labels[s.type]}</span>
        ${task?`<span style="font-size:var(--fs-xs);color:var(--text-3)">${escHtml(task.title.slice(0,22))}</span>`:''}
      </div>
      <span style="font-size:var(--fs-xs);color:var(--text-3)">${s.duration}min · ${relDate(s.date)}</span>
    </div>`;
  }).join('');
}

function updatePomoTaskSelect() {
  const sel = document.getElementById('pomoTaskLink');
  const val = sel.value;
  sel.innerHTML = '<option value="">— Aucune tâche —</option>';
  tasks.filter(t => !t.done).forEach(t => {
    const o = document.createElement('option');
    o.value = t.id; o.textContent = t.title.slice(0,45);
    sel.appendChild(o);
  });
  sel.value = val;
}
document.getElementById('pomoTaskLink').addEventListener('change', e => {
  pomo.linkedTask = e.target.value;
  const task = tasks.find(t => t.id === e.target.value);
  document.getElementById('immersiveTask').textContent = task ? task.title : '';
});

// Immersive
// Nom de l'ambiance en cours (bouton actif de l'onglet Focus) affiché dans le mode immersif
function renderImmersiveAmbient() {
  const btn = document.querySelector('.sound-btn.active');
  const box = document.getElementById('immersiveAmbient');
  const name = btn && btn.dataset.sound !== 'none' ? btn.textContent.trim() : '';
  document.getElementById('immersiveAmbientName').textContent = name;
  box.hidden = !name;
}
// Transition douce (View Transitions) si le navigateur la gère et sans « réduire les animations » ; sinon changement direct.
function withViewTransition(fn) {
  if (document.startViewTransition && !reduceMotion()) document.startViewTransition(fn);
  else fn();
}
document.getElementById('pomoImmersiveBtn').addEventListener('click', () => {
  const t = tasks.find(x => x.id === pomo.linkedTask);
  document.getElementById('immersiveTask').textContent = t ? t.title : '';
  renderImmersiveAmbient();
  withViewTransition(() => document.getElementById('immersive-overlay').classList.add('open'));
  document.documentElement.requestFullscreen?.().catch(() => {});
});
document.getElementById('immersiveExitBtn').addEventListener('click', () => {
  document.getElementById('immersive-overlay').classList.remove('open');
  document.exitFullscreen?.().catch(() => {});
});

// =====================================================================
// SONS — tout est joué par la banque de sons (sounds.js → window.SoundBank).
// Ici : seulement le branchement de l'interface (boutons, curseurs, fichier).
// =====================================================================
SoundBank.configure({
  settings: () => settings,
  onMessage: html => showToast(html),
  onEngine: mode => {
    let tag = document.getElementById('soundEngineTag');
    if (!mode) { tag?.remove(); return; }
    if (!tag) {
      tag = document.createElement('span');
      tag.id = 'soundEngineTag';
      tag.style.cssText = 'font-size:var(--fs-xs);padding:var(--space-1) var(--space-2);border-radius:var(--shape-full);font-weight:600;letter-spacing:.04em;margin-left:var(--space-2);vertical-align:middle;transition:background-color .3s, color .3s';
      document.querySelector('.sound-title')?.appendChild(tag);
    }
    const styles = {
      file:  { text: 'RÉEL',     bg: 'color-mix(in srgb, var(--success) 20%, transparent)', color: 'var(--success)' },
      synth: { text: 'SYNTHÈSE', bg: 'color-mix(in srgb, var(--warning) 20%, transparent)', color: 'var(--warning)' },
      local: { text: 'LOCAL',    bg: 'color-mix(in srgb, var(--info) 20%, transparent)',    color: 'var(--info)' },
    };
    const s = styles[mode] || styles.synth;
    tag.textContent = s.text;
    tag.style.background = s.bg;
    tag.style.color = s.color;
  },
});

// ── Volume des ambiances ──────────────────────────────────────────────
document.getElementById('volumeSlider').addEventListener('input', e => SoundBank.setAmbientVolume(e.target.value));
document.getElementById('volumeSlider').addEventListener('change', e => { settings.sound.ambientVolume = Number(e.target.value); saveSettings(); });

// ── Boutons d'ambiance ────────────────────────────────────────────────
// Les ambiances viennent du catalogue de la banque de sons
document.getElementById('localSoundBtn').insertAdjacentHTML('beforebegin', SoundBank.ambiences.map(a =>
  `<button class="sound-btn" data-sound="${a.key}"><span class="sound-icon"><i class="ph ph-${a.icon}"></i></span>${a.label}</button>`).join(''));
function setActiveSoundBtn(btn) {
  document.querySelectorAll('.sound-btn').forEach(b => b.classList.toggle('active', b === btn));
  renderImmersiveAmbient();
}
document.querySelectorAll('.sound-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (btn.dataset.sound === 'local' && !SoundBank.localFileName) {
      document.getElementById('localAudioInput').click(); // pas encore de fichier → sélecteur
      return;
    }
    setActiveSoundBtn(btn);
    SoundBank.playAmbient(btn.dataset.sound);
  });
});

// ── Fichier audio local ───────────────────────────────────────────────
document.getElementById('localAudioInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = ''; // pour pouvoir re-sélectionner le même fichier
  if (!file) return;
  try {
    const name = await SoundBank.loadLocalFile(file);
    document.getElementById('localSoundLabel').textContent = name;
    setActiveSoundBtn(document.getElementById('localSoundBtn'));
    SoundBank.playAmbient('local');
    showToast(`<i class="ph ph-folder-open"></i> ${escHtml(name)} chargé`);
  } catch (err) {
    console.warn('[Sons] fichier local:', err);
    showToast('<i class="ph ph-warning-circle"></i> Format audio non supporté');
  }
});


// ===================== NOTES =====================
function openNoteModal(note = null) {
  const isEdit = !!note;
  document.getElementById('noteModalTitle').innerHTML = isEdit ? '<i class="ph ph-pencil-simple"></i> Modifier la note' : '<i class="ph ph-sparkle"></i> Nouvelle note';
  document.getElementById('noteEditId').value = isEdit ? note.id : '';
  document.getElementById('noteTitleInput').value = isEdit ? note.title : '';
  document.getElementById('noteContentInput').value = isEdit ? note.content : '';
  document.getElementById('notePinInput').checked = isEdit ? !!note.pinned : false;
  selectedNoteColor = isEdit ? (note.color||'default') : 'default';
  document.querySelectorAll('.color-swatch').forEach(s => s.classList.toggle('active', s.dataset.color === selectedNoteColor));
  document.getElementById('deleteNoteBtn').style.display = isEdit ? 'flex' : 'none';
  editNoteTags = isEdit ? [...(note.tags||[])] : [];
  editNoteChecklist = isEdit ? JSON.parse(JSON.stringify(note.checklist || [])) : [];
  renderChecklistEditor('note');
  document.getElementById('noteToTaskBtn').style.display = isEdit ? 'flex' : 'none';
  initTagsInput('noteTagsWrap', 'noteTagInput', editNoteTags);
  setNoteEditorTab('write');
  openModal('noteModal');
  setTimeout(() => document.getElementById('noteTitleInput').focus(), 420);
}

const getNoteById = id => notes.find(n => n.id === id);
window.openNoteModal = openNoteModal;

document.querySelectorAll('.color-swatch').forEach(sw => {
  sw.addEventListener('click', () => {
    selectedNoteColor = sw.dataset.color;
    document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
    sw.classList.add('active');
  });
});

function setNoteEditorTab(tab) {
  document.getElementById('editorTabWrite').classList.toggle('active', tab==='write');
  document.getElementById('editorTabPreview').classList.toggle('active', tab==='preview');
  const ta = document.getElementById('noteContentInput');
  const prev = document.getElementById('notePreview');
  if (tab==='preview') { ta.style.display='none'; prev.style.display='block'; prev.innerHTML = safeMarkdown(ta.value); }
  else { ta.style.display='block'; prev.style.display='none'; }
}
document.getElementById('editorTabWrite').addEventListener('click', () => setNoteEditorTab('write'));
document.getElementById('editorTabPreview').addEventListener('click', () => setNoteEditorTab('preview'));

// Lit le formulaire de note (null si elle est vide)
function collectNoteFromModal() {
  const title = document.getElementById('noteTitleInput').value.trim();
  const content = document.getElementById('noteContentInput').value.trim();
  const checklist = normalizeChecklist(editNoteChecklist);
  if (!title && !content && !checklist.length) { showToast('<i class="ph ph-warning" style="font-size:13px"></i> Note vide !'); return null; }
  const id = document.getElementById('noteEditId').value;
  const existing = notes.find(n => n.id === id);
  return {
    id: id || uid(), title: title||'Sans titre', content,
    tags: [...editNoteTags], color: selectedNoteColor,
    pinned: document.getElementById('notePinInput').checked,
    checklist,
    taskMeta: existing ? existing.taskMeta || null : null,
    createdAt: existing ? existing.createdAt : todayStr(),
    updatedAt: nowIso()
  };
}

document.getElementById('saveNoteBtn').addEventListener('click', async () => {
  const noteData = collectNoteFromModal();
  if (!noteData) return;
  const id = document.getElementById('noteEditId').value;
  if (id) { const idx = notes.findIndex(n => n.id === id); if (idx!==-1) notes[idx]=noteData; else notes.unshift(noteData); }
  else notes.unshift(noteData);
  await dbPut('notes', noteData);
  renderNotes(); closeModal('noteModal');
  showToast(id ? '<i class="ph ph-check" style="font-size:13px"></i> Note mise à jour' : '<i class="ph ph-note-pencil" style="font-size:13px"></i> Note créée !');
});

document.getElementById('deleteNoteBtn').addEventListener('click', async () => {
  const id = document.getElementById('noteEditId').value;
  const note = notes.find(n => n.id === id);
  if (!note) return;
  notes = notes.filter(n => n.id !== id);
  await dbDelete('notes', id);
  renderNotes(); closeModal('noteModal');
  showUndoToast('<i class="ph ph-trash" style="font-size:13px"></i> Note supprimée', async () => {
    notes.unshift(note);
    await dbPut('notes', note);
    renderNotes();
    showToast('<i class="ph ph-arrow-counter-clockwise" style="font-size:13px"></i> Note restaurée !');
  });
});

function renderNotes() {
  const tagFilter = settings.notesTagFilter;
  let filtered = [...notes].sort((a,b) => (b.pinned?1:0)-(a.pinned?1:0));
  if (tagFilter !== 'all') filtered = filtered.filter(n => n.tags?.includes(tagFilter));
  const allTags = [...new Set(notes.flatMap(n => n.tags||[]))];
  const tagBar = document.getElementById('tagFilterChips');
  tagBar.innerHTML = `<span class="chip ${tagFilter==='all'?'active':''}" data-tag="all">Tous</span>`;
  allTags.forEach(tag => { tagBar.innerHTML += `<span class="chip ${tagFilter===tag?'active':''}" data-tag="${escHtml(tag)}">#${escHtml(tag)}</span>`; });
  tagBar.querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => { settings.notesTagFilter = c.dataset.tag; saveSettings(); renderNotes(); }));
  const list = document.getElementById('notesList');
  const empty = document.getElementById('notesEmpty');
  const isGrid = settings.notesView==='grid';
  list.className = isGrid ? 'notes-grid' : 'notes-list';
  document.getElementById('viewGrid').classList.toggle('active', isGrid);
  document.getElementById('viewList').classList.toggle('active', !isGrid);
  if (!filtered.length) {
    list.innerHTML = '';
    empty.innerHTML = emptyState({ icon: 'note-pencil', text: 'Aucune note pour l\'instant.', actionLabel: 'Ajouter une note', action: 'addNote' });
    empty.style.display = 'block'; return;
  }
  empty.style.display = 'none';
  list.innerHTML = filtered.map(n => {
    const preview = n.content ? n.content.replace(/[#*`_[\]!]/g,'').slice(0,90) : '';
    return `<div class="note-card note-color-${n.color||'default'} ${n.pinned?'pinned':''}" data-act="openNote" data-id="${escHtml(n.id)}">
      <button class="note-convert-btn" title="Transformer en tâche" aria-label="Transformer en tâche" data-act="noteToTask" data-id="${escHtml(n.id)}"><i class="ph ph-check-square"></i></button>
      <div class="note-title">${escHtml(n.title)}</div>
      ${preview?`<div class="note-preview">${escHtml(preview)}${n.content.length>90?'…':''}</div>`:''}
      ${cardChecklistHtml('note', n, n.checklist)}
      <div class="note-footer">
        <div class="note-tags-row">${(n.tags||[]).map(t=>`<span class="note-tag">#${escHtml(t)}</span>`).join('')}</div>
        <div class="note-date">${relDate(n.updatedAt||n.createdAt)}</div>
      </div>
    </div>`;
  }).join('');
  if (anime) anime({ targets:'#notesList .note-card', opacity:[0,1], scale:[.94,1], delay:anime.stagger(35), duration:250, easing:'easeOutCubic' });
}

document.getElementById('viewGrid').addEventListener('click', () => { settings.notesView='grid'; saveSettings(); renderNotes(); });
document.getElementById('viewList').addEventListener('click', () => { settings.notesView='list'; saveSettings(); renderNotes(); });

// ===================== SETTINGS PANEL =====================
document.getElementById('settingsBtn').addEventListener('click', () => {
  renderSettingsPanel();
  openModal('settingsModal');
});

// FIX 3 — Bouton installation PWA
document.getElementById('pwaInstallBtn')?.addEventListener('click', async () => {
  if (!_deferredInstallPrompt) return;
  _deferredInstallPrompt.prompt();
  const { outcome } = await _deferredInstallPrompt.userChoice;
  console.log('[PWA] Install choice:', outcome);
  _deferredInstallPrompt = null;
  const section = document.getElementById('pwaInstallSection');
  if (section) section.style.display = 'none';
});
document.getElementById('closeSettingsBtn').addEventListener('click', () => closeModal('settingsModal'));

document.getElementById('themeToggleBtn').addEventListener('click', () => {
  const order = ['auto', 'dark', 'light'];
  setTheme(order[(order.indexOf(settings.theme) + 1) % order.length]);
  showToast(`<i class="ph ${THEME_ICONS[settings.theme]}" style="font-size:13px"></i> ${THEME_LABELS[settings.theme]}`);
});
document.getElementById('themeChoice').addEventListener('click', e => {
  const b = e.target.closest('[data-theme-choice]'); if (b) setTheme(b.dataset.themeChoice);
});
document.getElementById('trueBlackInput').addEventListener('change', e => {
  settings.trueBlack = e.target.checked; saveSettings(); applyTheme(settings.theme);
});

// Duration controls
document.querySelectorAll('.dur-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const dur = btn.dataset.dur;
    const delta = parseInt(btn.dataset.delta);
    const limits = {focus:[1,90], short:[1,30], long:[1,60]};
    const [min, max] = limits[dur];
    const current = settings.pomoDurations[dur];
    const newVal = Math.max(min, Math.min(max, current + delta));
    settings.pomoDurations[dur] = newVal;
    document.getElementById(`dur${dur.charAt(0).toUpperCase()+dur.slice(1)}Val`).textContent = newVal;
    document.getElementById(`dur${dur.charAt(0).toUpperCase()+dur.slice(1)}Display`).textContent = newVal;
    if (pomo.mode === dur && !pomo.running) pomoSetMode(dur);
    saveSettings();
    if (anime) anime({ targets: btn.parentElement.querySelector('.dur-val'), scale:[1.3,1], duration:200, easing:'easeOutBack' });
  });
});

// Font size slider
document.getElementById('fontSizeSlider').addEventListener('input', e => {
  const sz = parseInt(e.target.value);
  settings.fontSize = sz;
  applyFontSize(sz); saveSettings();
});

function renderSettingsPanel() {
  // Sync duration displays
  ['focus','short','long'].forEach(k => {
    const cap = k.charAt(0).toUpperCase()+k.slice(1);
    document.getElementById(`dur${cap}Val`).textContent = settings.pomoDurations[k];
    document.getElementById(`dur${cap}Display`).textContent = settings.pomoDurations[k];
  });
  // Sync font slider
  document.getElementById('fontSizeSlider').value = settings.fontSize;
  document.getElementById('fontSizePreview').textContent = settings.fontSize + 'px';
  // Apparence : thème, noir pur, accents (dont Material You)
  renderAccentPresets();
  document.getElementById('trueBlackInput').checked = !!settings.trueBlack;
  document.getElementById('accentSystemHint').style.display = systemColors ? '' : 'none';
  document.querySelectorAll('#themeChoice [data-theme-choice]').forEach(b => b.classList.toggle('active', b.dataset.themeChoice === settings.theme));
  // Annonces vocales + Google Agenda
  document.getElementById('voiceEnabledInput').checked = !!settings.voiceEnabled;
  document.getElementById('voiceTextFocusInput').value = settings.voiceTextFocus;
  document.getElementById('voiceTextBreakInput').value = settings.voiceTextBreak;
  renderSoundSettings();
  renderReminderSettings();
  loadBackups().then(renderBackupSettings);
  updateGcalUI();
}

// ===================== DASHBOARD =====================
function renderDashboard() {
  updateStreak();
  const done = tasks.filter(t => t.done).length;
  const total = tasks.length;
  const pct = total > 0 ? Math.round(done/total*100) : 0;
  const C2 = 2*Math.PI*36;
  const fill = document.getElementById('globalRingFill');
  fill.style.strokeDasharray = C2;
  const targetOffset = C2 - (pct/100)*C2;
  if (anime) anime({ targets:fill, strokeDashoffset:[C2,targetOffset], duration:1200, easing:'easeOutCubic' });
  else fill.style.strokeDashoffset = targetOffset;
  document.getElementById('globalRingPct').textContent = pct+'%';
  document.getElementById('globalRingSub').textContent = total ? `${done} sur ${total} tâche${total>1?'s':''}` : 'Aucune tâche';
  document.getElementById('streakNum').textContent = settings.streak||0;
  document.getElementById('statActive').textContent = tasks.filter(t=>!t.done).length;
  const todaySess = sessions.filter(s=>s.date===todayStr()&&s.type==='focus').length;
  document.getElementById('statPomoToday').textContent = `${todaySess}/${settings.pomoDailyGoal}`;
  document.getElementById('statNotes').textContent = notes.length;
  const totalMin = sessions.filter(s=>s.type==='focus').reduce((a,s)=>a+s.duration,0);
  document.getElementById('statFocusMin').textContent = totalMin;
  if (anime) anime({ targets:'.stat-value', opacity:[0,1], translateY:[6,0], delay:anime.stagger(80), duration:380, easing:'easeOutCubic' });
  renderCharts();
}

function getChartColors() {
  const d = document.documentElement.getAttribute('data-theme')==='dark';
  const h = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--accent-h'))||26;
  const accent = `hsl(${h},100%,${d?50:45}%)`;
  const accent2 = `hsl(${h},100%,${d?65:55}%)`;
  const tok = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();   // couleurs sémantiques du thème
  return {
    grid: d?'rgba(255,255,255,.04)':'rgba(0,0,0,.04)',
    label: d?'rgba(240,240,255,.7)':'rgba(26,8,68,.7)',
    accent, accent2,
    palette: [accent, accent2, `hsl(${h-15},100%,${d?48:42}%)`, tok('--info'), tok('--success'), tok('--note-purple'), tok('--warning')]
  };
}

// 'hsl(h,s%,l%)' → 'hsla(h,s%,l%,a)' (concaténer un suffixe hexa à une couleur hsl est invalide)
function withAlpha(hsl, a) { return hsl.replace(/^hsl\((.*)\)$/, `hsla($1,${a})`); }

// Chart.js n'est chargé qu'à la première ouverture des statistiques (démarrage plus léger)
let Chart = null;
async function renderCharts() {
  if (!Chart) Chart = (await import('chart.js/auto')).default;
  const colors = getChartColors();
  const bf = { family:'DM Sans', size:11 };
  const cats = {};
  tasks.forEach(t => { cats[t.category]=(cats[t.category]||0)+1; });
  const catLabels = Object.keys(cats);
  const catVals = catLabels.map(c => cats[c]);
  if (chartCat) chartCat.destroy();
  chartCat = new Chart(document.getElementById('chartCategories').getContext('2d'), {
    type:'doughnut',
    data: { labels: catLabels.length?catLabels:['Aucune tâche'], datasets:[{ data:catVals.length?catVals:[1], backgroundColor:colors.palette, borderWidth:0, hoverOffset:6 }] },
    options: { responsive:true, maintainAspectRatio:true, cutout:'66%', plugins:{ legend:{ position:'bottom', labels:{ color:colors.label, font:bf, padding:12, boxWidth:10 } } }, animation:{animateScale:true,duration:800} }
  });
  const days30 = Array.from({length:30},(_,i)=> addDays(todayStr(), -(29-i)));
  const comp30 = days30.map(d => tasks.filter(t=>t.completedAt===d).length);
  if (chartComp) chartComp.destroy();
  const ctx2 = document.getElementById('chartCompletion').getContext('2d');
  const grad2 = ctx2.createLinearGradient(0,0,0,130);
  grad2.addColorStop(0, withAlpha(colors.accent,.33)); grad2.addColorStop(1, withAlpha(colors.accent,0));
  chartComp = new Chart(ctx2, {
    type:'line',
    data: { labels:days30.map((d,i)=>i%6===0?d.slice(5):''), datasets:[{ data:comp30, borderColor:colors.accent, backgroundColor:grad2, fill:true, tension:.45, pointRadius:0, borderWidth:2 }] },
    options: { responsive:true, maintainAspectRatio:true, plugins:{legend:{display:false}}, scales:{ x:{grid:{color:colors.grid},ticks:{color:colors.label,font:bf}}, y:{grid:{color:colors.grid},ticks:{color:colors.label,font:bf},beginAtZero:true} }, animation:{duration:900} }
  });
  const days7 = Array.from({length:7},(_,i)=> addDays(todayStr(), -(6-i)));
  const focus7 = days7.map(d => sessions.filter(s=>s.date===d&&s.type==='focus').length);
  if (chartFocus7) chartFocus7.destroy();
  chartFocus7 = new Chart(document.getElementById('chartFocus7').getContext('2d'), {
    type:'bar',
    data: { labels:days7.map(d=>dayjs(d).format('ddd')), datasets:[{ data:focus7, backgroundColor:withAlpha(colors.accent,.73), borderRadius:8, borderSkipped:false }] },
    options: { responsive:true, maintainAspectRatio:true, plugins:{legend:{display:false}}, scales:{ x:{grid:{color:colors.grid},ticks:{color:colors.label,font:bf}}, y:{grid:{color:colors.grid},ticks:{color:colors.label,font:bf},beginAtZero:true} }, animation:{delay:(ctx)=>ctx.dataIndex*60,duration:600} }
  });
  chartsInitialized = true;
}

// ===================== EXPORT / IMPORT =====================
// (logique dans la section SAUVEGARDES ; boutons aussi présents dans l'onglet Stats)
document.getElementById('exportBtn').addEventListener('click', () => exportBackupFile());
document.getElementById('importBtnTrigger').addEventListener('click', () => document.getElementById('importFileInput').click());
document.getElementById('importFileInput').addEventListener('change', e => {
  const file = e.target.files[0]; if (!file) return;
  readImportFile(file);
  e.target.value = '';
});

// ===================== KEYBOARD =====================
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay.open').forEach(m => closeModal(m.id));
    if (document.getElementById('filterDrawer').classList.contains('open')) closeDrawer();
    if (document.getElementById('immersive-overlay').classList.contains('open')) {
      document.getElementById('immersive-overlay').classList.remove('open');
    }
  }
  if (e.key === ' ' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
    if (settings.activeTab === 'pomodoro') { e.preventDefault(); document.getElementById('pomoPlayBtn').click(); }
  }
});

// =====================================================================
// AGENDA — vues Jour / Semaine / Mois (tâches datées + Google Agenda)
// =====================================================================
const agendaState = { view: 'week', date: null };

function weekStart(key) { const d = parseKey(key); return addDays(key, -((d.getDay() + 6) % 7)); }

function agendaRange(view = agendaState.view, key = agendaState.date) {
  if (view === 'day') return { start: key, end: addDays(key, 1) };
  if (view === 'week') { const s = weekStart(key); return { start: s, end: addDays(s, 7) }; }
  const first = key.slice(0, 8) + '01';
  const s = weekStart(first);
  return { start: s, end: addDays(s, 42) };
}

function agendaTitle() {
  const { view, date } = agendaState;
  const d = parseKey(date);
  const cap = str => str.charAt(0).toUpperCase() + str.slice(1);
  if (view === 'day') return cap(d.toLocaleDateString('fr-FR', { weekday:'long', day:'numeric', month:'long', year:'numeric' }));
  if (view === 'month') return cap(d.toLocaleDateString('fr-FR', { month:'long', year:'numeric' }));
  const s = parseKey(weekStart(date)), e = parseKey(addDays(weekStart(date), 6));
  const sameMonth = s.getMonth() === e.getMonth(), sameYear = s.getFullYear() === e.getFullYear();
  const from = s.toLocaleDateString('fr-FR', sameMonth ? { day:'numeric' } : sameYear ? { day:'numeric', month:'long' } : { day:'numeric', month:'long', year:'numeric' });
  return `${from} – ${e.toLocaleDateString('fr-FR', { day:'numeric', month:'long', year:'numeric' })}`;
}
// Pastille du numéro de semaine (ISO)
const weekPill = key => `<span class="week-pill" title="Semaine ${isoWeek(key)}" aria-label="Semaine ${isoWeek(key)}">S${isoWeek(key)}</span>`;

function minutesOf(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; }
function hhmm(mins) { mins = Math.max(0, Math.min(24 * 60 - 1, mins)); return `${String(Math.floor(mins / 60)).padStart(2,'0')}:${String(mins % 60).padStart(2,'0')}`; }

// Tous les éléments (tâches + événements) d'une journée, triés : journée entière puis par heure.
function agendaItemsFor(key) {
  const items = [];
  tasks.filter(t => t.dueDate === key).forEach(t => {
    items.push({
      kind: 'task', id: t.id, title: t.title, done: t.done, priority: t.priority,
      allDay: !t.dueTime,
      start: t.dueTime || null,
      end: t.dueTime ? hhmm(minutesOf(t.dueTime) + (t.duration || 30)) : null,
      recurrence: t.recurrence
    });
  });
  gcal.events.forEach(ev => {
    if (ev.allDay) {
      if (ev.startKey <= key && key < ev.endKey) items.push({ kind:'event', id: ev.id, title: ev.title, allDay: true, link: ev.link, startMs: ev.startMs, color: ev.color });
    } else if (ev.startKey <= key && key <= ev.endKey) {
      const startsToday = ev.startKey === key, endsToday = ev.endKey === key;
      items.push({
        kind: 'event', id: ev.id, title: ev.title, link: ev.link, location: ev.location, startMs: ev.startMs, color: ev.color,
        allDay: !startsToday && !endsToday,
        start: startsToday ? ev.startTime : '00:00',
        end: endsToday ? ev.endTime : '23:59'
      });
    }
  });
  return items.sort((a, b) => (a.allDay === b.allDay ? 0 : a.allDay ? -1 : 1) || (a.start || '').localeCompare(b.start || '') || Number(!!a.done) - Number(!!b.done));
}

// Couleur propre à l'événement (voir eventColor) ; sans elle, le CSS garde le bleu du thème.
const evColorStyle = it => it.color ? ` style="--ev-color:${escHtml(it.color)}"` : '';

function agendaItemHtml(it, compact = false) {
  const time = it.allDay ? '' : `<span class="ag-time">${it.start}${compact ? '' : ' – ' + it.end}</span>`;
  if (it.kind === 'task') {
    return `<div class="ag-item ag-task ${it.priority} ${it.done ? 'done' : ''}" data-act="openTask" data-id="${escHtml(it.id)}" data-task-id="${escHtml(it.id)}">
      <span class="ag-check ${it.done ? 'checked' : ''}" data-act="toggleTask" data-id="${escHtml(it.id)}" role="checkbox" aria-checked="${!!it.done}" aria-label="Terminer ${escHtml(it.title)}" tabindex="0">${it.done ? '<i class="ph-fill ph-check"></i>' : ''}</span>
      ${time}<span class="ag-title">${escHtml(it.title)}</span>${it.recurrence && !compact ? '<i class="ph ph-repeat ag-icon"></i>' : ''}
    </div>`;
  }
  const loc = !compact && it.location ? `<span class="ag-loc"><i class="ph ph-map-pin"></i> ${escHtml(it.location)}</span>` : '';
  const color = evColorStyle(it);
  if (!it.link) {
    // Agenda du téléphone : un appui ouvre l'app Agenda au bon jour
    return `<div class="ag-item ag-event"${color} data-act="openPhoneCal" data-ms="${Number(it.startMs) || 0}" title="Ouvrir dans l'agenda">
      <i class="ph ph-calendar-blank ag-icon"></i>${time}<span class="ag-title">${escHtml(it.title)}</span>${loc}
    </div>`;
  }
  return `<a class="ag-item ag-event"${color} href="${escHtml(it.link || '#')}" target="_blank" rel="noopener" title="Ouvrir dans Google Agenda">
    <i class="ph ph-calendar-blank ag-icon"></i>${time}<span class="ag-title">${escHtml(it.title)}</span>${loc}
  </a>`;
}

function renderAgenda() {
  renderToday();   // l'écran Aujourd'hui montre aussi les événements de l'agenda
  const body = document.getElementById('agendaBody');
  if (!body) return;
  if (!agendaState.date) agendaState.date = todayStr();
  agendaState.view = settings.agendaView || 'week';
  const titleEl = document.getElementById('agendaTitle');
  titleEl.innerHTML = (agendaState.view === 'month' ? '' : weekPill(agendaState.date)) + `<span class="agenda-title-text">${escHtml(agendaTitle())}</span>`;
  document.querySelectorAll('#agendaViews .view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === agendaState.view));
  updateGcalUI();
  const today = todayStr();
  const inbox = agendaInboxHtml();

  if (agendaState.view === 'day') {
    const key = agendaState.date;
    const items = agendaItemsFor(key);
    const overdue = key === today ? tasks.filter(t => !t.done && t.dueDate && t.dueDate < today).sort((a, b) => a.dueDate.localeCompare(b.dueDate)) : [];
    const allDay = items.filter(i => i.allDay), timed = items.filter(i => !i.allDay);
    let html = inbox;
    if (overdue.length) {
      html += `<div class="ag-section overdue"><div class="section-title"><i class="ph ph-warning"></i> En retard (${overdue.length})</div>
        ${overdue.map(t => `<div class="ag-item ag-task ${t.priority}" data-act="openTask" data-id="${escHtml(t.id)}">
          <span class="ag-check" data-act="toggleTask" data-id="${escHtml(t.id)}" role="checkbox" aria-checked="false" aria-label="Terminer ${escHtml(t.title)}" tabindex="0"></span>
          <span class="ag-title">${escHtml(t.title)}</span><span class="ag-time">${fmtDayShort(t.dueDate)}</span>
          <button class="ag-mini-btn" title="Reporter à aujourd'hui" data-act="rescheduleToday" data-id="${escHtml(t.id)}"><i class="ph ph-arrow-bend-down-right"></i> Aujourd'hui</button>
        </div>`).join('')}</div>`;
    }
    if (!allDay.length && !timed.length) {
      html += `<div class="ag-section">${emptyState({ icon: 'calendar-blank', text: 'Rien de prévu ce jour.', actionLabel: 'Planifier une tâche', action: 'newTaskOn', data: { date: key } })}</div>`;
    } else {
      html += `<div class="ag-section"><div class="section-title"><i class="ph ph-sun-horizon"></i> Dans la journée</div>
        ${allDay.length ? allDay.map(i => agendaItemHtml(i)).join('') : emptyState({ icon: 'sun-horizon', text: 'Rien sans horaire.', compact: true })}</div>`;
      html += `<div class="ag-section"><div class="section-title"><i class="ph ph-clock"></i> Horaires</div>
        ${timed.length ? `<div class="ag-timeline">${timed.map(i => agendaItemHtml(i)).join('')}</div>` : emptyState({ icon: 'clock', text: 'Aucun créneau planifié.', compact: true })}</div>`;
      html += `<button class="btn-ghost ag-add" data-act="newTaskOn" data-date="${key}"><i class="ph ph-plus"></i> Planifier une tâche ce jour</button>`;
    }
    body.innerHTML = html;
    return;
  }

  if (agendaState.view === 'week') {
    const s = weekStart(agendaState.date);
    body.innerHTML = inbox + `<div class="ag-week">${Array.from({ length: 7 }, (_, i) => {
      const key = addDays(s, i), d = parseKey(key), items = agendaItemsFor(key);
      return `<div class="ag-day ${key === today ? 'today' : ''}">
        <div class="ag-day-head" data-act="agendaDay" data-date="${key}">
          <span class="ag-dow">${d.toLocaleDateString('fr-FR', { weekday:'short' })}</span>
          <span class="ag-dnum">${d.getDate()}</span>
          <button class="ag-mini-btn" title="Ajouter une tâche" data-act="newTaskOn" data-date="${key}"><i class="ph ph-plus"></i></button>
        </div>
        <div class="ag-day-body" data-date="${key}">${items.length ? items.map(it => agendaItemHtml(it, true)).join('') : '<div class="ag-empty">—</div>'}</div>
      </div>`;
    }).join('')}</div>`;
    initAgendaDrag();
    return;
  }

  // month
  const { start } = agendaRange('month');
  const month = agendaState.date.slice(0, 7);
  const dows = Array.from({ length: 7 }, (_, i) => parseKey(addDays(start, i)).toLocaleDateString('fr-FR', { weekday:'short' }));
  body.innerHTML = inbox + `<div class="ag-month-scroll"><div class="ag-month">
    <div class="ag-month-dow ag-wk-head" aria-hidden="true">Sem.</div>
    ${dows.map(d => `<div class="ag-month-dow">${d}</div>`).join('')}
    ${Array.from({ length: 42 }, (_, i) => {
      const key = addDays(start, i), items = agendaItemsFor(key);
      const wk = i % 7 === 0 ? `<div class="ag-wk">${weekPill(key)}</div>` : '';
      const shown = items.slice(0, 3);
      return wk + `<div class="ag-cell ${key.slice(0, 7) !== month ? 'other' : ''} ${key === today ? 'today' : ''}" data-act="agendaDay" data-date="${key}">
        <div class="ag-cell-num">${parseKey(key).getDate()}</div>
        ${shown.map(it => `<div class="ag-chip ${it.kind} ${it.done ? 'done' : ''} ${it.priority || ''}"${evColorStyle(it)}>${it.allDay ? '' : it.start + ' '}${escHtml(it.title)}</div>`).join('')}
        ${items.length > 3 ? `<div class="ag-more">+${items.length - 3}</div>` : ''}
      </div>`;
    }).join('')}
  </div></div>`;
}

function agendaShift(dir) {
  const { view, date } = agendaState;
  if (view === 'day') agendaState.date = addDays(date, dir);
  else if (view === 'week') agendaState.date = addDays(date, 7 * dir);
  else { const d = parseKey(date); agendaState.date = dateKey(new Date(d.getFullYear(), d.getMonth() + dir, 1)); }
  renderAgenda(); gcalRefresh();
}

const wAgendaGoDay = key => { agendaState.date = key; settings.agendaView = 'day'; saveSettings(); renderAgenda(); gcalRefresh(); };
const wRescheduleToday = id => wPlanTask(id, todayStr());
async function wPlanTask(id, date) {
  const t = tasks.find(x => x.id === id); if (!t) return;
  t.dueDate = date;
  await dbPut('tasks', t);
  renderAgenda(); renderTasks();
  if (linkedEventId(t) && calOn()) gcalPushTask(t);
  const label = date === todayStr() ? 'aujourd\'hui' : date === addDays(todayStr(), 1) ? 'demain' : fmtDayShort(date);
  showToast(`<i class="ph ph-arrow-bend-down-right" style="font-size:13px"></i> Planifiée ${label}`);
}

// Glisser-déposer dans la vue semaine : une tâche (ou un élément de « À planifier »)
// déposée sur un autre jour prend cette date. Appui long sur mobile pour ne pas gêner le défilement.
let _agendaSortables = [];
const reduceMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function initAgendaDrag() {
  _agendaSortables.forEach(sb => { try { sb.destroy(); } catch (e) {} });
  _agendaSortables = [];
  const common = {
    onStart: () => haptic('selection'),
    draggable: '.ag-task', delay: 220, delayOnTouchOnly: true, animation: reduceMotion() ? 0 : 150,
    ghostClass: 'ag-drag-ghost', chosenClass: 'ag-drag-chosen', filter: '.ag-check, .ag-mini-btn', preventOnFilter: false,
  };
  document.querySelectorAll('#agendaBody .ag-day-body').forEach(el => {
    _agendaSortables.push(new Sortable(el, {
      ...common, group: { name: 'agenda', pull: true, put: true }, sort: false,
      onAdd: evt => dropOnDay(evt),
    }));
  });
  const inbox = document.querySelector('#agendaBody .ag-inbox-list');
  if (inbox) _agendaSortables.push(new Sortable(inbox, { ...common, group: { name: 'agenda', pull: true, put: false }, sort: false }));
}
function dropOnDay(evt) {
  const id = evt.item.dataset.taskId, date = evt.to.dataset.date;
  if (!id || !date) { renderAgenda(); return; }
  const t = tasks.find(x => x.id === id);
  if (!t || t.dueDate === date) { renderAgenda(); return; }
  wPlanTask(id, date);
}

// Boîte « À planifier » : tâches sans date (dont celles reçues par partage ou Google Tasks)
function agendaInboxHtml() {
  const undated = tasks.filter(t => !t.done && !t.dueDate);
  if (!undated.length) return '';
  const today = todayStr(), tomorrow = addDays(today, 1);
  return `<details class="ag-section ag-inbox" ${settings.agendaInboxOpen ? 'open' : ''} id="agendaInbox">
    <summary class="section-title"><i class="ph ph-tray"></i> À planifier <span class="ag-inbox-count">${undated.length}</span></summary>
    <div class="ag-inbox-list">${undated.slice(0, 30).map(t => `<div class="ag-item ag-task ${t.priority}" data-act="openTask" data-id="${escHtml(t.id)}" data-task-id="${escHtml(t.id)}">
      <span class="ag-title">${escHtml(t.title)}</span>
      <button class="ag-mini-btn" data-act="planOn" data-id="${escHtml(t.id)}" data-date="${today}">Aujourd'hui</button>
      <button class="ag-mini-btn" data-act="planOn" data-id="${escHtml(t.id)}" data-date="${tomorrow}">Demain</button>
    </div>`).join('')}${undated.length > 30 ? `<div class="ag-empty">+${undated.length - 30} autres dans l'onglet Tâches</div>` : ''}</div>
  </details>`;
}
document.getElementById('agendaBody').addEventListener('toggle', e => {
  if (e.target.id === 'agendaInbox') { settings.agendaInboxOpen = e.target.open; saveSettings(); }
}, true);

document.getElementById('agendaPrevBtn').addEventListener('click', () => agendaShift(-1));
document.getElementById('agendaNextBtn').addEventListener('click', () => agendaShift(1));
document.getElementById('agendaTodayBtn').addEventListener('click', () => { agendaState.date = todayStr(); renderAgenda(); gcalRefresh(); });
document.querySelectorAll('#agendaViews .view-btn').forEach(b => b.addEventListener('click', () => {
  settings.agendaView = b.dataset.view; saveSettings(); renderAgenda(); gcalRefresh();
}));

// =====================================================================
// AGENDA EXTERNE — deux sources possibles :
//  • PWA (navigateur) : Google Agenda via l'API web (jeton GIS, ~1 h).
//  • App Android : agenda local du téléphone (CalendarContract via le plugin
//    @ebarooni/capacitor-calendar). Il contient déjà les agendas Google du compte,
//    donc les événements créés par Gemini y apparaissent sans connexion OAuth.
// Le reste de l'app passe par calOn(), linkedEventId(), gcalRefresh(), gcalPushTask()…
// =====================================================================
const GCAL_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const GCAL_API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const LS_GCAL = 'zenith_gcal';
const CAL_NAME = PHONE_CAL ? "l'agenda du téléphone" : 'Google Agenda';
const gcal = { token: null, expiresAt: 0, wanted: false, events: [], rangeKey: null, loading: false, error: null, phoneGranted: false };

(function restoreGcal() {
  try {
    const saved = JSON.parse(localStorage.getItem(LS_GCAL) || '{}');
    gcal.wanted = !!saved.wanted;
    if (saved.token && saved.expiresAt > Date.now() + 60000) { gcal.token = saved.token; gcal.expiresAt = saved.expiresAt; }
    if (Array.isArray(saved.events)) { gcal.events = saved.events; gcal.rangeKey = null; }
  } catch (e) {}
})();
function persistGcal() {
  try { localStorage.setItem(LS_GCAL, JSON.stringify({ wanted: gcal.wanted, token: gcal.token, expiresAt: gcal.expiresAt, events: gcal.events })); } catch (e) {}
}

/** L'agenda externe est-il utilisable maintenant ? */
function calOn() { return PHONE_CAL ? gcal.phoneGranted : !!gcal.token; }
/** Identifiant de l'événement lié à la tâche, pour la source d'agenda active. */
function linkedEventId(t) { return PHONE_CAL ? t.phoneEventId : t.gcalEventId; }
function setLinkedEventId(t, id) { if (PHONE_CAL) t.phoneEventId = id; else t.gcalEventId = id; }

function gcalConnect() { return PHONE_CAL ? phoneCalConnect() : googleCalConnect(); }
function gcalRefresh(force = false) { return PHONE_CAL ? phoneCalRefresh(force) : googleCalRefresh(force); }

function gcalDisconnect() {
  if (!PHONE_CAL && gcal.token) window.google?.accounts?.oauth2?.revoke?.(gcal.token, () => {});
  gcal.token = null; gcal.expiresAt = 0; gcal.wanted = false; gcal.events = []; gcal.rangeKey = null; gcal.phoneGranted = false;
  persistGcal(); renderAgenda();
  showToast(`<i class="ph ph-sign-out"></i> ${PHONE_CAL ? 'Agenda du téléphone masqué' : 'Google Agenda déconnecté'}`);
}

// Plage chargée : toujours au moins le mois affiché (évite un appel à chaque changement de jour/semaine)
function calLoadRange() {
  if (!agendaState.date) agendaState.date = todayStr();
  const r = agendaRange('month');
  const wk = agendaRange(agendaState.view);
  const start = wk.start < r.start ? wk.start : r.start, end = wk.end > r.end ? wk.end : r.end;
  return { start, end, rangeKey: start + '_' + end };
}

function hhmmOf(d) { return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`; }

// ── Google Agenda (API web) ───────────────────────────────────────────
async function googleCalConnect() {
  if (!GDRIVE.CLIENT_ID) {
    showToast('<i class="ph ph-warning"></i> Renseigne d\'abord ton Client ID OAuth');
    renderSettingsPanel(); openModal('settingsModal'); openSyncConfigModal();
    return;
  }
  try {
    const { token, expiresIn } = await googleAccessToken(GCAL_SCOPE, { prompt: gcal.wanted ? '' : 'consent' });
    gcal.token = token;
    gcal.expiresAt = Date.now() + expiresIn * 1000;
    gcal.wanted = true; gcal.error = null; gcal.rangeKey = null;
    persistGcal(); updateGcalUI();
    showToast('<i class="ph ph-check-circle"></i> Google Agenda connecté !');
    googleCalRefresh(true);
  } catch (e) {
    gcal.error = e.message; updateGcalUI();
    showToast('<i class="ph ph-x-circle"></i> Connexion Google Agenda refusée');
  }
}

async function gcalFetch(method, url, body) {
  if (!gcal.token || gcal.expiresAt < Date.now()) { gcal.token = null; persistGcal(); updateGcalUI(); throw new Error('expired'); }
  const r = await fetch(url, {
    method,
    headers: { Authorization: 'Bearer ' + gcal.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (r.status === 401) { gcal.token = null; persistGcal(); updateGcalUI(); throw new Error('expired'); }
  return r;
}

function mapGcalEvent(ev) {
  const allDay = !!ev.start?.date;
  if (allDay) return { id: ev.id, title: ev.summary || '(Sans titre)', allDay, startKey: ev.start.date, endKey: ev.end?.date || addDays(ev.start.date, 1), link: ev.htmlLink, location: ev.location || '', color: eventColor(ev) };
  const s = new Date(ev.start.dateTime), e = new Date(ev.end?.dateTime || ev.start.dateTime);
  return { id: ev.id, title: ev.summary || '(Sans titre)', allDay, startKey: dateKey(s), endKey: dateKey(e), startTime: hhmmOf(s), endTime: hhmmOf(e), link: ev.htmlLink, location: ev.location || '', color: eventColor(ev) };
}

async function googleCalRefresh(force = false) {
  if (!gcal.token || gcal.loading) return;
  const { start, end, rangeKey } = calLoadRange();
  if (!force && rangeKey === gcal.rangeKey) return;
  gcal.loading = true; updateGcalUI();
  try {
    const params = new URLSearchParams({
      timeMin: parseKey(start).toISOString(), timeMax: parseKey(end).toISOString(),
      singleEvents: 'true', orderBy: 'startTime', maxResults: '500'
    });
    const resp = await gcalFetch('GET', `${GCAL_API}?${params}`);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const json = await resp.json();
    // Les événements créés depuis nos tâches sont déjà affichés comme tâches : on les masque.
    gcal.events = (json.items || []).filter(ev => ev.status !== 'cancelled' && !ev.extendedProperties?.private?.zenithTaskId).map(mapGcalEvent);
    gcal.rangeKey = rangeKey; gcal.error = null;
    persistGcal();
  } catch (e) {
    gcal.error = e.message === 'expired' ? null : e.message;
    if (e.message !== 'expired') showToast('<i class="ph ph-x-circle"></i> Google Agenda : ' + escHtml(e.message));
  } finally {
    gcal.loading = false; renderAgenda();
  }
}

function taskToGcalEvent(task) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ev = {
    summary: task.title,
    description: task.notes || '',
    extendedProperties: { private: { zenithTaskId: task.id } }
  };
  if (task.dueTime) {
    const endMin = minutesOf(task.dueTime) + (task.duration || 30);
    const endKey = endMin >= 1440 ? addDays(task.dueDate, 1) : task.dueDate;
    ev.start = { dateTime: `${task.dueDate}T${task.dueTime}:00`, timeZone: tz };
    ev.end = { dateTime: `${endKey}T${hhmm(endMin % 1440)}:00`, timeZone: tz };
  } else {
    ev.start = { date: task.dueDate };
    ev.end = { date: addDays(task.dueDate, 1) };
  }
  if (task.recurrence) {
    // Une seule occurrence côté agenda : la répétition est gérée par l'app (nouvelle tâche à chaque complétion).
    ev.description = (ev.description ? ev.description + '\n\n' : '') + 'Tâche récurrente (Zenith) : ' + RECURRENCE_LABELS[task.recurrence];
  }
  return ev;
}

async function googleCalPushTask(task) {
  const body = taskToGcalEvent(task);
  let resp;
  if (task.gcalEventId) {
    resp = await gcalFetch('PATCH', `${GCAL_API}/${encodeURIComponent(task.gcalEventId)}`, body);
    if (resp.status === 404 || resp.status === 410) resp = null;
  }
  if (!resp) resp = await gcalFetch('POST', GCAL_API, body);
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  return (await resp.json()).id;
}

async function googleCalDeleteEvent(id) {
  const resp = await gcalFetch('DELETE', `${GCAL_API}/${encodeURIComponent(id)}`);
  if (!resp.ok && resp.status !== 404 && resp.status !== 410) throw new Error('HTTP ' + resp.status);
}

// ── Agenda du téléphone (Android) ─────────────────────────────────────
const PhoneCal = NativePlugins.CapacitorCalendar;
let phoneDefaultCalId = null;

async function phoneCalConnect({ silent = false } = {}) {
  try {
    const { result } = silent
      ? await PhoneCal.checkPermission({ scope: 'readCalendar' })
      : await PhoneCal.requestFullCalendarAccess();
    gcal.phoneGranted = result === 'granted';
    if (!gcal.phoneGranted) {
      if (!silent) showToast('<i class="ph ph-warning"></i> Accès à l\'agenda refusé (Paramètres Android → Applis → Zenith)');
      updateGcalUI(); return;
    }
    gcal.wanted = true; gcal.rangeKey = null; persistGcal(); updateGcalUI();
    if (!silent) showToast('<i class="ph ph-check-circle"></i> Agenda du téléphone connecté !');
    phoneCalRefresh(true);
  } catch (e) {
    gcal.error = e.message; updateGcalUI();
  }
}

function mapPhoneEvent(ev) {
  const s = new Date(ev.startDate), e = new Date(ev.endDate || ev.startDate);
  const base = { id: String(ev.id), title: ev.title || '(Sans titre)', link: null, location: ev.location || '', startMs: ev.startDate, color: eventColor(ev) };
  if (ev.isAllDay) {
    // Android stocke les journées entières à minuit UTC, fin exclusive.
    const utcKey = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;
    const startKey = utcKey(s);
    let endKey = utcKey(e);
    if (endKey <= startKey) endKey = addDays(startKey, 1);
    return { ...base, allDay: true, startKey, endKey };
  }
  return { ...base, allDay: false, startKey: dateKey(s), endKey: dateKey(e), startTime: hhmmOf(s), endTime: hhmmOf(e) };
}

async function phoneCalRefresh(force = false) {
  if (!gcal.phoneGranted || gcal.loading) return;
  const { start, end, rangeKey } = calLoadRange();
  if (!force && rangeKey === gcal.rangeKey) return;
  gcal.loading = true; updateGcalUI();
  try {
    const { result } = await PhoneCal.listEventsInRange({ from: parseKey(start).getTime(), to: parseKey(end).getTime() });
    const ours = new Set(tasks.map(t => t.phoneEventId).filter(Boolean));
    gcal.events = (result || []).filter(ev => !ours.has(String(ev.id)) && !ours.has(String(ev.masterId))).map(mapPhoneEvent);
    gcal.rangeKey = rangeKey; gcal.error = null;
    persistGcal();
  } catch (e) {
    gcal.error = e.message;
    showToast('<i class="ph ph-x-circle"></i> Agenda du téléphone : ' + escHtml(e.message || 'erreur'));
  } finally {
    gcal.loading = false; renderAgenda();
  }
}

function taskToPhoneEvent(task) {
  const ev = { title: task.title, description: taskToGcalEvent(task).description };
  if (task.dueTime) {
    const start = new Date(`${task.dueDate}T${task.dueTime}:00`);
    ev.startDate = start.getTime();
    ev.endDate = start.getTime() + (task.duration || 30) * 60000;
    ev.isAllDay = false;
  } else {
    const [y, m, d] = task.dueDate.split('-').map(Number);
    ev.startDate = Date.UTC(y, m - 1, d);
    ev.endDate = Date.UTC(y, m - 1, d + 1);
    ev.isAllDay = true;
  }
  return ev;
}

async function phoneCalPushTask(task) {
  const ev = taskToPhoneEvent(task);
  if (task.phoneEventId) {
    try { await PhoneCal.modifyEvent({ id: task.phoneEventId, ...ev }); return task.phoneEventId; }
    catch (e) { /* événement supprimé côté agenda : on le recrée */ }
  }
  if (!phoneDefaultCalId) {
    try { phoneDefaultCalId = (await PhoneCal.getDefaultCalendar())?.calendar?.id || null; } catch (e) {}
  }
  const { id } = await PhoneCal.createEvent({ ...ev, ...(phoneDefaultCalId ? { calendarId: phoneDefaultCalId } : {}), commit: true });
  if (!id) throw new Error('création refusée');
  return String(id);
}

const wOpenPhoneCal = ms => { PhoneCal?.openCalendar?.({ date: ms }).catch(() => {}); };

// ── Actions communes ──────────────────────────────────────────────────
async function gcalPushTask(task) {
  try {
    const id = PHONE_CAL ? await phoneCalPushTask(task) : await googleCalPushTask(task);
    setLinkedEventId(task, id);
    await dbPut('tasks', task);
    renderTasks();
    if (PHONE_CAL) phoneCalRefresh(true);
    showToast(`<i class="ph ph-calendar-check"></i> Envoyée dans ${CAL_NAME}`);
  } catch (e) {
    showToast(e.message === 'expired' ? '<i class="ph ph-warning"></i> Reconnecte Google Agenda' : `<i class="ph ph-x-circle"></i> Envoi vers ${CAL_NAME} échoué`);
  }
}

async function gcalUnlinkTask(task) {
  try {
    const id = linkedEventId(task);
    if (PHONE_CAL) await PhoneCal.deleteEvent({ id, commit: true }).catch(() => {});
    else await googleCalDeleteEvent(id);
    setLinkedEventId(task, null);
    await dbPut('tasks', task);
    renderTasks();
    showToast(`<i class="ph ph-calendar-x"></i> Retirée de ${CAL_NAME}`);
  } catch (e) {
    showToast(`<i class="ph ph-x-circle"></i> Impossible de retirer l'événement`);
  }
}

function updateGcalUI() {
  const on = calOn();
  const label = document.getElementById('gcalBtnLabel');
  const btn = document.getElementById('gcalBtn');
  if (label && btn) {
    label.textContent = gcal.loading ? 'Synchro…' : on ? 'Actualiser' : PHONE_CAL ? 'Agenda du téléphone' : gcal.wanted ? 'Reconnecter Google' : 'Google Agenda';
    btn.classList.toggle('connected', on);
    btn.querySelector('i').className = 'ph ' + (gcal.loading ? 'ph-circle-notch spin' : on ? 'ph-arrows-clockwise' : PHONE_CAL ? 'ph-calendar-blank' : 'ph-google-logo');
  }
  const dot = document.getElementById('gcalDot'), txt = document.getElementById('gcalStatusText');
  if (dot && txt) {
    dot.className = 'sync-dot' + (on ? ' connected' : gcal.error ? ' error' : '');
    const n = gcal.events.length;
    txt.textContent = on ? `Connecté · ${n} événement${n > 1 ? 's' : ''} chargé${n > 1 ? 's' : ''}`
      : (!PHONE_CAL && gcal.wanted) ? 'Session expirée, reconnecte-toi' : 'Non connecté';
  }
  document.getElementById('gcalConnectBtn')?.style.setProperty('display', on ? 'none' : 'flex');
  document.getElementById('gcalDisconnectBtn')?.style.setProperty('display', on || gcal.wanted ? 'flex' : 'none');
}

// Libellés de la section Paramètres selon la plateforme
if (PHONE_CAL) {
  const t = document.getElementById('gcalSectionTitle'); if (t) t.lastChild.textContent = ' Agenda du téléphone';
  const c = document.getElementById('gcalConnectBtn'); if (c) c.innerHTML = '<i class="ph ph-calendar-blank" style="font-size:18px"></i> Autoriser l\'accès à l\'agenda';
  const d = document.getElementById('gcalDisconnectBtn'); if (d) d.innerHTML = '<i class="ph ph-eye-slash" style="font-size:14px"></i> Ne plus afficher l\'agenda';
  const h = document.getElementById('gcalHelpText'); if (h) h.innerHTML = 'Zenith lit les agendas synchronisés sur ce téléphone (Google Agenda compris) : les rendez-vous que tu dictes à Gemini y apparaissent. Les tâches datées peuvent y être ajoutées dans l\'agenda par défaut.';
}

document.getElementById('gcalBtn').addEventListener('click', () => calOn() ? gcalRefresh(true) : gcalConnect());
document.getElementById('gcalConnectBtn').addEventListener('click', () => gcalConnect());
document.getElementById('gcalDisconnectBtn').addEventListener('click', gcalDisconnect);

// =====================================================================
// ANNONCES VOCALES (idée reprise de Chronorganizer)
// =====================================================================
document.getElementById('voiceEnabledInput').addEventListener('change', e => { settings.voiceEnabled = e.target.checked; saveSettings(); });
document.getElementById('voiceTextFocusInput').addEventListener('change', e => { settings.voiceTextFocus = e.target.value.trim() || DEFAULT_SETTINGS.voiceTextFocus; saveSettings(); });
document.getElementById('voiceTextBreakInput').addEventListener('change', e => { settings.voiceTextBreak = e.target.value.trim() || DEFAULT_SETTINGS.voiceTextBreak; saveSettings(); });
document.getElementById('voiceTestBtn').addEventListener('click', () => {
  SoundBank.speak(settings.voiceTextFocus, { force: true });
});

// =====================================================================
// NOTES ⇄ TÂCHES — une note devient une tâche (et inversement) en un geste.
// Le contenu, la checklist et les tags suivent ; les réglages propres à
// l'autre forme (couleur de note, échéance de tâche…) sont gardés de côté
// pour revenir en arrière sans rien perdre.
// =====================================================================
const TASK_META_KEYS = ['priority','category','dueDate','dueTime','duration','recurrence','quadrant'];

function noteToTaskData(note) {
  const meta = note.taskMeta || {};
  return normalizeTask({
    ...meta,
    id: uid(),
    title: note.title,
    notes: note.content,
    tags: note.tags,
    subtasks: note.checklist,
    createdAt: note.createdAt,
    sortOrder: -1,
    noteMeta: { color: note.color, pinned: note.pinned }
  });
}
function taskToNoteData(task) {
  const taskMeta = {};
  TASK_META_KEYS.forEach(k => { taskMeta[k] = task[k] ?? null; });
  return normalizeNote({
    id: uid(),
    title: task.title,
    content: task.notes,
    tags: task.tags,
    checklist: task.subtasks,
    color: task.noteMeta?.color || 'default',
    pinned: task.noteMeta?.pinned || false,
    taskMeta,
    createdAt: task.createdAt,
    updatedAt: nowIso()
  });
}

async function convertNoteToTask(noteOrId) {
  const note = typeof noteOrId === 'string' ? notes.find(n => n.id === noteOrId) : noteOrId;
  if (!note) return;
  const task = noteToTaskData(note);
  notes = notes.filter(n => n.id !== note.id);
  tasks.unshift(task);
  await dbDelete('notes', note.id);
  await dbPut('tasks', task);
  buildFuseIndexes(); renderNotes(); renderTasks(); renderAgenda(); updatePomoTaskSelect();
  showUndoToast('<i class="ph ph-check-square" style="font-size:13px"></i> Note transformée en tâche', async () => {
    tasks = tasks.filter(t => t.id !== task.id);
    notes.unshift(note);
    await dbDelete('tasks', task.id);
    await dbPut('notes', note);
    buildFuseIndexes(); renderNotes(); renderTasks(); renderAgenda(); updatePomoTaskSelect();
  });
}
async function convertTaskToNote(taskOrId) {
  const task = typeof taskOrId === 'string' ? tasks.find(t => t.id === taskOrId) : taskOrId;
  if (!task) return;
  const note = taskToNoteData(task);
  tasks = tasks.filter(t => t.id !== task.id);
  notes.unshift(note);
  await dbDelete('tasks', task.id);
  await dbPut('notes', note);
  buildFuseIndexes(); renderNotes(); renderTasks(); renderAgenda(); updatePomoTaskSelect();
  showUndoToast('<i class="ph ph-note-pencil" style="font-size:13px"></i> Tâche transformée en note', async () => {
    notes = notes.filter(n => n.id !== note.id);
    tasks.push(task);
    await dbDelete('notes', note.id);
    await dbPut('tasks', task);
    buildFuseIndexes(); renderNotes(); renderTasks(); renderAgenda(); updatePomoTaskSelect();
  });
}
window.convertNoteToTask = convertNoteToTask;
window.convertTaskToNote = convertTaskToNote;

// Depuis les fiches : on prend ce qui est saisi (même non enregistré)
document.getElementById('noteToTaskBtn').addEventListener('click', async () => {
  const data = collectNoteFromModal();
  if (!data) return;
  closeModal('noteModal');
  await convertNoteToTask(data);
});
document.getElementById('taskToNoteBtn').addEventListener('click', async () => {
  const data = collectTaskFromModal();
  if (!data) return;
  const existing = tasks.find(t => t.id === data.id);
  if (existing) Object.assign(existing, data);
  closeModal('taskModal');
  await convertTaskToNote(existing || data);
});

// =====================================================================
// APPUI LONG — modifier une sous-tâche (carte ou fiche) sans ouvrir de menu.
// Sur ordinateur : double-clic ou clic droit.
// =====================================================================
const longPress = { timer: null, x: 0, y: 0, el: null, firedAt: 0 };
function lpCancel() { clearTimeout(longPress.timer); longPress.timer = null; longPress.el?.classList.remove('lp-pressing'); longPress.el = null; }
document.addEventListener('pointerdown', e => {
  const el = e.target.closest('[data-longpress]');
  if (!el || el.querySelector('input')) return;
  lpCancel();
  longPress.el = el; longPress.x = e.clientX; longPress.y = e.clientY;
  el.classList.add('lp-pressing');
  longPress.timer = setTimeout(() => {
    const target = longPress.el; lpCancel();
    if (!target) return;
    longPress.firedAt = Date.now();
    haptic('medium');
    handleLongPress(target);
  }, 480);
});
document.addEventListener('pointermove', e => {
  if (longPress.el && Math.hypot(e.clientX - longPress.x, e.clientY - longPress.y) > 10) lpCancel();
}, { passive: true });
['pointerup','pointercancel','scroll'].forEach(ev => document.addEventListener(ev, () => { if (longPress.timer) lpCancel(); }, true));
// Le clic qui suit un appui long ne doit pas cocher la case ni ouvrir la note
document.addEventListener('click', e => {
  if (Date.now() - longPress.firedAt < 600) { e.stopPropagation(); e.preventDefault(); }
}, true);
document.addEventListener('contextmenu', e => {
  const el = e.target.closest('[data-longpress]');
  if (!el) return;
  e.preventDefault();
  if (Date.now() - longPress.firedAt > 800 && !el.querySelector('input')) { longPress.firedAt = Date.now(); lpCancel(); handleLongPress(el); }
});
document.addEventListener('dblclick', e => {
  const el = e.target.closest('[data-longpress]');
  if (el && !el.querySelector('input')) { e.preventDefault(); handleLongPress(el); }
});

function handleLongPress(el) {
  const parts = el.dataset.longpress.split(':');
  if (parts[0] === 'edit') {           // fiche ouverte : edit:<task|note>:<index>
    const list = CHECKLIST_EDITORS[parts[1]].list();
    const i = Number(parts[2]);
    if (!list[i]) return;
    inlineEdit(el, list[i].text, val => {
      if (val) list[i].text = val; else list.splice(i, 1);
      renderChecklistEditor(parts[1]);
    });
  } else if (parts[0] === 'card') {    // carte : card:<task|note>:<ownerId>:<subId>
    const [, kind, ownerId, subId] = parts;
    const o = checklistOwner(kind, ownerId); if (!o) return;
    const st = o.list.find(s => s.id === subId); if (!st) return;
    inlineEdit(el, st.text, async val => {
      if (val === st.text) { if (kind === 'task') renderTasks(); else renderNotes(); return; }
      if (val) st.text = val; else o.list.splice(o.list.indexOf(st), 1);
      await saveChecklistOwner(kind, o);
      showToast(val ? '<i class="ph ph-check" style="font-size:13px"></i> Sous-tâche modifiée' : '<i class="ph ph-trash" style="font-size:13px"></i> Sous-tâche supprimée');
    });
  }
}

// Remplace un texte par un champ ; Entrée ou sortie = valider, Échap = annuler, vide = supprimer.
function inlineEdit(el, value, onDone) {
  const input = document.createElement('input');
  input.type = 'text'; input.className = 'inline-edit'; input.value = value;
  input.setAttribute('enterkeyhint', 'done');
  el.textContent = ''; el.appendChild(input);
  ['click','pointerdown','dblclick'].forEach(ev => input.addEventListener(ev, e => e.stopPropagation()));
  let finished = false;
  const finish = save => {
    if (finished) return; finished = true;
    const val = input.value.trim();
    onDone(save ? val : value);
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  setTimeout(() => { input.focus(); input.select(); }, 30);
}

// =====================================================================
// RÉGLAGES DES SONS — catalogue et lecture dans sounds.js (SoundBank)
// =====================================================================
function renderSoundSettings() {
  const s = settings.sound;
  document.getElementById('soundEnabledInput').checked = !!s.enabled;
  const sel = document.getElementById('alarmSoundInput');
  if (!sel.options.length) sel.innerHTML = SoundBank.alarms.map(a => `<option value="${a.key}">${a.label}</option>`).join('');
  sel.value = s.alarm;
  document.getElementById('alarmVolumeInput').value = s.alarmVolume;
  document.getElementById('alarmVolumeVal').textContent = s.alarmVolume + '%';
  document.getElementById('taskSoundInput').checked = !!s.taskComplete;
  document.getElementById('voiceVolumeInput').value = s.voiceVolume;
  document.getElementById('voiceVolumeVal').textContent = s.voiceVolume + '%';
  document.getElementById('soundOptions').classList.toggle('disabled', !s.enabled);
}
function saveSound(patch) { Object.assign(settings.sound, patch); saveSettings(); renderSoundSettings(); }
document.getElementById('soundEnabledInput').addEventListener('change', e => saveSound({ enabled: e.target.checked }));
document.getElementById('alarmSoundInput').addEventListener('change', e => { saveSound({ alarm: e.target.value }); SoundBank.playAlarm(e.target.value, settings.sound.alarmVolume, { force: true }); });
document.getElementById('alarmVolumeInput').addEventListener('input', e => { settings.sound.alarmVolume = Number(e.target.value); document.getElementById('alarmVolumeVal').textContent = e.target.value + '%'; });
document.getElementById('alarmVolumeInput').addEventListener('change', () => { saveSettings(); SoundBank.playAlarm(settings.sound.alarm, settings.sound.alarmVolume, { force: true }); });
document.getElementById('alarmTestBtn').addEventListener('click', () => SoundBank.playAlarm(settings.sound.alarm, settings.sound.alarmVolume, { force: true }));
document.getElementById('taskSoundInput').addEventListener('change', e => { saveSound({ taskComplete: e.target.checked }); SoundBank.playUi('complete'); });
document.getElementById('voiceVolumeInput').addEventListener('input', e => { settings.sound.voiceVolume = Number(e.target.value); document.getElementById('voiceVolumeVal').textContent = e.target.value + '%'; });
document.getElementById('voiceVolumeInput').addEventListener('change', () => saveSettings());
// Vibrations : réglage on/off (activé par défaut)
function renderHapticsSetting() { document.getElementById('hapticsInput').checked = settings.haptics !== false; setHapticsEnabled(settings.haptics !== false); }
document.getElementById('hapticsInput').addEventListener('change', e => { settings.haptics = e.target.checked; saveSettings(); setHapticsEnabled(e.target.checked); haptic('medium'); });

// =====================================================================
// SAUVEGARDES
//  • Instantanés automatiques sur l'appareil (IndexedDB, store « backups »),
//    un par jour, + avant chaque import / restauration (filet de sécurité).
//  • Export / import d'un fichier JSON (fusionner ou remplacer).
//  • Envoi automatique sur Google Drive après les modifications (optionnel).
// =====================================================================
const BACKUP_REASONS = { auto: 'Automatique', manual: 'Manuelle', 'before-import': 'Avant import', 'before-restore': 'Avant restauration' };
// Réglages « données » restaurés avec les tâches (la série et l'historique de complétion)
const DATA_SETTING_KEYS = ['completionDates', 'streak', 'lastActiveDate'];
// Préférences restaurées seulement si on le demande
const PREF_SETTING_KEYS = ['theme','accentPreset','fontSize','pomoDurations','pomoDailyGoal','voiceEnabled','voiceTextFocus','voiceTextBreak','sound','haptics','tasksView','notesView','currentSort'];
let backups = [];
let _dataDirty = false;
let _driveAutoTimer = null;

function markDataChanged(store) {
  if (store === 'backups') return;
  _dataDirty = true;
  renderTodaySoon();
  if (store === 'tasks') scheduleRemindersSoon();
  scheduleSync();
  if (settings.backup?.driveAuto) {
    clearTimeout(_driveAutoTimer);
    _driveAutoTimer = setTimeout(driveAutoSave, 60 * 1000);
  }
}

function exportableSettings() {
  const out = JSON.parse(JSON.stringify(settings));
  delete out.gdriveToken;
  return out;
}
function buildBackupPayload() {
  return {
    _meta: { version: 4, app: 'zenith', appVersion: APP_VERSION, exportedAt: new Date().toISOString(), taskCount: tasks.length, noteCount: notes.length, sessionCount: sessions.length },
    tasks, notes, sessions,
    settings: exportableSettings()
  };
}

async function loadBackups() {
  if (!db) { backups = []; return; }
  try { backups = (await db.getAll('backups')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); } catch (e) { backups = []; }
}
async function makeSnapshot(reason = 'manual') {
  if (!db) return null;
  const snap = {
    id: uid(), createdAt: new Date().toISOString(), reason, appVersion: APP_VERSION,
    counts: { tasks: tasks.length, notes: notes.length, sessions: sessions.length },
    data: JSON.parse(JSON.stringify(buildBackupPayload()))
  };
  try {
    await db.put('backups', snap);
    await loadBackups();
    // On garde les N plus récents
    const extra = backups.slice(Math.max(1, Number(settings.backup.keep) || 10));
    for (const b of extra) await db.delete('backups', b.id);
    if (extra.length) await loadBackups();
  } catch (e) { console.warn('[backup] snapshot', e); return null; }
  return snap;
}
async function autoBackupCheck() {
  if (!settings.backup.auto || !db) return;
  if (!tasks.length && !notes.length && !sessions.length) return;
  const last = settings.backup.lastAuto ? new Date(settings.backup.lastAuto).getTime() : 0;
  if (Date.now() - last < 20 * 3600 * 1000) return;
  const snap = await makeSnapshot('auto');
  if (snap) { settings.backup.lastAuto = snap.createdAt; saveSettings(); renderBackupSettings(); }
}

// mode 'replace' : remplace tout ; 'merge' : ajoute ce qui manque (même id = on garde la version de l'appareil)
async function applyBackupData(data, { mode = 'replace', withSettings = false } = {}) {
  const merge = (current, incoming) => {
    const ids = new Set(current.map(x => x.id));
    return [...current, ...incoming.filter(x => !ids.has(x.id))];
  };
  if (Array.isArray(data.tasks)) {
    const inc = data.tasks.map(normalizeTask).filter(x => !x.deletedAt);
    tasks = mode === 'merge' ? merge(tasks, inc) : inc;
    await dbReplaceAll('tasks', tasks);
  }
  if (Array.isArray(data.notes)) {
    const inc = data.notes.map(normalizeNote).filter(x => !x.deletedAt);
    notes = mode === 'merge' ? merge(notes, inc) : inc;
    await dbReplaceAll('notes', notes);
  }
  if (Array.isArray(data.sessions)) {
    const inc = data.sessions.map(normalizeSession).filter(x => !x.deletedAt);
    sessions = mode === 'merge' ? merge(sessions, inc) : inc;
    await dbReplaceAll('sessions', sessions);
  }
  const s = data.settings;
  if (s && typeof s === 'object') {
    if (Array.isArray(s.completionDates)) {
      settings.completionDates = mode === 'merge' ? [...new Set([...settings.completionDates, ...s.completionDates])] : [...s.completionDates];
    }
    if (withSettings) {
      PREF_SETTING_KEYS.forEach(k => { if (s[k] !== undefined) settings[k] = JSON.parse(JSON.stringify(s[k])); });
      settings.sound = { ...DEFAULT_SETTINGS.sound, ...(settings.sound || {}) };
      settings.pomoDurations = { ...DEFAULT_SETTINGS.pomoDurations, ...(settings.pomoDurations || {}) };
      applyFontSize(settings.fontSize); applyTheme(settings.theme); applyAccent(settings.accentPreset);
      if (!pomo.running) pomoSetMode(pomo.mode);
    }
    updateStreak(); saveSettings();
  }
  tasks.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
  buildFuseIndexes(); renderAll();
}

// ── Export ──
async function exportBackupFile(payload = buildBackupPayload(), name = `zenith-${todayStr()}.json`) {
  const json = JSON.stringify(payload, null, 2);
  // Dans l'APK, le téléchargement d'un blob ne fait rien : on passe par le partage Android
  if (IS_NATIVE && navigator.canShare) {
    try {
      const file = new File([json], name, { type: 'application/json' });
      if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Sauvegarde Zenith' }); return; }
    } catch (e) { if (e?.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('<i class="ph ph-export" style="font-size:13px"></i> Export réussi !');
}

// ── Import : choix fusionner / remplacer ──
let _pendingImport = null;
function openImportDialog(data, sourceLabel) {
  _pendingImport = data;
  const n = k => Array.isArray(data[k]) ? data[k].length : 0;
  const when = data._meta?.exportedAt || data._meta?.savedAt;
  document.getElementById('importSummary').innerHTML = `
    <div><b>${escHtml(sourceLabel)}</b>${when ? ` · ${new Date(when).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}</div>
    <div class="import-counts"><span><i class="ph ph-check-square"></i> ${n('tasks')} tâches</span><span><i class="ph ph-note-pencil"></i> ${n('notes')} notes</span><span><i class="ph ph-timer"></i> ${n('sessions')} sessions</span></div>
    <div class="import-now">Sur cet appareil : ${tasks.length} tâches, ${notes.length} notes, ${sessions.length} sessions.</div>`;
  document.getElementById('importSettingsRow').style.display = data.settings ? 'flex' : 'none';
  document.getElementById('importSettingsInput').checked = false;
  openModal('importModal');
}
async function runPendingImport(mode) {
  const data = _pendingImport; if (!data) return;
  _pendingImport = null;
  closeModal('importModal');
  await makeSnapshot('before-import');
  await applyBackupData(data, { mode, withSettings: document.getElementById('importSettingsInput').checked });
  renderBackupSettings();
  showToast(mode === 'merge'
    ? '<i class="ph ph-git-merge" style="font-size:13px"></i> Fusion réussie (sauvegarde faite avant)'
    : '<i class="ph ph-download-simple" style="font-size:13px"></i> Données remplacées (sauvegarde faite avant)', 3500);
}
document.getElementById('importMergeBtn').addEventListener('click', () => runPendingImport('merge'));
document.getElementById('importReplaceBtn').addEventListener('click', () => runPendingImport('replace'));

function readImportFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try { data = JSON.parse(reader.result); }
    catch { showToast('<i class="ph ph-x-circle" style="font-size:13px"></i> JSON invalide'); return; }
    const errors = validateImportData(data);
    if (errors.length) {
      showToast(`<i class="ph ph-warning" style="font-size:13px"></i> Fichier refusé : ${escHtml(errors.slice(0, 2).join(' · '))}${errors.length > 2 ? '…' : ''}`, 5000);
      return;
    }
    openImportDialog(data, file.name);
  };
  reader.readAsText(file);
}

// ── Liste des sauvegardes dans les Paramètres ──
function fmtBackupDate(iso) {
  return new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function renderBackupSettings() {
  const b = settings.backup;
  const el = id => document.getElementById(id);
  if (!el('backupAutoInput')) return;
  el('backupAutoInput').checked = !!b.auto;
  el('backupKeepInput').value = String(b.keep);
  el('backupDriveAutoInput').checked = !!b.driveAuto;
  el('backupDriveHint').textContent = b.lastDrive ? `Dernier envoi sur Drive : ${fmtBackupDate(b.lastDrive)}` : (gdriveConnected || IS_NATIVE ? 'Envoi 1 minute après la dernière modification.' : 'Connecte Google Drive (section Sync cloud) pour l’activer.');
  const list = el('backupList');
  if (!backups.length) { list.innerHTML = '<div class="backup-empty">Aucune sauvegarde sur cet appareil pour l’instant.</div>'; return; }
  list.innerHTML = backups.map(bk => `
    <div class="backup-item" data-id="${bk.id}">
      <div class="backup-info">
        <div class="backup-date">${fmtBackupDate(bk.createdAt)}</div>
        <div class="backup-meta">${BACKUP_REASONS[bk.reason] || bk.reason} · ${bk.counts.tasks} tâches · ${bk.counts.notes} notes</div>
      </div>
      <button class="task-action-btn" title="Restaurer" data-act="backupRestore" data-id="${escHtml(bk.id)}"><i class="ph ph-arrow-counter-clockwise"></i></button>
      <button class="task-action-btn" title="Télécharger" data-act="backupDownload" data-id="${escHtml(bk.id)}"><i class="ph ph-download-simple"></i></button>
      <button class="task-action-btn" title="Supprimer" data-act="backupDelete" data-id="${escHtml(bk.id)}"><i class="ph ph-trash"></i></button>
    </div>`).join('');
}
// Restauration en deux temps : 1er appui = « Confirmer ? », 2e appui = restaure
const wRestoreBackup = async (id, btn) => {
  const bk = backups.find(b => b.id === id); if (!bk) return;
  if (!btn.classList.contains('confirm')) {
    btn.classList.add('confirm'); btn.innerHTML = '<span style="font-size:var(--fs-xs);font-weight:700">OK ?</span>';
    setTimeout(() => { if (btn.isConnected) { btn.classList.remove('confirm'); btn.innerHTML = '<i class="ph ph-arrow-counter-clockwise"></i>'; } }, 3000);
    return;
  }
  await makeSnapshot('before-restore');
  await applyBackupData(bk.data, { mode: 'replace' });
  renderBackupSettings();
  showToast(`<i class="ph ph-arrow-counter-clockwise" style="font-size:13px"></i> Restauré : ${fmtBackupDate(bk.createdAt)}`, 3500);
};
const wDownloadBackup = id => {
  const bk = backups.find(b => b.id === id);
  if (bk) exportBackupFile(bk.data, `zenith-${bk.createdAt.slice(0, 16).replace(/[T:]/g, '-')}.json`);
};
const wDeleteBackup = async id => {
  if (!db) return;
  await db.delete('backups', id);
  await loadBackups(); renderBackupSettings();
};

document.getElementById('backupNowBtn').addEventListener('click', async () => {
  const snap = await makeSnapshot('manual');
  renderBackupSettings();
  showToast(snap ? '<i class="ph ph-floppy-disk" style="font-size:13px"></i> Sauvegarde enregistrée sur l’appareil' : '<i class="ph ph-warning" style="font-size:13px"></i> Sauvegarde impossible');
});
document.getElementById('backupExportBtn').addEventListener('click', () => exportBackupFile());
document.getElementById('backupImportBtn').addEventListener('click', () => document.getElementById('importFileInput').click());
document.getElementById('backupAutoInput').addEventListener('change', e => { settings.backup.auto = e.target.checked; saveSettings(); autoBackupCheck(); });
document.getElementById('backupKeepInput').addEventListener('change', async e => {
  settings.backup.keep = Number(e.target.value); saveSettings();
  const extra = backups.slice(settings.backup.keep);
  for (const b of extra) await db?.delete('backups', b.id);
  await loadBackups(); renderBackupSettings();
});
document.getElementById('backupDriveAutoInput').addEventListener('change', e => {
  settings.backup.driveAuto = e.target.checked; saveSettings(); renderBackupSettings();
  if (e.target.checked && !gdriveConnected && !IS_NATIVE) showToast('<i class="ph ph-info" style="font-size:13px"></i> Connecte d’abord Google Drive', 3000);
  if (e.target.checked && _dataDirty) driveAutoSave();
});

// ── Envoi automatique sur Drive ──
async function driveAutoSave() {
  if (!settings.backup.driveAuto || !GDRIVE.CLIENT_ID) return;
  if (!gdriveToken && IS_NATIVE) {
    // Sur Android, le jeton se renouvelle sans fenêtre si le compte a déjà autorisé Drive
    try {
      const { token, expiresIn } = await googleAccessToken(GDRIVE.SCOPES, { silent: true });
      rememberDriveToken(token, expiresIn); gdriveConnected = true; updateSyncUI();
    } catch (e) { return; }
  }
  if (!gdriveToken) return;
  const ok = await gdriveUpload({ silent: true });
  if (ok) { _dataDirty = false; settings.backup.lastDrive = new Date().toISOString(); saveSettings(); renderBackupSettings(); }
}

function initBackups() {
  loadBackups().then(() => { renderBackupSettings(); autoBackupCheck(); });
  setInterval(autoBackupCheck, 60 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      autoBackupCheck();
      // On quitte l'app : on n'attend pas la minute pour envoyer sur Drive
      if (settings.backup.driveAuto && _dataDirty) { clearTimeout(_driveAutoTimer); driveAutoSave(); }
    }
  });
}

// ===================== RENDER ALL =====================
function renderAll() {
  renderToday();
  renderTasks();
  renderAgenda();
  renderNotes();
  renderDashboard();
  renderPomoHistory();
  updatePomoTaskSelect();
  updateSessionDots();
  document.querySelectorAll('#sortChips .chip').forEach(c => c.classList.toggle('active', c.dataset.sort === settings.currentSort));
  document.querySelectorAll('[data-filter-p]').forEach(cb => { cb.checked = settings.filterPriority.includes(cb.dataset.filterP); });
  document.getElementById('filterCategory').value = settings.filterCategory || '';
  document.getElementById('filterStatus').value = settings.filterStatus || '';
}

// ===================== INIT =====================

// =====================================================================
// CLOUD SYNC — Google Drive (JSON file approach)
// Utilise le Google Identity Services (GIS) pour l'OAuth2.
// Le fichier "zenith-sync.json" est sauvegardé dans l'AppData Drive.
// Aucune clé API exposée côté client — l'OAuth GIS gère tout.
// =====================================================================
const GDRIVE = {
  CLIENT_ID: '',           // ← À remplir : votre OAuth2 Client ID (console.cloud.google.com)
  SCOPES: 'https://www.googleapis.com/auth/drive.appdata',
  FILE_NAME: 'zenith-sync.json',
  DISCOVERY: 'https://www.googleapis.com/discovery/v1/apis/drive/v3/rest',
};

let gdriveToken    = null;   // access_token courant
let gdriveFileId   = null;   // id du fichier sur Drive
let gdriveReady    = false;  // GIS script chargé
let gdriveConnected = false;

// ── Chargement dynamique des scripts Google ──────────────────────────
function loadGoogleScripts() {
  if (document.getElementById('gis-script')) return;
  const s = document.createElement('script');
  s.id = 'gis-script';
  s.src = 'https://accounts.google.com/gsi/client';
  s.async = true; s.defer = true;
  s.onload = () => { gdriveReady = true; };
  document.head.appendChild(s);
}

// ── Authentification OAuth2 (popup) ──────────────────────────────────
function gdriveSignIn() {
  if (!GDRIVE.CLIENT_ID) {
    showToast('<i class="ph ph-warning"></i> CLIENT_ID non configuré — voir documentation');
    openSyncConfigModal();
    return;
  }
  googleAccessToken(GDRIVE.SCOPES).then(linkDrive).catch(e => setSyncStatus('error', 'Erreur auth : ' + e.message));
}
function linkDrive({ token, expiresIn }) {
    rememberDriveToken(token, expiresIn);
    try { localStorage.setItem(LS_DRIVE_LINKED, '1'); } catch (e) {}
    gdriveConnected = true;
    setSyncStatus('connected', 'Connecté à Google Drive');
    updateSyncUI();
    showToast({ icon: 'ph-check-circle', title: 'Google Drive connecté', detail: 'Synchro entre tes appareils activée' });
    syncNow({ reason: 'connect' });
}

function gdriveSignOut() {
  if (gdriveToken) window.google?.accounts?.oauth2?.revoke?.(gdriveToken, () => {});
  forgetDriveToken();
  gdriveFileId = null; gdriveConnected = false; syncState.fileId = null;
  try { localStorage.removeItem(LS_DRIVE_LINKED); } catch (e) {}
  delete settings.gdriveToken;
  saveSettings();
  setSyncStatus('off', 'Non connecté');
  updateSyncUI();
  showToast('<i class="ph ph-sign-out"></i> Déconnecté');
}

// ── Helpers API Drive ─────────────────────────────────────────────────
async function driveRequest(method, url, body, contentType = 'application/json') {
  const resp = await fetch(url, {
    method,
    headers: {
      'Authorization': 'Bearer ' + gdriveToken,
      ...(body ? { 'Content-Type': contentType } : {}),
    },
    body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  if (resp.status === 401) { forgetDriveToken(); throw new Error('Session Google expirée'); }
  return resp;
}

async function driveFindFile() {
  const r = await driveRequest('GET',
    `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=name='${GDRIVE.FILE_NAME}'&fields=files(id,name,modifiedTime)`
  );
  const json = await r.json();
  return json.files?.[0] || null;
}

// ── Upload (sauvegarde) ───────────────────────────────────────────────
async function gdriveUpload({ silent = false } = {}) {
  if (typeof silent !== 'boolean') silent = false; // appelé directement comme gestionnaire de clic
  if (!gdriveToken) { if (!silent) showToast('<i class="ph ph-warning"></i> Non connecté'); return false; }
  setSyncStatus('syncing', 'Sauvegarde en cours…');
  try {
    const payload = JSON.stringify({ ...buildBackupPayload(), _meta: { ...buildBackupPayload()._meta, savedAt: new Date().toISOString() } }, null, 2);

    // Chercher fichier existant
    if (!gdriveFileId) {
      const existing = await driveFindFile();
      gdriveFileId = existing?.id || null;
    }

    if (gdriveFileId) {
      // Patch le contenu
      await driveRequest('PATCH',
        `https://www.googleapis.com/upload/drive/v3/files/${gdriveFileId}?uploadType=media`,
        payload, 'application/json'
      );
    } else {
      // Créer le fichier dans appDataFolder
      const meta = { name: GDRIVE.FILE_NAME, parents: ['appDataFolder'] };
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
      form.append('file',     new Blob([payload],              { type: 'application/json' }));
      const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + gdriveToken },
        body: form,
      });
      const j = await r.json();
      gdriveFileId = j.id;
    }
    setSyncStatus('connected', 'Sauvegardé · ' + new Date().toLocaleTimeString('fr-FR', {hour:'2-digit',minute:'2-digit'}));
    if (!silent) showToast('<i class="ph ph-cloud-check"></i> Sauvegardé sur Google Drive');
    settings.backup.lastDrive = new Date().toISOString(); saveSettings();
    return true;
  } catch(e) {
    setSyncStatus('error', 'Erreur : ' + e.message);
    if (!silent) showToast('<i class="ph ph-x-circle"></i> Échec sauvegarde');
    return false;
  }
}

// ── Download (restauration) ───────────────────────────────────────────
async function gdriveDownload() {
  if (!gdriveToken) { showToast('<i class="ph ph-warning"></i> Non connecté'); return; }
  setSyncStatus('syncing', 'Restauration en cours…');
  try {
    if (!gdriveFileId) {
      const existing = await driveFindFile();
      if (!existing) { setSyncStatus('connected', 'Aucune sauvegarde trouvée'); showToast('<i class="ph ph-info"></i> Aucune sauvegarde cloud'); return; }
      gdriveFileId = existing.id;
    }
    const r = await driveRequest('GET',
      `https://www.googleapis.com/drive/v3/files/${gdriveFileId}?alt=media`
    );
    const data = await r.json();
    const errors = validateImportData(data);
    if (errors.length) { setSyncStatus('error', 'Données invalides'); showToast('<i class="ph ph-warning"></i> Fichier cloud invalide'); return; }

    // Filet de sécurité : instantané local avant d'écraser les données
    await makeSnapshot('before-restore');
    await applyBackupData(data, { mode: 'replace' });
    renderBackupSettings();
    setSyncStatus('connected', 'Restauré · ' + new Date().toLocaleTimeString('fr-FR', {hour:'2-digit',minute:'2-digit'}));
    showToast('<i class="ph ph-cloud-arrow-down"></i> Données restaurées depuis Drive !');
  } catch(e) {
    setSyncStatus('error', 'Erreur : ' + e.message);
    showToast('<i class="ph ph-x-circle"></i> Échec restauration');
  }
}

// =====================================================================
// SYNCHRO ENTRE APPAREILS (v4.2) — fichier zenith-sync-live.json dans appData de Google Drive.
// À l'ouverture, au retour sur l'app et 5 s après une modification : on lit le fichier, on fusionne
// élément par élément (updatedAt le plus récent gagne, suppressions comprises, voir mergeSync),
// on écrit chez soi ce qui vient d'ailleurs et on renvoie le fichier si l'autre appareil n'est pas à jour.
// Pas de serveur ni de compte : seulement le dossier caché de Zenith sur le Drive de Bertrand.
// =====================================================================
const LS_DRIVE_TOKEN = 'zenith_gdrive_token';   // { token, exp } : jeton d'accès (1 h), pas un mot de passe
const LS_DRIVE_LINKED = 'zenith_gdrive_linked';  // « Drive connecté » survit à l'expiration du jeton
const LS_DEVICE_ID = 'zenith_device_id';
const SYNC_DEBOUNCE_MS = 5000;
const syncState = { running: false, again: false, timer: null, fileId: null, lastRun: 0 };

function deviceId() {
  let id = '';
  try { id = localStorage.getItem(LS_DEVICE_ID) || ''; } catch (e) {}
  if (!id) { id = (IS_NATIVE ? 'android-' : 'web-') + uid(); try { localStorage.setItem(LS_DEVICE_ID, id); } catch (e) {} }
  return id;
}
function isDriveLinked() { try { return localStorage.getItem(LS_DRIVE_LINKED) === '1'; } catch (e) { return false; } }
function rememberDriveToken(token, expiresIn = 3600) {
  gdriveToken = token;
  try { localStorage.setItem(LS_DRIVE_TOKEN, JSON.stringify({ token, exp: Date.now() + (Number(expiresIn) - 60) * 1000 })); } catch (e) {}
}
function forgetDriveToken() {
  gdriveToken = null;
  try { localStorage.removeItem(LS_DRIVE_TOKEN); } catch (e) {}
}
function restoreDriveSession() {
  // Anciennes versions : le jeton était dans les réglages sans « connecté » mémorisé
  if (settings.gdriveToken && !isDriveLinked()) { try { localStorage.setItem(LS_DRIVE_LINKED, '1'); } catch (e) {} delete settings.gdriveToken; saveSettings(); }
  gdriveConnected = isDriveLinked();
  try {
    const t = JSON.parse(localStorage.getItem(LS_DRIVE_TOKEN) || 'null');
    if (t?.token && t.exp > Date.now()) gdriveToken = t.token; else forgetDriveToken();
  } catch (e) { forgetDriveToken(); }
  updateSyncUI();
  if (gdriveConnected) setSyncStatus('connected', settings.sync.last ? 'Synchronisé · ' + fmtBackupDate(settings.sync.last) : 'Connecté à Google Drive');
}
/** Jeton valide, renouvelé sans fenêtre sur Android ; sur le web, une fenêtre Google seulement après un appui. */
async function ensureDriveToken({ interactive = false } = {}) {
  if (gdriveToken) return gdriveToken;
  if (!GDRIVE.CLIENT_ID) return null;
  if (IS_NATIVE || interactive) {
    try {
      const { token, expiresIn } = await googleAccessToken(GDRIVE.SCOPES, IS_NATIVE && !interactive ? { silent: true } : { prompt: '' });
      rememberDriveToken(token, expiresIn);
      return token;
    } catch (e) { return null; }
  }
  return null;
}
function scheduleSync(delay = SYNC_DEBOUNCE_MS) {
  if (!gdriveConnected || settings.sync?.auto === false) return;
  clearTimeout(syncState.timer);
  syncState.timer = setTimeout(() => { syncState.timer = null; syncNow({ reason: 'change' }); }, delay);
}
// Écrit les éléments venus d'un autre appareil, sans les ré-horodater, et seulement s'ils sont
// toujours plus récents que ce qu'il y a en base (l'utilisateur a pu modifier pendant la synchro).
async function dbPutFromSync(store, items) {
  if (!db || !items.length) return 0;
  const tx = db.transaction(store, 'readwrite');
  let n = 0;
  for (const it of items) {
    const cur = await tx.store.get(it.id);
    if (!cur || String(it.updatedAt) > String(cur.updatedAt || '')) { await tx.store.put(it); n++; }
  }
  await tx.done;
  return n;
}

async function syncNow({ interactive = false, reason = '' } = {}) {
  if (!gdriveConnected || !GDRIVE.CLIENT_ID || !db) return false;
  if (!interactive && settings.sync?.auto === false) return false;
  if (!navigator.onLine) { setSyncStatus('error', 'Hors ligne : synchro à la reconnexion'); return false; }
  if (syncState.running) { syncState.again = true; return false; }
  syncState.running = true; clearTimeout(syncState.timer); syncState.timer = null;
  let ok = false;
  try {
    const token = await ensureDriveToken({ interactive });
    if (!token) { setSyncStatus('error', 'Session Google expirée : touche « Synchroniser maintenant »'); return false; }
    setSyncStatus('syncing', 'Synchronisation…');
    const [t, n, se] = await Promise.all(['tasks', 'notes', 'sessions'].map(dbGetAll));
    const local = { tasks: t.map(normalizeTask), notes: n.map(normalizeNote), sessions: se.map(normalizeSession), completionDates: settings.completionDates || [] };
    const run = async () => {
      if (!syncState.fileId) syncState.fileId = (await findSyncFile(token))?.id || null;
      const remote = syncState.fileId ? parseSyncFile(await readSyncFile(token, syncState.fileId)) : null;
      return mergeSync(local, remote);
    };
    let res;
    try { res = await run(); }
    catch (e) { if (e.status !== 404) throw e; syncState.fileId = null; res = await run(); }   // fichier supprimé ailleurs
    let received = 0;
    for (const store of ['tasks', 'notes', 'sessions']) received += await dbPutFromSync(store, res.toLocal[store]);
    if (res.completionDatesChanged) { settings.completionDates = res.merged.completionDates; updateStreak(); }
    if (received || res.completionDatesChanged) {
      await loadAllData(); buildFuseIndexes(); renderAll(); scheduleRemindersSoon();
    }
    if (res.toRemote) syncState.fileId = await writeSyncFile(token, syncState.fileId, JSON.stringify(buildSyncFile(res.merged, deviceId())));
    settings.sync.last = nowIso(); saveSettings();
    const time = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    setSyncStatus('connected', `Synchronisé · ${time}${received ? ` · ${received} reçu${received > 1 ? 's' : ''}` : ''}`);
    if (interactive || (received && reason !== 'change')) {
      showToast({ icon: 'ph-arrows-clockwise', title: 'Synchronisé', detail: received ? `${received} élément${received > 1 ? 's' : ''} reçu${received > 1 ? 's' : ''} de tes autres appareils` : 'Tout est à jour' });
    }
    ok = true;
  } catch (e) {
    if (e.status === 401) forgetDriveToken();
    setSyncStatus('error', e.status === 401 ? 'Session Google expirée : touche « Synchroniser maintenant »' : 'Synchro impossible : ' + (e.message || 'erreur'));
    if (interactive) showToast({ icon: 'ph-warning', title: 'Synchro impossible', detail: e.message || 'Réessaie plus tard' });
  } finally {
    syncState.running = false; syncState.lastRun = Date.now();
    if (syncState.again) { syncState.again = false; scheduleSync(1500); }
  }
  return ok;
}

function initSync() {
  restoreDriveSession();
  if (gdriveConnected) setTimeout(() => syncNow({ reason: 'start' }), 1200);
  document.addEventListener('visibilitychange', () => {
    if (!gdriveConnected) return;
    if (document.visibilityState === 'visible' && Date.now() - syncState.lastRun > 20000) syncNow({ reason: 'resume' });
    // On quitte l'app avec une modification en attente : on l'envoie tout de suite
    if (document.visibilityState === 'hidden' && syncState.timer) syncNow({ reason: 'leave' });
  });
  window.addEventListener('online', () => { if (gdriveConnected) syncNow({ reason: 'online' }); });
}

// ── UI helpers ────────────────────────────────────────────────────────
function setSyncStatus(state, text) {
  const dot  = document.getElementById('syncDot');
  const label = document.getElementById('syncStatusText');
  if (!dot || !label) return;
  dot.className  = 'sync-dot' + (state !== 'off' ? ' ' + state : '');
  label.textContent = text;
}

function updateSyncUI() {
  const on  = gdriveConnected;
  document.getElementById('syncConnectBtn')?.style.setProperty('display', on ? 'none' : 'flex');
  document.getElementById('syncNowBtn')?.style.setProperty('display', on ? 'flex' : 'none');
  document.getElementById('syncAutoRow')?.style.setProperty('display', on ? 'flex' : 'none');
  const auto = document.getElementById('syncAutoInput'); if (auto) auto.checked = settings.sync.auto !== false;
  document.getElementById('syncUploadBtn')?.style.setProperty('display', on ? 'flex' : 'none');
  document.getElementById('syncDownloadBtn')?.style.setProperty('display', on ? 'flex' : 'none');
  document.getElementById('syncDisconnectBtn')?.style.setProperty('display', on ? 'flex' : 'none');
}

// ── Modal config CLIENT_ID ────────────────────────────────────────────
function openSyncConfigModal() {
  // Petite boîte inline pour saisir le CLIENT_ID si absent
  const existing = document.getElementById('syncConfigInline');
  if (existing) { existing.remove(); return; }
  const div = document.createElement('div');
  div.id = 'syncConfigInline';
  div.innerHTML = `
    <div style="background:var(--surface);border:1px solid var(--border);border-radius:var(--shape-md);padding:12px;margin-top:8px">
      <div style="font-size:var(--fs-xs);font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:8px">
        <i class="ph ph-key"></i> OAuth2 Client ID
      </div>
      <input type="text" id="clientIdInput" class="input" placeholder="xxxxxxxx.apps.googleusercontent.com"
        value="${GDRIVE.CLIENT_ID}" style="font-size:var(--fs-md);margin-bottom:8px">
      <div style="display:flex;gap:6px">
        <button class="btn-primary" style="flex:1;font-size:var(--fs-sm)"
          data-act="saveClientId"><i class="ph ph-check"></i> Enregistrer</button>
        <button class="btn-ghost" style="font-size:var(--fs-sm)"
          data-act="closeSyncInline"><i class="ph ph-x"></i></button>
      </div>
      <div style="font-size:var(--fs-xs);color:var(--text-3);margin-top:8px;line-height:1.6">
        Crée un projet sur <strong>console.cloud.google.com</strong>,<br>
        active l'API Google Drive, génère un Client ID OAuth2<br>
        avec <em>https://&lt;ton-domaine&gt;</em> comme origine autorisée.
      </div>
    </div>`;
  const section = document.querySelector('#settingsModal .sync-status-bar')?.closest('.settings-section');
  section?.appendChild(div);
}
const saveClientId = () => {
  const val = document.getElementById('clientIdInput')?.value.trim();
  if (val) {
    GDRIVE.CLIENT_ID = val;
    localStorage.setItem('zenith_gdrive_client_id', val);
    document.getElementById('syncConfigInline')?.remove();
    showToast('<i class="ph ph-check"></i> Client ID enregistré');
    loadGoogleScripts();
  }
};

// ── Event listeners pour les boutons sync ─────────────────────────────
document.addEventListener('DOMContentLoaded', () => {}, false); // safety
setTimeout(() => {
  document.getElementById('syncConnectBtn')?.addEventListener('click', gdriveSignIn);
  document.getElementById('syncUploadBtn')?.addEventListener('click', gdriveUpload);
  document.getElementById('syncDownloadBtn')?.addEventListener('click', gdriveDownload);
  document.getElementById('syncDisconnectBtn')?.addEventListener('click', gdriveSignOut);
  document.getElementById('syncNowBtn')?.addEventListener('click', () => syncNow({ interactive: true, reason: 'manual' }));
  document.getElementById('syncAutoInput')?.addEventListener('change', e => {
    settings.sync.auto = e.target.checked; saveSettings();
    if (e.target.checked) syncNow({ reason: 'auto-on' });
  });

  // Restaurer CLIENT_ID depuis localStorage
  const savedCid = localStorage.getItem('zenith_gdrive_client_id');
  if (savedCid) GDRIVE.CLIENT_ID = savedCid;
  // Charger GIS si CLIENT_ID présent
  if (GDRIVE.CLIENT_ID) loadGoogleScripts();
}, 0);

// =====================================================================
// JETON GOOGLE — un seul point d'entrée pour Drive, Agenda et Tasks.
//  • Navigateur : Google Identity Services (popup).
//  • App Android : Google interdit l'OAuth dans une WebView, on passe donc par
//    le plugin natif @capgo/capacitor-social-login (Credential Manager +
//    AuthorizationClient). Il faut un client OAuth « Android » (SHA-1 de la clé
//    de signature) dans le même projet Google Cloud ; le Client ID saisi dans
//    l'app reste le client « Web ».
// =====================================================================
let _nativeGoogleInitFor = null;

function waitFor(check, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    (function poll() {
      if (check()) return resolve();
      if (Date.now() - t0 > timeoutMs) return reject(new Error('Chargement Google trop long'));
      setTimeout(poll, 150);
    })();
  });
}

async function googleAccessToken(scope, { prompt = '', silent = false } = {}) {
  if (!GDRIVE.CLIENT_ID) throw new Error('no_client_id');
  if (IS_NATIVE) {
    const SL = NativePlugins.SocialLogin;
    if (!SL) throw new Error('Plugin Google absent');
    if (_nativeGoogleInitFor !== GDRIVE.CLIENT_ID) {
      await SL.initialize({ google: { webClientId: GDRIVE.CLIENT_ID } });
      _nativeGoogleInitFor = GDRIVE.CLIENT_ID;
    }
    const options = { scopes: [scope] };
    // Mode discret (import automatique) : compte déjà autorisé, sans sélecteur si possible
    if (silent) Object.assign(options, { style: 'bottom', filterByAuthorizedAccounts: true, autoSelectEnabled: true });
    const res = await SL.login({ provider: 'google', options });
    const token = res?.result?.accessToken?.token;
    if (!token) throw new Error('Google n\'a pas renvoyé de jeton');
    return { token, expiresIn: 3300 };
  }
  if (silent) throw new Error('interaction_required'); // une popup exige un geste de l'utilisateur
  if (!window.google?.accounts?.oauth2) { loadGoogleScripts(); await waitFor(() => window.google?.accounts?.oauth2); }
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: GDRIVE.CLIENT_ID,
      scope,
      callback: resp => resp.error ? reject(new Error(resp.error)) : resolve({ token: resp.access_token, expiresIn: Number(resp.expires_in) || 3600 }),
      error_callback: err => reject(new Error(err?.type || 'popup_closed'))
    });
    client.requestAccessToken({ prompt });
  });
}

// =====================================================================
// GOOGLE TASKS → ZENITH
// Quand on dit à Gemini « ajoute une tâche… », Gemini l'enregistre dans
// Google Tasks (c'est sa cible par défaut sur Android). Zenith récupère ces
// tâches automatiquement (ouverture de l'app, retour au premier plan) et,
// par défaut, les coche dans Google Tasks pour que la liste serve de boîte
// de réception. Limite de l'API : Google Tasks ne garde que la date, pas l'heure.
// =====================================================================
const GTASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
const GTASKS_API = 'https://tasks.googleapis.com/tasks/v1';
const LS_GTASKS = 'zenith_gtasks';
const gtasks = { token: null, expiresAt: 0, wanted: false, auto: true, markDone: true, imported: [], lastImport: null, busy: false, lastTry: 0, error: null };

(function restoreGtasks() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_GTASKS) || '{}');
    Object.assign(gtasks, {
      wanted: !!s.wanted, auto: s.auto !== false, markDone: s.markDone !== false,
      imported: Array.isArray(s.imported) ? s.imported : [], lastImport: s.lastImport || null
    });
    if (s.token && s.expiresAt > Date.now() + 60000) { gtasks.token = s.token; gtasks.expiresAt = s.expiresAt; }
  } catch (e) {}
})();
function persistGtasks() {
  const { token, expiresAt, wanted, auto, markDone, imported, lastImport } = gtasks;
  try { localStorage.setItem(LS_GTASKS, JSON.stringify({ token, expiresAt, wanted, auto, markDone, imported: imported.slice(-500), lastImport })); } catch (e) {}
}

async function gtasksEnsureToken({ interactive }) {
  if (gtasks.token && gtasks.expiresAt > Date.now() + 30000) return gtasks.token;
  const { token, expiresIn } = await googleAccessToken(GTASKS_SCOPE, { prompt: gtasks.wanted ? '' : 'consent', silent: !interactive });
  gtasks.token = token; gtasks.expiresAt = Date.now() + expiresIn * 1000;
  persistGtasks();
  return token;
}

async function gtasksFetch(method, path, body) {
  const r = await fetch(GTASKS_API + path, {
    method,
    headers: { Authorization: 'Bearer ' + gtasks.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (r.status === 401) { gtasks.token = null; persistGtasks(); throw new Error('expired'); }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.status === 204 ? null : r.json();
}

async function gtasksConnect() {
  if (!GDRIVE.CLIENT_ID) {
    showToast('<i class="ph ph-warning"></i> Renseigne d\'abord ton Client ID OAuth');
    openSyncConfigModal();
    return;
  }
  try {
    await gtasksEnsureToken({ interactive: true });
    gtasks.wanted = true; gtasks.error = null; persistGtasks(); updateGtasksUI();
    showToast('<i class="ph ph-check-circle"></i> Google Tasks connecté !');
    gtasksImport({ interactive: true });
  } catch (e) {
    gtasks.error = e.message; updateGtasksUI();
    showToast('<i class="ph ph-x-circle"></i> Connexion Google Tasks refusée');
  }
}

function gtasksDisconnect() {
  if (!IS_NATIVE && gtasks.token) window.google?.accounts?.oauth2?.revoke?.(gtasks.token, () => {});
  Object.assign(gtasks, { token: null, expiresAt: 0, wanted: false, error: null });
  persistGtasks(); updateGtasksUI();
  showToast('<i class="ph ph-sign-out"></i> Google Tasks déconnecté');
}

/** Importe les tâches non terminées de la liste Google Tasks par défaut. */
async function gtasksImport({ interactive = false } = {}) {
  if (!gtasks.wanted || gtasks.busy) return;
  gtasks.busy = true; gtasks.lastTry = Date.now(); updateGtasksUI();
  try {
    await gtasksEnsureToken({ interactive });
    const json = await gtasksFetch('GET', '/lists/@default/tasks?showCompleted=false&showHidden=false&maxResults=100');
    const seen = new Set(gtasks.imported);
    const fresh = (json?.items || []).filter(it => it.status === 'needsAction' && (it.title || '').trim() && !seen.has(it.id));
    const created = await addExternalTasks(fresh.map(it => ({
      title: it.title.trim(),
      notes: it.notes || '',
      date: it.due ? it.due.slice(0, 10) : null,
      gtaskId: it.id,
      source: 'gtasks'
    })));
    for (const it of fresh) {
      gtasks.imported.push(it.id);
      if (gtasks.markDone) {
        try { await gtasksFetch('PATCH', `/lists/@default/tasks/${encodeURIComponent(it.id)}`, { status: 'completed' }); } catch (e) {}
      }
    }
    gtasks.lastImport = new Date().toISOString(); gtasks.error = null;
    persistGtasks();
    if (created) showToast(`<i class="ph ph-sparkle"></i> ${created} tâche${created > 1 ? 's' : ''} importée${created > 1 ? 's' : ''} de Google Tasks`);
    else if (interactive) showToast('<i class="ph ph-check"></i> Google Tasks : rien de nouveau');
  } catch (e) {
    gtasks.error = (e.message === 'expired' || e.message === 'interaction_required') ? null : e.message;
    if (interactive) showToast('<i class="ph ph-x-circle"></i> Import Google Tasks échoué');
  } finally {
    gtasks.busy = false; updateGtasksUI();
  }
}

/** Import automatique : au démarrage et à chaque retour au premier plan (au plus une fois par minute). */
function gtasksAutoImport() {
  if (!gtasks.wanted || !gtasks.auto || Date.now() - gtasks.lastTry < 60000) return;
  const tokenOk = gtasks.token && gtasks.expiresAt > Date.now() + 30000;
  if (tokenOk || IS_NATIVE) gtasksImport();
}

function updateGtasksUI() {
  const on = gtasks.wanted;
  const tokenOk = gtasks.token && gtasks.expiresAt > Date.now();
  const dot = document.getElementById('gtasksDot'), txt = document.getElementById('gtasksStatusText');
  if (dot && txt) {
    dot.className = 'sync-dot' + (on && (tokenOk || IS_NATIVE) ? ' connected' : gtasks.error ? ' error' : '');
    const last = gtasks.lastImport ? ' · dernier import ' + relDate(gtasks.lastImport) : '';
    txt.textContent = gtasks.busy ? 'Import en cours…'
      : !on ? 'Non connecté'
      : (tokenOk || IS_NATIVE) ? 'Connecté' + last
      : 'Session expirée : « Importer maintenant » pour te reconnecter' + last;
  }
  const show = (id, v) => document.getElementById(id)?.style.setProperty('display', v ? 'flex' : 'none');
  show('gtasksConnectBtn', !on);
  show('gtasksImportBtn', on);
  show('gtasksOptions', on);
  show('gtasksDisconnectBtn', on);
  const a = document.getElementById('gtasksAutoInput'); if (a) a.checked = gtasks.auto;
  const m = document.getElementById('gtasksMarkDoneInput'); if (m) m.checked = gtasks.markDone;
}

document.getElementById('gtasksConnectBtn')?.addEventListener('click', gtasksConnect);
document.getElementById('gtasksImportBtn')?.addEventListener('click', () => gtasksImport({ interactive: true }));
document.getElementById('gtasksDisconnectBtn')?.addEventListener('click', gtasksDisconnect);
document.getElementById('gtasksAutoInput')?.addEventListener('change', e => { gtasks.auto = e.target.checked; persistGtasks(); });
document.getElementById('gtasksMarkDoneInput')?.addEventListener('change', e => { gtasks.markDone = e.target.checked; persistGtasks(); });

// =====================================================================
// TÂCHES VENUES DE L'EXTÉRIEUR (Google Tasks, partage Android, liens zenith://)
// =====================================================================
const EXTERNAL_TAGS = { gtasks: 'google-tasks', share: 'partage', selection: 'partage', link: 'lien', gemini: 'gemini' };

async function addExternalTasks(items) {
  const created = [];
  for (let it of items) {
    let title = String(it.title || '').trim();
    if (!title) continue;
    // Texte partagé ou sélectionné : on comprend « demain 9h #travail » comme dans la saisie rapide
    if (!it.date && it.source !== 'gtasks') {
      const q = parseQuickAdd(title, { categories: taskCategories() });
      if (q.title) title = q.title;
      it = { ...it, date: q.dueDate, time: q.dueTime, priority: it.priority || q.priority, category: it.category || q.category,
             recurrence: q.recurrence, extraTags: q.tags, quadrant: q.quadrant };
    }
    const tag = EXTERNAL_TAGS[it.source];
    const task = normalizeTask({
      id: uid(), title,
      notes: it.notes || '',
      priority: ['high', 'med', 'low'].includes(it.priority) ? it.priority : 'med',
      category: it.category || 'Autre',
      tags: [...(tag ? [tag] : []), ...(it.extraTags || [])],
      recurrence: it.recurrence || null,
      quadrant: it.quadrant || null,
      createdAt: todayStr(),
      dueDate: it.date || null,
      dueTime: it.date ? (it.time || null) : null,
      gtaskId: it.gtaskId || null
    });
    tasks.push(task);
    await dbPut('tasks', task);
    created.push(task);
  }
  if (created.length) { buildFuseIndexes(); renderTasks(); renderAgenda(); updatePomoTaskSelect(); renderDashboard(); }
  return created.length;
}

// Boîte de réception native (app Android) : voir ZenithInboxPlugin.java
async function drainNativeInbox() {
  const Inbox = NativePlugins.ZenithInbox;
  if (!Inbox) return;
  let items;
  try { ({ items = [] } = await Inbox.drain()); } catch (e) { return; }
  const taskItems = items.filter(i => i.type === 'task');
  const n = await addExternalTasks(taskItems);
  if (n) {
    showToast(`<i class="ph ph-tray-arrow-down"></i> ${n === 1 ? 'Tâche ajoutée : ' + escHtml(taskItems[0].title) : n + ' tâches ajoutées'}`);
    navigateTo('tasks');
  }
  const last = items.filter(i => i.type !== 'task').pop();
  if (last?.type === 'new') { navigateTo('tasks'); openTaskModal(); }
  else if (last?.type === 'open' && last.tab) navigateTo(last.tab);
}

function initExternalInputs() {
  updateGtasksUI();
  if (PHONE_CAL && gcal.wanted) phoneCalConnect({ silent: true });
  gtasksAutoImport();
  if (IS_NATIVE) {
    document.documentElement.classList.add('is-native');
    drainNativeInbox();
    NativePlugins.ZenithInbox?.addListener?.('inbox', drainNativeInbox);
    NativePlugins.App?.addListener?.('resume', () => {
      drainNativeInbox();
      gtasksAutoImport();
      if (PHONE_CAL && gcal.phoneGranted) phoneCalRefresh(true);
    });
  } else {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') gtasksAutoImport(); });
  }
}

// ===================== AUJOURD'HUI =====================
// Accueil : date, avancement, prochain rendez-vous, 3 priorités, retards, programme du jour.
let _todayRaf = 0;
// Date de l'accueil sur une seule ligne : on réduit la police (jusqu'à 20 px), puis on abrège (« mer. 17 déc. », jusqu'à 16 px)
let todayDateShown = null;
function fitTodayDate(now = todayDateShown || new Date()) {
  todayDateShown = now;
  const el = document.getElementById('todayDate');
  if (!el) return;
  const long = now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  el.textContent = long;
  el.setAttribute('aria-label', long);
  el.style.fontSize = '';
  if (!el.clientWidth) return;   // onglet caché : on recalculera à l'affichage
  const max = parseFloat(getComputedStyle(el).fontSize), min = Math.min(max, 20);
  let size = max;
  while (el.scrollWidth > el.clientWidth && size > min) { size -= 1; el.style.fontSize = size + 'px'; }
  if (el.scrollWidth > el.clientWidth) {
    el.textContent = now.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
    el.style.fontSize = '';
    size = max;
    while (el.scrollWidth > el.clientWidth && size > 16) { size -= 1; el.style.fontSize = size + 'px'; }   // très petit écran : jusqu'à 16 px
  }
}
window.addEventListener('resize', () => fitTodayDate());
// La police Syne arrive après le premier rendu (plus large que la police de secours) : on recalcule à son arrivée
document.fonts?.addEventListener?.('loadingdone', () => fitTodayDate());
document.fonts?.load?.("800 28px Syne").then(() => fitTodayDate(), () => {});

function renderTodaySoon() { cancelAnimationFrame(_todayRaf); _todayRaf = requestAnimationFrame(renderToday); }
function renderToday() {
  const body = document.getElementById('todayBody');
  if (!body) return;
  // Une ligne est en train de se replier : on attend la fin de l'animation avant de redessiner
  if (Date.now() < completingUntil) { setTimeout(renderTodaySoon, completingUntil - Date.now() + 20); return; }
  const today = todayStr(), now = new Date();
  const plan = todayPlan(tasks, today);
  document.getElementById('todayGreet').textContent = greeting(now.getHours());
  fitTodayDate(now);
  const ratio = plan.total ? plan.done / plan.total : 0;
  document.getElementById('todayRingFg').style.strokeDashoffset = String(119.4 * (1 - ratio));
  document.getElementById('todayRingText').textContent = `${plan.done}/${plan.total}`;
  document.getElementById('todayRing').setAttribute('aria-label', `${plan.done} tâche${plan.done > 1 ? 's' : ''} faite${plan.done > 1 ? 's' : ''} sur ${plan.total} aujourd'hui`);

  const items = agendaItemsFor(today);
  const nowHm = hhmmOf(now);
  const next = items.find(it => !it.allDay && !it.done && (it.end || it.start) >= nowHm);
  const focusToday = sessions.filter(x => x.type === 'focus' && x.date === today).length;
  const pLabels = { high: 'Haute', med: 'Moyenne', low: 'Basse' };
  const row = t => `<div class="today-task ${t.done ? 'done' : ''}">
      <div class="task-check ${t.done ? 'checked' : ''}" id="chk-${escHtml(t.id)}" data-act="toggleTask" data-id="${escHtml(t.id)}" role="checkbox" aria-checked="${t.done}" aria-label="Terminer ${escHtml(t.title)}" tabindex="0">${t.done ? '<i class="ph-fill ph-check" style="font-size:11px"></i>' : ''}</div>
      <div class="today-task-body" data-act="openTask" data-id="${escHtml(t.id)}">
        <div class="today-task-title">${escHtml(t.title)}</div>
        <div class="today-task-sub">${t.dueDate && t.dueDate < today ? `En retard · ${fmtDayShort(t.dueDate)}` : t.dueTime ? t.dueTime.replace(':', 'h') : 'Dans la journée'} · ${pLabels[t.priority]}</div>
      </div>
      <button class="today-btn icon" data-act="focusTask" data-id="${escHtml(t.id)}" aria-label="Lancer un focus sur ${escHtml(t.title)}"><i class="ph ph-timer"></i></button>
    </div>`;

  let html = '';
  // Carte « Maintenant » : prochain rendez-vous + tâche la plus importante + lancement du Focus. Rien à montrer : pas de carte.
  const focusTask = pickFocusTask(tasks, now);
  const nextShown = next && !(focusTask && next.kind === 'task' && next.id === focusTask.id);   // pas deux fois la même tâche
  if (nextShown || focusTask) {
    html += `<div class="today-card today-now"><div class="section-title"><i class="ph ph-crosshair"></i> Maintenant</div>
      ${nextShown ? `<div class="now-block" ${next.kind === 'task' ? `data-act="openTask" data-id="${escHtml(next.id)}"` : ''}>
        <div class="now-label">${next.start <= nowHm ? 'En cours' : 'Ensuite · ' + next.start.replace(':', 'h')}</div>
        <div class="now-title">${escHtml(next.title)}</div>
        <div class="now-sub">${next.kind === 'event' ? (next.location ? escHtml(next.location) : 'Agenda') : 'Tâche'}${next.end ? ' · jusqu\'à ' + next.end.replace(':', 'h') : ''}</div>
      </div>` : ''}
      ${focusTask ? `<div class="now-block" data-act="openTask" data-id="${escHtml(focusTask.id)}">
        <div class="now-label">À faire en priorité</div>
        <div class="now-title">${escHtml(focusTask.title)}</div>
        <div class="now-sub">${focusTask.dueDate < today ? `En retard · ${fmtDayShort(focusTask.dueDate)}` : focusTask.dueTime ? focusTask.dueTime.replace(':', 'h') : 'Dans la journée'} · ${pLabels[focusTask.priority]}</div>
      </div>
      <button class="today-btn primary now-cta" data-act="focusTask" data-id="${escHtml(focusTask.id)}"><i class="ph-fill ph-play"></i> Lancer un Focus</button>` : ''}
    </div>`;
  }
  html += `<div class="today-card"><div class="section-title"><i class="ph ph-star"></i> Priorités du jour</div>
    ${plan.top.length ? plan.top.map(row).join('') : (plan.done
      ? emptyState({ icon: 'confetti', text: 'Tout est fait pour aujourd\'hui. Bravo !', compact: true })
      : emptyState({ icon: 'sun-horizon', text: 'Rien de prévu aujourd\'hui.', actionLabel: 'Ajouter une tâche', action: 'todayQuickAdd', compact: true }))}
    <div class="today-actions">
      ${plan.top.length || plan.done ? '<button class="today-btn" data-act="todayQuickAdd"><i class="ph ph-lightning"></i> Ajouter</button>' : ''}
      <button class="today-btn" data-act="goTab" data-tab="agenda"><i class="ph ph-calendar-blank"></i> Agenda</button>
    </div></div>`;
  // Les tâches en retard déjà listées dans les priorités ne sont pas répétées
  const topIds = new Set(plan.top.map(t => t.id));
  const lateRest = plan.overdue.filter(t => !topIds.has(t.id));
  if (plan.overdue.length) {
    html += `<div class="today-card"><div class="section-title" style="color:var(--high)"><i class="ph ph-warning"></i> En retard (${plan.overdue.length})<span class="spacer"></span>
      <button class="today-btn" data-act="planAllToday"><i class="ph ph-arrow-bend-down-right"></i> Tout pour aujourd'hui</button></div>
      ${lateRest.slice(0, 5).map(row).join('')}
      ${lateRest.length > 5 ? `<div class="today-more">+${lateRest.length - 5} autres dans l'agenda</div>` : ''}</div>`;
  }
  const timed = items.filter(it => !it.allDay);
  if (timed.length) {
    html += `<div class="today-card today-timeline"><div class="section-title"><i class="ph ph-list-bullets"></i> Au programme</div>${timed.map(it => agendaItemHtml(it)).join('')}</div>`;
  }
  html += `<div class="today-card"><div class="section-title"><i class="ph ph-timer"></i> Focus</div>
    <div class="today-next"><div class="today-next-time">${focusToday}/${settings.pomoDailyGoal}</div>
    <div class="today-next-sub">session${focusToday > 1 ? 's' : ''} de focus aujourd'hui${settings.streak ? ` · série de ${settings.streak} jour${settings.streak > 1 ? 's' : ''}` : ''}</div></div></div>`;
  body.innerHTML = html;
}
async function planAllOverdueToday() {
  const today = todayStr();
  const late = tasks.filter(t => !t.done && t.dueDate && t.dueDate < today);
  if (!late.length) return;
  const before = late.map(t => [t, t.dueDate]);
  late.forEach(t => { t.dueDate = today; });
  await dbBulkPut('tasks', late);
  renderTasks(); renderAgenda();
  showUndoToast(`<i class="ph ph-arrow-bend-down-right" style="font-size:13px"></i> ${late.length} tâche${late.length > 1 ? 's' : ''} pour aujourd'hui`, async () => {
    before.forEach(([t, d]) => { t.dueDate = d; });
    await dbBulkPut('tasks', late);
    renderTasks(); renderAgenda();
  });
}

// ===================== SAISIE RAPIDE =====================
// « Dentiste demain 9h30 #santé !haute tous les mois » → une tâche datée, classée, priorisée et répétée.
function taskCategories() {
  return [...document.querySelectorAll('#taskCategoryInput option')].map(o => o.value);
}
const QA_PRIORITY = { high: 'Haute', med: 'Moyenne', low: 'Basse' };
function renderQuickAddPreview() {
  const input = document.getElementById('quickAddInput');
  const box = document.getElementById('quickAddPreview');
  const val = input.value.trim();
  document.getElementById('quickAddBtn').disabled = !val;
  if (!val) { box.innerHTML = ''; return; }
  const q = parseQuickAdd(val, { categories: taskCategories() });
  const chip = (icon, text, cls = '') => `<span class="qa-chip ${cls}"><i class="ph ${icon}"></i> ${escHtml(text)}</span>`;
  const parts = [chip('ph-check-square', q.title || '…', 'title')];
  if (q.dueDate) parts.push(chip('ph-calendar-blank', q.dueDate === todayStr() ? "Aujourd'hui" : fmtDayShort(q.dueDate)));
  if (q.dueTime) parts.push(chip('ph-clock', q.dueTime.replace(':', 'h')));
  if (q.recurrence) parts.push(chip('ph-repeat', RECURRENCE_LABELS[q.recurrence]));
  if (q.priority) parts.push(chip('ph-fire-simple', QA_PRIORITY[q.priority]));
  if (q.category) parts.push(chip('ph-folder-simple', q.category));
  q.tags.forEach(tag => parts.push(chip('ph-hash', tag)));
  if (q.quadrant) parts.push(chip(QUADRANTS[q.quadrant].icon, QUADRANTS[q.quadrant].label));
  if (groqConfig.key) parts.push(`<span class="qa-chip ai" title="L'IA Groq affinera l'analyse à l'ajout"><i class="ph ph-sparkle"></i> IA</span>`);
  box.innerHTML = parts.join('');
}
let quickAddBusy = false;
async function quickAddSubmit(e) {
  e?.preventDefault();
  const input = document.getElementById('quickAddInput');
  const val = input.value.trim();
  if (!val || quickAddBusy) return;
  input.value = ''; renderQuickAddPreview();   // vidé tout de suite : on peut enchaîner la saisie suivante
  const btn = document.getElementById('quickAddBtn');
  const useAi = !!groqConfig.key && navigator.onLine;
  if (useAi) { quickAddBusy = true; btn.classList.add('is-busy'); btn.setAttribute('aria-busy', 'true'); }
  let parsed;
  try { parsed = await smartParse(val, { categories: taskCategories() }); }
  finally { quickAddBusy = false; btn.classList.remove('is-busy'); btn.removeAttribute('aria-busy'); }
  const q = parsed.result;
  const task = normalizeTask({
    id: uid(), title: q.title || val, priority: q.priority || 'med', category: q.category || 'Autre',
    tags: q.tags, dueDate: q.dueDate, dueTime: q.dueTime, recurrence: q.recurrence, quadrant: q.quadrant, createdAt: todayStr(),
    sortOrder: -1
  });
  tasks.unshift(task);
  await dbPut('tasks', task);
  buildFuseIndexes(); renderTasks(); renderAgenda(); updatePomoTaskSelect(); renderDashboard();
  SoundBank.playUi('tick');
  const extra = [task.dueDate ? fmtDayShort(task.dueDate) + (task.dueTime ? ' ' + task.dueTime.replace(':', 'h') : '') : '',
    task.quadrant ? QUADRANTS[task.quadrant].label : ''].filter(Boolean).join(' · ');
  showUndoToast({
    icon: parsed.source === 'ai' ? 'ph-sparkle' : 'ph-check',
    title: task.title,
    detail: ['Ajoutée', extra, parsed.error ? `(${parsed.error}, analyse locale)` : ''].filter(Boolean).join(' · ')
  }, async () => {
    tasks = tasks.filter(t => t.id !== task.id);
    await dbDelete('tasks', task.id);
    buildFuseIndexes(); renderTasks(); renderAgenda(); updatePomoTaskSelect();
  });
}
function initQuickAdd() {
  document.getElementById('quickAddInput').addEventListener('input', renderQuickAddPreview);
  document.getElementById('quickAddForm').addEventListener('submit', quickAddSubmit);
  renderQuickAddPreview();
  initGroqSettings();
}

// ===================== IA GROQ (réglages) =====================
function renderGroqSettings(state = groqConfig.key ? 'connected' : '', text) {
  const dot = document.getElementById('groqDot');
  dot.className = 'sync-dot' + (state ? ' ' + state : '');
  document.getElementById('groqStatusText').textContent = text
    || (groqConfig.key ? 'Clé enregistrée : analyse par l\'IA' : 'Analyse locale (pas de clé)');
  document.getElementById('groqClearBtn').style.display = groqConfig.key ? 'flex' : 'none';
  document.getElementById('groqKeyInput').placeholder = groqConfig.key ? '•••••••• (clé enregistrée)' : 'Clé API Groq (gsk_…)';
  document.getElementById('groqModelInput').value = groqConfig.model;
}
function initGroqSettings() {
  const keyInput = document.getElementById('groqKeyInput');
  document.getElementById('groqSaveBtn').addEventListener('click', () => {
    const v = keyInput.value.trim();
    if (!v) { showToast('Colle d\'abord ta clé Groq'); return; }
    groqConfig.key = v; keyInput.value = '';
    renderGroqSettings(); renderQuickAddPreview();
    showToast({ icon: 'ph-sparkle', title: 'Clé Groq enregistrée', detail: 'Sur cet appareil uniquement' });
  });
  document.getElementById('groqClearBtn').addEventListener('click', () => {
    groqConfig.key = ''; renderGroqSettings(); renderQuickAddPreview();
    showToast({ icon: 'ph-trash', title: 'Clé Groq oubliée', detail: 'Retour à l\'analyse locale' });
  });
  document.getElementById('groqModelInput').addEventListener('change', e => { groqConfig.model = e.target.value; });
  document.getElementById('groqTestBtn').addEventListener('click', async () => {
    const key = keyInput.value.trim() || groqConfig.key;
    if (!key) { showToast('Colle d\'abord ta clé Groq'); return; }
    renderGroqSettings('syncing', 'Test en cours…');
    const t0 = performance.now();
    try {
      await groqChat({ model: groqConfig.model, max_completion_tokens: 5, messages: [{ role: 'user', content: 'ok' }] }, { apiKey: key, timeoutMs: 8000 });
      renderGroqSettings(groqConfig.key ? 'connected' : '', `Groq répond (${Math.round(performance.now() - t0)} ms)${groqConfig.key ? '' : ' : pense à enregistrer la clé'}`);
    } catch (e) {
      renderGroqSettings('error', e?.name === 'AbortError' ? 'Groq ne répond pas' : (e?.message || 'Erreur Groq'));
    }
  });
  renderGroqSettings();
}

// ===================== FOCUS DEPUIS UNE TÂCHE =====================
function focusMinutesByTask() {
  const out = {};
  for (const s of sessions) if (s.type === 'focus' && s.taskId) out[s.taskId] = (out[s.taskId] || 0) + (Number(s.duration) || 0);
  return out;
}
function fmtMinutes(m) { return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''}`; }
function focusOnTask(id) {
  const task = tasks.find(t => t.id === id); if (!task) return;
  withViewTransition(() => navigateTo('pomodoro'));
  settings.activeTab = 'pomodoro'; saveSettings();
  updatePomoTaskSelect();
  const sel = document.getElementById('pomoTaskLink');
  sel.value = id; pomo.linkedTask = id;
  document.getElementById('immersiveTask').textContent = task.title;
  if (!pomo.running) { if (pomo.mode !== 'focus') pomoSetMode('focus'); startPomo(); }
  showToast(`<i class="ph ph-timer" style="font-size:13px"></i> Focus : ${escHtml(task.title)}`);
}

// ===================== RAPPELS (Android) =====================
// Notifications programmées sur le téléphone : elles sonnent même app fermée et sans réseau.
// Tout est reprogrammé après chaque modification des tâches (les anciennes sont annulées).
const LocalNotif = NativePlugins.LocalNotifications;
const REMINDERS_ON = IS_NATIVE && !!LocalNotif;
const MORNING_BASE_ID = 10;          // 10 à 16 : résumés des 7 prochains matins
const reminderState = { exact: null, permission: null, count: 0, asked: false };
let _reminderTimer = null;

function scheduleRemindersSoon() {
  if (!REMINDERS_ON) return;
  clearTimeout(_reminderTimer);
  _reminderTimer = setTimeout(rescheduleReminders, 1500);
}

async function remindersPermission({ ask = false } = {}) {
  try {
    let { display } = await LocalNotif.checkPermissions();
    if (display !== 'granted' && ask) ({ display } = await LocalNotif.requestPermissions());
    reminderState.permission = display;
    return display === 'granted';
  } catch (e) { return false; }
}

async function rescheduleReminders() {
  if (!REMINDERS_ON) return;
  const r = settings.reminders;
  try {
    const { notifications = [] } = await LocalNotif.getPending();
    const ours = notifications.filter(n => n.extra?.zenith);
    if (ours.length) await LocalNotif.cancel({ notifications: ours.map(n => ({ id: n.id })) });
    reminderState.count = 0;
    if (!r.enabled && !r.morning) { renderReminderSettings(); return; }

    const plan = r.enabled ? planReminders(tasks, { offsetMin: Number(r.offset) || 0 }) : [];
    const mornings = [];
    if (r.morning) {
      const [h, m] = (r.morningTime || '08:00').split(':').map(Number);
      for (let i = 0; i < 7; i++) {
        const day = addDays(todayStr(), i), at = parseKey(day); at.setHours(h, m, 0, 0);
        if (at.getTime() <= Date.now()) continue;
        const sum = morningSummary(tasks, day);
        if (sum) mornings.push({ id: MORNING_BASE_ID + i, day, at: at.getTime(), ...sum });
      }
    }
    if (!plan.length && !mornings.length) { renderReminderSettings(); return; }
    // La permission n'est demandée qu'une fois, au premier rappel utile
    const ok = await remindersPermission({ ask: !reminderState.asked && !localStorage.getItem('zenith_notif_asked') });
    reminderState.asked = true; localStorage.setItem('zenith_notif_asked', '1');
    if (!ok) { renderReminderSettings(); return; }
    try { reminderState.exact = (await LocalNotif.checkExactNotificationSetting()).exact_alarm === 'granted'; } catch (e) { reminderState.exact = null; }

    const notifs = [
      ...plan.map(p => ({
        id: p.id, title: p.title, body: p.body, channelId: 'zenith-reminders', smallIcon: 'ic_stat_zenith',
        actionTypeId: 'zenith-task', extra: { zenith: 'task', taskId: p.taskId },
        schedule: { at: new Date(p.at), allowWhileIdle: true }, isExactNotification: !!reminderState.exact
      })),
      ...mornings.map(m => ({
        id: m.id, title: m.title, body: m.body, largeBody: m.body, channelId: 'zenith-morning', smallIcon: 'ic_stat_zenith',
        extra: { zenith: 'morning', day: m.day },
        schedule: { at: new Date(m.at), allowWhileIdle: true }, isExactNotification: false
      }))
    ];
    await LocalNotif.schedule({ notifications: notifs });
    reminderState.count = plan.length;
  } catch (e) { console.warn('[rappels]', e); }
  renderReminderSettings();
}

async function onReminderAction({ actionId, notification }) {
  const extra = notification?.extra || {};
  if (extra.zenith === 'morning') { navigateTo('agenda'); return; }
  if (extra.zenith !== 'task') return;
  const task = tasks.find(t => t.id === extra.taskId);
  if (!task) return;
  if (actionId === 'done') {
    if (!task.done) await wToggleTask(task.id);
  } else if (actionId === 'snooze') {
    Object.assign(task, snoozeTarget());
    await dbPut('tasks', task);
    renderTasks(); renderAgenda();
    if (linkedEventId(task) && calOn()) gcalPushTask(task);
    showToast(`<i class="ph ph-alarm" style="font-size:13px"></i> Reportée à ${task.dueTime.replace(':', 'h')}`);
  } else {
    navigateTo('tasks'); openTaskModal(task);
  }
}

async function initReminders() {
  document.getElementById('remindersNative').style.display = REMINDERS_ON ? '' : 'none';
  document.getElementById('remindersWebHint').style.display = REMINDERS_ON ? 'none' : '';
  if (!REMINDERS_ON) return;
  try {
    await LocalNotif.createChannel({ id: 'zenith-reminders', name: 'Rappels de tâches', description: "À l'heure d'une tâche", importance: 4, vibration: true });
    await LocalNotif.createChannel({ id: 'zenith-morning', name: 'Résumé du matin', description: 'Ta journée en un coup d\'œil', importance: 3 });
    await LocalNotif.registerActionTypes({ types: [{ id: 'zenith-task', actions: [
      { id: 'done', title: 'Fait' },
      { id: 'snooze', title: 'Reporter 1 h' }
    ] }] });
    LocalNotif.addListener('localNotificationActionPerformed', onReminderAction);
  } catch (e) { console.warn('[rappels] init', e); }
  rescheduleReminders();
  NativePlugins.App?.addListener?.('resume', scheduleRemindersSoon);
}

function renderReminderSettings() {
  if (!REMINDERS_ON) return;
  const r = settings.reminders;
  document.getElementById('remindersEnabledInput').checked = !!r.enabled;
  document.getElementById('remindersOffsetInput').value = String(r.offset || 0);
  document.getElementById('remindersOffsetInput').disabled = !r.enabled;
  document.getElementById('morningEnabledInput').checked = !!r.morning;
  document.getElementById('morningTimeInput').value = r.morningTime || '08:00';
  document.getElementById('morningTimeInput').disabled = !r.morning;
  document.getElementById('remindersExactBtn').style.display = (r.enabled && reminderState.exact === false) ? '' : 'none';
  const status = document.getElementById('remindersStatus');
  if (reminderState.permission && reminderState.permission !== 'granted') {
    status.textContent = "Les notifications sont bloquées pour Zenith : autorise-les dans les réglages Android (Applis › Zenith › Notifications).";
  } else if (r.enabled) {
    status.textContent = reminderState.count
      ? `${reminderState.count} rappel${reminderState.count > 1 ? 's' : ''} programmé${reminderState.count > 1 ? 's' : ''} pour les 14 prochains jours.`
      : 'Aucune tâche avec une heure dans les 14 prochains jours.';
    if (reminderState.exact === false) status.textContent += ' Sans l\'autorisation « Alarmes et rappels », Android peut les décaler de quelques minutes.';
  } else status.textContent = '';
}
function saveReminders(patch) {
  Object.assign(settings.reminders, patch); saveSettings();
  renderReminderSettings(); rescheduleReminders();
}
document.getElementById('remindersEnabledInput').addEventListener('change', async e => {
  if (e.target.checked && REMINDERS_ON) await remindersPermission({ ask: true });
  saveReminders({ enabled: e.target.checked });
});
document.getElementById('remindersOffsetInput').addEventListener('change', e => saveReminders({ offset: Number(e.target.value) }));
document.getElementById('morningEnabledInput').addEventListener('change', async e => {
  if (e.target.checked && REMINDERS_ON) await remindersPermission({ ask: true });
  saveReminders({ morning: e.target.checked });
});
document.getElementById('morningTimeInput').addEventListener('change', e => { if (e.target.value) saveReminders({ morningTime: e.target.value }); });
document.getElementById('remindersExactBtn').addEventListener('click', async () => {
  try { await LocalNotif.changeExactNotificationSetting(); } catch (e) {}
  rescheduleReminders();
});

// ===================== ACTIONS (data-act) =====================
// Les boutons générés en HTML portent data-act="<action>" au lieu d'un onclick en ligne :
// la politique de sécurité (CSP) interdit les scripts en ligne. Un seul écouteur ici ;
// seul l'élément data-act le plus proche du clic agit (équivalent de l'ancien stopPropagation).
const ACTIONS = {
  noop: () => {},
  accent: d => selectAccentPreset(d.i === 'system' ? 'system' : Number(d.i)),
  tagFilter: d => toggleTagFilter(d.tag),
  editSubToggle: d => wToggleEditSub(d.kind, Number(d.i)),
  editSubEdit: d => wEditSubInline(d.kind, Number(d.i)),
  editSubRemove: d => wRemoveEditSub(d.kind, Number(d.i)),
  cardSub: (d, e) => wToggleCardSub(d.kind, d.owner, d.sub, e),
  cardExpand: d => wToggleCardExpand(d.key),
  toggleTask: (d, e) => wToggleTask(d.id, e),
  openTask: d => openTaskModal(wGetTask(d.id)),
  openNote: d => openNoteModal(getNoteById(d.id)),
  noteToTask: d => convertNoteToTask(d.id),
  openPhoneCal: d => wOpenPhoneCal(Number(d.ms) || 0),
  rescheduleToday: d => wRescheduleToday(d.id),
  planOn: d => wPlanTask(d.id, d.date),
  focusTask: d => focusOnTask(d.id),
  planAllToday: () => planAllOverdueToday(),
  goTab: d => navigateTo(d.tab),
  addTask: () => openTaskModal(),
  addNote: () => openNoteModal(),
  todayQuickAdd: () => { navigateTo('tasks'); document.getElementById('quickAddInput').focus(); },
  newTaskOn: d => openTaskModal(null, d.date),
  agendaDay: d => wAgendaGoDay(d.date),
  backupRestore: (d, e, el) => wRestoreBackup(d.id, el),
  backupDownload: d => wDownloadBackup(d.id),
  backupDelete: d => wDeleteBackup(d.id),
  saveClientId: () => saveClientId(),
  closeSyncInline: () => document.getElementById('syncConfigInline')?.remove(),
  clickId: d => document.getElementById(d.target)?.click(),
  closeModal: d => closeModal(d.modal),
};
// Clavier : Entrée ou Espace sur un élément data-act qui n'est pas un bouton (case à cocher, carte…)
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest?.('[data-act]');
  if (!el || el !== e.target || ['BUTTON', 'A', 'INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
  e.preventDefault(); el.click();
});
document.addEventListener('click', e => {
  const el = e.target.closest?.('[data-act]');
  if (!el) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) fn(el.dataset, e, el);
  else console.warn('[actions] inconnue :', el.dataset.act);
});

async function initApp() {
  dayjs.extend(relativeTime); dayjs.locale('fr');
  // « Réduire les animations » du système : pas d'animations ni de confettis
  if (reduceMotion()) { anime = undefined; confetti = undefined; }
  // Load & apply settings immediately (sync)
  loadSettings();
  applyFontSize(settings.fontSize);
  applyTheme(settings.theme);
  applyAccent(settings.accentPreset);

  // Open IndexedDB and load data
  await openDatabase();
  await loadAllData();

  // Build search indexes
  buildFuseIndexes();

  // Init Pomodoro
  document.getElementById('pomoRing').style.strokeDasharray = RING_CIRCUMFERENCE;
  pomoSetMode('focus');
  updateSessionDots();

  // Render everything
  renderAll();

  // Accueil : l'écran « Aujourd'hui »
  navigateTo('today');
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') renderToday(); });

  // Restore sort chips
  document.querySelectorAll('#sortChips .chip').forEach(c => c.classList.toggle('active', c.dataset.sort === settings.currentSort));

  // Version affichée dans les paramètres + annonce après une mise à jour
  document.getElementById('appVersion').textContent = 'v' + APP_VERSION;
  const lastSeen = localStorage.getItem('zenith_last_version');
  if (lastSeen && lastSeen !== APP_VERSION) {
    setTimeout(() => showToast(`<i class="ph ph-sparkle" style="font-size:13px"></i> Zenith mis à jour en v${APP_VERSION}`, 4000), 800);
  }
  localStorage.setItem('zenith_last_version', APP_VERSION);

  renderHapticsSetting();
  initKeyboard();

  // Volume d'ambiance mémorisé
  document.getElementById('volumeSlider').value = settings.sound.ambientVolume;
  SoundBank.setAmbientVolume(settings.sound.ambientVolume);

  // Sauvegardes automatiques sur l'appareil
  initBackups();
  initSync();

  // Couleurs du fond d'écran (Android 12+)
  if (IS_NATIVE) loadSystemColors();

  // Saisie rapide et rappels Android
  initQuickAdd();
  initAssistant();
  initReminders();

  // Google Tasks (Gemini), agenda du téléphone, boîte de réception Android
  initExternalInputs();
}

// ── FIX 3 — PWA Install prompt ────────────────────────────────────────
let _deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
  // Empêcher Chrome d'afficher la mini-infobar automatique
  e.preventDefault();
  // Stocker l'événement pour le déclencher sur clic bouton
  _deferredInstallPrompt = e;
  // Afficher la section d'installation dans les paramètres
  const section = document.getElementById('pwaInstallSection');
  if (section) section.style.display = '';
  console.log('[PWA] Install prompt ready');
});

window.addEventListener('appinstalled', () => {
  _deferredInstallPrompt = null;
  const section = document.getElementById('pwaInstallSection');
  if (section) section.style.display = 'none';
  console.log('[PWA] App installed successfully');
});

// Les modules s'exécutent après l'analyse du HTML : on démarre tout de suite
initApp();
registerPwa();
