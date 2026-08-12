// Word-level alignment between reference and hypothesis token sequences.
// Needleman-Wunsch / Levenshtein edit distance with backtrace, producing
// per-word operations (match / substitution / deletion / insertion) plus WER.
// This is the engine-agnostic correctness core, validated in the spike.
//
// Two modes share one DP table:
//   align()       global — the reciter was expected to say the WHOLE reference,
//                 so an unspoken tail is genuinely missed. Used for grading.
//   alignPrefix() free end gaps on the reference — the hypothesis is a prefix of
//                 what is still to come, so an unreached tail costs nothing.
//                 Used for live following.

export type OpType = 'ok' | 'sub' | 'del' | 'ins'

export interface Op {
  type: OpType
  ref?: string // present for ok / sub / del
  hyp?: string // present for ok / sub / ins
}

export interface AlignResult {
  ops: Op[]
  M: number // matches
  S: number // substitutions (wrong word)
  D: number // deletions (skipped/missed word)
  I: number // insertions (extra word)
  N: number // number of reference words covered by the alignment
  wer: number
}

function editMatrix(ref: string[], hyp: string[]): number[][] {
  const n = ref.length
  const m = hyp.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = 0; i <= n; i++) dp[i]![0] = i
  for (let j = 0; j <= m; j++) dp[0]![j] = j
  for (let i = 1; i <= n; i++) {
    // in range: dp has n+1 rows of m+1 entries, built just above
    const prev = dp[i - 1]!
    const row = dp[i]!
    for (let j = 1; j <= m; j++) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1
      row[j] = Math.min(prev[j - 1]! + cost, prev[j]! + 1, row[j - 1]! + 1)
    }
  }
  return dp
}

function backtrace(dp: number[][], ref: string[], hyp: string[], endI: number, endJ: number): AlignResult {
  const ops: Op[] = []
  let i = endI
  let j = endJ
  let M = 0
  let S = 0
  let D = 0
  let I = 0
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1
      // in range: 0 < i <= endI <= ref.length, 0 < j <= endJ <= hyp.length, and
      // dp is the (ref.length+1) x (hyp.length+1) matrix from editMatrix
      if (dp[i]![j] === dp[i - 1]![j - 1]! + cost) {
        if (cost === 0) {
          ops.push({ type: 'ok', ref: ref[i - 1], hyp: hyp[j - 1] })
          M++
        } else {
          ops.push({ type: 'sub', ref: ref[i - 1], hyp: hyp[j - 1] })
          S++
        }
        i--
        j--
        continue
      }
    }
    if (i > 0 && dp[i]![j] === dp[i - 1]![j]! + 1) {
      ops.push({ type: 'del', ref: ref[i - 1] })
      D++
      i--
      continue
    }
    ops.push({ type: 'ins', hyp: hyp[j - 1] })
    I++
    j--
  }
  ops.reverse()

  const N = endI
  const wer = N ? (S + D + I) / N : 0
  return { ops, M, S, D, I, N, wer }
}

export function align(ref: string[], hyp: string[]): AlignResult {
  return backtrace(editMatrix(ref, hyp), ref, hyp, ref.length, hyp.length)
}

/**
 * Alignment with FREE END GAPS on the reference: the hypothesis is treated as a
 * prefix of `ref`, and reference words past the end of the alignment are simply
 * not reached (no deletion cost). `N` reports how many reference words the
 * hypothesis actually covered.
 *
 * Ties are broken toward the LONGEST reference prefix. This matters: when a live
 * segment starts mid-phrase, "two substitutions" and "two deletions then two
 * matches" cost the same, and only the longer reading recovers the reciter's
 * true position. A minimum-cost prefix can never end in a deletion (dropping it
 * would cost less), so preferring the longer prefix never invents trailing
 * misses.
 */
export function alignPrefix(ref: string[], hyp: string[]): AlignResult {
  const dp = editMatrix(ref, hyp)
  const m = hyp.length
  let best = 0
  // in range: dp has ref.length+1 rows of hyp.length+1 entries, and best <= i
  for (let i = 1; i <= ref.length; i++) if (dp[i]![m]! <= dp[best]![m]!) best = i
  return backtrace(dp, ref, hyp, best, m)
}
