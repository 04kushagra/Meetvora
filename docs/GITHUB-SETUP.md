# GitHub Setup Guide — Meetzy

This package is **documentation and SQL design only**. It is not a runnable web app yet.

## Upload the files

If you already have a GitHub repository, clone it first and copy the starter pack contents into its root. **Review/merge** `README.md`, `.gitignore`, or other files if they already exist; do not blindly overwrite code or documentation.

```bash
# In your own terminal; replace the example URL with your repository URL
# git clone https://github.com/YOUR_USERNAME/meetzy.git
# cd meetzy
# Copy the CONTENTS of this starter pack here, not the parent folder.

git status
# Check changes, then:
git add .
git commit -m "docs: initialize Meetzy MVP planning and backlog"
git push origin main
```

If your branch name is not `main`, replace it with the branch shown by `git branch --show-current`.

### Browser upload alternative

GitHub repository → **Add file** → **Upload files**. Drag the individual files/folders from the unzipped package into the repository and commit. Note: the browser may not preserve empty directories; this package contains files in each required directory.

## Organize implementation work

1. Create a GitHub Project named **Meetzy MVP**.
2. Add board status columns: Backlog, Ready, In Progress, In Review, Done (and Blocked if needed).
3. Create a GitHub Issue per user story, copying the relevant `docs/stories/EPIC-XX/MZ-XXX.md` text; link its EPIC file.
4. Use labels such as `epic:01`, `type:story`, `P0`, `bug` and `documentation` (GitHub labels are optional and must be created first).
5. Keep the Markdown tracker and GitHub Issue status in sync. The uploaded Markdown files alone do **not** create GitHub Issues or Projects automatically.

## First task

Start with [`MZ-001`](stories/EPIC-01/MZ-001.md): audit the repository and confirm existing code, tech stack and scripts **before** scaffolding or changing anything. This prevents accidental duplication.

## Important safety notes

- Never commit real passwords, API tokens, database URLs with actual credentials, or `.env` files.
- `database/schema.sql` is a **reference schema** for a new PostgreSQL database, not a migration to run blindly against an existing production DB.
- `.env.example` is illustrative; actual variable names should follow the chosen implementation.
- The demo may simulate emails, but must **not** display them as delivered.
