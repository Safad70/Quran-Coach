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
- **One-tap hifz recording** — continuous recording; tap Next per ayah marks a boundary; slice + grade all at Finish (now "Tap per ayah" mode).
- **Endpoint speed-bump** — `/api/transcribe` origin allowlist + 5 MB cap.
- **GitHub repo (AGPL-3.0)** — https://github.com/Safad70/Quran-Coach (strong copyleft; verified no secrets published).
- **🎯 Live follow-along** — tap the mic once and recite; words colour in as they're heard, the current ayah auto-scrolls, no taps between ayat. Streaming snapshots → Whisper → incremental cursor alignment (`follow.ts` + `useLiveFollow.ts`).
- **Progress & streaks** — daily streak, ayat goal, 7-day activity strip, per-surah strength + "worth revisiting". localStorage only; nothing leaves the device (`progress.ts`).
- **Test suite** — `npm test` (vitest) covers the live aligner + follower, streak arithmetic, tajweed parsing, coaching + batch `align()`, Arabic normalization regressions, the audio silence-splitter, the `/api/transcribe` origin allowlist, and "recite anywhere" accuracy against a checked-in corpus fixture (no network). CI (`.github/workflows/ci.yml`) runs typecheck + lint + tests + build on every push/PR.
- **🎨 "Mihrab" design system** — `src/index.css`: warm near-monochrome page, one green accent, full dark mode (`.light`/`.dark` on `<html>`, OS default with neither), measured contrast throughout (Qur'anic text 18.02:1 light / 15.68:1 dark). Persisted Auto/Light/Dark toggle.
- **Three real defects found and fixed** (all pre-existing, all verified in-browser):
  1. **Qur'anic text was rendering in Times New Roman.** `index.css` asked for `"Amiri"` — never loaded, and not a system font anywhere; `index.html` had no font link. Now loads **Amiri Quran** (the Qur'anic cut — the family name matters, `"Amiri"` is a different face) with mushaf sizing and 2.6 leading so tashkeel stacks don't collide.
  2. **Dagger alef rendered as a full base letter.** Quran.com's `text_uthmani_tajweed` encodes it as U+0672 (a *base letter* that joins cursively) where `text_uthmani` uses U+0670 (a combining mark) — 188 occurrences in 604 verses sampled, never in `text_uthmani`. Al-Fatiha 1:6 was wrong. Normalised in `parseTajweed`.
  3. **Every border was drawn in near-black.** Tailwind v4 dropped v3's `gray-200` border default, so 13 bare `border` sites inherited `currentColor`. One base rule fixes all of them.
- **Correctness display reworked** — Qur'anic ink is never recoloured. Status rides on a background wash + a bar whose **style** (thin/thick/dashed/dotted) is the primary channel, so it survives colour blindness, keeps the text at 18:1, and leaves text colour to tajweed permanently — the two systems now coexist instead of one hiding the other.
- **"Recite anywhere" locator** (`locate.ts`, `useQuranIndex.ts`) — finds where you are from a few seconds of recitation, mid-ayah included, ~0.7 ms, offline after first load. Built because Quran.com `/search` provably can't: it returns 20:6 for a mid-ayah Ayat al-Kursi pickup and never says "no match".
- **Translations + per-word meanings** in `quran.ts` — word glosses and transliterations were already in the payload and being discarded.
- **Find-my-place + translations wired up** — `FindMyPlace.tsx` renders the locator (App.tsx), and `VerseList` renders translations + tappable word glosses; both session modes thread `showTranslation` through.
- **Hardening pass (Aug 2026)** — full security + quality review, then fixes: mic-capture races closed (double-tap, unmount-during-permission-prompt, stop-during-segment-cycle — the mic can no longer stay hot with an idle UI, and no orphaned loop can burn the Groq quota); `Follower.ingest` no longer wipes a segment's marks on an empty/garbled tick; soft-skip forgives by op type (a leading sub stays graded); render path is O(changed ayat) (per-surah tajweed parse, memoized `AyahLine` rows, `content-visibility`); surah pages fetch in parallel with cache + abort; fonts self-hosted (no visitor IPs to Google — GDPR Art. 9 exposure); `wrangler.toml` added (fixes `pages dev`, pins compatibility_date); functions/ typechecked (`PagesFunction`, origin allowlist extracted + table-tested); tests ported to vitest + CI; eslint (react-hooks) added; shared `StickyControlBar`/`ResultsCard`/`useBankOnce` deduplicate the session modes; **session controls moved to the top of the page** (portal under the header).

## 🔨 Now
- [ ] **Cloudflare Turnstile** on `/api/transcribe` — the speed-bump is live; Turnstile is the real anti-bot wall (needs your Turnstile sitekey + secret). **Now more urgent:** live mode makes ~1 request every 0.8 s per reciter, so the quota burns far faster than batch mode did.

## ⏭️ Next
- [ ] **Tune live following on real recitation** — `TICK_MS`, `SEGMENT_TARGET_MS` and `SOFT_SKIP_MAX` in `useLiveFollow.ts` / `follow.ts` were reasoned out, not measured. Check highlight lag and false-skip rate on a phone.
- [ ] **Mushaf UI** — dark mode, Uthmanic webfont, full-bleed page, bigger mobile mic (the remaining "feels like Tarteel" gap).
- [ ] **Word-by-word highlight** on reference playback (Quran.com audio segments / QUL word timings).
- [ ] **CONTRIBUTING.md** + issue templates (community on-ramp).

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
  - `align()` = global (batch grading: an unspoken tail IS missed).
  - `alignPrefix()` = free end gaps (live following: the tail simply isn't recited yet). Ties break toward the **longest** reference prefix — without that, a mid-phrase pickup reads as substitutions and the follower never recovers.
- **Live loop:** `useRecorder.snapshot()` sends *every* chunk of the current segment, never a sliding window — WebM/fMP4 timecodes are absolute, so skipping middle chunks makes the decoder pad the hole with silence. Bounded growth comes from `cycle()` (fresh segment on the same MediaStream) at ayah boundaries.
- **Never flag what you didn't hear:** words past the last confirmed match stay pending, and a re-anchor handover is `ungraded`, not `del` — same rule as `coach.ts`, a wrong accusation is worse than silence.
- **Two colour systems, two channels:** tajweed owns *text colour*; correctness owns *background + bar style*. Never put padding/background/transform on a **tajweed run** — 23% start with a combining mark, and that turns the run into its own shaping run, dropping the mark onto a dotted circle. Word spans are safe (boundaries are spaces).
- **Nothing above `.quran` may clip** — no `overflow-hidden`, `truncate`, `line-clamp` or fixed height. It shears the tops off shadda+madda stacks.
- **Verify CSS in the production build, not `vite dev`.** The dev server did not emit Tailwind's utility layer for `src/index.css`, so `bg-page` had no rule and the theme looked broken while being correct. `npm run preview` is the honest check.
- **Fonts are a wish list, not a spec.** A stack silently grants the *last* wish; `document.fonts.check()` is the only way to know what a user actually sees.
- **Deploy:** `npm run build` → `npx wrangler pages deploy` (project name, output dir and compatibility_date live in `wrangler.toml`).
- **QUL** (Tarteel's open MIT library, qul.tarteel.ai): rich data (tajweed, word timings, morphology, mutashabihat) but export/self-host, no turnkey API.
