// Live follow-along: track where the reciter is in the surah, word by word, from
// a growing partial transcript.
//
// The surah is flattened into one word stream. Each tick re-aligns the current
// audio segment's transcript against a window of that stream starting at the
// segment's `anchor`, using the same validated Needleman-Wunsch core as batch
// grading — so live and final results can never disagree about what a mistake is.
//
// Two rules make the difference between a follower and a nonsense generator:
//
//  1. The window deliberately overruns the hypothesis (we can't know how many
//     words are still coming), so NW emits the not-yet-recited tail as deletions.
//     We therefore commit statuses only up to the LAST CONFIRMED MATCH; beyond it
//     words stay `undefined` = pending, not "missed".
//
//  2. After a re-anchor the previous segment's audio is gone, so a word spoken in
//     the handover would align as a deletion and read as a false skip. A few
//     leading deletions right after a re-anchor are recorded as `ungraded`
//     ("didn't hear that") rather than `del` ("you skipped that"), and excluded
//     from the score. Same principle as coach.ts: a wrong accusation is worse
//     than silence.

import { alignPrefix, type Op } from './align'
import { hypTokens, normalizeAr } from './normalize'
import { ayahOf, type Verse } from './quran'

export type WordStatus = 'ok' | 'sub' | 'del'

export interface FlatWord {
  idx: number
  ayah: number
  uthmani: string
  norm: string
}

export interface FollowState {
  status: (WordStatus | undefined)[]
  /** Words inside a re-anchor handover — heard-status unknown, not counted. */
  ungraded: boolean[]
  /** What the reciter was heard saying at each reference word (for coaching). */
  heard: (string | undefined)[]
  /** First word not yet confirmed — i.e. where we believe the reciter is. */
  cursor: number
  anchor: number
}

export interface FollowStats {
  ok: number
  sub: number
  del: number
  attempted: number
  pct: number
}

/** Reference words beyond the hypothesis to keep in the alignment window. */
const WINDOW_SLACK = 6

/** Leading deletions forgiven as "unheard" immediately after a re-anchor. */
const SOFT_SKIP_MAX = 3

/** Whole surah as a single word stream — the reciter doesn't stop at ayah ends. */
export function flattenVerses(verses: Verse[]): FlatWord[] {
  const out: FlatWord[] = []
  for (const v of verses) {
    const ayah = ayahOf(v)
    for (const w of v.words) {
      const norm = normalizeAr(w.text_imlaei)
      if (!norm) continue
      out.push({ idx: out.length, ayah, uthmani: w.text_uthmani, norm })
    }
  }
  return out
}

export class Follower {
  private status: (WordStatus | undefined)[]
  private ungraded: boolean[]
  private heard: (string | undefined)[]
  private anchor = 0
  private cursor = 0
  private softAllow = 0

  // Each tick re-transcribes the whole current segment, so identical transcripts
  // back to back (a pausing reciter) are the common case. Returning the SAME
  // state object lets React's setState bail out and skip the render entirely.
  private cachedKey: string | null = null
  private cached: FollowState | null = null

  constructor(readonly words: FlatWord[]) {
    this.status = new Array(words.length).fill(undefined)
    this.ungraded = new Array(words.length).fill(false)
    this.heard = new Array(words.length).fill(undefined)
  }

  state(): FollowState {
    return {
      status: [...this.status],
      ungraded: [...this.ungraded],
      heard: [...this.heard],
      cursor: this.cursor,
      anchor: this.anchor,
    }
  }

  /** The current picture, unchanged — reused so render layers can bail out. */
  private held(): FollowState {
    return (this.cached ??= this.state())
  }

