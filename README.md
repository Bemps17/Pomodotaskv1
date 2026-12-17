# ⚡ Zenith — Application de productivité PWA

Application de productivité offline-first : gestion de tâches, timer Pomodoro, notes Markdown, statistiques.

## ✨ Fonctionnalités

- **Aujourd'hui** — écran d'accueil : 3 priorités du jour, prochaine échéance, retards à rattraper en un appui, progression du jour
- **Material You** — couleurs du fond d'écran sur Android 12+, thème auto (suit le téléphone), noir pur AMOLED
- **Assistant (bouton +)** — dicte ou écris librement : l'IA Groq en fait une tâche et ses sous-tâches (ménage → aspirateur, lave-vaisselle ; courses → la liste), avec date, priorité et matrice, et demande une précision si besoin
- **Saisie rapide** — « Dentiste demain 9h30 #santé !haute tous les mois » : date, heure, catégorie, priorité et répétition comprises (voir plus bas)
- **Rappels Android** — notification à l'heure d'une tâche (ou avant), avec « Fait » et « Reporter 1 h » ; résumé du matin
- **Agenda** — vues Jour / Semaine / Mois, boîte « À planifier » pour les tâches sans date, tâches en retard avec report en un clic, glisser-déposer d'un jour à l'autre en vue semaine
- **Focus depuis une tâche** — bouton minuteur sur la carte, temps de focus affiché sur la tâche
- **Tâches** — échéance (date, heure, durée), répétition (quotidienne, lun → ven, hebdo, mensuelle), priorités, catégories, tags, sous-tâches visibles sur la carte (appui long pour modifier), drag & drop manuel
- **Matrice d'Eisenhower** — urgent × important, classement automatique ou par glisser-déposer
- **Notes ⇄ tâches** — une note devient une tâche en un appui, et inversement
- **Google Agenda** — affichage des événements de l'agenda principal, envoi des tâches datées comme événements
- **Pomodoro** — durées configurables, historique de sessions, ambiances sonores
- **Notes** — éditeur Markdown avec prévisualisation, checklist visible sur la carte, couleurs, épingle
- **Stats** — graphiques de productivité, streak, répartition par catégorie
- **Sons** — alarme de fin de session au choix, son de tâche cochée, volumes ; annonces vocales personnalisables
- **Sauvegardes** — automatiques sur l'appareil, export / import (fusionner ou remplacer), envoi auto sur Google Drive
- **Ambiance sonore** — 7 vrais enregistrements libres de droits (pluie, orage, forêt, feu, café, vagues, espace) intégrés à l'app et disponibles hors ligne, ou un fichier audio à soi
- **Synchro Google Drive** — mêmes tâches et notes sur le téléphone et l'ordinateur, via le dossier caché de Zenith sur ton Drive (sans serveur ni compte)
- **PWA** — installable, 100% offline grâce au Service Worker
- **App Android** — via Capacitor : agenda du téléphone, partage vers Zenith, raccourcis, import Google Tasks (ce que tu dictes à Gemini). Voir [ANDROID.md](ANDROID.md)

## ⚡ Saisie rapide

