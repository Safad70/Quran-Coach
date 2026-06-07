// Turns a detected diff into specific, encouraging, ACTIONABLE coaching.
//
// Design rules (non-negotiable for a religious study tool):
//  1. Every line is grounded in the detected diff + the known reference. There
//     is NO free-form/LLM tajweed or religious advice — a wrong ruling is worse
//     than silence. This is deterministic.
//  2. It hedges when unsure (long or low-confidence recording), because we know
//     those produce false positives.

import type { Op } from './align'
import { normalizeAr } from './normalize'

export interface Confidence {
  durationSec?: number
  avgLogprob?: number // closer to 0 = more confident; more negative = less
}

export interface CoachRefWord {
  uthmani: string
  ayah: number
}

export interface Coaching {
  accuracyPct: number
  headline: string
  tips: string[]
  note?: string // friendly note (e.g. basmala/taʿawwudh recited before the verse)
  hedge?: string // shown when the recording is long / low-confidence
}

// Normalized words of the basmala + taʿawwudh, so reciting them before a verse
// is treated as a gentle note rather than flagged as "extra word" mistakes.
const OPENING = new Set<string>([
  ...normalizeAr('بسم الله الرحمن الرحيم').split(' '),
  ...normalizeAr('اعوذ بالله من الشيطان الرجيم').split(' '),
])

export function buildCoaching(
  ops: Op[],
  refWords: CoachRefWord[],
  stats: { M: number; S: number; D: number; I: number; N: number },
  conf: Confidence = {},
): Coaching {
  const dels: { ayah: number; ref: string }[] = []
  const subs: { ayah: number; ref: string; hyp: string }[] = []
  const ins: string[] = []

  let ri = 0
  for (const op of ops) {
    if (op.type === 'ok') {
      ri++
    } else if (op.type === 'del') {
      const w = refWords[ri++]
      if (w) dels.push({ ayah: w.ayah, ref: w.uthmani })
    } else if (op.type === 'sub') {
      const w = refWords[ri++]
      if (w) subs.push({ ayah: w.ayah, ref: w.uthmani, hyp: op.hyp || '' })
    } else if (op.hyp) {
      ins.push(op.hyp)
    }
  }

  // basmala / taʿawwudh recited before the verse -> note, not errors
  let note: string | undefined
  let realExtras = ins
  if (ins.length > 0 && ins.every((w) => OPENING.has(w))) {
    note = 'You recited the basmala / taʿawwudh before the verse — that’s fine, it just isn’t counted among the ayah’s words.'
    realExtras = []
  }

  const items: { ayah: number; text: string }[] = []
  for (const d of dels) items.push({ ayah: d.ayah, text: `Ayah ${d.ayah}: you skipped «${d.ref}».` })
  for (const s of subs)
    items.push({ ayah: s.ayah, text: `Ayah ${s.ayah}: you said «${s.hyp}» instead of «${s.ref}».` })
  items.sort((a, b) => a.ayah - b.ayah)

  let tips = items.map((i) => i.text)
  for (const x of realExtras) tips.push(`Ayah —: extra word «${x}».`)
  if (tips.length > 6) tips = [...tips.slice(0, 6), `…and ${tips.length - 6} more.`]

  const pct = stats.N > 0 ? Math.round((stats.M / stats.N) * 100) : 0
  // count only mistakes we actually surface (basmala/taʿawwudh extras are notes, not errors)
  const realMistakes = dels.length + subs.length + realExtras.length
  const headline =
    realMistakes === 0
      ? 'Mā shāʾ Allāh — every word matched the verse. ✅'
      : `You recited ${stats.M} of ${stats.N} words correctly (${pct}%). A few things to polish:`

  let hedge: string | undefined
  const longish = (conf.durationSec ?? 0) > 30 || stats.N > 35
  const lowConf = (conf.avgLogprob ?? 0) < -0.4
  if (realMistakes > 0 && (longish || lowConf)) {
    hedge =
      'This was a longer / less-clear recording, so automatic checking is less reliable here — treat the notes below as hints to double-check against the reference, not definite corrections.'
  }

  return { accuracyPct: pct, headline, tips, note, hedge }
}
