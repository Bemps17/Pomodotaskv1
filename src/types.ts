// Types des données de Zenith (tâches, notes, sessions, réglages).
// Utilisés par le cœur en TypeScript (src/core.ts) et, via JSDoc, par le reste de l'app.

export type Priority = 'high' | 'med' | 'low';
export type Quadrant = 'do' | 'plan' | 'delegate' | 'drop';
export type Recurrence = 'daily' | 'weekdays' | 'weekly' | 'monthly';
export type SessionType = 'focus' | 'short' | 'long';
export type ThemeSetting = 'dark' | 'light' | 'auto';

/** Date locale « AAAA-MM-JJ » */
export type DateKey = string;
/** Horodatage ISO complet (UTC) */
export type IsoStamp = string;

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

/** Champs communs à tout ce qui se synchronise entre appareils */
export interface Syncable {
  id: string;
  /** Dernière modification : la version la plus récente gagne */
  updatedAt: IsoStamp;
  /** Suppression logique (null = élément vivant) */
  deletedAt: IsoStamp | null;
}

export interface Task extends Syncable {
  title: string;
  priority: Priority;
  category: string;
  notes: string;
  tags: string[];
  subtasks: ChecklistItem[];
  done: boolean;
  createdAt: DateKey;
  completedAt: DateKey | null;
  sortOrder: number;
  dueDate: DateKey | null;
  /** « HH:MM » */
  dueTime: string | null;
  /** Durée prévue en minutes */
  duration: number;
  recurrence: Recurrence | null;
  gcalEventId: string | null;
  phoneEventId: string | null;
  gtaskId: string | null;
  spawnedNext: boolean;
  /** null = classement automatique dans la matrice */
  quadrant: Quadrant | null;
  /** Réglages de note gardés quand une note devient une tâche */
  noteMeta: { color: string; pinned: boolean } | null;
}

export interface Note extends Syncable {
  title: string;
  content: string;
  tags: string[];
  color: string;
  pinned: boolean;
  checklist: ChecklistItem[];
  /** Réglages de tâche gardés quand une tâche devient une note */
  taskMeta: Record<string, unknown> | null;
  createdAt: DateKey;
}

export interface Session extends Syncable {
  type: SessionType;
  /** Minutes */
  duration: number;
  date: DateKey;
  /** Début, en millisecondes */
  ts: number;
  taskId: string;
}

export interface Settings {
  theme: ThemeSetting;
  trueBlack: boolean;
  /** Index dans ACCENT_PRESETS, ou 'system' (couleurs du téléphone) */
  accentPreset: number | 'system';
  fontSize: number;
  pomoDurations: Record<SessionType, number>;
  currentSort: string;
  filterPriority: Priority[];
  filterCategory: string;
  filterStatus: string;
  filterTags: string[];
  notesTagFilter: string;
  notesView: 'grid' | 'list';
  streak: number;
  lastActiveDate: DateKey | null;
  completionDates: DateKey[];
  pomoDailyGoal: number;
  activeTab: string;
  agendaView: 'day' | 'week' | 'month';
  agendaDate: DateKey | null;
  agendaInboxOpen?: boolean;
  voiceEnabled: boolean;
  voiceTextFocus: string;
  voiceTextBreak: string;
  tasksView: 'list' | 'matrix';
  sound: {
    enabled: boolean;
    alarm: string;
    alarmVolume: number;
    taskComplete: boolean;
    voiceVolume: number;
    ambientVolume: number;
  };
  reminders: {
    enabled: boolean;
    /** Minutes avant l'échéance */
    offset: number;
    morning: boolean;
    /** « HH:MM » */
    morningTime: string;
  };
  backup: {
    auto: boolean;
    keep: number;
    driveAuto: boolean;
    lastAuto: IsoStamp | null;
    lastDrive: IsoStamp | null;
  };
}

/** Résultat de la saisie rapide */
export interface QuickAdd {
  title: string;
  dueDate: DateKey | null;
  dueTime: string | null;
  priority: Priority | null;
  category: string | null;
  tags: string[];
  recurrence: Recurrence | null;
  /** Case de la matrice d'Eisenhower si le texte dit « urgent » / « important » (null = classement automatique) */
  quadrant: Quadrant | null;
}

export interface Reminder {
  /** Identifiant de notification Android (≥ 100) */
  id: number;
  taskId: string;
  /** Heure de la notification, en millisecondes */
  at: number;
  title: string;
  body: string;
}
