(function() {
'use strict';

// FIX 1 — Sortable instance unique (évite accumulation sur renderTasks)
let _sortableInstance = null;

// ===================== CONSTANTS =====================
// Version de l'app : à changer uniquement via `npm run version -- X.Y.Z` (voir scripts/bump-version.mjs)
const APP_VERSION = '3.3.0';
const DB_NAME = 'zenith_v3';
const DB_VERSION = 2; // v2 (3.3.0) : store « backups » pour les sauvegardes automatiques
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

// App Android (Capacitor) : les plugins natifs sont exposés par window.Capacitor.Plugins.
const IS_NATIVE = !!window.Capacitor?.isNativePlatform?.();
const NativePlugins = window.Capacitor?.Plugins || {};
// Sur Android, l'onglet Agenda lit l'agenda du téléphone (qui inclut les agendas Google synchronisés).
const PHONE_CAL = IS_NATIVE && !!NativePlugins.CapacitorCalendar;

const ACCENT_PRESETS = [
  { dark: [26,100,50],  light: [262,84,50] },  // Orange / Violet
  { dark: [194,100,40], light: [188,90,35] },  // Cyan
  { dark: [142,70,40],  light: [134,61,32] },  // Green
  { dark: [340,82,52],  light: [336,78,48] },  // Rose
  { dark: [270,72,56],  light: [270,65,42] },  // Purple
  { dark: [16,90,52],   light: [14,80,44] },   // Deep Orange
];

const DEFAULT_SETTINGS = {
  theme: 'dark',
  accentPreset: 0,
  fontSize: 15,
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
  sound: {
    enabled: true,              // interrupteur général (alarme, son de tâche, voix)
    alarm: 'bell',              // son de fin de session Pomodoro
    alarmVolume: 70,
    taskComplete: true,         // petit son quand on coche une tâche
    voiceVolume: 100,
    ambientVolume: 40
  },
  backup: {
    auto: true,                 // instantané local quotidien
    keep: 10,                   // nombre d'instantanés conservés
    driveAuto: false,           // envoi automatique sur Google Drive après modification
    lastAuto: null,
    lastDrive: null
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
let undoToastTimer = null;

// ===================== UTILS =====================
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2,6); }
function dateKey(d) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;
}
function todayStr() { return dateKey(new Date()); }
function parseKey(k) { const [y,m,d] = k.split('-').map(Number); return new Date(y, m-1, d); }
function addDays(k, n) { const d = parseKey(k); d.setDate(d.getDate()+n); return dateKey(d); }
function escHtml(s) {
  if (!s) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
}
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
function relDate(d) { return window.dayjs ? dayjs(d).fromNow() : d; }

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
    }
  } catch(e) {}
}
function saveSettings() {
  try { localStorage.setItem(LS_SETTINGS, JSON.stringify(settings)); } catch(e) {}
}

// ===================== THEME & APPEARANCE =====================
function applyTheme(theme) {
  document.documentElement.classList.add('theme-anim');
  document.documentElement.setAttribute('data-theme', theme);
  const themeBtn = document.getElementById('themeToggleBtn');
  themeBtn.innerHTML = theme === 'dark' ? '<i class="ph ph-sun"></i>' : '<i class="ph ph-moon"></i>';
  document.getElementById('metaThemeColor').content = theme === 'dark' ? '#0f0f1a' : '#f3eeff';
  setTimeout(() => document.documentElement.classList.remove('theme-anim'), 500);
  if (chartsInitialized) setTimeout(renderCharts, 100);
}

function applyFontSize(sz) {
  // Write directly to html font-size → all rem/em units in the app scale
  document.documentElement.style.fontSize = sz + 'px';
  const preview = document.getElementById('fontSizePreview');
  if (preview) preview.textContent = sz + 'px';
  const slider = document.getElementById('fontSizeSlider');
  if (slider) slider.value = sz;
}

function applyAccent(presetIdx) {
  const preset = ACCENT_PRESETS[presetIdx] || ACCENT_PRESETS[0];
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const [h, s, l] = isDark ? preset.dark : preset.light;
  document.documentElement.style.setProperty('--accent-h', h);
  document.documentElement.style.setProperty('--accent-s', s + '%');
  document.documentElement.style.setProperty('--accent-l', l + '%');
  // Update active dot in settings
  document.querySelectorAll('.accent-preset').forEach((el, i) => {
    el.classList.toggle('active', i === presetIdx);
  });
}

function renderAccentPresets() {
  const container = document.getElementById('accentPresets');
  if (!container) return;
  container.innerHTML = ACCENT_PRESETS.map((p, i) => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const [h,s,l] = isDark ? p.dark : p.light;
    return `<div class="accent-preset ${i === settings.accentPreset ? 'active' : ''}"
      style="background:hsl(${h},${s}%,${l}%)"
      onclick="selectAccentPreset(${i})"></div>`;
  }).join('');
}
window.selectAccentPreset = (i) => {
  settings.accentPreset = i;
  applyAccent(i);
  renderAccentPresets();
  saveSettings();
};

// ===================== INDEXEDDB =====================
async function openDatabase() {
  if (!window.idb) { console.warn('idb not loaded, using memory'); return; }
  try {
    db = await idb.openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('tasks'))    db.createObjectStore('tasks',    { keyPath: 'id' });
        if (!db.objectStoreNames.contains('notes'))    db.createObjectStore('notes',    { keyPath: 'id' });
        if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('backups'))  db.createObjectStore('backups',  { keyPath: 'id' });
      }
    });
  } catch(e) { console.warn('IndexedDB open failed:', e); db = null; }
}

async function dbGetAll(store) {
  if (!db) return [];
  try { return await db.getAll(store); } catch(e) { return []; }
}

async function dbPut(store, item) {
  if (!db) return;
  try { await db.put(store, item); } catch(e) { console.warn('dbPut error', e); }
  markDataChanged(store);
}

async function dbDelete(store, id) {
  if (!db) return;
  try { await db.delete(store, id); } catch(e) {}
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
  await Promise.all(items.map(item => tx.store.put(item)));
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
  [tasks, notes, sessions] = await Promise.all([
    dbGetAll('tasks'),
    dbGetAll('notes'),
    dbGetAll('sessions')
  ]);
  // Complète les champs ajoutés par les nouvelles versions (quadrant, checklist des notes…)
  tasks = tasks.map(normalizeTask);
  notes = notes.map(normalizeNote);
  // Restore manual sort order (sortOrder field, ascending)
  tasks.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
}

// ===================== TOAST =====================
function showToast(msg, dur = 2400) {
  clearUndoToast();
  document.getElementById('toastMsg').innerHTML = msg;
  const toast = document.getElementById('toast');
  // Remove undo button if any
  const existing = toast.querySelector('.toast-undo');
  if (existing) existing.remove();
  toast.classList.add('show');
  undoToastTimer = setTimeout(() => toast.classList.remove('show'), dur);
}

function showUndoToast(msg, undoFn) {
  clearUndoToast();
  document.getElementById('toastMsg').innerHTML = msg;
  const toast = document.getElementById('toast');
  const existing = toast.querySelector('.toast-undo');
  if (existing) existing.remove();
  const btn = document.createElement('button');
  btn.className = 'toast-undo';
  btn.textContent = 'Annuler ↩';
  btn.addEventListener('click', () => { undoFn(); toast.classList.remove('show'); });
  toast.appendChild(btn);
  toast.classList.add('show');
  undoToastTimer = setTimeout(() => toast.classList.remove('show'), 5000);
}

function clearUndoToast() {
  if (undoToastTimer) { clearTimeout(undoToastTimer); undoToastTimer = null; }
}

// ===================== IMPORT VALIDATION =====================
function validateImportData(data) {
  const errors = [];
  if (typeof data !== 'object' || data === null) { errors.push('Fichier JSON invalide'); return errors; }
  if (data.tasks !== undefined) {
    if (!Array.isArray(data.tasks)) errors.push('"tasks" doit être un tableau');
    else {
      data.tasks.forEach((t, i) => {
        if (!t.id) errors.push(`Tâche #${i+1}: champ "id" manquant`);
        if (!t.title) errors.push(`Tâche #${i+1}: champ "title" manquant`);
      });
    }
  }
  if (data.notes !== undefined) {
    if (!Array.isArray(data.notes)) errors.push('"notes" doit être un tableau');
    else {
      data.notes.forEach((n, i) => {
        if (!n.id) errors.push(`Note #${i+1}: champ "id" manquant`);
        if (!n.title && !n.content) errors.push(`Note #${i+1}: "title" ou "content" requis`);
      });
    }
  }
  if (data.sessions !== undefined && !Array.isArray(data.sessions)) {
    errors.push('"sessions" doit être un tableau');
  }
  return errors;
}

function normalizeTask(t) {
  return {
    id: String(t.id || uid()),
    title: String(t.title || 'Sans titre'),
    priority: ['high','med','low'].includes(t.priority) ? t.priority : 'med',
    category: String(t.category || 'Autre'),
    notes: String(t.notes || ''),
    tags: Array.isArray(t.tags) ? t.tags.map(String) : [],
    subtasks: normalizeChecklist(t.subtasks),
    done: Boolean(t.done),
    createdAt: t.createdAt || todayStr(),
    completedAt: t.completedAt || null,
    sortOrder: typeof t.sortOrder === 'number' ? t.sortOrder : 9999,
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate || '') ? t.dueDate : null,
    dueTime: /^\d{2}:\d{2}$/.test(t.dueTime || '') ? t.dueTime : null,
    duration: Number(t.duration) > 0 ? Number(t.duration) : 30,
    recurrence: ['daily','weekdays','weekly','monthly'].includes(t.recurrence) ? t.recurrence : null,
    gcalEventId: t.gcalEventId || null,
    phoneEventId: t.phoneEventId || null,
    gtaskId: t.gtaskId || null,
    spawnedNext: Boolean(t.spawnedNext),
    quadrant: QUADRANT_KEYS.includes(t.quadrant) ? t.quadrant : null,
    noteMeta: t.noteMeta && typeof t.noteMeta === 'object' ? { color: t.noteMeta.color || 'default', pinned: Boolean(t.noteMeta.pinned) } : null
  };
}

function normalizeChecklist(list) {
  return Array.isArray(list) ? list.filter(s => s && String(s.text || '').trim()).map(s => ({
    id: String(s.id || uid()),
    text: String(s.text || ''),
    done: Boolean(s.done)
  })) : [];
}