| Écrire | Compris comme |
|--------|---------------|
| `aujourd'hui`, `demain`, `après-demain`, `ce soir` (19 h), `ce matin` (9 h) | date (et heure) |
| `lundi`, `samedi prochain`, `dans 3 jours`, `dans 2 semaines`, `le 12`, `12/01`, `3 mars` | date (toujours la prochaine) |
| `9h`, `9h30`, `14:00`, `à 18h`, `midi` | heure (sans date : aujourd'hui) |
| `!haute` `!h` `!!!` · `!moyenne` `!!` · `!basse` `!` | priorité |
| `#santé` | catégorie si elle existe, sinon tag |
| `tous les jours`, `en semaine`, `tous les mardis`, `toutes les semaines`, `tous les mois` | répétition |
| `urgent`, `asap`, `important`, `pas urgent`, `pas important` | case de la matrice d'Eisenhower (les mots restent dans le titre) |

Avec une **clé Groq** (Paramètres › IA Groq), le texte est d'abord analysé par l'IA, ce qui comprend aussi les phrases libres ;
l'analyse locale ci-dessus reste le repli (pas de clé, hors ligne, erreur ou plus de 5 s).

Le même texte partagé vers l'app Android (menu Partager ou sélection « Ajouter à Zenith ») est compris de la même façon.

## 🚀 Déploiement

### Prérequis
- Compte [GitHub](https://github.com)
- Compte [Netlify](https://netlify.com)

### 1 — GitHub

```bash
git init
git add .
git commit -m "feat: Zenith v3 initial deploy"
git branch -M main
git remote add origin https://github.com/TON_USERNAME/zenith.git
git push -u origin main
```

### 2 — Netlify (depuis l'interface)

1. [app.netlify.com](https://app.netlify.com) → **Add new site** → **Import an existing project**
2. Connecte ton compte GitHub
3. Sélectionne le repo `zenith`
4. **Build settings** : tout laisser vide (site statique)
5. **Deploy site** → ✅

### 3 — Google Drive Sync (optionnel)

1. Va sur [console.cloud.google.com](https://console.cloud.google.com)
2. Crée un projet → **APIs & Services** → **Enable APIs** → cherche **Google Drive API** → Activer
3. **Credentials** → **Create Credentials** → **OAuth 2.0 Client ID**
4. Type : **Web application**
5. **Authorized JavaScript origins** :
   ```
   https://ton-app.netlify.app
   https://ton-domaine.fr   ← si domaine perso
   ```
6. Copie le **Client ID** → dans l'app : Paramètres → Sync Cloud → Coller

### 4 — Google Agenda (optionnel)

1. Dans le même projet Google Cloud, **Enable APIs** → cherche **Google Calendar API** → Activer
2. Dans l'écran de consentement OAuth, ajoute le scope `https://www.googleapis.com/auth/calendar.events`
3. Dans l'app : onglet **Agenda** → **Google Agenda** (le Client ID est celui de la sync Drive)
4. Pour envoyer une tâche : ouvre-la, donne-lui une échéance et coche **Ajouter à Google Agenda**

Le jeton Google dure environ 1 h : passé ce délai, le bouton devient **Reconnecter Google**.

## 🔖 Versions

La version courante est dans `package.json` (affichée aussi dans Paramètres). L'historique est dans [CHANGELOG.md](CHANGELOG.md).

1. Pendant le travail, note chaque changement sous `## [Non publié]` dans le CHANGELOG
2. Pour publier : `npm run version -- 3.2.0` (met à jour `package.json` et date la section du CHANGELOG ; l'app lit
   la version au build)
3. Merge sur `main` : la CI crée le tag `v3.2.0` et la release GitHub

`npm run check` lance TypeScript (`tsc`), ESLint, vérifie la version et qu'aucun CDN n'est utilisé (lancé aussi par la CI sur chaque PR).

## 🧑‍💻 Développement

- `npm install`, puis `npm run dev` : serveur Vite avec rechargement instantané (sans service worker)
- `npm run build` : assemble l'app dans `dist/` (servi par Netlify et embarqué dans l'APK)
- `npm run preview` : build puis service de `dist/` sur http://localhost:4173 avec la CSP de production
- `npm run lint`, `npm run typecheck` : ESLint et TypeScript séparément

## 🧪 Tests

- `npm test` : tests unitaires (Vitest) du cœur sans interface `src/core.ts` : dates, récurrence, matrice, normalisation,
  fusion pour la synchro, validation d'import, Markdown sûr.
- `npm run test:e2e` : parcours dans un vrai navigateur (Playwright) : démarrage, création, suppression, annulation,
  migration de la base, aperçu Markdown piégé, démarrage hors ligne. Le build (`dist/`) est servi par
  `scripts/serve.mjs` avec la même CSP que Netlify.
  En local, une seule fois : `npx playwright install chromium`.

## 🔒 Sécurité et données

- **CSP** (`netlify.toml`) : scripts servis uniquement par l'app, plus la connexion Google. Aucun `onclick` en ligne :
  les boutons générés portent `data-act="…"`, traité par un seul écouteur (`ACTIONS` dans `src/app.js`).
  Pour ajouter un service externe : le déclarer dans la CSP et dans `scripts/check-offline.mjs`.
- **Notes** : l'aperçu Markdown passe par DOMPurify (`safeMarkdown` dans `src/core.ts`).
- **Synchro à venir** : chaque tâche, note et session porte `updatedAt` (horodatage ISO) et `deletedAt` (suppression
  logique, effacée pour de bon après 30 jours). La base IndexedDB évolue par migrations numérotées (`DB_MIGRATIONS`).

## 📦 Bibliothèques (sans CDN)

Les bibliothèques, polices et icônes sont installées par npm (versions figées dans `package.json`) et assemblées
par Vite : rien n'est chargé depuis un CDN, donc la PWA et l'APK démarrent hors ligne.

- Mettre à jour une lib : `npm install -D --save-exact <lib>@<version>`, puis `npm test` et `npm run test:e2e`
- Le service worker (Workbox, `src/sw.js`) précache automatiquement tout ce que le build produit ; quand une nouvelle
  version est en ligne, l'app affiche « Nouvelle version disponible » avec un bouton **Recharger**
- Chart.js n'est chargé qu'à la première ouverture des statistiques
- La CI refuse une PR si une URL de CDN réapparaît dans `src/` ou `index.html`

## 🔊 Banque de sons

Tous les sons passent par `src/sounds.js` (`SoundBank`) : catalogue des ambiances, alarmes et sons d'interface,
un seul AudioContext, volumes, fichier audio local et annonces vocales. Pour ajouter un son, on ajoute une entrée
dans `AMBIENCES`, `ALARMS` ou `UI_SOUNDS` : les boutons et la liste des alarmes se mettent à jour seuls.

Les ambiances sont de vrais enregistrements CC0 dans `public/sounds/ambiences/` (crédits et méthode
dans `public/sounds/ambiences/CREDITS.md`). Ils sont embarqués dans l'APK et mis en cache par le service worker à la première
écoute sur la PWA ; la synthèse Web Audio ne sert qu'en secours.

## 🛠 Stack technique

| Couche | Techno |
|--------|--------|
| Build | Vite, modules ES, TypeScript (cœur), ESLint |
| UI | Vanilla JS, CSS custom (Material You inspired) |
| Données | IndexedDB via `idb@8` |
| Recherche | Fuse.js |
| Dates | Day.js (fr) |
| Animations | Anime.js, canvas-confetti |
| Graphiques | Chart.js 4 |
| Markdown | Marked.js + DOMPurify |
| Drag & Drop | SortableJS |
| Audio | Web Audio API natif, banque de sons `sounds.js` |
| Polices / icônes | Syne, DM Sans (Fontsource), Phosphor Icons — installées par npm |
| PWA | Service worker Workbox (vite-plugin-pwa), Web App Manifest |

## 📁 Structure

```
zenith/
├── index.html          ← Structure de l'app (charge src/main.js)
├── src/
│   ├── main.js         ← Point d'entrée : styles, polices, icônes, puis l'app
│   ├── setup.js        ← Branchements avant l'app (Markdown, accès pour les tests)
│   ├── app.js          ← Logique de l'app (interface, données, Google, Android)
│   ├── core.ts         ← Cœur sans interface en TypeScript (dates, données, saisie rapide…), testé
│   ├── types.ts        ← Types Task, Note, Session, Settings
│   ├── sounds.js       ← Banque de sons (ambiances, alarmes, sons d'interface, voix)
│   ├── sw.js           ← Service worker Workbox
│   ├── platform/       ← Version, plugins Android, enregistrement du service worker
│   ├── ui/             ← Messages (toast)
│   └── styles/         ← style.css
├── public/             ← Copié tel quel : icônes, manifest.json, sounds/
├── scripts/            ← version, serveur local, vérifications
├── tests/              ← Vitest (core) et Playwright (tests/e2e)
├── android/            ← Projet Capacitor (APK)
└── vite.config.mjs, tsconfig.json, eslint.config.mjs, netlify.toml…
```

## 📝 Licence

MIT — libre d'utilisation, modification et distribution.
