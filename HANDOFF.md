# Droid handoff: working on the game from a second Claude account (Windows)

This is the walkthrough for bringing a new collaborator onto Droid. They get
the full game code and its history through GitHub, and their Claude gets the
project knowledge from `CLAUDE.md` at the repo root, which Claude Code reads
automatically in every session. Nothing else needs to be copied over.

What they can do from Windows: read, edit and run the whole game in a
browser, run the tests, regenerate the iOS sources, and (optionally) deploy
the website. What stays with Remy: building, archiving and submitting the iOS
app, since that needs Xcode on a Mac.

---

## Part 1: Remy gives access (about 5 minutes)

1. **GitHub.** On github.com open `rrrrrremy/DroidGameOnTrain` >
   Settings > Collaborators > Add people, and invite their GitHub username.
   On a personal repo, a collaborator gets write access (push, branches,
   PRs). They accept the invite from their email or github.com/notifications.
2. **Firebase (only if they should publish the website).** In the Firebase
   console, open project `onebitcoin-38ea0` > Project settings (gear) >
   Users and permissions > Add member, enter their Google account, and pick
   the **Editor** role. Skip this if Remy will do all the deploys.
3. **Nothing to send by hand.** There are no secret files or `.env` to pass
   along. The Firebase web config in `droid-game/src/firebase.js` is public by
   design (it ships in every page load), and Firebase deploy access comes
   from their own Google login, not from a key.
4. **App Store / Xcode.** Not shared. Remy archives and uploads.

## Part 2: Their computer (Windows, one-time setup)

Install these, in this order:

1. **Git for Windows** (git-scm.com). It includes **Git Bash**, which the
   repo's shell scripts need. Claude Code on Windows also uses it.
2. **Node.js 20 LTS or newer** (nodejs.org). This brings `npm`.
3. **Python 3** (python.org, tick "Add python.exe to PATH"). Only needed for
   `droid-game-ios/tools/sync-from-web.py`.
4. **Claude**: either the Claude desktop app for Windows (Claude Code runs
   on their own machine and can open a browser for them) or Claude Code on
   the web at claude.ai/code (runs in the cloud; see Part 3).

Then, once, in Git Bash:

```bash
# The repo's npm scripts are written for bash ("CI=true react-scripts ...").
# On Windows npm runs them with cmd.exe unless told otherwise.
npm config set script-shell "C:\\Program Files\\Git\\bin\\bash.exe"

# Python on Windows reads files as cp1252 by default; the game's source has
# UTF-8 characters (emoji, arrows), which the iOS sync script must keep.
setx PYTHONUTF8 1
```

The repo's `.gitattributes` keeps every text file on LF line endings, so the
sync script's patch anchors and the bash scripts work on Windows too. If they
cloned before that file existed, delete the folder and clone again.

## Part 3: Connect GitHub to their Claude

- **Desktop app (recommended for playing the game while editing):** clone the
  repo in Git Bash and open the folder in Claude Code:

  ```bash
  git clone https://github.com/rrrrrremy/DroidGameOnTrain.git
  cd DroidGameOnTrain
  git checkout preserve-current-localhost
  ```

  Git will ask them to sign in to GitHub the first time they push.

