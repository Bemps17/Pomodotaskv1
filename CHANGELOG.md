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

## [4.8.0] - 2026-12-22

### Ajouté
- Agenda : un événement qui a sa propre couleur dans Google Agenda la garde dans Zenith (web et Android). Les autres restent bleus.

## [4.7.0] - 2026-12-17

### Ajouté
- Agenda : **numéros de semaine** (norme ISO, lundi en premier) en pastille colorée : colonne « Sem. » à gauche de la vue Mois, et à côté de la période en vues Semaine et Jour (`isoWeek` dans le cœur).

### Modifié
- Agenda : la période (« 14 – 20 décembre 2026 ») a sa propre ligne sous les flèches et n'est plus jamais tronquée ; mois écrit en entier.
- Vue Mois sur très petit écran (moins de 320 px) : la grille garde des cases lisibles et défile horizontalement au lieu de couper les numéros.

## [4.6.1] - 2026-12-17

### Corrigé
- Accueil : la date tient toujours sur **une seule ligne** (taille réduite si besoin, puis forme abrégée « Mer. 30 sept. » sur les petits écrans).
- Réglages : les boutons Sauvegarder / Exporter / Importer sont **empilés**, pleine largeur et plus hauts ; le texte ne sort plus des boutons.
- Assistant (sans IA) : « et puis des pommes » donne « Pommes », « c'est urgent / important » sort du titre et met la priorité haute,
  plus de « avant » orphelin après une date (« payer la facture avant vendredi »).

### Tests
- Dictées réalistes de l'assistant (ménage, courses, dates, priorité, question puis réponse) ; vrai appel Groq facultatif avec `GROQ_API_KEY`.
- e2e : date et boutons des sauvegardes à 280 et 360 px, thèmes clair et sombre.

## [4.6.0] - 2026-12-17

### Modifié
- **Assistant IA plus fiable** : le texte passe d'abord par un nettoyage local (« euh », « du coup », mots répétés)
  et un calendrier calculé sur l'appareil (demain, samedi, lundi prochain = dates exactes), puis par le modèle
  **GPT-OSS 120B** (raisonnement moyen) avec 7 exemples concrets : ménage + sous-tâches, liste de courses,
  deux tâches sans rapport, rendez-vous sans date, tâche récurrente, demande trop vague.
- **De vraies questions** : jusqu'à 3, avec des réponses en un geste (« Aujourd'hui », « Demain », « Pas de date »…).
- **Le texte d'abord** : la dictée (bouton Dicter) arrive dans le champ pour relecture, plus d'envoi automatique.
  Le micro du clavier Google reste la voie conseillée.
- Paramètres › IA Groq : 120B conseillé par défaut, 20B en option « plus rapide ».

### Ajouté
- **« Ce que l'IA a compris »** : volet repliable qui montre le texte réellement envoyé, le modèle, la durée et la
  réponse brute de l'IA.

## [4.5.0] - 2026-12-17

