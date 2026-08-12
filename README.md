# Quran Recitation Coach

A **free, open-source, privacy-friendly** web app that listens to your Qurʾān recitation and gives **word-level feedback** — built as a free alternative to commercial recitation apps.

**Live:** https://quran-coach.pages.dev

## Features
- **Live follow-along** — tap the mic once and recite. Words colour in as they're heard, the current ayah scrolls itself into view, and the page follows you across ayah boundaries with no taps.
- **Tap per ayah** — the original batch mode, kept as the low-bandwidth path: one transcription request per ayah instead of one every couple of seconds.
- **Word-level feedback** — correct · didn't match · missed, marked by an underlay whose *bar style* (not just hue) carries the meaning, so it reads correctly with any colour vision. The Qurʾānic text itself is never recoloured or struck through.
- **Tajweed-coloured Qurʾān** (madd, ghunnah, qalqalah, ikhfāʾ, idghām, iqlāb, silent letters…), in a palette measured for contrast in both themes.
- **Mushaf typography and full dark mode** — Amiri Quran, sized from the viewport and clamped, with the leading Uthmani diacritics actually need.
- **Memorize mode** — the text stays blanked and reveals itself word by word as you recite it.
- **Streaks & progress** — daily goal, activity strip, per-surah strength, and what's worth revisiting. Stored in `localStorage` only; nothing leaves your device.
- Reference recitations + word-by-word Qurʾān data.

## How it works
Records your recitation → transcribes it with **Whisper** (via a server proxy that keeps the API key private) → normalizes the Arabic and **aligns it to the verse text** → highlights the differences and generates coaching grounded strictly in what was detected.

In live mode this runs on a loop: every ~0.8 s the current audio segment is re-transcribed and re-aligned against a window of the surah's word stream, advancing a cursor. Two rules keep it honest — words past the last confirmed match stay **pending** rather than "missed" (you simply haven't said them yet), and words lost in a segment handover are marked **unheard** rather than counted against you.

> Pronunciation / tajweed-level *mistake detection* (catching subtly mispronounced letters) is a planned **Phase 2** using phoneme models + forced alignment — see [TODO.md](./TODO.md).

## Tech
Vite + React + TypeScript + Tailwind (static SPA) · Cloudflare Pages + a Pages Function proxy (`/api/transcribe`) → Groq Whisper. Data: [Quran.com API](https://api-docs.quran.com/) · audio: [EveryAyah](https://everyayah.com/). Fonts (Amiri Quran, Scheherazade New) are **self-hosted** via `@fontsource` — no visitor data reaches a font CDN.

## Develop
```bash
npm install
npm run dev                          # UI only (transcription requests 404 — see below)
npm run build && npx wrangler pages dev   # UI + the real /api/transcribe function
npm test                             # vitest: aligner, follower, locator, coaching, audio-split, normalization, origin allowlist
npm run typecheck                    # app + functions
npm run lint
npm run preview                      # ALWAYS check styling here, not in `dev` — see below
```

> **Check CSS in `preview`, not `dev`.** Vite's dev server has been observed not to
> emit Tailwind's utility layer for `src/index.css`, which makes the theme look
> broken while the production build is correct.

Live mode needs `/api/transcribe`, so use `wrangler pages dev` to exercise it (it reads `wrangler.toml` and serves `dist/` — build first). For the function's secret, create a `.dev.vars` file with `GROQ_API_KEY=...` — wrangler reads it automatically, and it is gitignored. Never commit it. **Do create it**: without a `.dev.vars`, wrangler falls back to loading the repo-root `.env` (the research scripts' file) into the function's env wholesale — including secrets the function was never meant to see.

The test suite is pure node and network-free — the "recite anywhere" tests run against a checked-in corpus snapshot (`node scripts/build-locate-fixture.ts` regenerates it, though Quran text never changes). CI runs typecheck, lint, tests and the build on every push and PR.

## Deploy (Cloudflare Pages)
```bash
npm run build
npx wrangler pages deploy   # project name + output dir come from wrangler.toml
```

## Roadmap
See [TODO.md](./TODO.md). The headline next step is **Phase 2: per-phoneme tajweed feedback**.

## Contributing
Contributions welcome — this is meant to be a community project. Open an issue or PR.

## License
**[AGPL-3.0](./LICENSE)** — strong copyleft. Anyone who uses or modifies this code, **including running it as a hosted network service**, must make their complete source available under the same license. This keeps every version free and open. © 2026 Quran Recitation Coach contributors.

## Acknowledgements
Quran.com · EveryAyah · Groq (Whisper) · Tarteel's open resources (QUL, IqraʾEval datasets/models).
