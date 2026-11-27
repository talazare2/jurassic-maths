# Quiz navigation update

- Input receives focus automatically. Enter submits, then Enter activates the focused Next button when feedback is visible. The dinosaur animation is preserved.
- Previous and Resume buttons review saved answers without editing; server writes are ordered and immutable. Completed quizzes open at results, with review available.
- The server resumes the latest retained attempt for the current quiz, preferring the browser ID and falling back to IP. Shared IP addresses can therefore share an attempt. A database connection is required to load and save progress; a failed write can be retried.
- In /admin, use Pages d’explication, choose Avant/Après and a question, enter Markdown/LaTeX, then save. Pages are stored in Neon and count toward navigation but not scores. Existing attempts retain their page sequence; new attempts receive the latest pages. A completed attempt does not restart automatically. The existing retention period applies.
- Deployment: replace the changed files in your repository and deploy as usual. The server creates its new settings table automatically. Keep your existing Render environment variables (DATABASE_URL, ADMIN_PASSWORD, etc.). The ZIP deliberately excludes .env, .git, node_modules and generated dist. Run npm ci --include=dev and npm run build in daily-math if building locally.
- Verification: TypeScript/Vite production build, ESLint, and Node syntax check passed. Live Neon integration and browser interaction were not tested.
