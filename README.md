# Quran Recitation Coach

A **free, open-source, privacy-friendly** web app that listens to your Qurʾān recitation and gives **word-level feedback** — built as a free alternative to commercial recitation apps.

**Live:** https://quran-coach.pages.dev

## Features
- Pick any surah and recite **ayah by ayah** (hifz session); get graded at the end.
- **Word-level feedback:** 🟢 correct · 🔴 wrong word · 🟠 missed — plus specific, grounded coaching tips.
- **Tajweed-coloured Qurʾān** (madd, ghunnah, qalqalah, ikhfāʾ, idghām, iqlāb, silent letters…).
- **Memorize mode** — hide the text while reciting, reveal it (coloured) on grading.
- Reference recitations + word-by-word Qurʾān data.

## How it works
Records your recitation → transcribes it with **Whisper** (via a server proxy that keeps the API key private) → normalizes the Arabic and **aligns it to the verse text** → highlights the differences and generates coaching grounded strictly in what was detected.

> Pronunciation / tajweed-level *mistake detection* (catching subtly mispronounced letters) is a planned **Phase 2** using phoneme models + forced alignment — see [TODO.md](./TODO.md).

## Tech
Vite + React + TypeScript + Tailwind (static SPA) · Cloudflare Pages + a Pages Function proxy (`/api/transcribe`) → Groq Whisper. Data: [Quran.com API](https://api-docs.quran.com/) · audio: [EveryAyah](https://everyayah.com/).

## Develop
```bash
npm install
npm run dev            # UI only
npx wrangler pages dev # to also run the /api/transcribe function locally
```
Create a `.env` with `GROQ_API_KEY=...` (used by the function/proxy). Never commit it.

## Deploy (Cloudflare Pages)
```bash
npm run build
npx wrangler pages deploy dist --project-name quran-coach
```

## Roadmap
See [TODO.md](./TODO.md). The headline next step is **Phase 2: per-phoneme tajweed feedback**.

## Contributing
Contributions welcome — this is meant to be a community project. Open an issue or PR.

## License
**[AGPL-3.0](./LICENSE)** — strong copyleft. Anyone who uses or modifies this code, **including running it as a hosted network service**, must make their complete source available under the same license. This keeps every version free and open. © 2026 Quran Recitation Coach contributors.

## Acknowledgements
Quran.com · EveryAyah · Groq (Whisper) · Tarteel's open resources (QUL, IqraʾEval datasets/models).
