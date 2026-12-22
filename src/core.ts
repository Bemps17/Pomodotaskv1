// =====================================================================
// Zenith — cœur sans interface : dates, normalisation des données,
// validation d'import, récurrence, matrice d'Eisenhower, saisie rapide,
// rappels, couleurs, plan du jour, Markdown sûr.
// Aucune dépendance au DOM ni aux bibliothèques : testé tel quel par Vitest (tests/*.test.mjs).
// =====================================================================
import type {
  ChecklistItem, DateKey, IsoStamp, Note, Priority, Quadrant, QuickAdd, Recurrence, Reminder, Session, Syncable, Task
} from './types';

/** Données brutes (import, ancienne version, Drive) avant normalisation */
type Raw = Record<string, any>;

export const QUADRANT_KEYS: readonly Quadrant[] = ['do', 'plan', 'delegate', 'drop'];
export const RECURRENCES: readonly Recurrence[] = ['daily', 'weekdays', 'weekly', 'monthly'];
// Une suppression reste mémorisée 30 jours (pour la future synchro), puis disparaît.
export const TOMBSTONE_TTL_MS = 30 * 24 * 3600 * 1000;

// ── Dates ────────────────────────────────────────────────────────────
export function uid(): string { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
export function dateKey(d: Date | number | string): DateKey {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
export function todayStr(): DateKey { return dateKey(new Date()); }
export function parseKey(k: DateKey): Date { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(k: DateKey, n: number): DateKey { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); }
/** Numéro de semaine ISO 8601 (lundi = début ; la semaine 1 contient le premier jeudi de l'année) */
export function isoWeek(k: DateKey): number {
  const d = parseKey(k);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));   // jeudi de la même semaine
  const jan4 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d.getTime() - jan4.getTime()) / 864e5 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
}
export function nowIso(): IsoStamp { return new Date().toISOString(); }

// Horodatage de modification : toujours un ISO complet (UTC).
// Les anciennes données n'avaient qu'une date « AAAA-MM-JJ » : on la prend à minuit, heure locale.
export function toStamp(v: unknown, fallback: IsoStamp | null = null): IsoStamp | null {
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v).toISOString();
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return parseKey(v).toISOString();
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return new Date(t).toISOString();
  }
  return fallback;
}

