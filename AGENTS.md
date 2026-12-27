# NEXORA (`nebula`) Team Agent Rules

1. Always work strictly on the `dev` branch. Do not create new local branches unless explicitly asked.
2. Before editing any files, always run `git pull origin dev` to get the latest changes from the team.
3. Never modify, stage, or commit `data/processed/`, `node_modules/`, or any `.env.local` files.
4. After making code changes, run `npm --prefix frontend run lint` and `npm --prefix frontend run build` to verify zero errors.
5. Stage only the specific files you changed, commit with a clear message, and push to `origin dev` (and `myfork dev` if a `myfork` remote is configured).