function normalizeNote(n) {
  return {
    id: String(n.id || uid()),
    title: String(n.title || 'Sans titre'),
    content: String(n.content || ''),
    tags: Array.isArray(n.tags) ? n.tags.map(String) : [],
    color: n.color || 'default',
    pinned: Boolean(n.pinned),
    checklist: normalizeChecklist(n.checklist),
    // Réglages de tâche gardés quand une tâche devient une note (pour la reconversion)
    taskMeta: n.taskMeta && typeof n.taskMeta === 'object' ? { ...n.taskMeta } : null,
    createdAt: n.createdAt || todayStr(),
    updatedAt: n.updatedAt || todayStr()
  };
}

function normalizeSession(s) {
  return {
    id: String(s.id || uid()),
    type: ['focus','short','long'].includes(s.type) ? s.type : 'focus',
    duration: Number(s.duration) || 25,
    date: s.date || todayStr(),
    ts: Number(s.ts) || Date.now(),
    taskId: s.taskId || ''
  };
}

// ===================== FUSE.JS =====================
function buildFuseIndexes() {
  if (!window.Fuse) return;
  fuseTasksInstance = new Fuse(tasks, {
    keys: ['title', 'notes', 'category', 'tags'],
    threshold: 0.35, includeMatches: true, minMatchCharLength: 2
  });
}

const debouncedRenderTasks = debounce(() => renderTasks(), 150);

// ===================== NAVIGATION =====================
function navigateTo(tab) {
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const panel = document.getElementById('panel-' + tab);
  if (!panel) return;
  panel.classList.add('active');
  document.querySelector(`.nav-item[data-tab="${tab}"]`)?.classList.add('active');
  if (window.anime) anime({ targets: panel, opacity:[0,1], translateY:[10,0], duration:280, easing:'easeOutCubic' });
  const fab = document.getElementById('fabBtn');
  const showFab = ['tasks','notes','agenda'].includes(tab);
  fab.style.opacity = showFab ? '1' : '0';
  fab.style.transform = showFab ? 'scale(1)' : 'scale(0.7)';
  fab.style.pointerEvents = showFab ? 'all' : 'none';
  settings.activeTab = tab;
  if (tab === 'dashboard') renderDashboard();
  if (tab === 'agenda') { renderAgenda(); gcalRefresh(); }
  if (tab === 'pomodoro') { renderPomoHistory(); updatePomoTaskSelect(); }
  saveSettings();
}

document.querySelectorAll('.nav-item').forEach(btn => btn.addEventListener('click', () => navigateTo(btn.dataset.tab)));

// ===================== MODAL =====================
window.closeModal = function(id) {
  document.getElementById(id).classList.remove('open');
  document.body.style.overflow = '';
}
function openModal(id) {
  document.getElementById(id).classList.add('open');
  document.body.style.overflow = 'hidden';
}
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
    container.innerHTML = '<span style="font-size:.8rem;color:var(--text-3)">Aucun tag défini</span>';
    return;
  }
  container.innerHTML = allTags.map(tag =>
    `<span class="chip ${settings.filterTags.includes(tag) ? 'active' : ''}" data-tag="${escHtml(tag)}" onclick="toggleTagFilter('${escHtml(tag)}')">#${escHtml(tag)}</span>`
  ).join('');
}
window.toggleTagFilter = (tag) => {
  const idx = settings.filterTags.indexOf(tag);
  if (idx === -1) settings.filterTags.push(tag);
  else settings.filterTags.splice(idx, 1);
  updateDrawerTagFilters();
  renderTasks(); saveSettings();
};

