# Weinberg.app

A personal spaced-repetition study app for Robert Weinberg's *The Biology of Cancer*. Plain HTML/CSS/JS, no frameworks, installable as a Progressive Web App.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page structure (top bar, card area, settings modal) |
| `style.css` | Dark-mode-first styling |
| `app.js` | All logic: session queue, SM-2, streak, points |
| `cards.json` | Card content (edit this to add your own cards) |
| `manifest.json` | PWA metadata (icon, theme color, install behavior) |
| `service-worker.js` | Offline cache so the app works without internet |
| `icon.svg` | App icon (DNA helix + "W") |
| `README.md` | This file |

---

## 1. Run it locally on Windows

You **cannot** just double-click `index.html` — browsers block `fetch()` from `file://` URLs, so `cards.json` will fail to load. You need a tiny local server. Pick whichever you already have:

### Option A — Python (most likely already installed)
```bat
cd C:\Users\nikom\Documents\my-first-app
python -m http.server 8000
```
Then open <http://localhost:8000> in your browser.

### Option B — Node.js
```bat
cd C:\Users\nikom\Documents\my-first-app
npx serve .
```
It will print a URL (usually <http://localhost:3000>).

### Option C — VS Code
Install the "Live Server" extension, right-click `index.html` → **Open with Live Server**.

To stop the server: focus the Command Prompt window and press `Ctrl+C`.

---

## 2. Test it on your phone (same WiFi)

1. Start the local server as in step 1 (Python is easiest):
   ```bat
   python -m http.server 8000
   ```
2. Find your computer's local IP address. In a new Command Prompt:
   ```bat
   ipconfig
   ```
   Look for the **IPv4 Address** under your active adapter (Wi‑Fi). It looks like `192.168.1.42`.
3. On your phone (connected to the same WiFi), open the browser and visit:
   ```
   http://192.168.1.42:8000
   ```
   (substitute your own IP)
4. On iPhone Safari: tap the **Share** icon → **Add to Home Screen** → name it "Weinberg" → Add. On Android Chrome: tap the menu → **Install app** (or "Add to Home Screen").

That installs the PWA. It now opens like a real app, full-screen, and works offline once it has been loaded once.

> **Firewall note:** Windows may pop up "Allow Python to communicate on the network?" the first time. Allow it for **Private** networks.

---

## 3. Deploy it on the web (free, beginner-friendly)

**Recommended: Netlify drag-and-drop.** It's the lowest-friction path — no git, no CLI, no account setup wizardry.

1. Sign up for a free Netlify account at <https://app.netlify.com/signup>.
2. From the dashboard, find the deploy area that says *"Drag and drop your site output folder here"*.
3. Drag your **entire `my-first-app` folder** onto that area.
4. Netlify gives you a URL like `https://glowing-koala-1234.netlify.app` — that's your live app.
5. To update it later: drag the updated folder onto the same project's *Deploys* tab.

You can also rename the URL slug to something nicer (Site settings → Change site name → e.g., `weinberg-app`).

If you outgrow drag-and-drop and want auto-deploy from a Git repo, GitHub Pages or Vercel both also work for free with a `git push` workflow.

---

## 4. Adding your own cards

All card content lives in `cards.json`. It is a JSON array — each entry is one card. Add new objects to the array (mind the commas between them) and save.

### Card object format

Every card has these fields:

```jsonc
{
  "id": "ch4-001",                    // unique string, never reused
  "type": "flashcard",                 // "flashcard" | "mcq" | "cloze"
  "front": "Question text",            // shown first
  "back": "Answer text",               // shown after answering
  "explanation": "Why this is right.", // shown after answering
  "tags": ["Ch. 4", "Oncogenes"],     // small pills shown above the card
  "source": "Weinberg, Ch. 4, p. 123"  // free text, displayed nowhere yet — useful for your own records
}
```

### MCQ and cloze additionally need `options` and `correct`

```jsonc
{
  "id": "ch4-002",
  "type": "mcq",                       // or "cloze"
  "front": "Which … is …?",
  "options": ["A", "B", "C", "D"],
  "correct": 2,                        // 0-based index — here, "C" is correct
  "back": "C",                          // shown as the answer in feedback
  "explanation": "…",
  "tags": ["Ch. 4"],
  "source": "Weinberg, Ch. 4"
}
```

Cloze cards work just like MCQ — put `____` (four underscores) in the `front` where the blank goes, and the options are what fills it.

### Tips

- **`id` must be unique and stable** — the app uses it as the localStorage key for that card's review state. If you renumber an existing card, its progress resets.
- After editing `cards.json`, just refresh the browser (Ctrl+Shift+R to force-bypass cache). When deployed, the service worker fetches `cards.json` network-first so updates appear without needing to bump the cache version.
- Validate your JSON before saving — even one stray comma kills the whole file. Paste it into <https://jsonlint.com> if unsure.
- If you bulk-add many cards, you can also write a Python script that produces a fresh `cards.json` from a CSV or markdown source.

---

## How the spaced repetition works

It's a standard **SM-2** schedule (the algorithm Anki uses):

- After each flashcard, you grade yourself: **Again / Hard / Good / Easy**.
- For MCQ and cloze, the app grades you automatically (correct → Good, wrong → Again).
- Each card stores an *ease factor*, *interval* (days), and *due date* in your browser's localStorage.
- A "wrong" answer drops the card back into the current session 5–15 cards later, so you see it again before the day is over.
- Each day's session shows: due reviews first, then new cards, up to the daily limit (default 20, editable in Settings).

Streak counts days where you completed ≥5 cards. Points: +10 correct, +15 easy, +5 hard, 0 wrong/again.

All progress is in your browser's localStorage — clearing site data wipes it, and progress doesn't sync across devices.
