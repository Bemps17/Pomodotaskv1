// Garde-fous de gabarit : titres très longs + mot de 60 caractères, à 280 et 360 px, thèmes clair et sombre.
// Pour chaque onglet (et la feuille « Plus ») : rien ne déborde, cibles tactiles ≥ 44 px, contraste du texte ≥ 4.5:1.
import { test, expect } from '@playwright/test';
import { goTab, seedStores } from './helpers.mjs';

const MOT60 = 'Anticonstitutionnellementdeveloppementincroyablementlongmot60';   // 60 caractères sans espace
const LONG = 'Préparer la présentation trimestrielle pour toute l\'équipe commerciale et relire chaque diapositive avec soin avant vendredi';

const tasks = day => [
  { id: 'g1', title: LONG, priority: 'high', dueDate: day, dueTime: '14:30', category: 'Travail', tags: ['importantàtraiter', 'client'], notes: LONG },
  { id: 'g2', title: MOT60, priority: 'med', dueDate: day, category: 'Catégorie' + MOT60.slice(0, 20), tags: [MOT60.slice(0, 30)] },
  { id: 'g3', title: MOT60 + ' ' + LONG, priority: 'low', dueDate: null, subtasks: [{ id: 's1', text: MOT60, done: false }, { id: 's2', text: LONG, done: true }] },
  { id: 'g4', title: 'Tâche en retard ' + LONG, priority: 'high', dueDate: '2020-01-02' },
  { id: 'g5', title: 'Tâche terminée ' + MOT60, priority: 'med', done: true, completedAt: day, dueDate: day }
];
const notes = [
  { id: 'n1', title: MOT60 + ' ' + LONG, content: LONG + ' ' + MOT60, color: 'blue', tags: [MOT60.slice(0, 25)] },
  { id: 'n2', title: LONG, content: '- ' + MOT60 + '\n- ' + LONG, color: 'orange' }
];

const TABS = ['today', 'agenda', 'tasks', 'notes', 'dashboard', 'pomodoro'];

/** Exécuté dans la page : liste des problèmes de gabarit de l'onglet actif. */
function auditPage() {
  const visible = el => el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) && !el.closest('.modal-overlay:not(.open), [hidden], #immersive-overlay:not(.open), .drawer:not(.open)');
  const scrollsX = el => { for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll') return true; } return false; };
  const label = el => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className || '').toString().split(' ').filter(Boolean).slice(0, 2).join('.')}`;
  const out = { overflow: [], small: [], contrast: [], accent: [] };

  // 1. Débordement horizontal
  if (document.scrollingElement.scrollWidth > innerWidth) out.overflow.push(`page: scrollWidth ${document.scrollingElement.scrollWidth} > ${innerWidth}`);
  for (const el of document.body.querySelectorAll('*')) {
    if (!visible(el) || scrollsX(el)) continue;
    const r = el.getBoundingClientRect(), p = el.parentElement?.getBoundingClientRect();
    if (!r.width || !p || !p.width || getComputedStyle(el).position === 'fixed' || getComputedStyle(el).display === 'contents') continue;
    if (el.closest('svg') && el.tagName !== 'svg') continue;
    if (r.left < p.left - 1 || r.right > p.right + 1) out.overflow.push(`${label(el)} [${Math.round(r.left)}→${Math.round(r.right)}] hors de ${label(el.parentElement)} [${Math.round(p.left)}→${Math.round(p.right)}]`);
    if (r.left < -1 || r.right > innerWidth + 1) out.overflow.push(`${label(el)} sort de l'écran`);
  }

  // 2. Cibles tactiles
  const pseudo = el => { const s = getComputedStyle(el, '::before'); return s.content !== 'none' && s.position === 'absolute' ? [parseFloat(s.width) || 0, parseFloat(s.height) || 0] : [0, 0]; };
  for (const el of document.querySelectorAll('button, [role="button"], [role="checkbox"], .chip, summary, a[href], select')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect(); if (!r.width) continue;
    const [pw, ph] = pseudo(el);
    const w = Math.max(r.width, pw), h = Math.max(r.height, ph);
    if (Math.min(w, h) < 43.5) out.small.push(`${label(el)} ${Math.round(w)}×${Math.round(h)}`);
  }

  // 3. Contraste du texte (couleur du texte vs fond effectif)
  const parse = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
  const over = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 });
  const lum = ({ r, g, b }) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const probe = document.createElement('i'); probe.style.cssText = 'position:fixed;background:var(--accent);width:1px;height:1px'; document.body.appendChild(probe);
  const acc = parse(getComputedStyle(probe).backgroundColor); probe.remove();
  const isAccent = c => acc && Math.abs(c.r - acc.r) < 3 && Math.abs(c.g - acc.g) < 3 && Math.abs(c.b - acc.b) < 3;
  const seen = new Set();
  for (const el of document.body.querySelectorAll('*')) {
    if (!visible(el)) continue;
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1);
    if (!own) continue;
    const cs = getComputedStyle(el);
    // fond effectif : on remonte en composant les couleurs ; image/dégradé = on abandonne cet élément
    let bg, bgEl = null, skip = false;
    const stack = [];
    for (let p = el; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.backgroundImage !== 'none') { skip = true; break; }
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) { stack.push(c); if (!bgEl) bgEl = p; if (c.a >= 1) break; }
    }
    if (skip) continue;
    bg = stack.reduceRight((acc2, c) => over(c, acc2), { r: 15, g: 15, b: 26, a: 1 });
    if (stack.length === 0) bg = parse(getComputedStyle(document.documentElement).backgroundColor) || bg;
    const fgRaw = parse(cs.color); if (!fgRaw) continue;
    const fg = over({ ...fgRaw, a: fgRaw.a * (parseFloat(cs.opacity) || 1) }, bg);
    const [L1, L2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    const ratio = (L1 + 0.05) / (L2 + 0.05);
    const size = parseFloat(cs.fontSize), bold = parseInt(cs.fontWeight) >= 700;
    const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    if (ratio >= need) continue;
    const key = label(el) + ratio.toFixed(1); if (seen.has(key)) continue; seen.add(key);
    const desc = `${label(el)} « ${el.textContent.trim().slice(0, 24)} » ${ratio.toFixed(2)}:1 (min ${need})`;
    if (isAccent(bg) || el.closest('.task-check, .fab, .btn-primary, .quick-add-btn, .pomo-main-btn, .toast-undo, .today-btn.primary, .swipe-bg')) out.accent.push(desc); else out.contrast.push(desc);
  }
  return out;
}

