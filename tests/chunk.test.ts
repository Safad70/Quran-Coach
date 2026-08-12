// Checks for the pure audio-chunking core (src/lib/chunk.ts) with synthetic
// buffers — no Web Audio, no browser. Only decodeMono needs a real AudioContext;
// everything under test here is samples-in, ranges-out.

import { describe, expect, it } from 'vitest'
import { chunkSamples, encodeWav, sliceRanges } from '../src/lib/chunk'

const SR = 16000

function tone(sec: number, amp = 0.5, freq = 440): Float32Array {
  const n = Math.round(sec * SR)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SR)
  return out
}

function silence(sec: number): Float32Array {
  return new Float32Array(Math.round(sec * SR))
}

function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0))
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

/** Chunks must tile [0, n] left to right with no gaps and no overlaps. */
function expectContiguousCover(chunks: Array<[number, number]>, n: number) {
  expect(chunks.length).toBeGreaterThan(0)
  expect(chunks[0]![0]).toBe(0)
  expect(chunks[chunks.length - 1]![1]).toBe(n)
  for (let i = 1; i < chunks.length; i++) expect(chunks[i]![0]).toBe(chunks[i - 1]![1])
}

// -------------------------------------------------------------- chunkSamples
describe('chunkSamples', () => {
  it('splits two bursts at the silence between them', () => {
    const mono = concat(tone(2), silence(0.5), tone(2))
    const chunks = chunkSamples(mono, SR)
    expect(chunks.length).toBe(2)
    expectContiguousCover(chunks, mono.length)
    // The split lands inside the silent gap (samples 32000..40000), not in a burst.
    const cut = chunks[0]![1]
    expect(cut).toBeGreaterThanOrEqual(2 * SR)
    expect(cut).toBeLessThanOrEqual(2.5 * SR)
  })

  it('recursively splits a 30 s continuous tone so every chunk is <= maxChunkSec', () => {
    // Continuously voiced — never dips below the silence threshold — but with a
    // few quieter frames, which is where the recursive splitter should cut.
    const FRAME = Math.floor(SR * 0.03)
    const nFrames = 1000 // 30 s of 30 ms frames
    const mono = new Float32Array(nFrames * FRAME)
    const inDip = (f: number) => [166, 333, 500, 666, 833].some((d) => Math.abs(f - d) <= 1)
    for (let i = 0; i < mono.length; i++) {
      const amp = inDip(Math.floor(i / FRAME)) ? 0.15 : 0.5
      mono[i] = amp * Math.sin((2 * Math.PI * 440 * i) / SR)
    }

    const chunks = chunkSamples(mono, SR, { maxChunkSec: 18 })
    expect(chunks.length).toBeGreaterThanOrEqual(2) // 30 s cannot stay in one piece
    expectContiguousCover(chunks, mono.length)
    for (const [a, b] of chunks) expect(b - a).toBeLessThanOrEqual(18 * SR)
  })

  it('merges a fragment shorter than minChunkSec into the previous chunk', () => {
    // 2 s burst, real silence, then a 0.5 s tail: the tail's segment is well
    // under the default minChunkSec of 1.2 s, so it must fold into the previous
    // chunk instead of becoming a useless sliver.
    const mono = concat(tone(2), silence(0.4), tone(0.5))
    const chunks = chunkSamples(mono, SR)
    expect(chunks).toEqual([[0, mono.length]])

    // Same audio with a smaller minChunkSec keeps the split — the merge is the
    // option's doing, not an accident of the silence detector.
    const kept = chunkSamples(mono, SR, { minChunkSec: 0.5 })
    expect(kept.length).toBe(2)
    expectContiguousCover(kept, mono.length)
  })

  it('silence-only input produces sane output', () => {
    const mono = silence(2)
    const chunks = chunkSamples(mono, SR)
    for (const [a, b] of chunks) {
      expect(a).toBeGreaterThanOrEqual(0)
      expect(b).toBeGreaterThan(a)
      expect(b).toBeLessThanOrEqual(mono.length)
    }
    expectContiguousCover(chunks, mono.length)
  })

  it('empty input does not crash', () => {
    expect(chunkSamples(new Float32Array(0), SR)).toEqual([])
  })
})

// ----------------------------------------------------------------- encodeWav
describe('encodeWav', () => {
  it('writes a correct 16-bit mono PCM header and clamps full-scale samples', async () => {
    const samples = new Float32Array([0, 1, -1, 2, -2]) // includes out-of-range values
    const n = samples.length
    const blob = encodeWav(samples, SR)
    expect(blob.size).toBe(44 + n * 2)

    const view = new DataView(await blob.arrayBuffer())
    const tag = (off: number) =>
      String.fromCharCode(view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3))

    expect(tag(0)).toBe('RIFF')
    expect(view.getUint32(4, true)).toBe(36 + n * 2) // RIFF chunk size
    expect(tag(8)).toBe('WAVE')
    expect(view.getUint16(20, true)).toBe(1) // PCM format
    expect(view.getUint16(22, true)).toBe(1) // mono
    expect(view.getUint32(24, true)).toBe(SR) // sample rate
    expect(view.getUint32(28, true)).toBe(SR * 2) // byte rate
    expect(view.getUint16(32, true)).toBe(2) // block align
    expect(view.getUint16(34, true)).toBe(16) // bits per sample
    expect(tag(36)).toBe('data')
    expect(view.getUint32(40, true)).toBe(n * 2) // data size

    // Samples: silence is zero, ±1 hits full scale, beyond ±1 clamps — no
    // int16 overflow wrapping loud audio into noise.
    expect(view.getInt16(44, true)).toBe(0)
    expect(view.getInt16(46, true)).toBe(0x7fff)
    expect(view.getInt16(48, true)).toBe(-0x8000)
    expect(view.getInt16(50, true)).toBe(0x7fff)
    expect(view.getInt16(52, true)).toBe(-0x8000)
  })
})

// ---------------------------------------------------------------- sliceRanges
describe('sliceRanges', () => {
  const LEN = 10 * SR // 10 s

  it('produces exactly boundaries.length + 1 ranges', () => {
    expect(sliceRanges(LEN, SR, []).length).toBe(1)
    expect(sliceRanges(LEN, SR, [3, 6]).length).toBe(3)
    expect(sliceRanges(LEN, SR, [3, 6])).toEqual([
      [0, 3 * SR],
      [3 * SR, 6 * SR],
      [6 * SR, LEN],
    ])
  })

  it('clamps out-of-range boundaries into [0, duration]', () => {
    // Still boundaries.length + 1 ranges — the degenerate ones are empty, and
    // downstream turns an empty clip into "unheard" rather than shifting ayahs.
    expect(sliceRanges(LEN, SR, [-5, 20])).toEqual([
      [0, 0],
      [0, LEN],
      [LEN, LEN],
    ])
  })

  it('forces out-of-order boundaries monotonic', () => {
    expect(sliceRanges(LEN, SR, [6, 3])).toEqual([
      [0, 6 * SR],
      [6 * SR, 6 * SR],
      [6 * SR, LEN],
    ])
  })
})
