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
import type { Verse } from './quran'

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

const ayahOf = (v: Verse) => Number(v.verse_key.split(':')[1])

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

  /** Fold one partial transcript of the current segment into the picture. */
  ingest(text: string): FollowState {
    const hyp = hypTokens(text)

    // Everything from the anchor on is provisional: this segment's audio is
    // re-transcribed in full each tick, so recompute rather than accumulate.
    for (let i = this.anchor; i < this.status.length; i++) {
      this.status[i] = undefined
      this.ungraded[i] = false
      this.heard[i] = undefined
    }
    if (hyp.length === 0) return this.state()

    const windowEnd = Math.min(this.words.length, this.anchor + hyp.length + WINDOW_SLACK)
    const win = this.words.slice(this.anchor, windowEnd)
    if (win.length === 0) return this.state()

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
    let leadingDel = 0
    let seenOk = false

    for (const op of res.ops) {
      if (op.type === 'ins') continue // extra words consume no reference position
      if (op.type === 'ok') {
        provisional[pos] = 'ok'
        said[pos] = op.hyp
        lastOk = pos
        seenOk = true
      } else if (op.type === 'sub') {
        provisional[pos] = 'sub'
        said[pos] = op.hyp
      } else {
        provisional[pos] = 'del'
        if (!seenOk) leadingDel++
      }
      pos++
    }

    // Nothing in the window matched: we're lost (garbled audio, or the reciter
    // jumped). Hold position rather than guessing.
    if (lastOk < 0) return this.state()

    const softSkip = Math.min(leadingDel, this.softAllow)
    for (let p = 0; p <= lastOk; p++) {
      const i = this.anchor + p
      if (p < softSkip) {
        this.ungraded[i] = true
      } else {
        this.status[i] = provisional[p]
        this.heard[i] = said[p]
      }
    }
    this.cursor = this.anchor + lastOk + 1
    return this.state()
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
    return this.state()
  }

  /** Ayah the reciter is currently in (clamped at the end of the surah). */
  currentAyah(): number {
    if (!this.words.length) return 1
    return this.words[Math.min(this.cursor, this.words.length - 1)].ayah
  }

  /** True when the cursor sits exactly on an ayah's first word — a safe place
   *  to cycle the recorder, because reciters pause there. */
  atAyahStart(): boolean {
    const c = this.cursor
    if (c <= 0 || c >= this.words.length) return false
    return this.words[c].ayah !== this.words[c - 1].ayah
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