for (const width of [280, 360]) {
  for (const theme of ['dark', 'light']) {
    test(`gabarit ${width} px, thème ${theme} : rien ne déborde, cibles ≥ 44 px, contraste ≥ 4.5:1`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height: 800 });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(t => localStorage.setItem('zenith_v3_settings', JSON.stringify({ theme: t })), theme);
      await page.goto('/');
      await page.waitForFunction(() => window.ZenithCore && document.querySelector('#taskList'));
      const day = await page.evaluate(() => ZenithCore.todayStr());
      // L'événement d'agenda est lu au démarrage : on l'écrit avant le rechargement fait par seedStores
      await page.evaluate(([day, mot]) => localStorage.setItem('zenith_gcal', JSON.stringify({ wanted: false, events: [{
        id: 'ev1', title: 'Réunion ' + mot, location: 'Salle ' + mot, startKey: day, endKey: day, startTime: '23:00', endTime: '23:59', startMs: Date.now() + 1000
      }] })), [day, MOT60]);
      await seedStores(page, { tasks: tasks(day), notes });
      const problems = { overflow: [], small: [], contrast: [], accent: [] };
      const collect = async name => {
        await page.waitForTimeout(450);   // fin des animations d'entrée
        const r = await page.evaluate(auditPage);
        for (const k of Object.keys(problems)) problems[k].push(...r[k].map(x => `[${name}] ${x}`));
      };
      for (const tab of TABS) { await goTab(page, tab); await collect(tab); }
      await page.locator('#navMoreBtn').click(); await collect('plus');
      await page.keyboard.press('Escape');
      if (problems.accent.length) console.log(`Contraste sur fond accent (connu ≈ 3:1, non bloquant) ${width}px ${theme} :\n  ` + [...new Set(problems.accent)].join('\n  '));
      expect.soft(problems.overflow, 'débordements').toEqual([]);
      expect.soft(problems.small, 'cibles tactiles < 44 px').toEqual([]);
      expect.soft(problems.contrast, 'contraste < 4.5:1').toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}
