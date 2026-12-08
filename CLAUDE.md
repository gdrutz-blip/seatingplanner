# Seating Planner: notes for Claude

Glen Drutz ("Mr. Drutz") is a grade 8 teacher. He wants plain-language answers, subtle UI with fewer items by default, and results checked on the live site. He presents from a laptop trackpad (no pen or stylus).

## The site
- Live: https://gdrutz-blip.github.io/seatingplanner/ (GitHub Pages, repo `gdrutz-blip/seatingplanner`). Pushing to `main` publishes it.
- Files: `index.html`, `style.css`, `js/` (`solver.js`, `builder.js`, `app.js`). No build step.
- **Bump the `?v=` number** on any CSS/JS file you edit (in `index.html`) so browsers don't show an old copy.
- Everything is stored in the browser only. No student names belong in the repo.

## Sister-site links
A "More tools ▾" menu in the top bar lists the other teacher tools (Randomizer, Seating Planner, Math Strings), under "More teacher tools". This site's list is fixed in its own files. G8MES and Drama Scene Builder are deliberately not linked. Gym Team Maker is held back until Glen says it is ready.

## Working here
- Pull before editing and before pushing; other sessions also edit this repo. If a push is rejected, `git pull --rebase`, then push.
- Commit identity (a privacy check blocks Glen's real email): `git -c user.name="gdrutz-blip" -c user.email="gdrutz-blip@users.noreply.github.com" commit ...`
- Test with Playwright (`require('playwright')`), then confirm on the live site after publishing.
- Auto-publish (Glen's choice, 2026-12-08): once a change is tested, merge it to `main` without waiting for his OK, then confirm the Pages deploy and tell him it is live.
