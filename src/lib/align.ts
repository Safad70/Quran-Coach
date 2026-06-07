// Word-level alignment between reference and hypothesis token sequences.
// Needleman-Wunsch / Levenshtein edit distance with backtrace, producing
// per-word operations (match / substitution / deletion / insertion) plus WER.
// This is the engine-agnostic correctness core, validated in the spike.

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
  N: number // number of reference words
  wer: number
}

export function align(ref: string[], hyp: string[]): AlignResult {
  const n = ref.length
  const m = hyp.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = 0; i <= n; i++) dp[i][0] = i
  for (let j = 0; j <= m; j++) dp[0][j] = j
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1
      dp[i][j] = Math.min(dp[i - 1][j - 1] + cost, dp[i - 1][j] + 1, dp[i][j - 1] + 1)
    }
  }

  const ops: Op[] = []
  let i = n
  let j = m
  let M = 0
  let S = 0
  let D = 0
  let I = 0
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1
      if (dp[i][j] === dp[i - 1][j - 1] + cost) {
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
    if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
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

  const N = n
  const wer = N ? (S + D + I) / N : 0
  return { ops, M, S, D, I, N, wer }
}