// ===================== FAB =====================
document.getElementById('fabBtn').addEventListener('click', () => {
  if (window.anime) anime({ targets:'#fabBtn', rotate:[0,90,0], duration:350, easing:'easeOutBack' });
  if (settings.activeTab === 'tasks') openTaskModal();
  else if (settings.activeTab === 'agenda') openTaskModal(null, agendaState.date);
  else if (settings.activeTab === 'notes') openNoteModal();
});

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
    if (window.anime) anime({ targets: btn, scale:[1.08,1], duration:200, easing:'easeOutBack' });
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
      <div class="subtask-check ${st.done?'checked':''}" onclick="wToggleEditSub('${kind}',${i})">${st.done?'<i class="ph-fill ph-check" style="font-size:10px"></i>':''}</div>
      <div class="subtask-text ${st.done?'done':''}" data-longpress="edit:${kind}:${i}" title="Appui long pour modifier">${escHtml(st.text)}</div>
      <button class="subtask-del" onclick="wEditSubInline('${kind}',${i})" aria-label="Modifier"><i class="ph ph-pencil-simple" style="font-size:14px"></i></button>
      <button class="subtask-del" onclick="wRemoveEditSub('${kind}',${i})" aria-label="Supprimer"><i class="ph ph-x-circle" style="font-size:14px"></i></button>
    </div>`).join('');
}
function renderSubtasksEditor() { renderChecklistEditor('task'); }
window.wToggleEditSub = (kind, i) => { const l = CHECKLIST_EDITORS[kind].list(); l[i].done = !l[i].done; renderChecklistEditor(kind); };
window.wRemoveEditSub = (kind, i) => { CHECKLIST_EDITORS[kind].list().splice(i,1); renderChecklistEditor(kind); };
window.wEditSubInline = (kind, i) => {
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
// Sans choix explicite : important = priorité haute, urgent = échéance passée, aujourd'hui ou demain.
function autoQuadrant(t) {
  const important = t.priority === 'high';
  const urgent = !!t.dueDate && t.dueDate <= addDays(todayStr(), 1);
  return important ? (urgent ? 'do' : 'plan') : (urgent ? 'delegate' : 'drop');
}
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
  return `<div class="card-checklist" onclick="event.stopPropagation()">
    <div class="card-checklist-head"><i class="ph ph-check-square-offset"></i> ${done}/${items.length}
      <div class="progress-bar-bg"><div class="progress-bar-fill" style="width:${Math.round(done/items.length*100)}%"></div></div></div>
    ${shown.map(st => `<div class="card-sub ${st.done?'done':''}">
      <div class="subtask-check ${st.done?'checked':''}" onclick="wToggleCardSub('${kind}','${owner.id}','${st.id}',event)">${st.done?'<i class="ph-fill ph-check" style="font-size:10px"></i>':''}</div>
      <span class="card-sub-text" data-longpress="card:${kind}:${owner.id}:${st.id}">${escHtml(st.text)}</span>
    </div>`).join('')}
    ${rest > 0 ? `<button class="card-sub-more" onclick="wToggleCardExpand('${key}')">+ ${rest} autre${rest>1?'s':''}</button>`
      : (open && items.length > CARD_CHECKLIST_MAX ? `<button class="card-sub-more" onclick="wToggleCardExpand('${key}')">Réduire</button>` : '')}
  </div>`;
}
function checklistOwner(kind, ownerId) {
  if (kind === 'task') { const t = tasks.find(x => x.id === ownerId); return t ? { item: t, list: t.subtasks, store: 'tasks' } : null; }
  const n = notes.find(x => x.id === ownerId); return n ? { item: n, list: n.checklist, store: 'notes' } : null;
}
async function saveChecklistOwner(kind, o) {
  if (kind === 'note') o.item.updatedAt = todayStr();
  await dbPut(o.store, o.item);
  if (kind === 'task') { renderTasks(); buildFuseIndexes(); } else renderNotes();
}
window.wToggleCardSub = async (kind, ownerId, subId, event) => {
  event?.stopPropagation();
  const o = checklistOwner(kind, ownerId); if (!o) return;
  const st = o.list.find(s => s.id === subId); if (!st) return;
  st.done = !st.done;
  if (st.done) playUiSound('tick');
  await saveChecklistOwner(kind, o);
};
window.wToggleCardExpand = key => {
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
  if (!filtered.length) { list.innerHTML = ''; empty.style.display = 'block'; return; }
  empty.style.display = 'none';
  const pIcons = { high:'ph-arrow-up', med:'ph-minus', low:'ph-arrow-down' };
  const pLabels = { high:'Haute', med:'Moyenne', low:'Basse' };
  list.innerHTML = filtered.map(t => {
    const tagsHtml = (t.tags||[]).map(tag => `<span class="task-tag">#${escHtml(tag)}</span>`).join('');
    return `<div class="task-item ${t.priority} ${t.done?'done':''}" data-id="${t.id}">
      <div class="task-check ${t.done?'checked':''}" id="chk-${t.id}" onclick="wToggleTask('${t.id}',event)">
        ${t.done?'<i class="ph-fill ph-check" style="font-size:11px"></i>':''}
      </div>
      <div class="task-body">
        <div class="task-title" onclick="openTaskModal(wGetTask('${t.id}'))">${escHtml(t.title)}</div>
        <div class="task-meta">
          <span class="task-badge"><i class="ph-fill ${pIcons[t.priority]}" style="font-size:11px"></i> ${pLabels[t.priority]}</span>
          <span class="task-badge"><i class="ph ph-folder-simple" style="font-size:11px"></i> ${escHtml(t.category)}</span>
          ${t.dueDate?dueBadge(t):''}
          ${t.recurrence?`<span class="task-badge" title="Répétition"><i class="ph ph-repeat" style="font-size:11px"></i> ${RECURRENCE_LABELS[t.recurrence]}</span>`:''}
          ${linkedEventId(t)?`<span class="task-badge" title="Dans ${CAL_NAME}"><i class="ph ${PHONE_CAL ? 'ph-calendar-check' : 'ph-google-logo'}" style="font-size:11px"></i></span>`:''}
          ${t.notes?'<span class="task-badge"><i class="ph ph-paperclip" style="font-size:11px"></i> Note</span>':''}
        </div>
        ${tagsHtml?`<div class="task-tags-row">${tagsHtml}</div>`:''}
        ${cardChecklistHtml('task', t, t.subtasks)}
        <div class="task-date">${relDate(t.createdAt)}</div>
      </div>
      <div class="task-actions">
        <button class="task-action-btn" onclick="openTaskModal(wGetTask('${t.id}'))"><i class="ph ph-pencil-simple" style="font-size:14px"></i></button>
        ${settings.currentSort==='manual'?'<div class="task-drag-handle" title="Déplacer"><i class="ph ph-dots-six-vertical" style="font-size:16px"></i></div>':''}
      </div>
    </div>`;
  }).join('');
  if (window.anime) anime({ targets:'#taskList .task-item', opacity:[0,1], translateY:[10,0], delay:anime.stagger(30), duration:280, easing:'easeOutCubic' });
  if (settings.currentSort === 'manual' && window.Sortable) {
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
        <div class="quad-item ${t.priority}" data-id="${t.id}" onclick="openTaskModal(wGetTask('${t.id}'))">
          <div class="task-check" onclick="event.stopPropagation();wToggleTask('${t.id}',event)" id="chk-${t.id}"></div>
          <div class="quad-item-body"><div class="quad-item-title">${escHtml(t.title)}</div>
            ${t.dueDate ? dueBadge(t) : ''}${t.subtasks?.length ? `<span class="task-badge"><i class="ph ph-check-square-offset" style="font-size:11px"></i> ${t.subtasks.filter(s=>s.done).length}/${t.subtasks.length}</span>` : ''}
          </div>
        </div>`).join('') || '<div class="quad-empty">Glisse une tâche ici</div>'}</div>
    </div>`;
  }).join('') + `<div class="quad-foot"><i class="ph ph-info"></i> Glisse une tâche d'une case à l'autre pour la reclasser. Auto : priorité haute = important, échéance d'ici demain = urgent.${doneCount ? ` ${doneCount} tâche${doneCount>1?'s':''} terminée${doneCount>1?'s':''} masquée${doneCount>1?'s':''}.` : ''}</div>`;
  _matrixSortables.forEach(sb => { try { sb.destroy(); } catch(e) {} });
  _matrixSortables = [];
  if (!window.Sortable) return;
  matrix.querySelectorAll('.quad-list').forEach(el => {
    _matrixSortables.push(new Sortable(el, {
      group: 'eisenhower', animation: 180, draggable: '.quad-item',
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

window.wGetTask = id => tasks.find(t => t.id === id);
window.openTaskModal = openTaskModal;

window.wToggleTask = async (id, event) => {
  const task = tasks.find(t => t.id === id);
  if (!task) return;
  task.done = !task.done;
  task.completedAt = task.done ? todayStr() : null;
  const chkEl = document.getElementById('chk-' + id);
  if (chkEl && window.anime) anime({ targets: chkEl, scale:[1,1.45,1], duration:380, easing:'easeOutBack' });
  if (task.done) {
    settings.completionDates.push(todayStr());
    updateStreak(); saveSettings();
    if (window.confetti) {
      const rect = event?.target?.getBoundingClientRect();
      const origin = rect ? { x:(rect.left+rect.width/2)/window.innerWidth, y:(rect.top+rect.height/2)/window.innerHeight } : {x:.5,y:.7};
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      const h = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--accent-h'));
      confetti({ particleCount:55, spread:65, origin, colors:[`hsl(${h},100%,55%)`,`hsl(${h},100%,70%)`,`hsl(${h-15},100%,60%)`], ticks:180, gravity:1.1, scalar:.9 });
    }
    playUiSound('complete');
    showToast('<i class="ph ph-confetti" style="font-size:13px"></i> Tâche accomplie !');
    const next = spawnNextOccurrence(task);
    if (next) {
      tasks.push(next);
      await dbPut('tasks', next);
      showToast(`<i class="ph ph-repeat" style="font-size:13px"></i> Prochaine occurrence : ${fmtDayShort(next.dueDate)}`);
    }
  }
  await dbPut('tasks', task);
  renderTasks(); renderAgenda(); buildFuseIndexes(); updatePomoTaskSelect();
};

const RECURRENCE_LABELS = { daily:'Quotidienne', weekdays:'Lun → ven', weekly:'Hebdo', monthly:'Mensuelle' };

function nextOccurrenceDate(key, rec) {
  if (rec === 'daily') return addDays(key, 1);
  if (rec === 'weekly') return addDays(key, 7);
  if (rec === 'weekdays') { let k = addDays(key, 1); while ([0,6].includes(parseKey(k).getDay())) k = addDays(k, 1); return k; }
  if (rec === 'monthly') {
    const d = parseKey(key), day = d.getDate();
    const n = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    n.setDate(Math.min(day, new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate()));
    return dateKey(n);
  }
  return null;
}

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
  sfxContext(); // débloque l'audio pendant le geste de l'utilisateur, pour l'alarme de fin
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
  const alarmSec = playAlarm();
  const text = pomo.mode === 'focus' ? settings.voiceTextFocus : settings.voiceTextBreak;
  setTimeout(() => speak(text), Math.min(alarmSec, 2.5) * 1000);
  if (pomo.mode === 'focus' && window.confetti) confetti({ particleCount:40, spread:50, origin:{x:.5,y:.4}, ticks:150 });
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
  if (window.anime) anime({ targets:'#pomoRing', strokeDashoffset:offset, duration:500, easing:'easeOutQuart' });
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
  if (!recent.length) { container.innerHTML = '<div style="color:var(--text-3);font-size:.87rem;text-align:center;padding:14px">Aucune session encore</div>'; return; }
  const labels = {focus:'Focus',short:'Pause courte',long:'Pause longue'};
  const badges = {focus:'badge-focus',short:'badge-short',long:'badge-long'};
  container.innerHTML = recent.map(s => {
    const task = s.taskId ? tasks.find(t=>t.id===s.taskId) : null;
    return `<div class="session-history-item">
      <div style="display:flex;align-items:center;gap:7px">
        <span class="session-type-badge ${badges[s.type]}">${labels[s.type]}</span>
        ${task?`<span style="font-size:.73rem;color:var(--text-3)">${escHtml(task.title.slice(0,22))}</span>`:''}
      </div>
      <span style="font-size:.73rem;color:var(--text-3)">${s.duration}min · ${relDate(s.date)}</span>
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
document.getElementById('pomoImmersiveBtn').addEventListener('click', () => {
  document.getElementById('immersive-overlay').classList.add('open');
  document.documentElement.requestFullscreen?.().catch(() => {});
});
document.getElementById('immersiveExitBtn').addEventListener('click', () => {
  document.getElementById('immersive-overlay').classList.remove('open');
  document.exitFullscreen?.().catch(() => {});
});

// ===================== WEB AUDIO =====================
// =====================================================================
// MOTEUR AUDIO — Web Audio API Pure Synthesis (100% offline)
// Aucune dépendance réseau. 8 ambiances générées algorithmiquement.
// =====================================================================

const AC = {
  ctx: null,
  master: null,    // GainNode master (volume slider)
  limiter: null,   // DynamicsCompressor anti-clip

  init() {
    if (this.ctx) return;
    this.ctx     = new (window.AudioContext || window.webkitAudioContext)();
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -3;
    this.limiter.knee.value      = 3;
    this.limiter.ratio.value     = 20;
    this.limiter.attack.value    = 0.001;
    this.limiter.release.value   = 0.25;
    this.limiter.connect(this.ctx.destination);
    this.master = this.ctx.createGain();
    this.master.connect(this.limiter);
  },

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  },

  get t() { return this.ctx ? this.ctx.currentTime : 0; },
};

// ── État global ───────────────────────────────────────────────────────
let currentSound  = 'none';
let activeNodes   = [];   // noeuds Web Audio → cleanup au changement
let activeTimers  = [];   // setTimeout IDs → cleanup
let activeTonePlayer = null; // instance Tone.Player courante (mode online / local)
let localFileUrl  = null; // ObjectURL du fichier audio local chargé
let localFileName = '';   // nom affiché dans le bouton

function getVol() { return parseInt(document.getElementById('volumeSlider').value) / 100; }

// ── Helpers de synthèse ───────────────────────────────────────────────

/** Générateur de bruit : white | pink | brown */
function makeNoise(type = 'pink', durationSec = 30) {
  const sr  = AC.ctx.sampleRate;
  const len = Math.ceil(sr * durationSec);
  const buf = AC.ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    if (type === 'white') {
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } else if (type === 'pink') {
      // Algoritme Voss-McCartney simplifié
      let b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0=.99886*b0+w*.0555179; b1=.99332*b1+w*.0750759;
        b2=.96900*b2+w*.1538520; b3=.86650*b3+w*.3104856;
        b4=.55000*b4+w*.5329522; b5=-.7616*b5-w*.0168980;
        d[i] = (b0+b1+b2+b3+b4+b5+b6+w*.5362) * 0.11;
        b6 = w * 0.115926;
      }
    } else if (type === 'brown') {
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
  }
  const src = AC.ctx.createBufferSource();
  src.buffer = buf;
  src.loop   = true;
  return src;
}

/** Filtre passe-bande/bas/haut rapide */
function makeFilter(type, freq, Q = 1) {
  const f = AC.ctx.createBiquadFilter();
  f.type            = type;
  f.frequency.value = freq;
  f.Q.value         = Q;
  return f;
}

/** Gain simple */
function makeGain(val = 1) {
  const g = AC.ctx.createGain();
  g.gain.value = val;
  return g;
}

/** LFO qui module un AudioParam */
function makeLFO(freq, depth, targetParam) {
  const lfo = AC.ctx.createOscillator();
  const lfoG = AC.ctx.createGain();
  lfo.type            = 'sine';
  lfo.frequency.value = freq;
  lfoG.gain.value     = depth;
  lfo.connect(lfoG);
  lfoG.connect(targetParam);
  lfo.start();
  return { lfo, lfoG };
}

/** Enregistre nodes pour cleanup */
function reg(...nodes) { nodes.forEach(n => activeNodes.push(n)); }

/** Scheduler récursif sécurisé */
function schedule(soundName, fn, minMs, maxMs) {
  if (currentSound !== soundName) return;
  const id = setTimeout(() => {
    if (currentSound !== soundName) return;
    fn();
    schedule(soundName, fn, minMs, maxMs);
  }, minMs + Math.random() * (maxMs - minMs));
  activeTimers.push(id);
}

/** Sine one-shot avec envelope */
function ping(freq, durSec, gainDb = -20, destNode = AC.master) {
  const osc = AC.ctx.createOscillator();
  const env = AC.ctx.createGain();
  const vol = makeGain(0);
  osc.type            = 'sine';
  osc.frequency.value = freq;
  osc.connect(env); env.connect(vol); vol.connect(destNode);
  vol.gain.value = dbToGain(gainDb);
  env.gain.setValueAtTime(1, AC.t);
  env.gain.exponentialRampToValueAtTime(0.0001, AC.t + durSec);
  osc.start(); osc.stop(AC.t + durSec + 0.05);
}

function dbToGain(db) { return Math.pow(10, db / 20); }

// ── Stop propre ───────────────────────────────────────────────────────
function stopAllSounds() {
  activeTimers.forEach(id => clearTimeout(id));
  activeTimers = [];

  // Fade out master en 300ms
  if (AC.master) {
    const vol = AC.master.gain.value;
    AC.master.gain.cancelScheduledValues(AC.t);
    AC.master.gain.setValueAtTime(vol, AC.t);
    AC.master.gain.linearRampToValueAtTime(0, AC.t + 0.3);
  }

  setTimeout(() => {
    activeNodes.forEach(n => {
      try { n.lfo ? (n.lfo.stop(), n.lfoG.disconnect()) : (n.stop?.(), n.disconnect?.()); }
      catch(e){}
    });
    activeNodes = [];
    if (AC.master) AC.master.gain.value = getVol();
  }, 320);
}

// =====================================================================
// AMBIANCES
// =====================================================================

// ── 🌧 PLUIE ──────────────────────────────────────────────────────────
function soundRain() {
  // Fond continu : bruit rose filtré passe-bas + passe-haut → texture pluie
  const noise = makeNoise('pink', 20);
  const hipass = makeFilter('highpass', 500, 0.5);
  const lopass = makeFilter('lowpass', 4000, 0.8);
  const g = makeGain(0.55);
  noise.connect(hipass); hipass.connect(lopass); lopass.connect(g); g.connect(AC.master);
  noise.start();
  reg(noise, hipass, lopass, g);

  // Bruissement de fond (bruit brun grave = impact des gouttes au sol)
  const base = makeNoise('brown', 15);
  const baseF = makeFilter('lowpass', 300, 0.5);
  const baseG = makeGain(0.18);
  base.connect(baseF); baseF.connect(baseG); baseG.connect(AC.master);
  base.start();
  reg(base, baseF, baseG);

  // Gouttes individuelles (impulsions aléatoires)
  function drop() {
    const count = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        if (currentSound !== 'rain') return;
        const dn = makeNoise('white', 0.08);
        const df = makeFilter('bandpass', 3000 + Math.random() * 5000, 4 + Math.random() * 4);
        const de = makeGain(0);
        dn.connect(df); df.connect(de); de.connect(AC.master);
        de.gain.setValueAtTime(0.08 + Math.random() * 0.1, AC.t);
        de.gain.exponentialRampToValueAtTime(0.0001, AC.t + 0.06 + Math.random() * 0.06);
        dn.start(); dn.stop(AC.t + 0.15);
        reg(dn, df, de);
      }, i * (20 + Math.random() * 60));
    }
  }
  // 3 flux parallèles de gouttes
  schedule('rain', drop, 50, 250);
  activeTimers.push(setTimeout(() => schedule('rain', drop, 60, 280), 90));
  activeTimers.push(setTimeout(() => schedule('rain', drop, 40, 200), 170));
}

// ── ⛈ ORAGE ───────────────────────────────────────────────────────────
function soundThunderstorm() {
  soundRain();
  currentSound = 'thunderstorm';

  // Vent rafale — bruit brun avec LFO lent sur le gain
  const wind = makeNoise('brown', 20);
  const windF = makeFilter('lowpass', 350, 0.4);
  const windG = makeGain(0.25);
  wind.connect(windF); windF.connect(windG); windG.connect(AC.master);
  wind.start();
  const lfoW = makeLFO(0.07, 0.15, windG.gain);
  reg(wind, windF, windG, lfoW);

  // Tonnerres
  function thunder() {
    // Grondement grave
    const tn = makeNoise('brown', 5);
    const tf  = makeFilter('lowpass', 100, 0.5);
    const tg  = makeGain(0);
    tn.connect(tf); tf.connect(tg); tg.connect(AC.master);
    const dur = 1.5 + Math.random() * 3;
    tg.gain.setValueAtTime(0, AC.t);
    tg.gain.linearRampToValueAtTime(0.7 + Math.random() * 0.3, AC.t + 0.04);
    tg.gain.exponentialRampToValueAtTime(0.0001, AC.t + dur);
    tn.start(); tn.stop(AC.t + dur + 0.1);
    reg(tn, tf, tg);

    // Clic initial (éclair)
    const cn = makeNoise('white', 0.02);
    const cf = makeFilter('highpass', 200, 1);
    const cg = makeGain(0.5 + Math.random() * 0.5);
    cn.connect(cf); cf.connect(cg); cg.connect(AC.master);
    cn.start(); cn.stop(AC.t + 0.03);
    reg(cn, cf, cg);
  }
  schedule('thunderstorm', thunder, 7000, 22000);
}

// ── 🌲 FORÊT ──────────────────────────────────────────────────────────
function soundForest() {
  // Vent léger dans les feuilles (bruit rose, filtre passe-bas, LFO lent)
  const wind = makeNoise('pink', 20);
  const windF = makeFilter('lowpass', 900, 0.6);
  const windG = makeGain(0.2);
  wind.connect(windF); windF.connect(windG); windG.connect(AC.master);
  wind.start();
  const lfoW = makeLFO(0.12, 0.08, windG.gain);
  reg(wind, windF, windG, lfoW);

  // Bruissements de feuilles (bruit blanc high-pass pulsé)
  const leaves = makeNoise('white', 15);
  const leafF  = makeFilter('bandpass', 6000, 1.5);
  const leafG  = makeGain(0.07);
  leaves.connect(leafF); leafF.connect(leafG); leafG.connect(AC.master);
  leaves.start();
  const lfoL = makeLFO(0.3, 0.05, leafG.gain);
  reg(leaves, leafF, leafG, lfoL);

  // Oiseaux (motifs FM)
  const SPECIES = [
    // [freq1, freq2, ...], intervalle_note_ms, volume_db
    { notes:[3200,3800,3200],       gap:80,  vol:-10 },   // mésange
    { notes:[1800,2400,1800,2400],  gap:110, vol:-12 },   // pinson
    { notes:[4200,3600,4800],       gap:70,  vol:-13 },   // sittelle
    { notes:[1400,2000,2600,2000],  gap:120, vol:-11 },   // rouge-gorge
    { notes:[2800,3200,2800,3600,2800], gap:90, vol:-14 },// fauvette
  ];

  function bird() {
    const sp  = SPECIES[Math.floor(Math.random() * SPECIES.length)];
    const osc = AC.ctx.createOscillator();
    const env = AC.ctx.createGain();
    const vol = makeGain(dbToGain(sp.vol + (Math.random() * 6 - 3)));
    osc.type = 'sine';
    osc.connect(env); env.connect(vol); vol.connect(AC.master);
    env.gain.value = 0;
    osc.start();

    sp.notes.forEach((freq, i) => {
      const t0 = AC.t + i * (sp.gap / 1000);
      const t1 = t0 + sp.gap / 1000 * 0.85;
      osc.frequency.setValueAtTime(freq, t0);
      env.gain.setValueAtTime(0, t0);
      env.gain.linearRampToValueAtTime(1, t0 + 0.012);
      env.gain.setValueAtTime(1, t1 - 0.02);
      env.gain.linearRampToValueAtTime(0, t1);
    });
    const totalDur = sp.notes.length * sp.gap / 1000 + 0.1;
    osc.stop(AC.t + totalDur);
    reg(osc, env, vol);
  }

  // 2-3 oiseaux décalés
  schedule('forest', bird, 1200, 5500);
  activeTimers.push(setTimeout(() => schedule('forest', bird, 1800, 7000), 2000));
  activeTimers.push(setTimeout(() => schedule('forest', bird, 2500, 9000), 4500));
}

// ── 🔥 FEU DE BOIS ────────────────────────────────────────────────────
function soundFire() {
  // Crépitement de base : bruit brun grave
  const base = makeNoise('brown', 20);
  const baseF = makeFilter('lowpass', 600, 0.5);
  const baseG = makeGain(0.35);
  base.connect(baseF); baseF.connect(baseG); baseG.connect(AC.master);
  base.start();
  reg(base, baseF, baseG);

  // Flammes : bruit rose moyen avec LFO sur fréquence de coupure
  const flame = makeNoise('pink', 15);
  const flamF = makeFilter('bandpass', 400, 0.8);
  const flamG = makeGain(0.22);
  flame.connect(flamF); flamF.connect(flamG); flamG.connect(AC.master);
  flame.start();
  const lfoFl = makeLFO(0.9, 150, flamF.frequency);
  const lfoFg = makeLFO(0.5, 0.1, flamG.gain);
  reg(flame, flamF, flamG, lfoFl, lfoFg);

  // Pétillements haute fréquence
  const sizzle = makeNoise('white', 10);
  const sizzF  = makeFilter('highpass', 5000, 1.2);
  const sizzG  = makeGain(0.04);
  sizzle.connect(sizzF); sizzF.connect(sizzG); sizzG.connect(AC.master);
  sizzle.start();
  const lfoSz = makeLFO(1.8, 0.025, sizzG.gain);
  reg(sizzle, sizzF, sizzG, lfoSz);

  // Craquements de branches (impulsions)
  function crackle() {
    const layers = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < layers; i++) {
      setTimeout(() => {
        if (currentSound !== 'fire') return;
        const cn = makeNoise('white', 0.05);
        const cf = makeFilter('bandpass', 1500 + Math.random() * 4000, 3 + Math.random() * 5);
        const cg = makeGain(0);
        cn.connect(cf); cf.connect(cg); cg.connect(AC.master);
        const amp = 0.12 + Math.random() * 0.18;
        cg.gain.setValueAtTime(amp, AC.t);
        cg.gain.exponentialRampToValueAtTime(0.0001, AC.t + 0.025 + Math.random() * 0.055);
        cn.start(); cn.stop(AC.t + 0.1);
        reg(cn, cf, cg);
      }, i * (15 + Math.random() * 40));
    }
  }
  schedule('fire', crackle, 80, 700);
  activeTimers.push(setTimeout(() => schedule('fire', crackle, 100, 900), 200));
  activeTimers.push(setTimeout(() => schedule('fire', crackle, 150, 600), 450));
}

// ── ☕ CAFÉ ────────────────────────────────────────────────────────────
function soundCafe() {
  // Murmure ambiant (foule basse) — bruit brun passe-bande
  const crowd = makeNoise('brown', 20);
  const crF1  = makeFilter('highpass', 200, 0.4);
  const crF2  = makeFilter('lowpass', 900, 0.6);
  const crG   = makeGain(0.32);
  crowd.connect(crF1); crF1.connect(crF2); crF2.connect(crG); crG.connect(AC.master);
  crowd.start();
  const lfoC = makeLFO(0.08, 0.06, crG.gain);
  reg(crowd, crF1, crF2, crG, lfoC);

  // Léger sifflement machine à café
  const steam = makeNoise('white', 10);
  const stF   = makeFilter('bandpass', 3000, 4);
  const stG   = makeGain(0.03);
  steam.connect(stF); stF.connect(stG); stG.connect(AC.master);
  steam.start();
  reg(steam, stF, stG);

  // Tintements (tasses / cuillères / monnaie)
  const CLINKS = [
    { freqs:[1200, 1800], vol: -20 },   // petite cuillère
    { freqs:[900],        vol: -18 },   // fond de tasse
    { freqs:[2400, 3600], vol: -24 },   // cliquetis cuillère
    { freqs:[600, 1200],  vol: -16 },   // tasse sur soucoupe
  ];
  function clink() {
    const c = CLINKS[Math.floor(Math.random() * CLINKS.length)];
    c.freqs.forEach((freq, i) => {
      setTimeout(() => {
        if (currentSound !== 'cafe') return;
        const osc = AC.ctx.createOscillator();
        const env = AC.ctx.createGain();
        const vol = makeGain(dbToGain(c.vol + Math.random() * 4 - 2));
        osc.type = i % 2 === 0 ? 'sine' : 'triangle';
        osc.frequency.value = freq;
        osc.connect(env); env.connect(vol); vol.connect(AC.master);
        const dur = 0.3 + Math.random() * 0.5;
        env.gain.setValueAtTime(1, AC.t);
        env.gain.exponentialRampToValueAtTime(0.0001, AC.t + dur);
        osc.start(); osc.stop(AC.t + dur + 0.05);
        reg(osc, env, vol);
      }, i * (60 + Math.random() * 50));
    });
  }
  schedule('cafe', clink, 1500, 9000);
  activeTimers.push(setTimeout(() => schedule('cafe', clink, 2000, 12000), 5000));
}

// ── 🌊 VAGUES ─────────────────────────────────────────────────────────
function soundWaves() {
  // Vague principale — bruit rose avec LFO lent sur filtre (le "wash")
  const ocean = makeNoise('pink', 25);
  const ocF   = makeFilter('lowpass', 1200, 0.7);
  const ocG   = makeGain(0.45);
  ocean.connect(ocF); ocF.connect(ocG); ocG.connect(AC.master);
  ocean.start();
  // LFO sur fréquence de coupure → effet de vague qui monte/descend
  const lfoOc = makeLFO(0.10, 600, ocF.frequency);
  // LFO sur gain → respiration du volume
  const lfoVo = makeLFO(0.10, 0.15, ocG.gain);
  reg(ocean, ocF, ocG, lfoOc, lfoVo);

  // Déferlement grave (impact)
  const surf = makeNoise('brown', 20);
  const sfF  = makeFilter('lowpass', 180, 0.4);
  const sfG  = makeGain(0.25);
  surf.connect(sfF); sfF.connect(sfG); sfG.connect(AC.master);
  surf.start();
  const lfoSu = makeLFO(0.10, 0.12, sfG.gain);
  reg(surf, sfF, sfG, lfoSu);

  // Éclaboussures (fréquences hautes)
  const spray = makeNoise('white', 15);
  const spF   = makeFilter('highpass', 5000, 1);
  const spG   = makeGain(0.06);
  spray.connect(spF); spF.connect(spG); spG.connect(AC.master);
  spray.start();
  const lfoSp = makeLFO(0.10, 0.04, spG.gain);
  reg(spray, spF, spG, lfoSp);
}

// ── 🪐 ESPACE ─────────────────────────────────────────────────────────
function soundSpace() {
  // Drones harmoniques graves (sinusoïdes légèrement désaccordées)
  const DRONES = [
    { freq:55,    type:'sine',     vol:-16 },
    { freq:82.5,  type:'sine',     vol:-19 },
    { freq:110,   type:'triangle', vol:-22 },
    { freq:165,   type:'sine',     vol:-24 },
    { freq:220,   type:'sine',     vol:-26 },
  ];
  DRONES.forEach(({ freq, type, vol }, i) => {
    const osc = AC.ctx.createOscillator();
    const env = AC.ctx.createGain();
    osc.type = type;
    // Légère dérive de pitch → vivant
    osc.frequency.value = freq + (Math.random() * 0.4 - 0.2);
    osc.connect(env); env.connect(AC.master);
    env.gain.value = 0;
    osc.start();
    // Fade in progressif décalé
    env.gain.setValueAtTime(0, AC.t + i * 0.5);
    env.gain.linearRampToValueAtTime(dbToGain(vol), AC.t + i * 0.5 + 3);
    // LFO très lent (tremolo cosmique)
    const lfo = makeLFO(0.015 + i * 0.008, dbToGain(vol) * 0.3, env.gain);
    reg(osc, env, lfo);
  });

  // Nappes spatiales (bruit rose très filtré)
  const pad = makeNoise('pink', 20);
  const padF = makeFilter('bandpass', 300, 0.2);
  const padG = makeGain(0.08);
  pad.connect(padF); padF.connect(padG); padG.connect(AC.master);
  pad.start();
  const lfoP = makeLFO(0.025, 0.04, padG.gain);
  reg(pad, padF, padG, lfoP);

  // Pings cosmiques (sons métalliques espacés)
  function cosmicPing() {
    const freq = 300 + Math.random() * 1200;
    // Double oscillateur légèrement désaccordé → battemement
    [freq, freq * 1.003].forEach(f => {
      const osc = AC.ctx.createOscillator();
      const env = AC.ctx.createGain();
      const vol = makeGain(dbToGain(-22 + Math.random() * 6));
      osc.type = 'sine';
      osc.frequency.value = f;
      osc.connect(env); env.connect(vol); vol.connect(AC.master);
      const dur = 3 + Math.random() * 5;
      env.gain.setValueAtTime(1, AC.t);
      env.gain.exponentialRampToValueAtTime(0.0001, AC.t + dur);
      osc.start(); osc.stop(AC.t + dur + 0.1);
      reg(osc, env, vol);
    });
  }
  schedule('space', cosmicPing, 6000, 28000);
}

// =====================================================================
// CATALOGUE FREESOUND — sons réels (online)
// Source : Freesound.org (CC0 Public Domain)
// =====================================================================
const SOUND_CATALOG = {
  rain:          { urls: ['https://cdn.freesound.org/previews/346/346641-hq.mp3', 'https://cdn.freesound.org/previews/531/531375-hq.mp3'] },
  thunderstorm:  { urls: ['https://cdn.freesound.org/previews/72/72800-hq.mp3',  'https://cdn.freesound.org/previews/398/398714-hq.mp3'] },
  forest:        { urls: ['https://cdn.freesound.org/previews/416/416529-hq.mp3','https://cdn.freesound.org/previews/462/462362-hq.mp3'] },
  fire:          { urls: ['https://cdn.freesound.org/previews/270/270523-hq.mp3','https://cdn.freesound.org/previews/189/189485-hq.mp3'] },
  cafe:          { urls: ['https://cdn.freesound.org/previews/170/170970-hq.mp3','https://cdn.freesound.org/previews/174/174267-hq.mp3'] },
  waves:         { urls: ['https://cdn.freesound.org/previews/399/399934-hq.mp3','https://cdn.freesound.org/previews/380/380392-hq.mp3'] },
  space:         { urls: ['https://cdn.freesound.org/previews/270/270402-hq.mp3','https://cdn.freesound.org/previews/493/493159-hq.mp3'] },
};

// =====================================================================
// DISPATCHER HYBRIDE — Tone.js (online/local) / Web Audio (offline)
// =====================================================================

// ── Connectivité — navigator.onLine suffit (pas de probe fetch) ───────
// La probe fetch vers gstatic était instable selon le réseau/SW.
// Tone.js gère lui-même l'erreur si le CDN est inaccessible → fallback offline.
function checkOnline() {
  return navigator.onLine;
}

// ── Chargement dynamique de Tone.js (si absent du cache SW) ──────────
let _toneLoading = null;
function ensureTone() {
  if (window.Tone) return Promise.resolve(true);
  if (_toneLoading)  return _toneLoading;
  _toneLoading = new Promise(resolve => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tone@14.8.49/build/Tone.js';
    s.onload  = () => { _toneLoading = null; resolve(true); };
    s.onerror = () => { _toneLoading = null; resolve(false); };
    document.head.appendChild(s);
  });
  return _toneLoading;
}

/** Badge moteur audio dans le titre */
function showEngineTag(mode) {
  let tag = document.getElementById('soundEngineTag');
  if (!tag) {
    tag = document.createElement('span');
    tag.id = 'soundEngineTag';
    tag.style.cssText = 'font-size:.62rem;padding:2px 7px;border-radius:20px;font-weight:600;letter-spacing:.4px;margin-left:8px;vertical-align:middle;transition:all .3s';
    const title = document.querySelector('.sound-title');
    if (title) title.appendChild(tag);
  }
  const styles = {
    online:  { text: 'ONLINE',  bg: 'rgba(105,240,174,.18)', color: 'var(--low)' },
    offline: { text: 'OFFLINE', bg: 'rgba(255,214,10,.18)',  color: '#e6c000' },
    local:   { text: 'LOCAL',   bg: 'rgba(139,92,246,.18)',  color: '#a78bfa' },
  };
  const s = styles[mode] || styles.offline;
  tag.textContent = s.text;
  tag.style.background = s.bg;
  tag.style.color = s.color;
}

/** Stop propre — Tone.js + Web Audio synthesis */
function stopAllSounds() {
  // Stop Tone.js player
  if (activeTonePlayer) {
    try {
      activeTonePlayer.stop();
      // Dispose après un court délai pour laisser le fade se terminer
      const p = activeTonePlayer;
      setTimeout(() => { try { p.dispose(); } catch(e){} }, 400);
    } catch(e) {}
    activeTonePlayer = null;
  }

  // Stop Web Audio synthesis nodes
  activeTimers.forEach(id => clearTimeout(id));
  activeTimers = [];
  if (AC.master) {
    const vol = AC.master.gain.value;
    AC.master.gain.cancelScheduledValues(AC.t);
    AC.master.gain.setValueAtTime(vol, AC.t);
    AC.master.gain.linearRampToValueAtTime(0, AC.t + 0.3);
  }
  setTimeout(() => {
    activeNodes.forEach(n => {
      try { n.lfo ? (n.lfo.stop(), n.lfoG.disconnect()) : (n.stop?.(), n.disconnect?.()); }
      catch(e){}
    });
    activeNodes = [];
    if (AC.master) AC.master.gain.value = getVol();
  }, 320);
  currentSound = 'none';
}

/** Lecture online via Tone.js — API correcte (load → start) */
async function playSoundOnline(type) {
  const catalog = SOUND_CATALOG[type];
  if (!catalog || !window.Tone) return playSoundOffline(type);

  try {
    await Tone.start(); // débloquer AudioContext (requis après geste utilisateur)

    const vol = Math.max(0.001, getVol()); // évite gainToDb(0) = -Infinity

    // Essaie les URLs dans l'ordre, bascule offline si toutes échouent
    const tryLoad = async (idx) => {
      if (idx >= catalog.urls.length) {
        showToast('<i class="ph ph-wifi-slash"></i> CDN indisponible, bascule synthèse');
        showEngineTag('offline');
        playSoundOffline(type);
        return;
      }
      const player = new Tone.Player().toDestination();
      player.loop    = true;
      player.fadeIn  = 0.7;
      player.volume.value = Tone.gainToDb(vol);
      try {
        await player.load(catalog.urls[idx]);
        if (currentSound !== type) { player.dispose(); return; } // annulé entre-temps
        player.start();
        activeTonePlayer = player;
        showEngineTag('online');
      } catch(e) {
        player.dispose();
        await tryLoad(idx + 1); // URL suivante
      }
    };

    await tryLoad(0);

  } catch(e) {
    console.warn('[Tone] playSoundOnline:', e);
    playSoundOffline(type);
  }
}

/** Lecture d'un fichier audio local via Tone.js */
async function playSoundLocal(objectUrl) {
  if (!objectUrl || !window.Tone) {
    showToast('<i class="ph ph-warning"></i> Tone.js non disponible'); return;
  }
  try {
    await Tone.start();
    const vol = Math.max(0.001, getVol());
    const player = new Tone.Player().toDestination();
    player.loop   = true;
    player.fadeIn = 0.7;
    player.volume.value = Tone.gainToDb(vol);
    await player.load(objectUrl);
    if (currentSound !== 'local') { player.dispose(); return; }
    player.start();
    activeTonePlayer = player;
    showEngineTag('local');
  } catch(e) {
    console.warn('[Tone] playSoundLocal:', e);
    showToast('<i class="ph ph-warning-circle"></i> Format audio non supporté');
    showEngineTag('offline');
  }
}

/** Lecture offline via Web Audio synthesis */
function playSoundOffline(type) {
  AC.init(); AC.resume();
  AC.master.gain.value = getVol();
  if      (type === 'rain')         soundRain();
  else if (type === 'thunderstorm') soundThunderstorm();
  else if (type === 'forest')       soundForest();
  else if (type === 'fire')         soundFire();
  else if (type === 'cafe')         soundCafe();
  else if (type === 'waves')        soundWaves();
  else if (type === 'space')        soundSpace();
  showEngineTag('offline');
}

/** Point d'entrée unique */
async function playSound(type) {
  stopAllSounds();
  if (type === 'none') { document.getElementById('soundEngineTag')?.remove(); return; }

  await new Promise(r => setTimeout(r, 370)); // attendre fadeout
  currentSound = type;

  if (type === 'local') {
    if (localFileUrl) playSoundLocal(localFileUrl);
    else showToast('<i class="ph ph-folder-open"></i> Aucun fichier local sélectionné');
    return;
  }

  if (checkOnline()) {
    const toneOk = await ensureTone();
    if (toneOk) { playSoundOnline(type); return; }
  }
  playSoundOffline(type);
}

// ── Volume en temps réel (Tone.js + Web Audio synthesis) ─────────────
document.getElementById('volumeSlider').addEventListener('input', () => {
  const v = Math.max(0.001, getVol()); // gainToDb(0) = -Infinity → crash
  if (activeTonePlayer) {
    try { activeTonePlayer.volume.value = Tone.gainToDb(v); } catch(e) {}
  }
  if (AC.master) { AC.master.gain.value = v; }
});
document.getElementById('volumeSlider').addEventListener('change', e => { settings.sound.ambientVolume = Number(e.target.value); saveSettings(); });

// ── Boutons son ───────────────────────────────────────────────────────
document.querySelectorAll('.sound-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (btn.dataset.sound === 'local') {
      // Si un fichier est déjà chargé → jouer directement, sinon ouvrir le picker
      if (localFileUrl) {
        document.querySelectorAll('.sound-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        playSound('local');
      } else {
        document.getElementById('localAudioInput').click();
      }
      return;
    }
    document.querySelectorAll('.sound-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    playSound(btn.dataset.sound);
  });
});

// ── Fichier audio local ───────────────────────────────────────────────
document.getElementById('localAudioInput').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;

  // Libérer l'ancien ObjectURL si besoin
  if (localFileUrl) { URL.revokeObjectURL(localFileUrl); localFileUrl = null; }

  localFileUrl  = URL.createObjectURL(file);
  localFileName = file.name.replace(/\.[^.]+$/, '').slice(0, 14) || 'Fichier local';

  // Mettre à jour le label du bouton
  document.getElementById('localSoundLabel').textContent = localFileName;

  // Activer le bouton et lancer la lecture
  document.querySelectorAll('.sound-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('localSoundBtn').classList.add('active');
  playSound('local');

  showToast(`<i class="ph ph-folder-open"></i> ${localFileName} chargé`);
  e.target.value = ''; // reset input pour pouvoir re-sélectionner le même fichier
});

// ── Reconnexion automatique (offline → online) ────────────────────────
window.addEventListener('online', async () => {
  if (!currentSound || currentSound === 'none' || currentSound === 'local') return;
  const toneOk = await ensureTone();
  if (!toneOk) return;
  showToast('<i class="ph ph-wifi-high"></i> Connexion rétablie — qualité améliorée');
  const type = currentSound;
  activeTimers.forEach(id => clearTimeout(id)); activeTimers = [];
  if (AC.master) AC.master.gain.linearRampToValueAtTime(0, AC.t + 0.4);
  setTimeout(() => {
    activeNodes.forEach(n => { try { n.lfo ? n.lfo.stop() : n.stop?.(); } catch(e){} });
    activeNodes = [];
    playSoundOnline(type);
  }, 420);
});

// ── Déconnexion (online → offline) ───────────────────────────────────
window.addEventListener('offline', () => {
  if (!currentSound || currentSound === 'none' || currentSound === 'local') return;
  showToast('<i class="ph ph-wifi-slash"></i> Hors ligne — bascule synthèse locale');
  if (activeTonePlayer) {
    try { activeTonePlayer.stop(); const p = activeTonePlayer; setTimeout(() => { try { p.dispose(); } catch(e){} }, 400); } catch(e) {}
    activeTonePlayer = null;
  }
  const type = currentSound;
  setTimeout(() => { currentSound = type; playSoundOffline(type); }, 450);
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

window.getNoteById = id => notes.find(n => n.id === id);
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
  if (tab==='preview') { ta.style.display='none'; prev.style.display='block'; prev.innerHTML = window.marked ? marked.parse(ta.value||'') : escHtml(ta.value); }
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
    updatedAt: todayStr()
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
  if (!filtered.length) { list.innerHTML = ''; empty.style.display='block'; return; }
  empty.style.display = 'none';
  list.innerHTML = filtered.map(n => {
    const preview = n.content ? n.content.replace(/[#*`_\[\]!]/g,'').slice(0,90) : '';
    return `<div class="note-card note-color-${n.color||'default'} ${n.pinned?'pinned':''}" onclick="openNoteModal(getNoteById('${n.id}'))">
      <button class="note-convert-btn" title="Transformer en tâche" aria-label="Transformer en tâche" onclick="event.stopPropagation();convertNoteToTask('${n.id}')"><i class="ph ph-check-square"></i></button>
      <div class="note-title">${escHtml(n.title)}</div>
      ${preview?`<div class="note-preview">${escHtml(preview)}${n.content.length>90?'…':''}</div>`:''}
      ${cardChecklistHtml('note', n, n.checklist)}
      <div class="note-footer">
        <div class="note-tags-row">${(n.tags||[]).map(t=>`<span class="note-tag">#${escHtml(t)}</span>`).join('')}</div>
        <div class="note-date">${relDate(n.updatedAt||n.createdAt)}</div>
      </div>
    </div>`;
  }).join('');
  if (window.anime) anime({ targets:'#notesList .note-card', opacity:[0,1], scale:[.94,1], delay:anime.stagger(35), duration:250, easing:'easeOutCubic' });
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
  settings.theme = settings.theme==='dark' ? 'light' : 'dark';
  applyTheme(settings.theme); applyAccent(settings.accentPreset); saveSettings();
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
    if (window.anime) anime({ targets: btn.parentElement.querySelector('.dur-val'), scale:[1.3,1], duration:200, easing:'easeOutBack' });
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
  // Accent presets
  renderAccentPresets();
  // Annonces vocales + Google Agenda
  document.getElementById('voiceEnabledInput').checked = !!settings.voiceEnabled;
  document.getElementById('voiceTextFocusInput').value = settings.voiceTextFocus;
  document.getElementById('voiceTextBreakInput').value = settings.voiceTextBreak;
  renderSoundSettings();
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
  if (window.anime) anime({ targets:fill, strokeDashoffset:[C2,targetOffset], duration:1200, easing:'easeOutCubic' });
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
  if (window.anime) anime({ targets:'.stat-value', opacity:[0,1], translateY:[6,0], delay:anime.stagger(80), duration:380, easing:'easeOutCubic' });
  renderCharts();
}

function getChartColors() {
  const d = document.documentElement.getAttribute('data-theme')==='dark';
  const h = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--accent-h'))||26;
  const accent = `hsl(${h},100%,${d?50:45}%)`;
  const accent2 = `hsl(${h},100%,${d?65:55}%)`;
  return {
    grid: d?'rgba(255,255,255,.04)':'rgba(0,0,0,.04)',
    label: d?'rgba(240,240,255,.42)':'rgba(26,8,68,.42)',
    accent, accent2,
    palette: [accent, accent2, `hsl(${h-15},100%,${d?48:42}%)`, '#64B5F6','#A5D6A7','#CE93D8','#FFB74D']
  };
}

// 'hsl(h,s%,l%)' → 'hsla(h,s%,l%,a)' (concaténer un suffixe hexa à une couleur hsl est invalide)
function withAlpha(hsl, a) { return hsl.replace(/^hsl\((.*)\)$/, `hsla($1,${a})`); }

function renderCharts() {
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
    data: { labels:days7.map(d=>window.dayjs?dayjs(d).format('ddd'):d.slice(5)), datasets:[{ data:focus7, backgroundColor:withAlpha(colors.accent,.73), borderRadius:8, borderSkipped:false }] },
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
  const sameMonth = s.getMonth() === e.getMonth();
  return `${s.getDate()}${sameMonth ? '' : ' ' + s.toLocaleDateString('fr-FR', { month:'short' })} – ${e.toLocaleDateString('fr-FR', { day:'numeric', month:'short', year:'numeric' })}`;
}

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
      if (ev.startKey <= key && key < ev.endKey) items.push({ kind:'event', id: ev.id, title: ev.title, allDay: true, link: ev.link, startMs: ev.startMs });
    } else if (ev.startKey <= key && key <= ev.endKey) {
      const startsToday = ev.startKey === key, endsToday = ev.endKey === key;
      items.push({
        kind: 'event', id: ev.id, title: ev.title, link: ev.link, location: ev.location, startMs: ev.startMs,
        allDay: !startsToday && !endsToday,
        start: startsToday ? ev.startTime : '00:00',
        end: endsToday ? ev.endTime : '23:59'
      });
    }
  });
  return items.sort((a, b) => (a.allDay === b.allDay ? 0 : a.allDay ? -1 : 1) || (a.start || '').localeCompare(b.start || '') || Number(!!a.done) - Number(!!b.done));
}

function agendaItemHtml(it, compact = false) {
  const time = it.allDay ? '' : `<span class="ag-time">${it.start}${compact ? '' : ' – ' + it.end}</span>`;
  if (it.kind === 'task') {
    return `<div class="ag-item ag-task ${it.priority} ${it.done ? 'done' : ''}" onclick="openTaskModal(wGetTask('${it.id}'))">
      <span class="ag-check ${it.done ? 'checked' : ''}" onclick="event.stopPropagation();wToggleTask('${it.id}',event)">${it.done ? '<i class="ph-fill ph-check"></i>' : ''}</span>
      ${time}<span class="ag-title">${escHtml(it.title)}</span>${it.recurrence && !compact ? '<i class="ph ph-repeat ag-icon"></i>' : ''}
    </div>`;
  }
  const loc = !compact && it.location ? `<span class="ag-loc"><i class="ph ph-map-pin"></i> ${escHtml(it.location)}</span>` : '';
  if (!it.link) {
    // Agenda du téléphone : un appui ouvre l'app Agenda au bon jour
    return `<div class="ag-item ag-event" onclick="wOpenPhoneCal(${Number(it.startMs) || 0})" title="Ouvrir dans l'agenda">
      <i class="ph ph-calendar-blank ag-icon"></i>${time}<span class="ag-title">${escHtml(it.title)}</span>${loc}
    </div>`;
  }
  return `<a class="ag-item ag-event" href="${escHtml(it.link || '#')}" target="_blank" rel="noopener" title="Ouvrir dans Google Agenda">
    <i class="ph ph-calendar-blank ag-icon"></i>${time}<span class="ag-title">${escHtml(it.title)}</span>${loc}
  </a>`;
}

function renderAgenda() {
  const body = document.getElementById('agendaBody');
  if (!body) return;
  if (!agendaState.date) agendaState.date = todayStr();
  agendaState.view = settings.agendaView || 'week';
  document.getElementById('agendaTitle').textContent = agendaTitle();
  document.querySelectorAll('#agendaViews .view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === agendaState.view));
  updateGcalUI();
  const today = todayStr();

  if (agendaState.view === 'day') {
    const key = agendaState.date;
    const items = agendaItemsFor(key);
    const overdue = key === today ? tasks.filter(t => !t.done && t.dueDate && t.dueDate < today).sort((a, b) => a.dueDate.localeCompare(b.dueDate)) : [];
    const allDay = items.filter(i => i.allDay), timed = items.filter(i => !i.allDay);
    let html = '';
    if (overdue.length) {
      html += `<div class="ag-section overdue"><div class="section-title"><i class="ph ph-warning"></i> En retard (${overdue.length})</div>
        ${overdue.map(t => `<div class="ag-item ag-task ${t.priority}" onclick="openTaskModal(wGetTask('${t.id}'))">
          <span class="ag-check" onclick="event.stopPropagation();wToggleTask('${t.id}',event)"></span>
          <span class="ag-title">${escHtml(t.title)}</span><span class="ag-time">${fmtDayShort(t.dueDate)}</span>
          <button class="ag-mini-btn" title="Reporter à aujourd'hui" onclick="event.stopPropagation();wRescheduleToday('${t.id}')"><i class="ph ph-arrow-bend-down-right"></i> Aujourd'hui</button>
        </div>`).join('')}</div>`;
    }
    html += `<div class="ag-section"><div class="section-title"><i class="ph ph-sun-horizon"></i> Dans la journée</div>
      ${allDay.length ? allDay.map(i => agendaItemHtml(i)).join('') : '<div class="ag-empty">Rien sans horaire.</div>'}</div>`;
    html += `<div class="ag-section"><div class="section-title"><i class="ph ph-clock"></i> Horaires</div>
      ${timed.length ? `<div class="ag-timeline">${timed.map(i => agendaItemHtml(i)).join('')}</div>` : '<div class="ag-empty">Aucun créneau planifié.</div>'}</div>`;
    html += `<button class="btn-ghost ag-add" onclick="openTaskModal(null,'${key}')"><i class="ph ph-plus"></i> Planifier une tâche ce jour</button>`;
    body.innerHTML = html;
    return;
  }

  if (agendaState.view === 'week') {
    const s = weekStart(agendaState.date);
    body.innerHTML = `<div class="ag-week">${Array.from({ length: 7 }, (_, i) => {
      const key = addDays(s, i), d = parseKey(key), items = agendaItemsFor(key);
      return `<div class="ag-day ${key === today ? 'today' : ''}">
        <div class="ag-day-head" onclick="wAgendaGoDay('${key}')">
          <span class="ag-dow">${d.toLocaleDateString('fr-FR', { weekday:'short' })}</span>
          <span class="ag-dnum">${d.getDate()}</span>
          <button class="ag-mini-btn" title="Ajouter une tâche" onclick="event.stopPropagation();openTaskModal(null,'${key}')"><i class="ph ph-plus"></i></button>
        </div>
        <div class="ag-day-body">${items.length ? items.map(it => agendaItemHtml(it, true)).join('') : '<div class="ag-empty">—</div>'}</div>
      </div>`;
    }).join('')}</div>`;
    return;
  }

  // month
  const { start } = agendaRange('month');
  const month = agendaState.date.slice(0, 7);
  const dows = Array.from({ length: 7 }, (_, i) => parseKey(addDays(start, i)).toLocaleDateString('fr-FR', { weekday:'short' }));
  body.innerHTML = `<div class="ag-month">
    ${dows.map(d => `<div class="ag-month-dow">${d}</div>`).join('')}
    ${Array.from({ length: 42 }, (_, i) => {
      const key = addDays(start, i), items = agendaItemsFor(key);
      const shown = items.slice(0, 3);
      return `<div class="ag-cell ${key.slice(0, 7) !== month ? 'other' : ''} ${key === today ? 'today' : ''}" onclick="wAgendaGoDay('${key}')">
        <div class="ag-cell-num">${parseKey(key).getDate()}</div>
        ${shown.map(it => `<div class="ag-chip ${it.kind} ${it.done ? 'done' : ''} ${it.priority || ''}">${it.allDay ? '' : it.start + ' '}${escHtml(it.title)}</div>`).join('')}
        ${items.length > 3 ? `<div class="ag-more">+${items.length - 3}</div>` : ''}
      </div>`;
    }).join('')}
  </div>`;
}

function agendaShift(dir) {
  const { view, date } = agendaState;
  if (view === 'day') agendaState.date = addDays(date, dir);
  else if (view === 'week') agendaState.date = addDays(date, 7 * dir);
  else { const d = parseKey(date); agendaState.date = dateKey(new Date(d.getFullYear(), d.getMonth() + dir, 1)); }
  renderAgenda(); gcalRefresh();
}

window.wAgendaGoDay = key => { agendaState.date = key; settings.agendaView = 'day'; saveSettings(); renderAgenda(); gcalRefresh(); };
window.wRescheduleToday = async id => {
  const t = tasks.find(x => x.id === id); if (!t) return;
  t.dueDate = todayStr();
  await dbPut('tasks', t);
  renderAgenda(); renderTasks();
  if (linkedEventId(t) && calOn()) gcalPushTask(t);
  showToast('<i class="ph ph-arrow-bend-down-right" style="font-size:13px"></i> Reportée à aujourd\'hui');
};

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
  if (allDay) return { id: ev.id, title: ev.summary || '(Sans titre)', allDay, startKey: ev.start.date, endKey: ev.end?.date || addDays(ev.start.date, 1), link: ev.htmlLink, location: ev.location || '' };
  const s = new Date(ev.start.dateTime), e = new Date(ev.end?.dateTime || ev.start.dateTime);
  return { id: ev.id, title: ev.summary || '(Sans titre)', allDay, startKey: dateKey(s), endKey: dateKey(e), startTime: hhmmOf(s), endTime: hhmmOf(e), link: ev.htmlLink, location: ev.location || '' };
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
  const base = { id: String(ev.id), title: ev.title || '(Sans titre)', link: null, location: ev.location || '', startMs: ev.startDate };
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

window.wOpenPhoneCal = ms => { PhoneCal?.openCalendar?.({ date: ms }).catch(() => {}); };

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
function speak(text) {
  if (!settings.voiceEnabled || !settings.sound.enabled || !text || !('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'fr-FR';
    u.volume = Math.max(0, Math.min(1, (settings.sound.voiceVolume ?? 100) / 100));
    const fr = speechSynthesis.getVoices().find(v => v.lang?.startsWith('fr'));
    if (fr) u.voice = fr;
    speechSynthesis.speak(u);
  } catch (e) {}
}
document.getElementById('voiceEnabledInput').addEventListener('change', e => { settings.voiceEnabled = e.target.checked; saveSettings(); });
document.getElementById('voiceTextFocusInput').addEventListener('change', e => { settings.voiceTextFocus = e.target.value.trim() || DEFAULT_SETTINGS.voiceTextFocus; saveSettings(); });
document.getElementById('voiceTextBreakInput').addEventListener('change', e => { settings.voiceTextBreak = e.target.value.trim() || DEFAULT_SETTINGS.voiceTextBreak; saveSettings(); });
document.getElementById('voiceTestBtn').addEventListener('click', () => {
  const was = [settings.voiceEnabled, settings.sound.enabled];
  settings.voiceEnabled = true; settings.sound.enabled = true;
  speak(settings.voiceTextFocus);
  [settings.voiceEnabled, settings.sound.enabled] = was;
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
    updatedAt: todayStr()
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
    navigator.vibrate?.(18);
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
// SONS — alarme de fin de session, son de tâche cochée, volume des annonces.
// Tout est synthétisé (Web Audio) : fonctionne hors ligne et dans l'APK.
// =====================================================================
const ALARM_SOUNDS = {
  bell:    'Cloche',
  chime:   'Carillon',
  digital: 'Bips',
  gong:    'Gong',
  soft:    'Douce',
  birds:   'Oiseaux',
  none:    'Aucun son'
};
let sfxCtx = null;
function sfxContext() {
  try {
    if (!sfxCtx) sfxCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (sfxCtx.state === 'suspended') sfxCtx.resume();
  } catch (e) { return null; }
  return sfxCtx;
}
// Une note : oscillateur + enveloppe (attaque, décroissance exponentielle)
function sfxNote(ctx, out, freq, at, dur, { type = 'sine', gain = 0.3, attack = 0.008, slideTo = null } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + dur * 0.8);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g); g.connect(out);
  o.start(at); o.stop(at + dur + 0.05);
}
// Renvoie la durée du son (secondes), pour enchaîner l'annonce vocale après.
function playAlarm(name = settings.sound.alarm, volume = settings.sound.alarmVolume, { force = false } = {}) {
  if ((!settings.sound.enabled && !force) || name === 'none') return 0;
  const ctx = sfxContext(); if (!ctx) return 0;
  const out = ctx.createGain(); out.gain.value = Math.max(0, Math.min(1, volume / 100)); out.connect(ctx.destination);
  const t = ctx.currentTime + 0.03;
  if (name === 'bell') {
    [0, 1.3].forEach(d => [[1, .32], [2.01, .12], [2.76, .08], [5.4, .04]].forEach(([m, g]) => sfxNote(ctx, out, 880 * m, t + d, 2.2, { gain: g })));
    return 3.4;
  }
  if (name === 'chime') {
    [0, 1.1].forEach(d => [1046.5, 1318.5, 1568, 2093].forEach((f, i) => sfxNote(ctx, out, f, t + d + i * .16, 1.3, { gain: .22, type: 'triangle' })));
    return 2.8;
  }
  if (name === 'digital') {
    [0, .7, 1.4].forEach(d => [0, .14, .28].forEach(b => sfxNote(ctx, out, 1250, t + d + b, .1, { type: 'square', gain: .09, attack: .004 })));
    return 1.9;
  }
  if (name === 'gong') {
    [[1, .4], [1.48, .18], [2.12, .12], [2.93, .06]].forEach(([m, g]) => sfxNote(ctx, out, 98 * m, t, 4.5, { gain: g, attack: .02 }));
    return 4;
  }
  if (name === 'soft') {
    [[523.25, 0], [659.25, .45], [783.99, .9]].forEach(([f, d]) => sfxNote(ctx, out, f, t + d, 1.8, { gain: .2, attack: .25 }));
    return 2.8;
  }
  if (name === 'birds') {
    [0, .22, .5, 1.2, 1.38, 1.7].forEach((d, i) => sfxNote(ctx, out, 2400 + (i % 3) * 350, t + d, .16, { gain: .12, slideTo: 3600 + (i % 2) * 500, attack: .01 }));
    return 2.1;
  }
  return 0;
}
// Petits sons d'interface (tâche cochée, sous-tâche cochée)
function playUiSound(kind) {
  if (!settings.sound.enabled || !settings.sound.taskComplete) return;
  const ctx = sfxContext(); if (!ctx) return;
  const out = ctx.createGain(); out.gain.value = Math.max(0.05, settings.sound.alarmVolume / 100) * .8; out.connect(ctx.destination);
  const t = ctx.currentTime + 0.01;
  if (kind === 'complete') { sfxNote(ctx, out, 660, t, .16, { gain: .25, slideTo: 990 }); sfxNote(ctx, out, 1320, t + .1, .3, { gain: .14 }); }
  else sfxNote(ctx, out, 1500, t, .08, { gain: .12, type: 'triangle' });
}

function renderSoundSettings() {
  const s = settings.sound;
  document.getElementById('soundEnabledInput').checked = !!s.enabled;
  const sel = document.getElementById('alarmSoundInput');
  if (!sel.options.length) sel.innerHTML = Object.entries(ALARM_SOUNDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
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
document.getElementById('alarmSoundInput').addEventListener('change', e => { saveSound({ alarm: e.target.value }); playAlarm(e.target.value, settings.sound.alarmVolume, { force: true }); });
document.getElementById('alarmVolumeInput').addEventListener('input', e => { settings.sound.alarmVolume = Number(e.target.value); document.getElementById('alarmVolumeVal').textContent = e.target.value + '%'; });
document.getElementById('alarmVolumeInput').addEventListener('change', () => { saveSettings(); playAlarm(settings.sound.alarm, settings.sound.alarmVolume, { force: true }); });
document.getElementById('alarmTestBtn').addEventListener('click', () => playAlarm(settings.sound.alarm, settings.sound.alarmVolume, { force: true }));
document.getElementById('taskSoundInput').addEventListener('change', e => { saveSound({ taskComplete: e.target.checked }); playUiSound('complete'); });
document.getElementById('voiceVolumeInput').addEventListener('input', e => { settings.sound.voiceVolume = Number(e.target.value); document.getElementById('voiceVolumeVal').textContent = e.target.value + '%'; });
document.getElementById('voiceVolumeInput').addEventListener('change', () => saveSettings());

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
const PREF_SETTING_KEYS = ['theme','accentPreset','fontSize','pomoDurations','pomoDailyGoal','voiceEnabled','voiceTextFocus','voiceTextBreak','sound','tasksView','notesView','currentSort'];
let backups = [];
let _dataDirty = false;
let _driveAutoTimer = null;

function markDataChanged(store) {
  if (store === 'backups') return;
  _dataDirty = true;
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
    const inc = data.tasks.map(normalizeTask);
    tasks = mode === 'merge' ? merge(tasks, inc) : inc;
    await dbReplaceAll('tasks', tasks);
  }
  if (Array.isArray(data.notes)) {
    const inc = data.notes.map(normalizeNote);
    notes = mode === 'merge' ? merge(notes, inc) : inc;
    await dbReplaceAll('notes', notes);
  }
  if (Array.isArray(data.sessions)) {
    const inc = data.sessions.map(normalizeSession);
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
      <button class="task-action-btn" title="Restaurer" onclick="wRestoreBackup('${bk.id}', this)"><i class="ph ph-arrow-counter-clockwise"></i></button>
      <button class="task-action-btn" title="Télécharger" onclick="wDownloadBackup('${bk.id}')"><i class="ph ph-download-simple"></i></button>
      <button class="task-action-btn" title="Supprimer" onclick="wDeleteBackup('${bk.id}')"><i class="ph ph-trash"></i></button>
    </div>`).join('');
}
// Restauration en deux temps : 1er appui = « Confirmer ? », 2e appui = restaure
window.wRestoreBackup = async (id, btn) => {
  const bk = backups.find(b => b.id === id); if (!bk) return;
  if (!btn.classList.contains('confirm')) {
    btn.classList.add('confirm'); btn.innerHTML = '<span style="font-size:.7rem;font-weight:700">OK ?</span>';
    setTimeout(() => { if (btn.isConnected) { btn.classList.remove('confirm'); btn.innerHTML = '<i class="ph ph-arrow-counter-clockwise"></i>'; } }, 3000);
    return;
  }
  await makeSnapshot('before-restore');
  await applyBackupData(bk.data, { mode: 'replace' });
  renderBackupSettings();
  showToast(`<i class="ph ph-arrow-counter-clockwise" style="font-size:13px"></i> Restauré : ${fmtBackupDate(bk.createdAt)}`, 3500);
};
window.wDownloadBackup = id => {
  const bk = backups.find(b => b.id === id);
  if (bk) exportBackupFile(bk.data, `zenith-${bk.createdAt.slice(0, 16).replace(/[T:]/g, '-')}.json`);
};
window.wDeleteBackup = async id => {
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
      const { token } = await googleAccessToken(GDRIVE.SCOPES, { silent: true });
      gdriveToken = token; gdriveConnected = true; updateSyncUI();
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
  googleAccessToken(GDRIVE.SCOPES).then(({ token }) => {
    gdriveToken = token;
    gdriveConnected = true;
    settings.gdriveToken = token;
    saveSettings();
    setSyncStatus('connected', 'Connecté à Google Drive');
    updateSyncUI();
    showToast('<i class="ph ph-check-circle"></i> Google Drive connecté !');
  }).catch(e => setSyncStatus('error', 'Erreur auth : ' + e.message));
}

function gdriveSignOut() {
  if (gdriveToken) window.google?.accounts?.oauth2?.revoke?.(gdriveToken, () => {});
  gdriveToken = null; gdriveFileId = null; gdriveConnected = false;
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
  if (resp.status === 401) { gdriveSignOut(); throw new Error('Token expiré'); }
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
      <div style="font-size:.72rem;font-weight:700;color:var(--text-3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:8px">
        <i class="ph ph-key"></i> OAuth2 Client ID
      </div>
      <input type="text" id="clientIdInput" class="input" placeholder="xxxxxxxx.apps.googleusercontent.com"
        value="${GDRIVE.CLIENT_ID}" style="font-size:13px;padding:8px 10px;margin-bottom:8px">
      <div style="display:flex;gap:6px">
        <button class="btn-primary" style="flex:1;font-size:13px;padding:9px"
          onclick="saveClientId()"><i class="ph ph-check"></i> Enregistrer</button>
        <button class="btn-ghost" style="padding:9px 12px;font-size:13px"
          onclick="document.getElementById('syncConfigInline').remove()"><i class="ph ph-x"></i></button>
      </div>
      <div style="font-size:.65rem;color:var(--text-3);margin-top:8px;line-height:1.6">
        Crée un projet sur <strong>console.cloud.google.com</strong>,<br>
        active l'API Google Drive, génère un Client ID OAuth2<br>
        avec <em>https://&lt;ton-domaine&gt;</em> comme origine autorisée.
      </div>
    </div>`;
  const section = document.querySelector('#settingsModal .sync-status-bar')?.closest('.settings-section');
  section?.appendChild(div);
}
window.saveClientId = () => {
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
  for (const it of items) {
    const title = String(it.title || '').trim();
    if (!title) continue;
    const tag = EXTERNAL_TAGS[it.source];
    const task = normalizeTask({
      id: uid(), title,
      notes: it.notes || '',
      priority: ['high', 'med', 'low'].includes(it.priority) ? it.priority : 'med',
      category: it.category || 'Autre',
      tags: tag ? [tag] : [],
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
  let items = [];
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

async function initApp() {
  if (window.dayjs) { dayjs.extend(window.dayjs_plugin_relativeTime); dayjs.locale('fr'); }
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

  // Navigate to last tab
  navigateTo(settings.activeTab || 'tasks');

  // Restore sort chips
  document.querySelectorAll('#sortChips .chip').forEach(c => c.classList.toggle('active', c.dataset.sort === settings.currentSort));

  // Version affichée dans les paramètres + annonce après une mise à jour
  document.getElementById('appVersion').textContent = 'v' + APP_VERSION;
  const lastSeen = localStorage.getItem('zenith_last_version');
  if (lastSeen && lastSeen !== APP_VERSION) {
    setTimeout(() => showToast(`<i class="ph ph-sparkle" style="font-size:13px"></i> Zenith mis à jour en v${APP_VERSION}`, 4000), 800);
  }
  localStorage.setItem('zenith_last_version', APP_VERSION);

  // Volume d'ambiance mémorisé
  document.getElementById('volumeSlider').value = settings.sound.ambientVolume;

  // Sauvegardes automatiques sur l'appareil
  initBackups();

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

window.addEventListener('load', () => initApp());
})();
