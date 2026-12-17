# CLAUDE.md — Zenith

Guide de travail pour Claude (et tout contributeur) sur ce dépôt. Réponds à Bertrand **en français**, concis.

## Le projet
Zenith : organiseur de vie perso (tâches, agenda, Pomodoro, notes, stats). PWA (Netlify) + APK Android (Capacitor).
Décisions fermes : **pas de Supabase, pas de serveur, pas de compte** (app perso). Données en IndexedDB sur l'appareil ;
synchro future = fichier dans `appData` de Google Drive. Clés d'API (Groq, Gemini…) saisies dans les Paramètres,
stockées sur l'appareil, **jamais commitées** et jamais incluses dans les sauvegardes.

## Architecture
- `src/main.js` → `setup.js` → `app.js` (UI, ~3 500 lignes, variables non globales).
- `src/core.ts` : logique pure testable (dates, normalisation, matrice d'Eisenhower, saisie rapide `parseQuickAdd`,
  requête/fusion Groq). Types dans `src/types.ts`. Toute logique nouvelle et testable va ici, pas dans `app.js`.
- `src/ai/groq.js` : appel réseau Groq (`smartParse` = IA si clé + en ligne, sinon/erreur/timeout 5 s → analyse locale).
- Assistant du bouton + (`openAssistant` dans `app.js`) : `assistantPlan` / `transcribe` (Whisper) dans `src/ai/groq.js`,
  schéma `ASSISTANT_SCHEMA` (tasks, question, choices), exemples `ASSISTANT_EXAMPLES`, `cleanDictation`, `dateCalendar`,
  `parseAssistantResult` et repli `localPlan` dans `core.ts`. Max 3 questions, réponses rapides = `choices`. Modèle par défaut
  gpt-oss-120b. La dictée ne s'envoie jamais seule. `assistantPlan` renvoie `debug` (volet « Ce que l'IA a compris »).
- `src/sync/drive.js` : lecture/écriture de `zenith-sync-live.json` dans appData ; fusion = `mergeSync` (core.ts),
  orchestration = `syncNow` dans `app.js` (ouverture, retour, réseau, 5 s après `markDataChanged`). Les éléments
  reçus sont écrits sans ré-horodatage (`dbPutFromSync`). Ne jamais supprimer physiquement une tâche/note : `dbDelete` pose `deletedAt`.
- `src/ui/toast.js` : toasts (`showToast`, `showUndoToast`) ; accepte du HTML ou `{ icon, title, detail }` (texte échappé).
- `src/platform/` (natif Capacitor / PWA), `src/sounds.js`, `src/sw.js` (Workbox injectManifest), `src/styles/style.css`.
- `public/` : statique (icônes, manifest, sons). `android/` : projet Capacitor (appId `fr.bemps.zenith`).
- Version **uniquement** dans `package.json` (injectée via `__APP_VERSION__`).

## Commandes
```bash
npm ci
npm run dev                          # Vite
npm run check                        # tsc + eslint + version + aucun CDN (à lancer avant chaque PR)
npx vitest run                       # tests unitaires (tests/*.test.mjs, importent ../src/core)
npx playwright test --trace off      # e2e (build + scripts/serve.mjs avec la CSP de netlify.toml)
npx playwright test --trace off tests/e2e/v41.spec.mjs   # un seul fichier pendant un correctif
npm run version -- X.Y.Z             # monte la version et date le CHANGELOG
```
Après un échec, ne relance que le test qui a échoué ; la suite complète seulement avant la PR.

## Pièges connus
- e2e : le + ouvre l'assistant ; pour le formulaire classique, cliquer ensuite `#asstManualBtn`. Groq simulé avec `page.route`.
- e2e synchro : Drive simulé avec `context.route` (voir `tests/e2e/v42.spec.mjs`), deux contextes = deux appareils.
- e2e : `window.ZenithCore` et `window.SoundBank` sont exposés ; pour injecter des données, écrire dans IndexedDB
  (`zenith_v3`) puis recharger. L'app démarre sur l'onglet **Aujourd'hui** (cliquer `.nav-item[data-tab="tasks"]`).
