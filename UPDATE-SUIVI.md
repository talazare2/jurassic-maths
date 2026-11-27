# Suivi du quiz

Le suivi est actif pendant les tentatives non terminées. Une notice informe les élèves. Aucun contenu des autres applications, historique de navigation ou presse-papiers n’est collecté. La copie des énoncés est bloquée dans l’interface, le collage dans la réponse reste autorisé.

L’onglet masqué (visibilitychange) et la perte de focus (blur lorsque visible) sont deux signaux qui peuvent se chevaucher ; ils ne prouvent pas l’utilisation de l’IA. Le temps hors quiz correspond aux périodes sans focus ou visibilité, sans double comptage dans un même onglet. Le temps actif par question est estimé jusqu’à la soumission, hors absence, correction et relecture. Des points de sauvegarde sont envoyés toutes les 30 secondes (question), 60 secondes (absence), à la sortie et au retour. Fermeture brutale, suspension du navigateur ou réseau indisponible peuvent faire perdre des mesures. Plusieurs onglets peuvent fausser les durées. Le suivi ne modifie pas le score.

Le dashboard /admin et le CSV incluent les statistiques. Les détails montrent les 200 derniers signaux par tentative. Les anciennes tentatives sans mesure affichent un tiret. La table homework_activity est créée au démarrage et les données sont supprimées avec les tentatives selon RETENTION_DAYS (90 jours par défaut, nettoyage à la consultation des résultats). Adapter cette durée et informer les élèves selon les règles de l’établissement. L’association aux sessions IP/navigateur existantes reste inchangée : une IP partagée peut mélanger les tentatives.

## Local
Conserver le fichier .env personnel (DATABASE_URL réel, ADMIN_PASSWORD de 12 caractères minimum, PORT=3001). Ne jamais le committer. Depuis daily-math : npm ci, puis npm run server dans un terminal et npm run dev dans un autre. Ouvrir http://localhost:5173. Le proxy Vite est inclus. Render conserve sa commande node server/index.mjs et ses variables existantes. Pour des essais sans toucher aux résultats réels, utiliser une base de test séparée.

## Essais manuels
Démarrer une nouvelle tentative sur une base de test ; changer d’onglet puis revenir, faire Alt+Tab puis revenir, essayer de copier l’énoncé et de coller dans la réponse, soumettre, puis vérifier /admin et le CSV. Le suivi est indicatif, sans sanction automatique.

Validation locale : compilation TypeScript/Vite, ESLint et syntaxe Node. Pas de test navigateur ni de connexion à Neon réel.
