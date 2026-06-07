# Quran Recitation Coach — TODO / Roadmap

**Live:** https://quran-coach.pages.dev (Cloudflare Pages, project `quran-coach`)
**Mission:** free · open-source · private (on-device eventually) · community-improved.
**Aim:** match, then surpass Tarteel — on the axes a free/open app can win (open, private, free).

---

## ✅ Done
- **Engine spike** — word-ASR-diff validated (stays clean on correct recitation, catches real word errors; "snapping" refuted for whole-word swaps).
- **App** — Vite + React + Tailwind static SPA; deployed to Cloudflare Pages.
- **Data/audio** — Quran.com API (verse text + word-by-word) · EveryAyah reference recitations.
- **Transcription** — mic recording → Groq Whisper via secure `/api/transcribe` proxy (API key stays server-side).
- **Grading** — word-level diff → green/red/amber highlighting + correct/wrong/missed tally.
- **Coaching** — specific tips grounded in the diff (no LLM, no invented religious rulings); confidence-hedged; basmala/taʿawwudh handled.
- **Hifz session** — ayah-by-ayah: Record → Next → … → Finish → grades all ayat; per-ayah results.
- **Memorize mode** — hide the text while reciting, reveal (coloured) on grading.
- **Robustness** — strip Whisper silence-hallucinations; "couldn't hear → re-record"; auto-split long single ayat.
- **Tajweed-coloured display** — Quran.com `text_uthmani_tajweed` → coloured runs + legend in the study view (auto-switches to correctness colours after grading; hidden in memorize mode); "Tajweed colours" toggle.

## 🔨 Now
- (pick next — recommended: **lock down `/api/transcribe`**, then the **GitHub repo**)

## ⏭️ Next
- [ ] **Lock down public `/api/transcribe`** (rate-limit / Cloudflare Turnstile) — today anyone with the URL can burn the Groq quota.
- [ ] **GitHub repo** + open-source license + CONTRIBUTING (the community goal).
- [ ] **Word-by-word highlight** on reference playback (Quran.com audio segments / QUL word timings).

## 🔬 Phase 2 (research-grade — the real differentiator)
- [ ] **Per-phoneme pronunciation / tajweed mistake detection** (catch similar-word & letter errors Whisper misses).
  - Approach: forced alignment to the known verse + GOP scoring; open Quran phoneme model (`TBOGamer22/wav2vec2-quran-phonetics` confirmed runnable, browser-deployable).
  - Validate catch-rate via the splice test before building on it.
- [ ] **On-device engine** (transformers.js / ONNX) → free-forever + fully private.

## 💡 Backlog / ideas
- [ ] Continuous recitation with manual "mark break" taps (1 tap/ayah, reliable) — alternative to Record-per-ayah.
- [ ] Detect jumping to a *similar* ayah (QUL mutashabihat data).
- [ ] Richer study view: per-word meaning/morphology (QUL / Quran.com).
- [ ] Offline data bundle (QUL export) — works with no live API.
- [ ] Multiple reciters / qiraʾat · progress tracking · streaks.

## Notes
- **Engine seam:** `src/lib/transcriber.ts` (`Transcriber` interface) — swap Groq ↔ on-device without touching UI/diff.
- **Diff core:** `src/lib/normalize.ts` + `src/lib/align.ts` (validated; ported from the spike).
- **Deploy:** `npm run build` → `wrangler pages deploy dist` (from `/root/quran-coach`).
- **QUL** (Tarteel's open MIT library, qul.tarteel.ai): rich data (tajweed, word timings, morphology, mutashabihat) but export/self-host, no turnkey API.