- **CSP** dans `netlify.toml` (reprise par `scripts/serve.mjs`) : tout nouvel hôte réseau doit y être ajouté
  (`connect-src`) **et** dans `scripts/check-offline.mjs` (`ALLOWED`). Aucun CDN : tout passe par npm.
- Police : « DM Sans Variable » ; le plugin `woff2Only` de `vite.config.mjs` évite la police SVG Phosphor (3 Mo).
- `cap sync` impossible dans le conteneur cloud (Capacitor veut Node 24, pas de SDK Android) : la CI construit l'APK.
- Le proxy du conteneur refuse de pousser des tags : `release.yml` crée tag + release sur `main`.

## Règle UI : rien ne déborde (exigence de Bertrand)
**Aucun texte ni bouton ne sort de son conteneur** (toasts, cartes, chips, modales, réglages), sauf demande explicite.
- Enfant flex/grid portant du texte utilisateur : `min-width:0` ; grilles en `minmax(0, 1fr)`.
- Texte long : `overflow-wrap:anywhere` ou ellipsis / `line-clamp` (2 lignes max dans un toast).
- Boutons dans une rangée : `flex-shrink:0` ; chips d'une rangée qui défile : `flex-shrink:0`.
- Jamais `left:50%; transform:translateX(-50%)` sur un élément `fixed` à largeur auto (limite la largeur à 50vw) :
  utiliser `left:16px; right:16px; margin-inline:auto; width:fit-content`.
- Design (4.3) : utiliser les jetons de `style.css` (`--fs-*`, `--space-*`, `--shape-*`, `--success/--warning/--danger/--info`, `--on-accent`), jamais de texte < 12 px,
  cibles tactiles ≥ 44 px (`--touch`), pas de `transition: all`, pas de couleur en dur.
- Le bloc « ANTI-DÉBORDEMENT » en fin de `style.css` regroupe ces règles. Vérifier en **360 px de large** avec des
  titres très longs et un mot sans espace (voir `tests/e2e/v41.spec.mjs`), en thème sombre et clair.

## Conventions
- Code et commentaires en français, comme l'existant. Pas de nouvelle dépendance sans raison claire.
- Échapper tout texte utilisateur (`escHtml`) ; Markdown via DOMPurify.
- Chaque fonctionnalité : tests Vitest (cœur) + un test e2e court ; entrée dans `CHANGELOG.md` (section Non publié).
- Semver : MAJEUR casse les données, MINEUR = nouveauté, CORRECTIF = bug seul.

## Branches, PR, releases, APK
- Une PR par version/chantier, branche `claude/…`. **Jamais de fusion sans l'accord de Bertrand.**
- Après fusion, la branche de travail repart de `main` (`push --force-with-lease`).
- Publier un APK = monter la version (`npm run version -- X.Y.Z`) ; à la fusion sur `main`, `release.yml` crée tag +
  release, `android.yml` attache `zenith-X.Y.Z.apk`, et le store perso (dépôt `apk-store`, Vercel) le lit.
  Prévenir Bertrand quand la version est sur le store.

## Méthode de travail (économie de tokens)
- **Modèle selon la tâche** : Haiku pour les recherches, audits en lecture seule et tâches mécaniques
  (renommages, listes, vérifs) ; Sonnet pour l'implémentation courante ; Opus seulement pour les décisions
  complexes (architecture, modèle de données, bug difficile).
- **Sous-agents en parallèle** quand les tâches sont indépendantes (ex. audit CSS pendant l'écriture du code),
  avec un prompt précis et une sortie courte. Pas de sous-agent pour ce qui se fait en 2–3 commandes.
- Lire les fichiers par morceaux (`grep -n`, `sed -n`) plutôt qu'en entier ; `app.js` est gros.
- Ne relancer que les tests concernés ; pas de rebuild si rien n'a changé.