  /** Fold one partial transcript of the current segment into the picture. */
  ingest(text: string): FollowState {
    const hyp = hypTokens(text)

    // No usable words (silence, or pure Whisper filler): the transcript holds
    // no information, so KEEP the previous picture. Wiping here would blank a
    // whole segment's confirmed marks on every noisy tick — and permanently, if
    // it was the last tick before the session ended.
    if (hyp.length === 0) return this.held()
    // Space-joined so token boundaries stay in the key — [ab,c] and [a,bc]
    // must not collide (Whisper re-spaces Arabic clitics between ticks, and
    // the re-split can align differently). A visible separator, deliberately:
    // an invisible control character here would be a trap for the next editor.
    const key = hyp.join(' ')
    if (this.cached && this.cachedKey === key) return this.cached

    const windowEnd = Math.min(this.words.length, this.anchor + hyp.length + WINDOW_SLACK)
    const win = this.words.slice(this.anchor, windowEnd)
    if (win.length === 0) return this.held()

    // Prefix alignment, not global: the words after the cursor haven't been
    // recited yet, so they must cost nothing rather than register as misses.
    const res = alignPrefix(
      win.map((w) => w.norm),
      hyp,
    )

    const provisional: (WordStatus | undefined)[] = new Array(win.length).fill(undefined)
    const said: (string | undefined)[] = new Array(win.length).fill(undefined)
    let pos = 0
    let lastOk = -1
    let firstOk = -1

    for (const op of res.ops) {
      if (op.type === 'ins') continue // extra words consume no reference position
      if (op.type === 'ok') {
        provisional[pos] = 'ok'
        said[pos] = op.hyp
        lastOk = pos
        if (firstOk < 0) firstOk = pos
      } else if (op.type === 'sub') {
        provisional[pos] = 'sub'
        said[pos] = op.hyp
      } else {
        provisional[pos] = 'del'
      }
      pos++
    }

    // Nothing in the window matched: we're lost (garbled audio, or the reciter
    // jumped). Hold position — and the previous picture — rather than guessing.
    if (lastOk < 0) return this.held()

    // Only now that the transcript proved usable is the provisional region
    // rewritten; the early returns above never destroy confirmed marks.
    for (let i = this.anchor; i < this.status.length; i++) {
      this.status[i] = undefined
      this.ungraded[i] = false
      this.heard[i] = undefined
    }

    // Forgive leading deletions by OP TYPE, not position: a sub before the
    // first match is a word actually heard (wrong) and stays graded; only
    // deletions — the shape a handover gap actually produces — are excused.
    let forgiven = 0
    for (let p = 0; p <= lastOk; p++) {
      const i = this.anchor + p
      if (p < firstOk && provisional[p] === 'del' && forgiven < this.softAllow) {
        this.ungraded[i] = true
        forgiven++
      } else {
        this.status[i] = provisional[p]
        this.heard[i] = said[p]
      }
    }
    this.cursor = this.anchor + lastOk + 1

    this.cachedKey = key
    this.cached = this.state()
    return this.cached
  }

  /**
   * Freeze everything confirmed and begin a new audio segment at the cursor.
   * `soft` forgives a few leading deletions caused by the handover — use it for
   * every mid-recitation cycle; only the session start is hard-anchored.
   */
  reanchor(soft = true): FollowState {
    for (let i = this.cursor; i < this.status.length; i++) {
      this.status[i] = undefined
      this.ungraded[i] = false
      this.heard[i] = undefined
    }
    this.anchor = this.cursor
    this.softAllow = soft ? SOFT_SKIP_MAX : 0
    // The next segment's first transcript may repeat the previous one's text —
    // the cache must not answer for it across an anchor move.
    this.cachedKey = null
    this.cached = this.state()
    return this.cached
  }

  /** Ayah the reciter is currently in (clamped at the end of the surah). */
  currentAyah(): number {
    if (!this.words.length) return 1
    // in range: index is clamped to [0, words.length - 1] and non-empty checked above
    return this.words[Math.min(this.cursor, this.words.length - 1)]!.ayah
  }

  /** True when the cursor sits exactly on an ayah's first word — a safe place
   *  to cycle the recorder, because reciters pause there. */
  atAyahStart(): boolean {
    const c = this.cursor
    if (c <= 0 || c >= this.words.length) return false
    // in range: 0 < c < words.length checked above
    return this.words[c]!.ayah !== this.words[c - 1]!.ayah
  }

  stats(): FollowStats {
    return statsFor(this.status)
  }

  done(): boolean {
    return this.cursor >= this.words.length
  }
}

export function statsFor(status: (WordStatus | undefined)[]): FollowStats {
  let ok = 0
  let sub = 0
  let del = 0
  for (const s of status) {
    if (s === 'ok') ok++
    else if (s === 'sub') sub++
    else if (s === 'del') del++
  }
  const attempted = ok + sub + del
  return { ok, sub, del, attempted, pct: attempted ? Math.round((ok / attempted) * 100) : 0 }
}

/**
 * Rebuild per-ayah alignment ops from the followed statuses, so the existing
 * coach can generate tips from a live session.
 *
 * Insertions are not represented: live following tracks reference positions, and
 * an extra word consumes none. Live coaching therefore reports skipped and wrong
 * words but not extra ones — the batch pass still catches those.
 */
export function opsForAyah(words: FlatWord[], st: FollowState, ayah: number): { ops: Op[]; refWords: FlatWord[] } {
  const ops: Op[] = []
  const refWords: FlatWord[] = []
  for (const w of words) {
    if (w.ayah !== ayah) continue
    const s = st.status[w.idx]
    if (!s) continue // pending or ungraded — not attempted, so not judged
    refWords.push(w)
    ops.push(s === 'ok' ? { type: 'ok', ref: w.norm, hyp: st.heard[w.idx] } : s === 'sub' ? { type: 'sub', ref: w.norm, hyp: st.heard[w.idx] ?? '' } : { type: 'del', ref: w.norm })
  }
  return { ops, refWords }
}