export function escHtml(s: unknown): string {
  if (!s) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

// ── Normalisation (import, restauration, données des anciennes versions) ──
export function normalizeChecklist(list: unknown): ChecklistItem[] {
  return Array.isArray(list) ? list.filter((s: Raw) => s && String(s.text || '').trim()).map((s: Raw) => ({
    id: String(s.id || uid()),
    text: String(s.text || ''),
    done: Boolean(s.done)
  })) : [];
}

function syncFields(x: Raw, createdAt: unknown): Pick<Syncable, 'updatedAt' | 'deletedAt'> {
  return {
    updatedAt: toStamp(x.updatedAt) || toStamp(createdAt) || nowIso(),
    deletedAt: toStamp(x.deletedAt)
  };
}

export function normalizeTask(t: Raw): Task {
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

export function normalizeNote(n: Raw): Note {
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

export function normalizeSession(s: Raw): Session {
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
export function isNewer(a: Partial<Syncable> | undefined, b: Partial<Syncable> | undefined): boolean { return String(a?.updatedAt || '') > String(b?.updatedAt || ''); }

// Fusionne deux listes par id : la version la plus récente gagne, suppressions comprises.
export function mergeById<T extends { id: string; updatedAt?: string }>(local: T[], remote: T[]): T[] {
  const out = new Map(local.map(x => [x.id, x]));
  for (const r of remote) {
    const l = out.get(r.id);
    if (!l || isNewer(r, l)) out.set(r.id, r);
  }
  return [...out.values()];
}

// Suppressions plus vieilles que TOMBSTONE_TTL_MS : à effacer pour de bon.
export function isExpiredTombstone(x: Partial<Syncable>, now: number = Date.now()): boolean {
  return !!x.deletedAt && now - Date.parse(x.deletedAt) > TOMBSTONE_TTL_MS;
}

// ── Synchro entre appareils (fichier dans le dossier appData de Google Drive) ──
// Chaque appareil lit le fichier, fusionne élément par élément (updatedAt le plus récent gagne,
// suppressions comprises), écrit chez lui ce qui vient d'ailleurs et renvoie le fichier si besoin.
// La fusion est commutative : deux appareils qui écrivent en même temps finissent par converger.
export const SYNC_FORMAT = 'zenith-sync';
export const SYNC_VERSION = 1;
export interface SyncData { tasks: Task[]; notes: Note[]; sessions: Session[]; completionDates: string[] }
export interface SyncFile extends SyncData { format: typeof SYNC_FORMAT; version: number; savedAt: IsoStamp; device: string }
export interface SyncResult {
  merged: SyncData;
  /** Éléments à écrire dans la base locale (venus de l'autre appareil) */
  toLocal: { tasks: Task[]; notes: Note[]; sessions: Session[] };
  completionDatesChanged: boolean;
  /** Le fichier distant doit être réécrit */
  toRemote: boolean;
  counts: { received: number; sent: number };
}

/** Lit un fichier de synchro ; null s'il est absent, d'un autre format ou d'une version future. */
export function parseSyncFile(raw: unknown): SyncData | null {
  let d: Raw;
  try { d = typeof raw === 'string' ? JSON.parse(raw) : raw as Raw; } catch { return null; }
  if (!d || typeof d !== 'object' || d.format !== SYNC_FORMAT || !(Number(d.version) >= 1) || Number(d.version) > SYNC_VERSION) return null;
  const list = <T>(v: unknown, fn: (x: Raw) => T): T[] => Array.isArray(v) ? v.filter(x => x && typeof x === 'object' && x.id).map(fn) : [];
  return {
    tasks: list(d.tasks, normalizeTask),
    notes: list(d.notes, normalizeNote),
    sessions: list(d.sessions, normalizeSession),
    completionDates: Array.isArray(d.completionDates) ? d.completionDates.filter((x: unknown) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)) : []
  };
}

export function buildSyncFile(data: SyncData, device: string, now: IsoStamp = nowIso()): SyncFile {
  return { format: SYNC_FORMAT, version: SYNC_VERSION, savedAt: now, device, ...data };
}

/** Empreinte d'un élément pour savoir si deux versions sont identiques */
const syncKey = (x: Partial<Syncable>) => `${x.updatedAt || ''}|${x.deletedAt || ''}`;

export function mergeSync(local: SyncData, remote: SyncData | null, now: number = Date.now()): SyncResult {
  const toLocal = { tasks: [] as Task[], notes: [] as Note[], sessions: [] as Session[] };
  let sent = 0;
  const one = <T extends Syncable>(l: T[], r: T[], out: T[]): T[] => {
    const lMap = new Map(l.map(x => [x.id, x])), rMap = new Map(r.map(x => [x.id, x]));
    const merged = mergeById(l, r).filter(x => !isExpiredTombstone(x, now));
    for (const x of merged) {
      const lx = lMap.get(x.id), rx = rMap.get(x.id);
      if (!lx || syncKey(lx) !== syncKey(x)) out.push(x);          // nouveau ou plus récent ailleurs
      if (!rx || syncKey(rx) !== syncKey(x)) sent++;               // à envoyer
    }
    return merged;
  };
  const r = remote ?? { tasks: [], notes: [], sessions: [], completionDates: [] };
  const merged: SyncData = {
    tasks: one(local.tasks, r.tasks, toLocal.tasks),
    notes: one(local.notes, r.notes, toLocal.notes),
    sessions: one(local.sessions, r.sessions, toLocal.sessions),
    completionDates: [...new Set([...local.completionDates, ...r.completionDates])].sort()
  };
  const completionDatesChanged = merged.completionDates.length !== new Set(local.completionDates).size;
  const remoteDatesStale = merged.completionDates.length !== new Set(r.completionDates).size;
  // Des suppressions expirées à retirer du fichier distant le font aussi réécrire
  const remoteCount = r.tasks.length + r.notes.length + r.sessions.length;
  const mergedCount = merged.tasks.length + merged.notes.length + merged.sessions.length;
  return {
    merged, toLocal, completionDatesChanged,
    toRemote: !remote || sent > 0 || remoteDatesStale || remoteCount > mergedCount,
    counts: { received: toLocal.tasks.length + toLocal.notes.length + toLocal.sessions.length, sent }
  };
}

// ── Import ───────────────────────────────────────────────────────────
export function validateImportData(data: any): string[] {
  const errors: string[] = [];
  if (typeof data !== 'object' || data === null || Array.isArray(data)) { errors.push('Fichier JSON invalide'); return errors; }
  if (data.tasks !== undefined) {
    if (!Array.isArray(data.tasks)) errors.push('"tasks" doit être un tableau');
    else data.tasks.forEach((t: Raw, i: number) => {
      if (!t || typeof t !== 'object') { errors.push(`Tâche #${i + 1}: format invalide`); return; }
      if (!t.id) errors.push(`Tâche #${i + 1}: champ "id" manquant`);
      if (!t.title) errors.push(`Tâche #${i + 1}: champ "title" manquant`);
    });
  }
  if (data.notes !== undefined) {
    if (!Array.isArray(data.notes)) errors.push('"notes" doit être un tableau');
    else data.notes.forEach((n: Raw, i: number) => {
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
export function autoQuadrant(t: Pick<Task, 'priority' | 'dueDate'>, today: DateKey = todayStr()): Quadrant {
  const important = t.priority === 'high';
  const urgent = !!t.dueDate && t.dueDate <= addDays(today, 1);
  return important ? (urgent ? 'do' : 'plan') : (urgent ? 'delegate' : 'drop');
}

// ── Récurrence ───────────────────────────────────────────────────────
export function nextOccurrenceDate(key: DateKey, rec: Recurrence | null | undefined): DateKey | null {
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


// ── Saisie rapide en langage naturel ─────────────────────────────────
// « Dentiste demain 9h30 #santé !haute tous les mois » →
// { title: 'Dentiste', dueDate, dueTime: '09:30', category/tags, priority: 'high', recurrence: 'monthly' }
const DAYS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS_FR = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const MONTH_RE = '(janv(?:ier)?|f[ée]v(?:rier)?|mars|avr(?:il)?|mai|juin|juil(?:let)?|ao[uû]t|sept?(?:embre)?|oct(?:obre)?|nov(?:embre)?|d[ée]c(?:embre)?)\\.?';
const B = '(?<=^|[\\s,;(])';          // début de mot (les accents cassent \b)
const E = '(?=$|[\\s,;.!?)])';        // fin de mot
const deaccent = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const monthIndex = (m: string): number => { const d = deaccent(m).replace('.', ''); return MONTHS_FR.findIndex(x => x.startsWith(d.slice(0, 3)) && (d.length <= 4 || x.startsWith(d))); };
const nextWeekday = (today: DateKey, dow: number, strictlyAfter = true): DateKey => {
  let k = strictlyAfter ? addDays(today, 1) : today;
  while (parseKey(k).getDay() !== dow) k = addDays(k, 1);
  return k;
};
const pad = (n: number): string => String(n).padStart(2, '0');

export function parseQuickAdd(input: unknown, { today = todayStr(), categories = [] as string[] }: { today?: DateKey; categories?: string[] } = {}): QuickAdd {
  let text = ` ${String(input || '').trim()} `;
  const out: QuickAdd = { title: '', dueDate: null, dueTime: null, priority: null, category: null, tags: [], recurrence: null, quadrant: null };
  const said = detectEisenhower(String(input || ''));
  const take = (re: string, fn: (m: string[]) => unknown) => {
    text = text.replace(new RegExp(re, 'i'), (...m: string[]) => { const keep = fn(m); return keep === false ? m[0] : ' '; });
  };

  // Priorité : !haute, !h, !!!, !moyenne, !!, !basse, !
  take(`${B}!(haute|h|urgent|important|moyenne|m|normale|basse|b)${E}`, m => {
    const w = deaccent(m[1])[0]; out.priority = w === 'h' || w === 'u' || w === 'i' ? 'high' : w === 'b' ? 'low' : 'med';
  });
  if (!out.priority) take(`${B}(!{1,3})${E}`, m => { out.priority = (['low', 'med', 'high'] as const)[m[1].length - 1]; });

  // #mots : catégorie connue, sinon tag
  const cats = categories.map(c => [deaccent(c), c]);
  let tagMatch: RegExpMatchArray | null;
  while ((tagMatch = text.match(/(^|\s)#([\p{L}\p{N}_-]+)/u))) {
    const word = tagMatch[2], cat = cats.find(([k]) => k === deaccent(word));
    if (cat && !out.category) out.category = cat[1]; else if (!out.tags.includes(word)) out.tags.push(word);
    text = text.replace(tagMatch[0], ' ');
  }

  // Répétition
  take(`${B}(tous les jours|chaque jour|quotidien(?:ne)?(?:ment)?)${E}`, () => { out.recurrence = 'daily'; });
  take(`${B}(en semaine|du lundi au vendredi|jours ouvr[ée]s|lun(?:di)?\\s*-\\s*ven(?:dredi)?)${E}`, () => { out.recurrence = 'weekdays'; });
  take(`${B}(?:tous les|chaque) (${DAYS_FR.join('|')})s?${E}`, m => { out.recurrence = 'weekly'; out.dueDate = nextWeekday(today, DAYS_FR.indexOf(deaccent(m[1])), false); });
  take(`${B}(toutes les semaines|chaque semaine|hebdo(?:madaire)?)${E}`, () => { out.recurrence = 'weekly'; });
  take(`${B}(tous les mois|chaque mois|mensuel(?:le)?(?:ment)?)${E}`, () => { out.recurrence = 'monthly'; });

  // Heure : 9h, 9h30, 09:30, à 14h, midi
  take(`${B}(?:[àa] )?(\\d{1,2})(?:h|:)(\\d{2})?${E}`, m => {
    const h = Number(m[1]), mi = Number(m[2] || 0);
    if (h > 23 || mi > 59 || (m[0].includes(':') && !m[2])) return false;
    out.dueTime = `${pad(h)}:${pad(mi)}`;
  });
  if (!out.dueTime) take(`${B}(?:[àa] )?midi${E}`, () => { out.dueTime = '12:00'; });

  // Date
  if (!out.dueDate) {
    take(`${B}(aujourd'hui|aujourd’hui|auj|ce soir|ce matin)${E}`, m => {
      out.dueDate = today;
      if (!out.dueTime && /soir/i.test(m[1])) out.dueTime = '19:00';
      if (!out.dueTime && /matin/i.test(m[1])) out.dueTime = '09:00';
    });
    if (!out.dueDate) take(`${B}(apr[eè]s[- ]demain)${E}`, () => { out.dueDate = addDays(today, 2); });
    if (!out.dueDate) take(`${B}(demain)${E}`, () => { out.dueDate = addDays(today, 1); });
    if (!out.dueDate) take(`${B}dans (\\d{1,3}) (jours?|semaines?|mois)${E}`, m => {
      const n = Number(m[1]), u = deaccent(m[2]);
      if (u.startsWith('jour')) out.dueDate = addDays(today, n);
      else if (u.startsWith('semaine')) out.dueDate = addDays(today, 7 * n);
      else { const d = parseKey(today); const t = new Date(d.getFullYear(), d.getMonth() + n, 1); t.setDate(Math.min(d.getDate(), new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate())); out.dueDate = dateKey(t); }
    });
    if (!out.dueDate) take(`${B}(?:le |ce |cette )?(${DAYS_FR.join('|')})( prochain| d'apr[eè]s)?${E}`, m => {
      const d = deaccent(m[1]); const dow = DAYS_FR.findIndex(x => x.startsWith(d.slice(0, 3)));
      if (dow < 0) return false;
      out.dueDate = nextWeekday(today, dow, true);
      if (m[2] && /apr/.test(m[2])) out.dueDate = addDays(out.dueDate, 7);
    });
    if (!out.dueDate) take(`${B}(?:le )?(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?${E}`, m => {
      const d = Number(m[1]), mo = Number(m[2]) - 1; let y: number | null = m[3] ? Number(m[3]) : null;
      if (y !== null && y < 100) y += 2000;
      return setDayMonth(d, mo, y);
    });
    if (!out.dueDate) take(`${B}(?:le )?(1er|\\d{1,2}) ${MONTH_RE}(?: (\\d{4}))?${E}`, m => {
      const mo = monthIndex(m[2]); if (mo < 0) return false;
      return setDayMonth(m[1] === '1er' ? 1 : Number(m[1]), mo, m[3] ? Number(m[3]) : null);
    });
    if (!out.dueDate) take(`${B}le (1er|\\d{1,2})${E}`, m => {
      const day = m[1] === '1er' ? 1 : Number(m[1]); if (day < 1 || day > 31) return false;
      const t = parseKey(today); let c = new Date(t.getFullYear(), t.getMonth(), day);
      if (c.getDate() !== day || dateKey(c) < today) c = new Date(t.getFullYear(), t.getMonth() + 1, day);
      out.dueDate = dateKey(c);
    });
  }
  function setDayMonth(day: number, month: number, year: number | null): false | void {
    const t = parseKey(today);
    let y = year ?? t.getFullYear();
    let c = new Date(y, month, day);
    if (c.getMonth() !== month || day < 1) return false;     // 31/02 → pas une date
    if (year == null && dateKey(c) < today) c = new Date(y + 1, month, day);
    out.dueDate = dateKey(c);
  }

  // Une heure ou une répétition sans date : aujourd'hui (le prochain jour ouvré pour « en semaine »)
  if (!out.dueDate && (out.dueTime || out.recurrence)) {
    out.dueDate = out.recurrence === 'weekdays' && [0, 6].includes(parseKey(today).getDay()) ? nextWeekday(today, 1) : today;
  }

  out.title = text.replace(/\s+/g, ' ').trim().replace(/(\s+(à|a|le|la|pour|de|du|ce|cette|,))+$/i, '').replace(/^(,|\s)+/, '').trim();
  out.quadrant = quadrantFromWords(said, out.dueDate, today);
  return out;
}

// ── Urgent / important dits dans le texte ────────────────────────────
// « urgent », « pas urgent », « important », « pas important », « asap »… Les mots restent dans le titre.
export interface EisenhowerWords { urgent: boolean | null; important: boolean | null }
export function detectEisenhower(input: string): EisenhowerWords {
  const t = ` ${deaccent(input)} `;
  const neg = '(?:pas|non|peu|rien d\'?)\\s*(?:tres |si |trop )?';
  const res: EisenhowerWords = { urgent: null, important: null };
  if (new RegExp(`[\\s!]${neg}(urgent|presse)`).test(t)) res.urgent = false;
  else if (/[\s!](urgent(e|es|s)?|urgence|asap|au plus vite|tout de suite|immediatement|des que possible|sans tarder)(?=[\s,.!?;)])/.test(t)) res.urgent = true;
  if (new RegExp(`[\\s!]${neg}(important|prioritaire|essentiel|grave)`).test(t)) res.important = false;
  else if (/[\s!](important(e|es|s)?|prioritaire|essentiel(le)?|crucial(e)?|primordial(e)?|capital(e)?|vital(e)?)(?=[\s,.!?;)])/.test(t)) res.important = true;
  return res;
}
/** Case de la matrice déduite des mots. Rien dit → null (classement automatique gardé). */
export function quadrantFromWords(w: EisenhowerWords, dueDate: DateKey | null, today: DateKey = todayStr()): Quadrant | null {
  if (w.urgent === null && w.important === null) return null;
  // « urgent » seul : on suppose que c'est aussi important (on le dit rarement d'une corvée à déléguer)
  const important = w.important ?? (w.urgent === true);
  const urgent = w.urgent ?? (!!dueDate && dueDate <= addDays(today, 1));
  return important ? (urgent ? 'do' : 'plan') : (urgent ? 'delegate' : 'drop');
}

// ── Analyse IA (Groq, API compatible OpenAI) ─────────────────────────
// Le cœur prépare la requête et vérifie la réponse ; l'appel réseau est dans src/ai/groq.js.
export const GROQ_DEFAULT_MODEL = 'openai/gpt-oss-120b';   // plus fin en français que le 20B, ~0,1 centime par analyse
export const GROQ_FAST_MODEL = 'openai/gpt-oss-20b';
const QUADRANTS: Quadrant[] = ['do', 'plan', 'delegate', 'drop'];
const nullable = (type: string, extra: Record<string, unknown> = {}) => ({ type: [type, 'null'], ...extra });
export const GROQ_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'dueDate', 'dueTime', 'priority', 'category', 'tags', 'recurrence', 'urgent', 'important'],
  properties: {
    title: { type: 'string', description: 'Titre court de la tâche, sans la date, l\'heure, les #mots ni la priorité' },
    dueDate: nullable('string', { description: 'AAAA-MM-JJ ou null' }),
    dueTime: nullable('string', { description: 'HH:MM sur 24 h ou null' }),
    priority: { type: ['string', 'null'], enum: ['high', 'med', 'low', null] },
    category: nullable('string', { description: 'Une des catégories fournies, ou null' }),
    tags: { type: 'array', items: { type: 'string' } },
    recurrence: { type: ['string', 'null'], enum: [...RECURRENCES, null] },
    urgent: { type: ['boolean', 'null'], description: 'true/false seulement si le texte le dit ou le laisse clairement entendre' },
    important: { type: ['boolean', 'null'], description: 'true/false seulement si le texte le dit ou le laisse clairement entendre' }
  }
};

export function buildGroqBody(text: string, { today = todayStr(), categories = [] as string[], model = GROQ_DEFAULT_MODEL } = {}) {
  const d = parseKey(today);
  const system = [
    'Tu analyses une tâche saisie en français dans une appli d\'organisation et tu renvoies uniquement le JSON demandé.',
    `Aujourd'hui : ${DAYS_FR[d.getDay()]} ${today}. Les jours de la semaine cités désignent la prochaine occurrence (jamais aujourd'hui sauf « aujourd'hui »).`,
    `Catégories possibles : ${categories.join(', ') || 'aucune'}. #mot = catégorie si elle existe (sans tenir compte des accents), sinon tag sans #.`,
    'Heures : « 9h30 » → 09:30, « midi » → 12:00, « ce soir » → 19:00. Une heure sans date = aujourd\'hui.',
    'priority : high si « !haute », « !! » ou très prioritaire, low si « !basse » ou secondaire, sinon null.',
    'recurrence : daily, weekdays (en semaine), weekly, monthly ou null.',
    'urgent / important : matrice d\'Eisenhower. Mets true ou false seulement si le texte l\'exprime (« urgent », « pas urgent », « crucial pour le boulot », « quand j\'ai le temps »…), sinon null.',
    'title : le reste du texte, propre, sans inventer.'
  ].join('\n');
  return {
    model,
    temperature: 0,
    max_completion_tokens: 600,
    ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
    response_format: { type: 'json_schema', json_schema: { name: 'tache', strict: true, schema: GROQ_SCHEMA } },
    messages: [{ role: 'system', content: system }, { role: 'user', content: String(text).slice(0, 500) }]
  };
}

/**
 * Fusionne la réponse de l'IA avec l'analyse locale : chaque champ invalide ou absent garde la valeur locale.
 * @returns null si la réponse est inutilisable
 */
export function mergeGroqResult(raw: unknown, local: QuickAdd, { today = todayStr(), categories = [] as string[] } = {}): QuickAdd | null {
  let r: Record<string, unknown>;
  try { r = typeof raw === 'string' ? JSON.parse(raw) : raw as Record<string, unknown>; } catch { return null; }
  if (!r || typeof r !== 'object') return null;
  const str = (v: unknown, max = 200) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
  const validDate = (v: unknown) => { const s = str(v); if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null; const k = dateKey(parseKey(s)); return k === s ? s : null; };
  const validTime = (v: unknown) => { const s = str(v); const m = s?.match(/^(\d{1,2}):(\d{2})$/); return m && +m[1] < 24 && +m[2] < 60 ? `${pad(+m[1])}:${pad(+m[2])}` : null; };
  const cat = str(r.category);
  const category = cat ? categories.find(c => deaccent(c) === deaccent(cat)) ?? null : null;
  const tags = Array.isArray(r.tags) ? [...new Set(r.tags.map(t => str(t, 40)?.replace(/^#/, '')).filter((t): t is string => !!t))].slice(0, 8) : [];
  const out: QuickAdd = {
    title: str(r.title) || local.title,
    dueDate: validDate(r.dueDate) ?? local.dueDate,
    dueTime: validTime(r.dueTime) ?? local.dueTime,
    priority: (['high', 'med', 'low'] as const).find(p => p === r.priority) ?? local.priority,
    category: category ?? local.category,
    tags: [...new Set([...local.tags, ...tags])].filter(t => !category || deaccent(t) !== deaccent(category)),
    recurrence: RECURRENCES.find(x => x === r.recurrence) ?? local.recurrence,
    quadrant: null
  };
  if (out.dueTime && !out.dueDate) out.dueDate = today;
  const words: EisenhowerWords = {
    urgent: typeof r.urgent === 'boolean' ? r.urgent : null,
    important: typeof r.important === 'boolean' ? r.important : null
  };
  out.quadrant = quadrantFromWords(words, out.dueDate, today) ?? local.quadrant;
  if (out.quadrant && !QUADRANTS.includes(out.quadrant)) out.quadrant = null;
  return out;
}


// ── Assistant (bouton +) : texte dicté → une ou plusieurs tâches avec sous-tâches ──
// « Faut que je fasse le ménage : aspirateur, lave-vaisselle » → tâche « Ménage », sous-tâches Aspirateur, Lave-vaisselle.
// L'IA (Groq) peut poser UNE question de précision à la fois ; sans clé, le découpage local ci-dessous prend le relais.
export interface PlannedTask {
  title: string;
  dueDate: DateKey | null;
  dueTime: string | null;
  priority: Priority | null;
  category: string | null;
  tags: string[];
  recurrence: Recurrence | null;
  quadrant: Quadrant | null;
  notes: string;
  subtasks: string[];
}
export interface AssistantPlan {
  tasks: PlannedTask[];
  /** Question de précision à poser avant de créer (null = assez d'informations) */
  question: string | null;
  /** Réponses en un appui proposées avec la question */
  choices?: string[];
}
export interface AssistantTurn { role: 'user' | 'assistant'; content: string }

const LIST_SPLIT = /\s*(?:\n+|;|,|\s+(?:et(?:\s+(?:puis|ensuite|aussi))?|puis|ensuite|aussi|plus)\s+|\s+-\s+|•)\s*/i;
// Après le découpage, « et puis des pommes » commençant un élément (séparateur en tête)
const LIST_LEAD = /^(?:et\s+)?(?:puis|ensuite|aussi)\s+/i;
const LEAD_IN = /^(?:(?:bon|alors|bah|ben|donc|ok|voilà|voila)[\s,]+)*(?:(?:il )?faut (?:que )?(?:je|j')\s*|je dois\s+|je vais\s+|on va\s+|(?:je veux |j'aimerais )?(?:ajouter|rajouter|noter|créer)\s+(?:une |des |plusieurs )?(?:tâches?|taches?|trucs?)?\s*(?:pour|:)?\s*|rappelle-moi (?:de |d')?|pense à\s+)/i;
// « il faut que je fasse » → « Faire » : subjonctifs courants remis à l'infinitif
const SUBJ: Record<string, string> = { fasse: 'faire', aille: 'aller', prenne: 'prendre', achète: 'acheter', achete: 'acheter', appelle: 'appeler', range: 'ranger', nettoie: 'nettoyer', passe: 'passer', envoie: 'envoyer', paie: 'payer', paye: 'payer', prépare: 'préparer', prepare: 'préparer', finisse: 'finir', écrive: 'écrire', lise: 'lire', voie: 'voir', sorte: 'sortir', rende: 'rendre' };
const toInfinitive = (x: string): string => x.replace(/^(\p{L}+)/u, w => SUBJ[w.toLowerCase()] ?? w);
const capFirst = (x: string): string => x ? x.charAt(0).toUpperCase() + x.slice(1) : x;
function cleanItem(x: string): string {
  return capFirst(x.replace(/^[\s\-–•*·.]+|[\s.!,;:]+$/g, '').replace(/^(?:(?:le|la|les|l'|du|de la|des|un|une|faire|passer)\s+)+/i, m => /faire|passer/i.test(m) ? m : '').trim());
}
const emptyPlanned = (title: string): PlannedTask => ({ title, dueDate: null, dueTime: null, priority: null, category: null, tags: [], recurrence: null, quadrant: null, notes: '', subtasks: [] });

// « , c'est (très) urgent », « c'est important », « c'est pas pressé » en fin de phrase dictée
const DICTATION_TAIL = /[\s,.;-]*(?:c'est|c’est|ce n'est|c'est pas|ce n’est)\s+(?:pas\s+)?(?:très\s+|super\s+|vraiment\s+)?(?:urgent|important|prioritaire|pressé|presse|essentiel)e?s?[\s.!]*$/iu;
// Préposition orpheline une fois la date retirée : « payer la facture avant , … » → « payer la facture »
const DANGLING_PREP = /\s+(?:avant|pour|d'ici|d’ici|au plus tard)\s*(?=[,.;]|$)/giu;
/** Découpage local (sans IA) : « titre : a, b et c » ou une liste à la ligne → une tâche et ses sous-tâches. */
export function localPlan(input: unknown, { today = todayStr(), categories = [] as string[] } = {}): AssistantPlan {
  const text = String(input || '').trim();
  if (!text) return { tasks: [], question: null };
  const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
  let head = text, items: string[] = [];
  const colon = text.match(/^([^:\n]{2,120})\s*:\s*([\s\S]+)$/);
  if (colon) { head = colon[1]; items = colon[2].split(LIST_SPLIT); }
  else if (lines.length > 1) { head = lines[0]; items = lines.slice(1).flatMap(l => l.split(LIST_SPLIT)); }
  else {
    // « courses pain, lait, œufs » : le premier élément porte le titre, le reste est la liste
    const parts = text.split(/\s*[,;]\s*/);
    if (parts.length >= 3) {
      const first = parts[0].match(/^(.*\b(?:courses|ménage|menage|liste|acheter|préparer|preparer|ranger|nettoyer))\s+(.+)$/i);
      if (first) { head = first[1]; items = [first[2], ...parts.slice(1)].flatMap(p => p.split(LIST_SPLIT)); }
    }
  }
  const q = parseQuickAdd(toInfinitive(head.trim().replace(LEAD_IN, '')), { today, categories });
  // À l'oral, « c'est urgent » / « c'est important » qualifie la tâche : on le retire du titre (la matrice l'a déjà lu)
  const words = detectEisenhower(head);
  const title = cleanItem(q.title.replace(DICTATION_TAIL, '').replace(DANGLING_PREP, '')) || cleanItem(head) || 'Nouvelle tâche';
  const task: PlannedTask = { ...emptyPlanned(title),
    dueDate: q.dueDate, dueTime: q.dueTime, priority: q.priority ?? (words.important || words.urgent ? 'high' : null),
    category: q.category, tags: q.tags, recurrence: q.recurrence, quadrant: q.quadrant };
  task.subtasks = [...new Set(items.map(x => cleanItem(x.replace(LIST_LEAD, ''))).filter(x => x && x.length <= 120))].slice(0, 30);
  return { tasks: [task], question: null };
}

// Pré-traitement local : on enlève les tics de l'oral avant d'envoyer le texte au modèle.
const FILLERS = /(?<=^|[\s,.;!?])(?:euh+|heu+|hum+|bah|ben|bon ben|bon alors|bon|alors|voilà|voila|du coup|en fait|genre|tu vois|tu sais|quoi|enfin bref|bref|okay|ok)(?=$|[\s,.;!?])/giu;
export function cleanDictation(input: unknown): string {
  let t = String(input || '').replace(/\r/g, '');
  t = t.replace(FILLERS, ' ');
  t = t.replace(/\b(\p{L}+)(\s+\1\b)+/giu, '$1');             // « le le », « je je »
  t = t.replace(/[ \t]+/g, ' ').replace(/\s+([,.;!?])/g, '$1').replace(/([,;])\1+/g, '$1').replace(/^[\s,.;]+/gm, '');
  return t.split('\n').map(l => l.trim()).filter(Boolean).join('\n').trim();
}

/** Repères de dates calculés localement (le modèle se trompe souvent de jour sinon) */
export function dateCalendar(today: DateKey = todayStr()): string {
  const out = [`aujourd'hui = ${DAYS_FR[parseKey(today).getDay()]} ${today}`, `demain = ${addDays(today, 1)}`, `après-demain = ${addDays(today, 2)}`];
  for (let i = 1; i <= 7; i++) { const k = addDays(today, i); out.push(`${DAYS_FR[parseKey(k).getDay()]} = ${k}`); }
  out.push(`ce week-end = ${nextWeekday(today, 6, false)}`, `lundi prochain / la semaine prochaine (début) = ${nextWeekday(today, 1)}`);
  return out.join(' ; ');
}

export const ASSISTANT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['tasks', 'question', 'choices'],
  properties: {
    question: { type: ['string', 'null'], description: 'Une seule question courte (voir règles), sinon null' },
    choices: { type: 'array', items: { type: 'string' }, description: '2 à 4 réponses courtes proposées avec la question (vide sans question)' },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'subtasks', 'dueDate', 'dueTime', 'priority', 'category', 'tags', 'recurrence', 'urgent', 'important', 'notes'],
        properties: {
          title: { type: 'string', description: 'Tâche principale, courte, verbe à l\'infinitif (« Faire le ménage », « Faire les courses »)' },
          subtasks: { type: 'array', items: { type: 'string' }, description: 'Étapes ou éléments de liste, un par entrée, courts, majuscule initiale' },
          dueDate: { type: ['string', 'null'], description: 'AAAA-MM-JJ ou null' },
          dueTime: { type: ['string', 'null'], description: 'HH:MM sur 24 h ou null' },
          priority: { type: ['string', 'null'], enum: ['high', 'med', 'low', null] },
          category: { type: ['string', 'null'], description: 'Une des catégories fournies ou null' },
          tags: { type: 'array', items: { type: 'string' } },
          recurrence: { type: ['string', 'null'], enum: [...RECURRENCES, null] },
          urgent: { type: ['boolean', 'null'] },
          important: { type: ['boolean', 'null'] },
          notes: { type: 'string', description: 'Détail utile qui ne rentre pas ailleurs, sinon chaîne vide' }
        }
      }
    }
  }
};

// Exemples donnés au modèle avant la vraie demande (« few-shot ») : c'est ce qui l'aide le plus à bien découper.
// Les dates sont relatives au jour J (remplacées à l'envoi).
type Ex = { u: string; a: Raw };
const T0 = { dueDate: null, dueTime: null, priority: null, category: null, tags: [], recurrence: null, urgent: null, important: null, notes: '' };
const ASSISTANT_EXAMPLES: Ex[] = [
  { u: 'faut que je fasse le ménage aspirateur lave-vaisselle et ranger le linge',
    a: { question: 'Pour quand, le ménage ?', choices: ["Aujourd'hui", 'Demain', 'Ce week-end', 'Pas de date'], tasks: [{ ...T0, title: 'Faire le ménage', subtasks: ['Passer l\'aspirateur', 'Lancer le lave-vaisselle', 'Ranger le linge'] }] } },
  { u: 'je vais te dicter ma liste de courses pour demain du pain du lait des œufs des tomates et du papier toilette',
    a: { question: null, choices: [], tasks: [{ ...T0, title: 'Faire les courses', dueDate: '{J+1}', subtasks: ['Pain', 'Lait', 'Œufs', 'Tomates', 'Papier toilette'] }] } },
  { u: 'appeler le garage pour la révision et payer la facture EDF avant vendredi c\'est urgent',
    a: { question: null, choices: [], tasks: [
      { ...T0, title: 'Appeler le garage', notes: 'Pour la révision', subtasks: [] },
      { ...T0, title: 'Payer la facture EDF', dueDate: '{VENDREDI}', priority: 'high', urgent: true, important: true, subtasks: [] }] } },
  { u: 'rendez-vous chez le dentiste',
    a: { question: 'C\'est quel jour et à quelle heure, le dentiste ?', choices: ['Demain', 'Cette semaine', 'Je ne sais pas encore'], tasks: [{ ...T0, title: 'Rendez-vous chez le dentiste', category: 'Santé', subtasks: [] }] } },
  { u: 'préparer l\'anniversaire de Léa samedi acheter le gâteau les bougies envoyer les invitations et réserver la salle important',
    a: { question: null, choices: [], tasks: [{ ...T0, title: 'Préparer l\'anniversaire de Léa', dueDate: '{SAMEDI}', priority: 'high', important: true, subtasks: ['Acheter le gâteau', 'Acheter les bougies', 'Envoyer les invitations', 'Réserver la salle'] }] } },
  { u: 'sortir les poubelles tous les mardis soir',
    a: { question: null, choices: [], tasks: [{ ...T0, title: 'Sortir les poubelles', dueDate: '{MARDI}', dueTime: '19:00', recurrence: 'weekly', subtasks: [] }] } },
  { u: 'des trucs pour la maison',
    a: { question: 'Quelles choses veux-tu faire pour la maison ?', choices: [], tasks: [] } },
];
function exampleDates(today: DateKey): Record<string, string> {
  const wd = (n: number) => nextWeekday(today, n);
  return { '{J+1}': addDays(today, 1), '{VENDREDI}': wd(5), '{SAMEDI}': wd(6), '{MARDI}': wd(2) };
}

export function buildAssistantBody(history: AssistantTurn[], { today = todayStr(), categories = [] as string[], model = GROQ_DEFAULT_MODEL, allowQuestion = true } = {}) {
  const system = [
    'Tu es l\'assistant de Zenith, une appli d\'organisation personnelle. L\'utilisateur dicte en français à l\'oral (texte souvent sans ponctuation, avec des hésitations). Tu transformes sa demande en tâches et renvoies uniquement le JSON demandé.',
    `Repères de dates : ${dateCalendar(today)}. Utilise-les tels quels.`,
    `Catégories possibles : ${categories.join(', ') || 'aucune'}.`,
    'Découpage (le plus important) :',
    '- Un thème + plusieurs choses à faire pour ce thème = UNE tâche principale + des sous-tâches (ménage, courses, préparer un événement, un déménagement…). Une liste de courses = « Faire les courses » + un article par sous-tâche.',
    '- Des actions sans rapport entre elles = plusieurs tâches séparées, sans sous-tâches inventées.',
    '- Le titre est court, commence par un verbe à l\'infinitif, sans date, heure, ni mots de remplissage. Les sous-tâches aussi, quand c\'est une action (« Passer l\'aspirateur »), ou juste l\'article pour des courses.',
    '- N\'invente rien : pas de sous-tâche, de date ou d\'heure que l\'utilisateur n\'a pas dite.',
    'Champs :',
    '- Heures : « 9h30 » → 09:30, « midi » → 12:00, « ce soir » → 19:00, « ce matin » → 09:00. Une heure sans date = aujourd\'hui.',
    '- priority : high si c\'est dit prioritaire, important ou urgent ; low si « pas pressé », « quand j\'ai le temps » ; sinon null.',
    '- urgent / important (matrice d\'Eisenhower) : true/false seulement si c\'est dit ou évident, sinon null.',
    allowQuestion ? [
      'Questions (pose-les, c\'est utile) : pose UNE question courte, avec 2 à 4 réponses courtes dans choices, quand :',
      '  • un rendez-vous, un appel ou un événement n\'a ni date ni heure ;',
      '  • une date est floue (« bientôt », « la semaine prochaine », « un de ces jours ») ;',
      '  • tu hésites entre une tâche avec sous-tâches et plusieurs tâches séparées ;',
      '  • une liste est annoncée mais vide, ou la demande est trop vague pour créer une tâche utile.',
      '  Sinon question = null et choices = []. Ne repose jamais une question à laquelle l\'utilisateur a déjà répondu. Même avec une question, remplis tasks avec ce que tu sais déjà.'
    ].join('\n') : '- question : toujours null et choices vide (l\'utilisateur a déjà répondu, fais au mieux avec ce que tu sais).',
  ].join('\n');
  const dates = exampleDates(today);
  const fill = (o: Raw) => JSON.stringify(o).replace(/\{(J\+1|VENDREDI|SAMEDI|MARDI)\}/g, m => dates[m]);
  const examples = ASSISTANT_EXAMPLES.flatMap(e => [{ role: 'user', content: e.u }, { role: 'assistant', content: fill(e.a) }]);
  const turns = history.slice(-8).map(t => ({ role: t.role, content: t.role === 'user' ? cleanDictation(t.content).slice(0, 2000) : String(t.content).slice(0, 500) }));
  return {
    model,
    temperature: 0.2,
    max_completion_tokens: 2500,
    ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'medium' } : {}),
    response_format: { type: 'json_schema', json_schema: { name: 'plan', strict: true, schema: ASSISTANT_SCHEMA } },
    messages: [{ role: 'system', content: system }, ...examples, ...turns]
  };
}

/** Vérifie la réponse de l'IA champ par champ ; null si inutilisable. */
export function parseAssistantResult(raw: unknown, { today = todayStr(), categories = [] as string[] } = {}): AssistantPlan | null {
  let r: Raw;
  try { r = typeof raw === 'string' ? JSON.parse(raw) : raw as Raw; } catch { return null; }
  if (!r || typeof r !== 'object' || !Array.isArray(r.tasks)) return null;
  const empty: QuickAdd = { title: '', dueDate: null, dueTime: null, priority: null, category: null, tags: [], recurrence: null, quadrant: null };
  const tasks: PlannedTask[] = r.tasks.slice(0, 15).map((t: Raw) => {
    const m = mergeGroqResult(t, empty, { today, categories });
    if (!m || !m.title) return null;
    const subtasks = Array.isArray(t.subtasks) ? [...new Set(t.subtasks.map((x: unknown) => typeof x === 'string' ? capFirst(x.trim()).slice(0, 120) : '').filter(Boolean))] as string[] : [];
    return { ...m, title: capFirst(m.title), notes: typeof t.notes === 'string' ? t.notes.trim().slice(0, 1000) : '', subtasks: subtasks.slice(0, 30) };
  }).filter(Boolean) as PlannedTask[];
  const question = typeof r.question === 'string' && r.question.trim() ? r.question.trim().slice(0, 200) : null;
  if (!tasks.length && !question) return null;
  const choices = question && Array.isArray(r.choices) ? [...new Set(r.choices.filter((c: unknown) => typeof c === 'string' && c.trim()).map((c: string) => c.trim().slice(0, 40)))].slice(0, 4) as string[] : [];
  return { tasks, question, choices };
}

// ── Rappels (notifications Android) ──────────────────────────────────
// Identifiant numérique stable d'une notification à partir de l'id d'une tâche (31 bits, jamais 0 à 99 : réservés).
export function notifId(key: unknown): number {
  let h = 0;
  for (const ch of String(key)) h = (Math.imul(h, 31) + (ch.codePointAt(0) ?? 0)) | 0;
  return 100 + (Math.abs(h) % 2_000_000_000);
}
// Heure locale d'une échéance, en millisecondes
export function dueMs(t: Pick<Task, 'dueDate' | 'dueTime'>): number | null {
  if (!t.dueDate || !t.dueTime) return null;
  const [h, m] = t.dueTime.split(':').map(Number);
  const d = parseKey(t.dueDate); d.setHours(h, m, 0, 0);
  return d.getTime();
}
// Rappels à programmer : tâches non faites avec date et heure, dans les `horizonDays` jours.
export function planReminders(tasks: Task[], { now = Date.now(), offsetMin = 0, horizonDays = 14, max = 60 } = {}): Reminder[] {
  const until = now + horizonDays * 864e5;
  return tasks
    .filter(t => !t.done && !t.deletedAt)
    .map(t => ({ t, due: dueMs(t) }))
    .filter((x): x is { t: Task; due: number } => x.due !== null && x.due - offsetMin * 60e3 > now && x.due <= until)
    .sort((a, b) => a.due - b.due)
    .slice(0, max)
    .map(({ t, due }) => ({
      id: notifId(t.id), taskId: t.id, at: due - offsetMin * 60e3,
      title: t.title,
      body: offsetMin ? `Dans ${offsetMin >= 60 ? offsetMin / 60 + ' h' : offsetMin + ' min'} (${t.dueTime})` : `Maintenant (${t.dueTime})`
    }));
}
// Résumé du matin pour le jour `day` : null s'il n'y a rien à dire.
export function morningSummary(tasks: Task[], day: DateKey): { title: string; body: string } | null {
  const open = tasks.filter(t => !t.done && !t.deletedAt);
  const todays = open.filter(t => t.dueDate === day).sort((a, b) => (a.dueTime || '99').localeCompare(b.dueTime || '99'));
  const late = open.filter(t => t.dueDate && t.dueDate < day);
  if (!todays.length && !late.length) return null;
  const parts = [];
  if (todays.length) parts.push(`${todays.length} tâche${todays.length > 1 ? 's' : ''} aujourd'hui`);
  if (late.length) parts.push(`${late.length} en retard`);
  const first = todays.find(t => t.dueTime);
  const lines = [parts.join(' · ')];
  if (first) lines.push(`Première à ${first.dueTime!.replace(':', 'h')} : ${first.title}`);
  else if (todays.length) lines.push(todays.slice(0, 3).map(t => t.title).join(', '));
  return { title: 'Ta journée avec Zenith', body: lines.join('\n') };
}
// Report d'une heure (arrondi aux 5 minutes), en changeant de jour si besoin
export function snoozeTarget(now: number = Date.now(), minutes = 60): { dueDate: DateKey; dueTime: string } {
  const d = new Date(now + minutes * 60e3);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  return { dueDate: dateKey(d), dueTime: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}


// ── Couleurs ─────────────────────────────────────────────────────────
// « #RRGGBB » → [teinte 0-360, saturation %, luminosité %]
export function hexToHsl(hex: unknown): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  let h = 0, sat = 0;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [Math.round(h), Math.round(sat * 100), Math.round(l * 100)];
}
// Accent lisible tiré d'une couleur système : même teinte, saturation et luminosité ajustées au thème
export function accentFromHex(hex: unknown, dark: boolean): [number, number, number] | null {
  const hsl = hexToHsl(hex);
  if (!hsl) return null;
  const [h, sat] = hsl;
  return [h, Math.max(45, Math.min(90, sat)), dark ? 62 : 40];
}
// Thème réellement affiché : « auto » suit le système
export function resolveTheme(theme: string, prefersDark: boolean): 'dark' | 'light' {
  return theme === 'auto' ? (prefersDark ? 'dark' : 'light') : (theme === 'light' ? 'light' : 'dark');
}


// ── Écran « Aujourd'hui » ────────────────────────────────────────────
// Priorités du jour : tâches du jour ou en retard, non faites, triées par case de la matrice,
// priorité puis heure. Renvoie aussi l'avancement du jour.
const PRIO_RANK: Record<string, number> = { high: 0, med: 1, low: 2 };
const QUAD_RANK: Record<Quadrant, number> = { do: 0, plan: 1, delegate: 2, drop: 3 };
export function todayPlan(tasks: Task[], today: DateKey = todayStr()) {
  const live = tasks.filter(t => !t.deletedAt);
  const dueToday = live.filter(t => t.dueDate === today);
  const overdue = live.filter(t => !t.done && t.dueDate && t.dueDate < today).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const candidates = [...dueToday.filter(t => !t.done), ...overdue];
  const rank = (t: Task): (string | number)[] => [QUAD_RANK[t.quadrant || autoQuadrant(t, today)], PRIO_RANK[t.priority] ?? 1, t.dueTime || '99:99', t.dueDate || ''];
  const cmp = (a: Task, b: Task) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; } return 0; };
  const top = [...candidates].sort(cmp).slice(0, 3);
  const doneToday = live.filter(t => t.done && (t.completedAt === today)).length;
  return {
    top, overdue,
    remaining: dueToday.filter(t => !t.done).length,
    done: doneToday,
    total: dueToday.filter(t => !t.done).length + doneToday
  };
}
// Geste « reporter » : la tâche passe à demain (l'heure éventuelle est conservée). Fonction pure : renvoie un nouvel objet.
export function postponeToTomorrow<T extends Pick<Task, 'dueDate' | 'dueTime'>>(task: T, now: Date | number = new Date()): T {
  return { ...task, dueDate: addDays(dateKey(now), 1) };
}

// Tâche à mettre en avant dans la carte « Maintenant » : non terminée, échéance aujourd'hui ou en retard ;
// priorité d'abord, puis quadrant d'Eisenhower, puis échéance (la plus ancienne), puis heure.
export function pickFocusTask(tasks: Task[], now: Date | number = new Date()): Task | null {
  const today = dateKey(now);
  const cands = tasks.filter(t => !t.deletedAt && !t.done && t.dueDate && t.dueDate <= today);
  if (!cands.length) return null;
  const rank = (t: Task): (string | number)[] => [PRIO_RANK[t.priority] ?? 1, QUAD_RANK[t.quadrant || autoQuadrant(t, today)], t.dueDate || '', t.dueTime || '99:99'];
  return [...cands].sort((a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; } return 0; })[0];
}

export function greeting(hour: number): string { return hour < 5 ? 'Bonne nuit' : hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir'; }

// ── Markdown sûr ─────────────────────────────────────────────────────
// Le HTML produit par marked est nettoyé par DOMPurify : une note importée ou restaurée
// ne peut plus exécuter de script. Sans DOMPurify (tests sous Node), on affiche le texte brut,
// jamais de HTML non nettoyé. Les bibliothèques sont passées en paramètre : le cœur reste sans dépendance.
export interface MarkdownLibs {
  marked?: { parse(md: string): string | Promise<string> };
  DOMPurify?: { sanitize(html: string, cfg?: object): string };
}
let defaultLibs: MarkdownLibs = {};
/** L'app branche ici marked et DOMPurify au démarrage */
export function setMarkdownLibs(libs: MarkdownLibs): void { defaultLibs = libs; }
export function safeMarkdown(md: string, libs: MarkdownLibs = defaultLibs): string {
  const { marked, DOMPurify } = libs;
  if (!marked || !DOMPurify?.sanitize) return escHtml(md || '');
  return DOMPurify.sanitize(marked.parse(md || '') as string, { USE_PROFILES: { html: true } });
}

// ===================== CONTRASTE SUR L'ACCENT =====================
// Couleur du texte posé sur l'accent (h en degrés, s et l en %) : blanc ou encre sombre,
// selon celle qui contraste le plus (WCAG). Le blanc sur un orange vif ne fait que ~2,8:1.
export const ON_ACCENT_DARK = '#14102a';
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  s /= 100; l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
function relLum([r, g, b]: [number, number, number]): number {
  const c = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}
export function contrastRatio(l1: number, l2: number): number {
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}
export function onAccentColor(h: number, s: number, l: number): string {
  const lum = relLum(hslToRgb(h, s, l));
  const dark = relLum([0x14 / 255, 0x10 / 255, 0x2a / 255]);
  return contrastRatio(lum, 1) >= contrastRatio(lum, dark) ? '#fff' : ON_ACCENT_DARK;
}

// ===================== COULEURS DE L'AGENDA =====================
// Couleur propre à un événement, en #rrggbb, ou '' quand il garde celle de son agenda.
// Google (web) donne un colorId de 1 à 11 ; Android donne un hexadécimal, « #00000000 » s'il n'y en a pas.
const GCAL_COLORS: Record<string, string> = {
  1: '#7986cb', 2: '#33b679', 3: '#8e24aa', 4: '#e67c73', 5: '#f6bf26', 6: '#f4511e',
  7: '#039be5', 8: '#616161', 9: '#3f51b5', 10: '#0b8043', 11: '#d50000'
};
export function eventColor(ev: { colorId?: string | null; color?: string | null }): string {
  if (ev.colorId && Object.hasOwn(GCAL_COLORS, ev.colorId)) return GCAL_COLORS[ev.colorId];
  return ev.color && /^#[0-9a-f]{6}$/i.test(ev.color) ? ev.color.toLowerCase() : '';
}
