# Changelog

Toutes les évolutions notables de Zenith sont listées ici.

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le projet respecte le
[versionnage sémantique](https://semver.org/lang/fr/) :

- **MAJEUR** (4.0.0) : changement qui casse les données ou les habitudes (format d'export, suppression d'une fonction).
- **MINEUR** (3.2.0) : nouvelle fonctionnalité.
- **CORRECTIF** (3.1.1) : correction de bug, sans nouveauté.

Pour publier une version : `npm run version -- X.Y.Z`, relire ce fichier, puis merger sur `main`.
Le tag `vX.Y.Z` et la release GitHub sont créés automatiquement.

## [Non publié]

## [3.2.0] - 2026-12-16

### Ajouté
- **App Android** (Capacitor) : APK construit par GitHub Actions et attaché à chaque release.
- Agenda du téléphone sur Android : lecture des événements (y compris ceux ajoutés par Gemini) et ajout des tâches datées.
- **Gemini & Google Tasks** : les tâches dictées à Gemini (rangées dans Google Tasks) sont importées automatiquement dans Zenith.
- Sur Android : partager un texte vers Zenith, menu « Ajouter à Zenith » sur une sélection, raccourcis de l'icône, liens `zenith://add`.
- Connexion Google native sur Android pour Drive, Agenda et Tasks.

### Corrigé
- Sur Android, la barre de navigation du système masquait la barre d'onglets.

## [3.1.0] - 2026-12-15

### Ajouté
- Onglet **Agenda** avec les vues Jour (en retard, journée, horaires), Semaine et Mois.
- Échéance des tâches : date, heure et durée, avec raccourcis (aujourd'hui, demain, semaine prochaine).
- Tâches récurrentes (tous les jours, lun → ven, hebdomadaire, mensuelle) : l'occurrence suivante est créée quand on coche la tâche.
- Report d'une tâche en retard à aujourd'hui en un clic.
- **Google Agenda** : affichage des événements de l'agenda principal et envoi des tâches datées comme événements.
- Annonces vocales à la fin des sessions Pomodoro (textes personnalisables), idée reprise de Chronorganizer.
- Tri des tâches par échéance et badge d'échéance (en rouge si en retard).
- Numéro de version affiché dans les Paramètres, avec un lien vers ce changelog, et message « mis à jour » après une nouvelle version.
- Versionnage : `package.json`, script `npm run version`, vérification en CI, tag et release GitHub automatiques.

### Corrigé
- Plantage au démarrage du graphique « Complétion 30 jours » (couleur invalide), qui interrompait l'initialisation de l'app.
- Sur ordinateur, les panneaux Stats et Focus restaient affichés sous les autres onglets.
- « Aujourd'hui » était calculé en UTC : la série et les statistiques se décalaient entre minuit et 1 h.
- Favicon introuvable (`favicon.webp` n'existait pas).

## [3.0.0] - 2026-03-11

Première version publiée de Zenith (reprise de Pomotaskv1, réorganisée en plusieurs fichiers).

### Ajouté
- Tâches : priorités, catégories, tags, sous-tâches, recherche floue, filtres, glisser-déposer.
- Pomodoro : durées réglables, historique, mode immersif, lien avec une tâche.
- Ambiances sonores synthétisées hors ligne, sons HD en ligne, lecture d'un fichier audio local.
- Notes en Markdown avec aperçu, couleurs et épingles.
- Statistiques : progression, série de jours actifs, graphiques.
- Import / export JSON avec validation, sauvegarde et restauration sur Google Drive.
- PWA installable et utilisable hors ligne (Service Worker).

[Non publié]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.2.0...HEAD
[3.2.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.1.0...v3.2.0
[3.1.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/Bemps17/Pomodotaskv1/releases/tag/v3.0.0