### Ajouté
- **Assistant derrière le bouton +** : écris ou dicte librement (« bon, faut que je fasse le ménage : aspirateur,
  lave-vaisselle », « je vais te dicter ma liste de courses… »). Avec la clé Groq, l'IA en fait une tâche principale
  avec ses sous-tâches (ou plusieurs tâches si les sujets n'ont rien à voir), trouve date, heure, priorité et case
  de la matrice d'Eisenhower, et pose jusqu'à 2 questions de précision si besoin (« Pour quel jour ? »).
  Aperçu modifiable avant de créer : titre, date, heure, priorité, sous-tâches à ajouter ou retirer, tâche à retirer.
  « Annuler » retire toutes les tâches créées d'un coup. « Formulaire complet » reste accessible.
- **Bouton Dicter** : avec la clé Groq, l'enregistrement est transcrit par Whisper (très bon en français), sur le web
  comme dans l'app Android (autorisation micro demandée au premier appui). Sans clé : reconnaissance vocale du
  navigateur quand elle existe. Le micro du clavier Google marche toujours.
- Sans clé ou hors ligne : découpage local « Titre : élément, élément et élément » ou une liste à la ligne.

### Modifié
- Le bouton + des onglets Aujourd'hui, Tâches et Agenda ouvre l'assistant (le + des Notes ne change pas).
- Permissions-Policy : micro autorisé pour l'app elle-même. Android : permissions RECORD_AUDIO et MODIFY_AUDIO_SETTINGS.

## [4.4.1] - 2026-12-17

### Corrigé
- **Doublon d'accès aux réglages** : « Réglages » retiré de la feuille « Plus » ; ils s'ouvrent par l'engrenage de l'en-tête.

## [4.4.0] - 2026-12-17

### Corrigé
- **Texte lisible sur la couleur d'accent** : blanc ou encre sombre choisi automatiquement selon le meilleur
  contraste (le blanc sur l'orange ne faisait que ~2,8:1), y compris avec Material You.
- Les listes défilent assez loin pour que le bouton + ne cache plus le dernier élément.

### Ajouté — UX mobile
- **Gestes sur les cartes** (Tâches et Aujourd'hui) : glisser à droite = terminer, à gauche = reporter à demain
  (seuil ≈ 35 % de la largeur, fond coloré + icône, « Annuler » dans le toast). Le défilement vertical, l'appui long
  et le glisser-déposer (poignée) restent inchangés ; le menu d'appui long reste l'alternative.
- **Complétion animée** : la case se coche, le titre se barre, puis la ligne se replie (≤ 400 ms, aucune animation
  avec « réduire les animations »).
- **Carte « Maintenant »** en tête d'Aujourd'hui : prochain rendez-vous, tâche la plus importante (priorité, puis
  matrice d'Eisenhower, puis échéance) et bouton « Lancer un Focus ». Absente s'il n'y a rien à montrer.
- **Retours haptiques** (`@capacitor/haptics`, repli `navigator.vibrate` sur le web) : tâche terminée, fin de Pomodoro,
  appui long, début de glisser-déposer, annulation. Réglage « Vibrations » dans les Réglages (activé par défaut).
- **Clavier mobile** : `interactive-widget=resizes-content` + variable `--kb-h` (visualViewport) ; le bouton +, les toasts
  et les feuilles remontent au-dessus du clavier, le bouton + se cache quand un champ a le focus.
- **Focus immersif** : anneau de progression autour du minuteur, tâche en cours (2 lignes max) et ambiance affichées ;
  transition vers Focus par View Transitions quand le navigateur la gère.

### Changé
- La carte « Ensuite » d'Aujourd'hui est fondue dans « Maintenant » ; le bouton « Focus sur la 1re » (doublon) disparaît.

### Corrigé
- Débordements à 280 px (logo de l'en-tête, recherche, barre d'outils de l'agenda, lieu des événements, dates des notes,
  boutons des titres de section) et zones tactiles < 44 px (cases et boutons de l'agenda), trouvés par le nouveau test
  `tests/e2e/gabarit.spec.mjs` (280/360 px, clair/sombre : débordement, cibles ≥ 44 px, contraste ≥ 4,5:1).

## [4.3.0] - 2026-12-17

### Changé — Design : lisibilité et aération
- **Plus d'air sur mobile** : cartes de tâches, d'événements et de notes plus hautes (marges intérieures ≥ 16 px),
  16 px minimum entre les cartes, 24 px entre les sections, marges de page de 16 px. On scrolle un peu plus, c'est voulu.
- **Texte lisible** : échelle typographique à 6 paliers (12 / 14 / 16 / 20 / 28 / 48 px). Plus aucun texte sous 12 px
  (barre du bas, titres de section, pastilles, calendrier…). Letter-spacing simplifié.
- **Contrastes** : textes secondaires relevés (≥ 4,5:1 sur le fond et les cartes, calcul fait pour le thème sombre et le clair).
- **Minuteur** : chiffres de largeur fixe (`tabular-nums`) pour qu'il ne « saute » plus ; letter-spacing trop serré supprimé.
- **Polices** : Syne réservée au logo, aux grands titres et au minuteur ; DM Sans partout ailleurs.
- **Cibles tactiles ≥ 44 px** : boutons d'action des tâches, fermeture des feuilles, icônes de l'en-tête, pastilles de filtre,
  cases à cocher, sélecteurs de couleur, boutons +/− des durées, curseurs… (zone élargie sans changer le dessin quand c'est possible).
  Les durées Pomodoro des réglages passent sur une ligne chacune ; les actions d'une tâche passent sous son titre.
- **Barre du bas à 5 entrées** : Aujourd'hui, Agenda, Tâches, Focus et **Plus** (feuille avec Notes, Stats et Réglages).
  « Plus » est actif quand on est sur Notes ou Stats. Sur ordinateur (≥ 1024 px), toutes les entrées restent dans la barre latérale.
- **États vides** : un seul composant (icône, une phrase, un bouton d'action) pour Aujourd'hui, Tâches, Agenda et Notes.
- **Jetons de design** : espacements (grille de 4 px), rayons, 3 ombres, couleurs sémantiques (succès, alerte, danger, info),
  couleurs des quadrants d'Eisenhower et des notes pour les thèmes sombre et clair ; `--on-accent` pour le texte sur l'accent.
  Les couleurs en dur sont remplacées (graphiques compris).
- `transition: all` remplacé par des propriétés explicites ; `text-wrap: balance` sur les titres, `pretty` sur les paragraphes.
- La couleur de la barre système (`theme-color`) est lue depuis le fond réel de l'app, thème et noir pur compris.
- **Taille du texte** : le réglage suit désormais la taille de texte du système (100 % = 16 px) et va de 100 % à 138 % ;
  il ne descend plus sous 100 % pour que le plus petit texte reste à 12 px. L'ancien réglage « 15 px » devient 100 %.

## [4.2.0] - 2026-12-17

### Ajouté
- **Synchro entre appareils par Google Drive** : connecte le même compte Google sur le téléphone et l'ordinateur,
  et tâches, notes, sessions et jours réussis se retrouvent partout. Un fichier caché de Zenith (dossier « appData »
  de ton Drive) sert de relais : pas de serveur, pas de compte en plus. Synchro à l'ouverture, au retour sur l'app,
  au retour du réseau et 5 s après chaque modification ; bouton « Synchroniser maintenant ».
- Fusion élément par élément : la version la plus récente gagne, une suppression se propage (elle ne fait plus
  réapparaître la tâche), une modification faite pendant la synchro n'est jamais écrasée.

### Modifié
- La section « Sync cloud » devient **Synchro Google Drive**. L'ancienne sauvegarde complète sur Drive reste disponible
  (« Envoyer / Restaurer la copie de sauvegarde »), dans un fichier séparé.
- Une session Google expirée (environ 1 h sur le web) ne déconnecte plus Drive : un appui sur « Synchroniser maintenant »
  suffit. Sur Android, le jeton se renouvelle tout seul.

## [4.1.0] - 2026-12-17

### Ajouté
- **IA Groq pour la saisie rapide** (facultatif) : colle ta clé Groq dans Paramètres › IA Groq et chaque ajout rapide
  est analysé par l'IA (date, heure, #catégorie, priorité, répétition), même écrit en phrase libre
  (« faut que je prépare la réunion client vendredi vers 14h, c'est urgent »). Modèle par défaut : GPT-OSS 20B, rapide et peu cher.
  La clé reste sur l'appareil (jamais dans les sauvegardes). Sans clé, hors ligne, en erreur ou au-delà de 5 s : analyse locale.
- **Matrice d'Eisenhower depuis le texte** : « urgent », « important », « pas urgent », « pas important », « asap »…
  classent la tâche dans la bonne case, avec ou sans IA. L'aperçu de la saisie rapide affiche la case choisie.

### Corrigé
- **Toast « Ajoutée » avec Annuler** : ce n'est plus une bulle ronde dont le texte sort. Rectangle arrondi sur toute la largeur,
  titre sur 2 lignes max (coupé par « … »), date et case de la matrice en dessous, bouton Annuler toujours dans le cadre,
  placé au-dessus du bouton +.
- **Aucun texte ne déborde** : chips, tags, notes, sous-tâches, écran Aujourd'hui, réglages et grilles coupent ou
  passent à la ligne les textes longs (même un mot sans espace) au lieu de sortir de leur cadre.

## [4.0.0] - 2026-12-16

Version « Fondations » : rien de neuf à l'écran, l'app se comporte comme la v3.7, mais elle est maintenant
assemblée par Vite, son cœur est en TypeScript et son service worker est géré par Workbox. Les versions suivantes
coûteront moins cher à écrire et à vérifier.

### Ajouté
- **« Nouvelle version disponible »** sur la PWA : quand une mise à jour est en ligne, un message propose
  **Recharger** au lieu de changer l'app en pleine utilisation.

### Modifié
- **Build Vite** : l'app est écrite en modules ES (`src/`) et assemblée dans `dist/`, utilisé par Netlify et par l'APK.
  `npm run dev` recharge l'app instantanément pendant le développement.
- **Bibliothèques, polices et icônes installées par npm** et intégrées au build : le dossier `vendor/` et son script
  disparaissent. Toujours aucun CDN.
- **Service worker Workbox** : la liste des fichiers à garder hors ligne est générée au build (plus de liste à la
  main). Les ambiances restent dans leur propre cache. Le passage depuis la v3 se fait tout seul.
- Les graphiques (Chart.js) ne se chargent qu'à la première ouverture des statistiques : démarrage plus léger.
- La version n'est plus écrite que dans `package.json` (lue au build).

### Corrigé
- La synthèse de secours des ambiances plantait (une fonction de conversion de volume manquait depuis le retrait de
  Tone.js).

### Technique
- Cœur sans interface en **TypeScript** (`src/core.ts`), avec les types `Task`, `Note`, `Session` et `Settings`
  (`src/types.ts`), vérifié par `tsc` en CI.
- **ESLint** en CI. Premiers modules sortis d'`app.js` : `platform/native.js`, `platform/pwa.js`, `ui/toast.js`.
- 3 nouveaux parcours de bout en bout : polices et icônes chargées, graphiques à la demande, synthèse de secours,
  démarrage hors ligne avec le service worker.

## [3.7.0] - 2026-12-16

Version « Aujourd'hui et Material You » : l'app s'ouvre sur ta journée et prend les couleurs de ton téléphone.

### Ajouté
- **Écran Aujourd'hui**, ouvert au lancement : les 3 priorités du jour (classées par la matrice, la priorité et
  l'heure), la prochaine tâche ou le prochain événement, les tâches en retard avec **Tout pour aujourd'hui**
  (annulable), le programme horaire et les sessions de focus. Un anneau montre les tâches faites sur celles du jour.
- **Couleurs du téléphone** (Android 12 et plus) : une pastille « Système » dans Paramètres › Apparence reprend la
  couleur d'accent de ton fond d'écran.
- **Thème auto** qui suit le thème clair/sombre du téléphone (nouveau réglage par défaut), et option **noir pur**
  pour les écrans AMOLED. Le bouton de thème passe par Auto → Sombre → Clair.
- **Glisser-déposer dans l'agenda (semaine)** : une tâche déposée sur un autre jour prend cette date, et une tâche
  de « À planifier » peut être glissée sur un jour. Sur mobile, appui long pour saisir la tâche.

### Corrigé
- **Ambiances sonores du focus** : on n'entendait que la synthèse, car les adresses des enregistrements Freesound
  étaient fausses (introuvables). Les 7 ambiances (pluie, orage, forêt, feu, café, vagues, espace) sont maintenant
  de vrais enregistrements libres de droits (CC0) **intégrés à l'app**, en boucle sans couture et au même volume.
  Ils marchent sans réseau : dans l'APK directement, et sur la PWA après la première écoute. La synthèse ne sert
  plus qu'en secours. Crédits dans `sounds/ambiences/CREDITS.md`.

### Accessibilité
- Les fenêtres (tâche, note…) gardent le focus clavier, se ferment avec Échap et rendent le focus au bouton d'origine.
- Cases à cocher annoncées aux lecteurs d'écran et utilisables au clavier (Espace/Entrée), boutons-icônes nommés.
- Contour de focus visible, textes secondaires plus contrastés en thème clair, pastilles de couleur de 40 px.
- « Réduire les animations » du système respecté (pas d'animations ni de confettis).

### Technique
- Jetons de design Material 3 (`--md-sys-*`) dans `style.css`. Plugin natif `ZenithTheme` pour lire les couleurs
  dynamiques d'Android. Plan du jour, thème et couleurs dans `core.js` (7 nouveaux tests unitaires) ; 4 nouveaux
  parcours de bout en bout (Aujourd'hui, thème, fenêtres, glisser-déposer).

## [3.6.0] - 2026-12-16

Version « Zenith vient à toi » : l'app te prévient au bon moment et une tâche s'ajoute en une phrase.

### Ajouté
- **Rappels Android** : une notification à l'heure d'une tâche (ou 5 min à 1 h avant, au choix), même app fermée et
  sans réseau, avec les boutons **Fait** et **Reporter 1 h**. Les rappels suivent les modifications des tâches.
  Réglages dans Paramètres › Rappels ; Android demande l'autorisation des notifications au premier rappel.
  Pour qu'ils tombent à la minute près, autoriser « Alarmes et rappels » (bouton dans les réglages).
- **Résumé du matin** (Android) : à l'heure choisie (8 h par défaut), le nombre de tâches du jour, celles en retard
  et la première tâche avec une heure. Rien n'est envoyé un jour sans tâche.
- **Saisie rapide** en haut de l'onglet Tâches : « Dentiste demain 9h30 #santé !haute tous les mois » remplit la date,
  l'heure, la catégorie, la priorité et la répétition, avec un aperçu pendant la frappe. Le texte partagé vers
  l'app Android est compris de la même façon.
- **Boîte « À planifier »** en haut de l'agenda : les tâches sans date (dont celles reçues par partage), à placer
  aujourd'hui ou demain en un appui.
- **Focus depuis une tâche** : bouton minuteur sur la carte, qui ouvre le Pomodoro lié à la tâche et le lance.
  Le temps de focus passé sur une tâche s'affiche sur sa carte.

### Technique
- Plugin `@capacitor/local-notifications`. Analyse de la saisie rapide, plan des rappels et résumé du matin dans
  `core.js`, couverts par 18 nouveaux tests unitaires ; 7 nouveaux parcours de bout en bout, dont les rappels avec un
  faux plugin natif.

## [3.5.0] - 2026-12-16

Version « sûr et fiable » : rien de neuf à l'écran, mais des notes sans risque, une politique de sécurité stricte,
des données prêtes pour la synchro entre appareils et des tests automatiques sur chaque PR.

### Sécurité
- **Notes** : l'aperçu Markdown est nettoyé par DOMPurify. Une note importée ou restaurée depuis Drive ne peut plus
  exécuter de script.
- **Politique de sécurité du contenu (CSP)** sur la PWA : seuls les scripts de l'app et la connexion Google peuvent
  s'exécuter, plus aucun script en ligne. En-tête `Permissions-Policy` ajouté (caméra, micro, position refusés).

### Modifié
- Chaque tâche, note et session garde l'heure exacte de sa dernière modification (`updatedAt`), et non plus le seul
  jour. C'est ce qui dira quelle version garder quand le téléphone et l'ordinateur seront synchronisés.
- Suppression logique : une tâche ou une note supprimée reste marquée comme telle pendant 30 jours (invisible
  partout), puis est effacée pour de bon. « Annuler » fonctionne comme avant.
- Base locale en version 3, avec des migrations numérotées : les données existantes sont reprises et horodatées
  automatiquement à la première ouverture.
- Le cœur sans interface (dates, récurrence, matrice, import) est sorti dans `core.js`.

### Technique
- Tests unitaires (Vitest, 25 tests) et tests de bout en bout dans un navigateur (Playwright, 7 parcours) lancés par la
  CI sur chaque PR. `npm start` sert l'app en local avec la même CSP que Netlify.

## [3.4.0] - 2026-12-16

### Modifié
- **Banque de sons unique** (`sounds.js`) : ambiances, alarmes de fin de session, sons de tâche cochée et annonces
  vocales passent par un seul module, un seul contexte audio et un seul catalogue. Les boutons d'ambiance et la liste
  des alarmes sont générés depuis ce catalogue.
- Les ambiances essaient d'abord les enregistrements réels (réseau ou cache), sinon la synthèse hors ligne. Un
  enregistrement déjà chargé continue de jouer si la connexion tombe. Le badge indique RÉEL, SYNTHÈSE ou LOCAL.
- **Plus aucun CDN** : idb, SortableJS, Marked, Chart.js, Day.js, Fuse.js, Anime.js, canvas-confetti, les icônes
  Phosphor et les polices Syne et DM Sans sont servis par l'app (`vendor/`, versions figées dans `package.json`)
  et précachés par le service worker. La PWA démarre hors ligne dès la première visite, et l'APK n'a plus besoin
  du réseau pour s'afficher correctement.

### Supprimé
- Tone.js (remplacé par le Web Audio natif) et Tailwind CDN (aucune classe Tailwind n'était utilisée).

### Technique
- `npm run vendor` régénère `vendor/` et la liste de précache ; `npm run check` refuse toute URL de CDN ;
  la CI vérifie que `vendor/` est à jour.

## [3.3.0] - 2026-12-16

### Ajouté
- **Matrice d'Eisenhower** : bouton grille dans l'onglet Tâches. Les tâches sont rangées en 4 cases
  (Faire maintenant, Planifier, Déléguer, Plus tard) ; on les glisse d'une case à l'autre.
  Sans choix manuel, le classement est automatique (priorité haute = important, échéance d'ici demain = urgent).
  Le choix se fait aussi dans la fiche de la tâche.
- **Notes ⇄ tâches** : une note devient une tâche en un appui (bouton sur la carte ou dans la fiche), et une tâche
  redevient une note (« Transformer en note »). Le texte, la checklist et les tags suivent ; échéance, priorité,
  couleur et épingle sont gardées pour un retour en arrière. Annulable depuis le message qui s'affiche.
- **Checklist visible sur les cartes**, façon Trello : les sous-tâches s'affichent directement sur la carte de la
  tâche et de la note, et se cochent sans ouvrir la fiche. Les notes ont maintenant leur propre checklist.
- **Modifier une sous-tâche** : appui long sur son texte (sur la carte ou dans la fiche), double-clic ou clic droit
  sur ordinateur. Champ vide = sous-tâche supprimée. Un appui sur le titre d'une tâche ouvre sa fiche.
- **Sons** (Paramètres) : interrupteur général, alarme de fin de session Pomodoro au choix (cloche, carillon, bips,
  gong, douce, oiseaux, aucun) avec volume et écoute, petit son quand on coche une tâche, volume des annonces
  vocales. Le volume de l'ambiance est mémorisé.
- **Sauvegardes** (Paramètres) : sauvegarde automatique quotidienne sur l'appareil (5 à 30 conservées), sauvegarde
  manuelle, restauration en deux appuis, téléchargement d'une sauvegarde, envoi automatique sur Google Drive après
  les modifications (option). Une sauvegarde est faite avant chaque import ou restauration.
- Import d'un fichier : choix entre **fusionner** (ajoute ce qui manque) et **remplacer**, avec restauration
  optionnelle des réglages. L'export inclut maintenant les réglages et la série.

### Modifié
- **Nouveau logo** : Z doré avec sablier, stylo plume et cadran, sur fond bleu nuit. Utilisé pour l'icône de l'app
  Android (icône adaptative et ronde), l'écran de démarrage, les icônes PWA, le favicon, l'en-tête et les Paramètres.
- Glisser une tâche dans « Faire maintenant » ou « Planifier » la passe en priorité haute (et l'inverse).
- Base de données locale en version 2 (ajout des sauvegardes) : les données existantes sont reprises telles quelles.

### Corrigé
- Import « remplacer » et restauration Drive : les anciennes tâches absentes du fichier réapparaissaient au
  rechargement.
- Export depuis l'app Android : le fichier passe par le menu de partage (le téléchargement ne faisait rien).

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

[Non publié]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.8.0...HEAD
[4.8.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.7.0...v4.8.0
[4.7.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.6.1...v4.7.0
[4.6.1]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.6.0...v4.6.1
[4.6.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.5.0...v4.6.0
[4.5.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.4.1...v4.5.0
[4.4.1]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.4.0...v4.4.1
[4.4.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.3.0...v4.4.0
[4.3.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.2.0...v4.3.0
[4.2.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.1.0...v4.2.0
[4.1.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v4.0.0...v4.1.0
[4.0.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.7.0...v4.0.0
[3.7.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.6.0...v3.7.0
[3.6.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.5.0...v3.6.0
[3.5.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.4.0...v3.5.0
[3.4.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.3.0...v3.4.0
[3.3.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.2.0...v3.3.0
[3.2.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.1.0...v3.2.0
[3.1.0]: https://github.com/Bemps17/Pomodotaskv1/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/Bemps17/Pomodotaskv1/releases/tag/v3.0.0
