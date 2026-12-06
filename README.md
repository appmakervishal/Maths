# MathTopper — Math Test Board (50 Questions)

> **GitHub Repository Description:**
> 16:9 Smart Board classroom projector for 50 Class 10 Maths MCQs covering Quadratic Equations, Arithmetic Progression, Circles, and Surface Area & Volume.

**Suggested GitHub Topics:** `smartboard` `mathematics` `education` `static-site` `github-pages` `classroom-projector` `vanilla-js`

---

## Overview

**MathTopper** is a static HTML/CSS/JavaScript Smart Board test application for the **Class 10 Maths test** on:

- Quadratic Equations
- Arithmetic Progression
- Circles
- Surface Area and Volume

It includes 50 questions, the complete answer key, per-question time allocations, 16:9 slide rendering, countdown timers, answer previews, presenter controls, cloud/device synchronization, and offline caching.

For classroom instructions, see [HOW_TO_USE.md](./HOW_TO_USE.md).

## Key Features

- 50 Maths question sheets with four answer options each
- Exact answer key and timing from `answers.txt`
- Live countdown ring with amber/red warnings and optional auto-advance
- Fit mode and touch-friendly zoom/pan controls
- 50-sheet Jump Grid and progress strip
- Password-protected presenter settings and answer unlocking
- Local canvas slide generation for crisp 16:9 display
- Offline caching via `localStorage` and Service Worker
- Firebase/Firestore classroom device synchronization
- Light and dark themes

## Project Files

- `index.html` — Smart Board interface and controls
- `styles.css` — responsive 16:9 layout and themes
- `app.js` — question parser, canvas renderer, timers, navigation, and security
- `sw.js` — offline caching
- `questions.txt` — 50-question Maths test dataset
- `answers.txt` — answer key, timing allocations, category summary, and exam strategy
- `HOW_TO_USE.md` — presenter and Smart Board usage guide
- `LICENSE` — licensing terms

## Deploying on GitHub Pages

1. Push the repository to the `main` branch.
2. Open **Settings → Pages**.
3. Set **Source** to **Deploy from a branch**.
4. Select `main` and `/ (root)`.
5. Open `https://<username>.github.io/AI-tests/`.

## Running Locally

```bash
npm install
npm start
```

Open `http://localhost:3000`.
