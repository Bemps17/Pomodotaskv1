# ⚡ Zenith — Application de productivité PWA

Application de productivité offline-first : gestion de tâches, timer Pomodoro, notes Markdown, statistiques.

## ✨ Fonctionnalités

- **Agenda** — vues Jour / Semaine / Mois, tâches en retard avec report en un clic
- **Tâches** — échéance (date, heure, durée), répétition (quotidienne, lun → ven, hebdo, mensuelle), priorités, catégories, tags, sous-tâches visibles sur la carte (appui long pour modifier), drag & drop manuel
- **Matrice d'Eisenhower** — urgent × important, classement automatique ou par glisser-déposer
- **Notes ⇄ tâches** — une note devient une tâche en un appui, et inversement
- **Google Agenda** — affichage des événements de l'agenda principal, envoi des tâches datées comme événements
- **Pomodoro** — durées configurables, historique de sessions, ambiances sonores
- **Notes** — éditeur Markdown avec prévisualisation, checklist visible sur la carte, couleurs, épingle
- **Stats** — graphiques de productivité, streak, répartition par catégorie
- **Sons** — alarme de fin de session au choix, son de tâche cochée, volumes ; annonces vocales personnalisables
- **Sauvegardes** — automatiques sur l'appareil, export / import (fusionner ou remplacer), envoi auto sur Google Drive
- **Ambiance sonore** — 8 sons synthétisés (offline) + qualité HD via Freesound (online)
- **Cloud Sync** — sauvegarde JSON sur Google Drive (optionnel)
- **PWA** — installable, 100% offline grâce au Service Worker
- **App Android** — via Capacitor : agenda du téléphone, partage vers Zenith, raccourcis, import Google Tasks (ce que tu dictes à Gemini). Voir [ANDROID.md](ANDROID.md)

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
2. Pour publier : `npm run version -- 3.2.0` (met à jour `package.json`, `app.js`, `sw.js` et date la section du CHANGELOG)
3. Merge sur `main` : la CI crée le tag `v3.2.0` et la release GitHub

`npm run check` vérifie la syntaxe JS et que tous les fichiers annoncent la même version (lancé aussi par la CI sur chaque PR).

## 🛠 Stack technique

| Couche | Techno |
|--------|--------|
| UI | Vanilla JS, CSS custom (Material You inspired) |
| Données | IndexedDB via `idb@8` |
| Recherche | Fuse.js |
| Dates | Day.js (fr) |
| Animations | Anime.js, canvas-confetti |
| Graphiques | Chart.js 4 |
| Markdown | Marked.js |
| Drag & Drop | SortableJS |
| Audio | Web Audio API (offline) + Howler.js (online) |
| PWA | Service Worker, Web App Manifest |

## 📁 Structure

```
zenith/
├── index.html          ← App complète (single-file)
├── manifest.json       ← PWA manifest
├── sw.js               ← Service Worker
├── netlify.toml        ← Config Netlify
├── favicon.ico
└── icons/
    ├── icon.svg        ← Source vectorielle
    ├── icon-192x192.png
    ├── icon-512x512.png
    ├── apple-touch-icon.png
    └── ...
```

## 📝 Licence

MIT — libre d'utilisation, modification et distribution.
