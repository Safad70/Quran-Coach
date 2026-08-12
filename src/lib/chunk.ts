// Audio utilities for the recitation flow (Web Audio API; no deps).
//  - sliceAt: cut ONE continuous recording at given second-boundaries — powers the
//    "tap Next to mark each ayah" flow (no stop/start gaps).
//  - chunkRecording: auto-split a clip at silences — keeps a long single ayah within
//    Whisper's reliable range.
// Output is 16-bit PCM WAV (Whisper resamples internally).

export interface AudioChunk {
  blob: Blob
  startSec: number
  endSec: number
}

async function decodeMono(blob: Blob): Promise<{ mono: Float32Array; sr: number }> {
  const AC: typeof AudioContext =
    (window as unknown as { AudioContext: typeof AudioContext; webkitAudioContext: typeof AudioContext })
      .AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
  const ctx = new AC()
  let audio: AudioBuffer
  try {
    audio = await ctx.decodeAudioData(await blob.arrayBuffer())
  } finally {
    if (ctx.state !== 'closed') void ctx.close()
  }
  const n = audio.length
  const mono = new Float32Array(n)
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const d = audio.getChannelData(c)
    // in range: mono and d both have length n = audio.length
    for (let i = 0; i < n; i++) mono[i] = mono[i]! + d[i]! / audio.numberOfChannels
  }
  return { mono, sr: audio.sampleRate }
}

/** 16-bit mono PCM WAV. Exported for tests — the header maths (RIFF size,
 *  byte rate, block align) is exactly the kind of thing that breaks silently. */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const n = samples.length
  const buf = new ArrayBuffer(44 + n * 2)
  const view = new DataView(buf)
  const wr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i))
  }
  wr(0, 'RIFF')
  view.setUint32(4, 36 + n * 2, true)
  wr(8, 'WAVE')
  wr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  wr(36, 'data')
  view.setUint32(40, n * 2, true)
  let off = 44
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]!)) // in range: i < n = samples.length
    view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true)
    off += 2
  }
  return new Blob([buf], { type: 'audio/wav' })
}

/** Clamped, monotonic sample ranges for cutting `len` samples at the given
 *  second-boundaries. Pure — exported for tests. */
export function sliceRanges(len: number, sr: number, boundariesSec: number[]): Array<[number, number]> {
  const dur = len / sr
  const cuts = [0, ...boundariesSec.map((b) => Math.max(0, Math.min(dur, b))), dur]
  for (let i = 1; i < cuts.length; i++) if (cuts[i]! < cuts[i - 1]!) cuts[i] = cuts[i - 1]!
  const out: Array<[number, number]> = []
  for (let i = 0; i < cuts.length - 1; i++) {
    out.push([Math.floor(cuts[i]! * sr), Math.floor(cuts[i + 1]! * sr)])
  }
  return out
}

// Cut a recording at the given second-boundaries. Produces exactly
// boundaries.length + 1 clips (so clip index maps cleanly to ayah order;
// any empty/degenerate clip becomes "unheard" downstream).
export async function sliceAt(blob: Blob, boundariesSec: number[]): Promise<Blob[]> {
  const { mono, sr } = await decodeMono(blob)
  return sliceRanges(mono.length, sr, boundariesSec).map(([a, b]) => encodeWav(mono.subarray(a, b), sr))
}

interface ChunkOpts {
  minSilenceSec?: number
  maxChunkSec?: number
  minChunkSec?: number
}

/**
 * The silence-splitting core: RMS framing with an adaptive threshold, split
 * placement at silence midpoints, recursive max-length splitting at the
 * quietest frame, and short-chunk merging. Pure (samples in, sample ranges
 * out) — exported so it can be tested with synthetic buffers; only the
 * decode step needs a browser.
 */
export function chunkSamples(mono: Float32Array, sr: number, opts: ChunkOpts = {}): Array<[number, number]> {
  const minSilenceSec = opts.minSilenceSec ?? 0.35
  const maxChunkSec = opts.maxChunkSec ?? 18
  const minChunkSec = opts.minChunkSec ?? 1.2
  const FRAME_SEC = 0.03

  const n = mono.length

  const frame = Math.max(1, Math.floor(sr * FRAME_SEC))
  const nFrames = Math.floor(n / frame)
  const rms = new Float32Array(nFrames)
  let peak = 0
  for (let f = 0; f < nFrames; f++) {
    let s = 0
    const off = f * frame
    for (let i = 0; i < frame; i++) {
      const v = mono[off + i]! // in range: off + i < nFrames * frame <= n
      s += v * v
    }
    const r = Math.sqrt(s / frame)
    rms[f] = r
    if (r > peak) peak = r
  }
  const thr = Math.max(0.005, peak * 0.06)

  const minSilFrames = Math.max(1, Math.floor(minSilenceSec / FRAME_SEC))
  const splits: number[] = []
  let run = 0
  for (let f = 0; f <= nFrames; f++) {
    const silent = f < nFrames && rms[f]! < thr // in range: f < nFrames checked here
    if (silent) run++
    else {
      if (run >= minSilFrames) splits.push((f - Math.floor(run / 2)) * frame)
      run = 0
    }
  }

  const bounds = Array.from(new Set<number>([0, ...splits, n])).sort((a, b) => a - b)
  const segs: Array<[number, number]> = []
  for (let i = 0; i < bounds.length - 1; i++) segs.push([bounds[i]!, bounds[i + 1]!])

  const maxSamp = Math.floor(maxChunkSec * sr)
  const queue = [...segs]
  const expanded: Array<[number, number]> = []
  while (queue.length) {
    const seg = queue.shift() as [number, number]
    const [a, b] = seg
    if (b - a <= maxSamp) {
      expanded.push(seg)
      continue
    }
    let qf = -1
    let qv = Infinity
    const fa = Math.floor(a / frame) + 1
    const fb = Math.floor(b / frame) - 1
    // in range: f < fb = floor(b / frame) - 1 < nFrames, since b <= n
    for (let f = fa; f < fb; f++) if (rms[f]! < qv) { qv = rms[f]!; qf = f }
    const cut = qf > 0 ? qf * frame : a + Math.floor((b - a) / 2)
    queue.unshift([cut, b])
    queue.unshift([a, cut])
  }
  expanded.sort((x, y) => x[0] - y[0])

  const minSamp = Math.floor(minChunkSec * sr)
  const merged: Array<[number, number]> = []
  for (const [a, b] of expanded) {
    if (merged.length && b - a < minSamp) merged[merged.length - 1]![1] = b // in range: merged.length checked here
    else merged.push([a, b])
  }

  return merged
}

export async function chunkRecording(blob: Blob, opts: ChunkOpts = {}): Promise<AudioChunk[]> {
  const { mono, sr } = await decodeMono(blob)
  return chunkSamples(mono, sr, opts).map(([a, b]) => ({
    blob: encodeWav(mono.subarray(a, b), sr),
    startSec: a / sr,
    endSec: b / sr,
  }))
}
