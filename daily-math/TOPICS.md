# Gérer les devoirs avec les JSON

Dans `src/data/` :
- `theory/` : uniquement les pages de cours (`type: "explanation"`).
- `exercice_new/` : uniquement les exercices de la semaine. Le cours correspondant est ajouté automatiquement avant les exercices.
- `exercice_old/` : uniquement les anciens exercices, regroupés par topic.
- `legacy/` : anciens devoirs complets et liens historiques, à conserver sans modification. Ils ne sont pas affichés sur l'accueil.

Chaque fichier conserve le format `{ "quizzes": [...] }`. Chaque quiz contient `id`, `topic`, `title`, `date`, `questions`. Chaque question contient également `topic`, qui détermine son classement (le topic du quiz sert de secours). Le nom du fichier est libre. Les topics actuels sont `aires`, `pythagore`, `arrondis`, `reduire`, `developper`, `egalites`, `equations`, `calcul-litteral`, `fractions`, `puissances`.

Chaque semaine : déplacer les fichiers de `exercice_new` vers `exercice_old` (renommer le fichier si un nom existe déjà), puis ajouter les nouveaux fichiers dans `exercice_new`. Les anciens fichiers restent intacts. Ajouter un cours dans `theory` uniquement si nécessaire. Les questions d'un même topic doivent avoir des identifiants distincts, y compris entre fichiers d'archives. Pour les nouveaux devoirs, choisir un id de quiz différent du topic et une date ISO propre à la semaine : le lien de suivi sera alors `topic-date`. Les devoirs actuels conservent leurs identifiants historiques `aires` et `pythagore`.

Après modification, reconstruire et redéployer le site (`npm run build`) : Vite intègre les JSON lors de la compilation. Le serveur lit les mêmes fichiers avec le même module de classement.
