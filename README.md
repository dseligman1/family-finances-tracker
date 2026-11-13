# Family Finances Tracker

A private, shared family budget and net-worth tracker. A phone-friendly web app hosted free on GitHub Pages.
Your numbers are stored **encrypted** in this repo as `ledger.json`.

## How it works

- The repo is public, because GitHub Pages on a free account only serves public repos. Your data is never
  stored in plain text: before anything is saved, the app encrypts it in your browser (AES-256-GCM) with a
  key made from your PIN. Anyone browsing the repo sees only unreadable ciphertext.
- Saving is a git commit, so every edit is versioned.
- Opening the app (or switching back to it) pulls the latest version, so everyone in the household stays in sync.

## Set up your own copy

Follow **SETUP-GUIDE.md** in the pack you were given. In short:

1. Install `git` and the GitHub CLI (`gh`), then run `bash setup/setup.sh` (Mac) or
   `powershell -ExecutionPolicy Bypass -File setup\setup.ps1` (Windows) from this folder. It creates your repo,
   switches on GitHub Pages, makes the phone-reminder keys and saves your PIN as a repo secret.
2. Make a fine-grained GitHub token for the repo (Contents: Read and write), open the app, paste it in,
   enter your six-digit PIN and tap **Start an empty ledger**.
3. Share the same token and PIN with your partner (via a password manager) so they can use it on their phone.

## Pages

Overview (monthly check-in, headline numbers, what drove the change), Accounts (balances, tags, history), Budget
(lines by year, monthly or annual amounts, pay months), Trends (balances, monthly change, plan vs actual, year on
year, net worth, months of cover), Planner (months of cover, what-ifs, coming up, one-offs, house project) and
Life admin (pensions, bills, subscriptions and insurance, with renewal dates).

## What's in it

- **Monthly check-in**: type in each balance (a ± button covers overdrafts and cards on iPhone). The app spots money
  moved between your own accounts and separates what you control from market movement.
- **Monthly reviews**: finish all four check-in activities and a one-page summary of the month is made on your
  device, to share or save as an image or PDF. Menu → Monthly reviews reopens earlier ones.
- **Life admin**: pensions (valued each quarter, kept apart from savings and net worth) plus bills, subscriptions and
  insurance with cost, provider, owner and end date. Anything ending within 30 days is flagged on Overview, and
  the dates can be added to your calendar.
- **Versions**: Settings → Your data → Versions lists every save. Compare one with now and restore it in a tap.
- **Change PIN**: Settings → Change PIN (six digits). Update the `LEDGER_PIN` secret afterwards.
- **Sandbox** (`sandbox.html`, not linked from the app): try how bank transactions from a CSV would sort into your
  budget. Read-only; nothing is saved to the ledger.

## Reminders and backups (GitHub Actions)

- **Check-in reminders** (`.github/workflows/reminders.yml`): 9am UK time on the 1st, then daily until the
  month's check-in is done, as a phone notification. Turn it on per device in Settings → Phone notifications.
  On iPhone, add the app to the Home Screen first (Safari → Share → Add to Home Screen). Needs the repo
  secrets `LEDGER_PIN` and `VAPID_PRIVATE_KEY` (the setup script sets both).
- **Monthly backup** (`.github/workflows/backup.yml`): on the 7th, a GitHub Release with the whole repo and the
  encrypted data. Restore: copy `ledger-<date>.json` over `ledger.json` and commit.

If you change your PIN (Settings → Change PIN), update the `LEDGER_PIN` secret too (repo Settings → Secrets and
variables → Actions), or phone reminders stop.

## Guide

The first time the app opens on a device, a 9-step guide walks through it. Replay it any time from
Settings → **Show me the guide**.

## Start from a later year

Settings → **Start from a later year** deletes every check-in, one-off and budget year before the year you
pick. Download a backup first if you might want the old years back.

## Demo

On the token or PIN screen tap **Try the demo**. One tap, no name or PIN. It opens the full app with a made-up
household that stays in your browser.

## Settings file

`js/config.js` holds the app name and the public reminder key. Owner and repo are read from the address
(`<owner>.github.io/<repo>/`), so nothing else needs editing. Optional: list more than one household there
(say, you and your parents) and each gets its own encrypted file, PIN and a chooser at sign-in.

## Testing changes locally

From this folder run `python3 -m http.server 8765`, open http://localhost:8765/ and tap **Try the demo**.
Nothing touches GitHub. `node --test tests/*.test.cjs` runs the calculation tests (needs Node 20+). `CLAUDE.md` has the full checklist for making a change.

If you also keep an unencrypted seed at `../data/ledger-preview.js`, run the server from the folder *above* this repo, then open
`http://localhost:8765/code/index.html?preview`. It reads a private seed file at `../data/ledger-preview.js`
(never committed), and edits stay in the browser.