- **Claude Code on the web (claude.ai/code):** connect GitHub when prompted
  (or at claude.ai/connect-github), install the Claude GitHub App on the
  repo if asked (Remy may need to approve it, since the repo is Remy's), then
  start a session on `DroidGameOnTrain`. Cloud sessions can run the tests
  and screenshot the game with Playwright, but they can't show them a live
  page to click around in; for that, use the desktop app or run it locally.

Their Claude reads `CLAUDE.md` on its own. A good first message to it:

> Read CLAUDE.md and HANDOFF.md, check you're on preserve-current-localhost,
> install dependencies, run the web tests, and start the game locally.

## Part 4: Running the game in a browser

```bash
cd droid-game
npm install
npm start          # opens http://localhost:3000
```

**Phone view in Chrome:** press F12, then Ctrl+Shift+M (Toggle device
toolbar), and choose **iPhone 12 Pro** (390x844) and **iPhone SE** (375x667).
Those are the two sizes every UI change should be checked at. The iPhone's
notch and home-bar insets (`env(safe-area-inset-*)`) are 0 in a desktop
browser, so they only show on a real phone. Ask Remy to check those.

Things worth knowing while testing:

- **The daily game is one play per day**, remembered in the browser's local
  storage. To play it again: F12 > Application > Storage > **Clear site
  data**, then reload, or use a new Incognito window.
- **The leaderboard is the live one.** Local runs talk to the production
  Firestore project, so a score submitted from `localhost` shows up for real
  players. Don't submit test scores to the daily leaderboard.
- **Tests:** `npm run test:ci` (needs the script-shell setting above).
- **Production build** (what actually ships): `npm run build`, then
  `npx serve -s build` to look at it.

## Part 5: Making a change

The step-by-step is in `CLAUDE.md` under "Making a change". In short:

1. Edit game code in `droid-game/src` only. Never hand-edit
   `droid-game-ios/src` or `droid-game-ios/public`; they are generated.
2. `cd droid-game && npm run test:ci`
3. `cd ../droid-game-ios && npm install && python tools/sync-from-web.py`
   (must report every adaptation applied), then
   `CI=true npx react-scripts test --watchAll=false`
4. Check it in Chrome's phone view at both sizes.
5. Commit `droid-game` and the regenerated `droid-game-ios` together.

### Branches when two people work on it

- Everything lives on **`preserve-current-localhost`**. `main` is only a
  mirror that `ship.sh` fast-forwards after a release.
- **Always `git pull origin preserve-current-localhost` before starting**,
  and push soon after committing, so the two of you never sit on diverging
  copies. Never `git pull --rebase`, `git reset` or force-push: the branch is
  the record of the live game.
- **From the desktop app**, commit and push straight to
  `preserve-current-localhost`.
- **From Claude Code on the web**, the session pushes to its own `claude/...`
  branch and opens a pull request. Don't press Merge on GitHub (a merge
  commit stops `ship.sh` from fast-forwarding `main`). Instead bring it in
  with a fast-forward from Git Bash:

  ```bash
  git checkout preserve-current-localhost
  git pull origin preserve-current-localhost
  git fetch origin claude/the-branch-name
  git merge --ff-only FETCH_HEAD
  git push origin preserve-current-localhost
  ```

  then close the PR. If `--ff-only` refuses, someone pushed in between: ask
  Claude to update the branch from `preserve-current-localhost` first.
- Tell each other before shipping, so only one person ships at a time.

## Part 6: Shipping

- **Website (if they have Firebase access):** in Git Bash, once,
  `npm install -g firebase-tools` and `firebase login`. Then from the repo
  root on a clean, pushed `preserve-current-localhost`:

  ```bash
  ./ship.sh web
  ```

  It pulls, installs, runs the tests and the audit, builds, deploys to
  droidgame.web.app, and fast-forwards `main`. On Windows the report isn't
  copied to the clipboard; it's saved in `.ship-logs/latest-report.txt`.
  Paste that file to Claude. Firebase lines starting with `i` are progress
  notes; only lines with ⚠ or `Error:` need attention.

- **iOS app: Remy only.** Push the change, tell Remy, who runs
  `./ship.sh` (both) on the Mac, bumps the iOS version and build number,
  archives in Xcode and submits. Website-only changes go live as soon as
  they're deployed; app changes reach players after App Store review.

## Quick reference

| Thing | Where |
| --- | --- |
| Game code (source of truth) | `droid-game/src` |
| iOS-only code | `droid-game-ios/src/native/`, `src/config.js`, `src/styles/ios.css`, `src/index.js`, `public/index.html` |
| Release branch | `preserve-current-localhost` |
| Live website | https://droidgame.web.app |
| App Store listing | https://apps.apple.com/app/id6801041521 |
| Firebase project | `onebitcoin-38ea0` (Hosting + Firestore leaderboard) |
| Ship reports | `.ship-logs/latest-report.txt` (git-ignored) |
| Rules for Claude | `CLAUDE.md` |
