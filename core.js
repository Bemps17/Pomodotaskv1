// =====================================================================
// Zenith — cœur sans interface : dates, normalisation des données,
// validation d'import, récurrence, matrice d'Eisenhower, Markdown sûr.
// Chargé avant app.js (window.ZenithCore) et importé par les tests (tests/*.test.js).
// Aucune dépendance au DOM ici, sauf safeMarkdown qui utilise marked + DOMPurify s'ils sont chargés.
// =====================================================================
(function (root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.ZenithCore = core;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const QUADRANT_KEYS = ['do', 'plan', 'delegate', 'drop'];
  const RECURRENCES = ['daily', 'weekdays', 'weekly', 'monthly'];
  // Une suppression reste mémorisée 30 jours (pour la future synchro), puis disparaît.
  const TOMBSTONE_TTL_MS = 30 * 24 * 3600 * 1000;

  // ── Dates ────────────────────────────────────────────────────────────
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function dateKey(d) {
    const x = d instanceof Date ? d : new Date(d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  }
  function todayStr() { return dateKey(new Date()); }
  function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
  function addDays(k, n) { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); }
  function nowIso() { return new Date().toISOString(); }

  // Horodatage de modification : toujours un ISO complet (UTC).
  // Les anciennes données n'avaient qu'une date « AAAA-MM-JJ » : on la prend à minuit, heure locale.
  function toStamp(v, fallback = null) {
    if (typeof v === 'number' && Number.isFinite(v)) return new Date(v).toISOString();
    if (typeof v === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return parseKey(v).toISOString();
      const t = Date.parse(v);
      if (!Number.isNaN(t)) return new Date(t).toISOString();
    }
    return fallback;
  }

  function escHtml(s) {
    if (!s) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  // ── Normalisation (import, restauration, données des anciennes versions) ──
  function normalizeChecklist(list) {
    return Array.isArray(list) ? list.filter(s => s && String(s.text || '').trim()).map(s => ({
      id: String(s.id || uid()),
      text: String(s.text || ''),
      done: Boolean(s.done)
    })) : [];
  }

  function syncFields(x, createdAt) {
    return {
      updatedAt: toStamp(x.updatedAt) || toStamp(createdAt) || nowIso(),
      deletedAt: toStamp(x.deletedAt)
    };
  }

  function normalizeTask(t) {
    const createdAt = t.createdAt || todayStr();
    return {
      id: String(t.id || uid()),
      title: String(t.title || 'Sans titre'),
      priority: ['high', 'med', 'low'].includes(t.priority) ? t.priority : 'med',
      category: String(t.category || 'Autre'),
      notes: String(t.notes || ''),
      tags: Array.isArray(t.tags) ? t.tags.map(String) : [],
      subtasks: normalizeChecklist(t.subtasks),
      done: Boolean(t.done),
      createdAt,
      completedAt: t.completedAt || null,
      sortOrder: typeof t.sortOrder === 'number' ? t.sortOrder : 9999,
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate || '') ? t.dueDate : null,
      dueTime: /^\d{2}:\d{2}$/.test(t.dueTime || '') ? t.dueTime : null,
      duration: Number(t.duration) > 0 ? Number(t.duration) : 30,
      recurrence: RECURRENCES.includes(t.recurrence) ? t.recurrence : null,
      gcalEventId: t.gcalEventId || null,
      phoneEventId: t.phoneEventId || null,
      gtaskId: t.gtaskId || null,
      spawnedNext: Boolean(t.spawnedNext),
      quadrant: QUADRANT_KEYS.includes(t.quadrant) ? t.quadrant : null,
      noteMeta: t.noteMeta && typeof t.noteMeta === 'object' ? { color: t.noteMeta.color || 'default', pinned: Boolean(t.noteMeta.pinned) } : null,
      ...syncFields(t, createdAt)
    };
  }

  function normalizeNote(n) {
    const createdAt = n.createdAt || todayStr();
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
      createdAt,
      ...syncFields(n, createdAt)
    };
  }

  function normalizeSession(s) {
    const ts = Number(s.ts) || Date.now();
    return {
      id: String(s.id || uid()),
      type: ['focus', 'short', 'long'].includes(s.type) ? s.type : 'focus',
      duration: Number(s.duration) || 25,
      date: s.date || todayStr(),
      ts,
      taskId: s.taskId || '',
      updatedAt: toStamp(s.updatedAt) || new Date(ts).toISOString(),
      deletedAt: toStamp(s.deletedAt)
    };
  }

  // ── Synchro : qui gagne entre deux versions d'un même élément ────────
  function isNewer(a, b) { return String(a?.updatedAt || '') > String(b?.updatedAt || ''); }

  // Fusionne deux listes par id : la version la plus récente gagne, suppressions comprises.
  function mergeById(local, remote) {
    const out = new Map(local.map(x => [x.id, x]));
    for (const r of remote) {
      const l = out.get(r.id);
      if (!l || isNewer(r, l)) out.set(r.id, r);
    }
    return [...out.values()];
  }

  // Suppressions plus vieilles que TOMBSTONE_TTL_MS : à effacer pour de bon.
  function isExpiredTombstone(x, now = Date.now()) {
    return !!x.deletedAt && now - Date.parse(x.deletedAt) > TOMBSTONE_TTL_MS;
  }

  // ── Import ───────────────────────────────────────────────────────────
  function validateImportData(data) {
    const errors = [];
    if (typeof data !== 'object' || data === null || Array.isArray(data)) { errors.push('Fichier JSON invalide'); return errors; }
    if (data.tasks !== undefined) {
      if (!Array.isArray(data.tasks)) errors.push('"tasks" doit être un tableau');
      else data.tasks.forEach((t, i) => {
        if (!t || typeof t !== 'object') { errors.push(`Tâche #${i + 1}: format invalide`); return; }
        if (!t.id) errors.push(`Tâche #${i + 1}: champ "id" manquant`);
        if (!t.title) errors.push(`Tâche #${i + 1}: champ "title" manquant`);
      });
    }
    if (data.notes !== undefined) {
      if (!Array.isArray(data.notes)) errors.push('"notes" doit être un tableau');
      else data.notes.forEach((n, i) => {
        if (!n || typeof n !== 'object') { errors.push(`Note #${i + 1}: format invalide`); return; }
        if (!n.id) errors.push(`Note #${i + 1}: champ "id" manquant`);
        if (!n.title && !n.content) errors.push(`Note #${i + 1}: "title" ou "content" requis`);
      });
    }
    if (data.sessions !== undefined && !Array.isArray(data.sessions)) {
      errors.push('"sessions" doit être un tableau');
    }
    return errors;
  }

  // ── Matrice d'Eisenhower ─────────────────────────────────────────────
  // Sans choix explicite : important = priorité haute, urgent = échéance passée, aujourd'hui ou demain.
  function autoQuadrant(t, today = todayStr()) {
    const important = t.priority === 'high';
    const urgent = !!t.dueDate && t.dueDate <= addDays(today, 1);
    return important ? (urgent ? 'do' : 'plan') : (urgent ? 'delegate' : 'drop');
  }

  // ── Récurrence ───────────────────────────────────────────────────────
  function nextOccurrenceDate(key, rec) {
    if (rec === 'daily') return addDays(key, 1);
    if (rec === 'weekly') return addDays(key, 7);
    if (rec === 'weekdays') { let k = addDays(key, 1); while ([0, 6].includes(parseKey(k).getDay())) k = addDays(k, 1); return k; }
    if (rec === 'monthly') {
      const d = parseKey(key), day = d.getDate();
      const n = new Date(d.getFullYear(), d.getMonth() + 1, 1);
      n.setDate(Math.min(day, new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate()));
      return dateKey(n);
    }
    return null;
  }

  // ── Markdown sûr ─────────────────────────────────────────────────────
  // Le HTML produit par marked est nettoyé par DOMPurify : une note importée ou restaurée
  // ne peut plus exécuter de script. Sans DOMPurify, on affiche le texte brut (jamais de HTML non nettoyé).
  function safeMarkdown(md, libs = (typeof self !== 'undefined' ? self : {})) {
    const { marked, DOMPurify } = libs;
    if (!marked || !DOMPurify?.sanitize) return escHtml(md || '');
    return DOMPurify.sanitize(marked.parse(md || ''), { USE_PROFILES: { html: true } });
  }

  return {
    QUADRANT_KEYS, RECURRENCES, TOMBSTONE_TTL_MS,
    uid, dateKey, todayStr, parseKey, addDays, nowIso, toStamp, escHtml,
    normalizeChecklist, normalizeTask, normalizeNote, normalizeSession,
    isNewer, mergeById, isExpiredTombstone,
    validateImportData, autoQuadrant, nextOccurrenceDate, safeMarkdown
  };
});
