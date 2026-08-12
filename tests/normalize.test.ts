// Checks for Arabic normalization (src/lib/normalize.ts) — the layer every
// diff, follow and locate result stands on. These pin the documented
// regressions; the fixtures are real Quran.com script data, not paraphrases.

import { describe, expect, it } from 'vitest'
import { hypTokens, normalizeAr, toks } from '../src/lib/normalize'

// ------------------------------------------------- the double-ya collapse fix
describe('double-ya collapse (the يئوده regression)', () => {
  it('يئوده does not become ييوده', () => {
    // The file's header documents this fix: mapping ئ -> ي was producing
    // يئوده -> ييوده on rare words (2:255 وَلَا يَئُودُهُ). The doubled letter
    // created by the hamza mapping must collapse.
    expect(normalizeAr('يئوده')).not.toContain('يي')
    expect(normalizeAr('يئوده')).toBe('يوده')
  })

  it('different hamza carriers converge on the same normal form', () => {
    // An ASR engine may seat the hamza on waw instead of ya; after folding and
    // collapsing, both spellings must compare equal or the word is a false sub.
    expect(normalizeAr('يؤوده')).toBe(normalizeAr('يئوده'))
  })
})

// ---------------------------------------------------------- hamza-form folding
describe('hamza-form folding', () => {
  it('آ أ إ ٱ all fold to bare alef', () => {
    expect(normalizeAr('آمن')).toBe('امن')
    expect(normalizeAr('أنعمت')).toBe('انعمت')
    expect(normalizeAr('إياك')).toBe('اياك')
    expect(normalizeAr('ٱلحمد')).toBe('الحمد')
  })
  it('ؤ folds to و', () => {
    expect(normalizeAr('مؤمن')).toBe('مومن')
  })
  it('ئ folds to ي', () => {
    expect(normalizeAr('ذئب')).toBe('ذيب')
  })
  it('ى (alef maqsura) folds to ي', () => {
    expect(normalizeAr('موسى')).toBe('موسي')
  })
  it('ة (ta marbuta) folds to ه', () => {
    expect(normalizeAr('رحمة')).toBe('رحمه')
  })
  it('bare ء is dropped', () => {
    expect(normalizeAr('جاء')).toBe('جا')
    expect(normalizeAr('السماء')).toBe('السما')
  })
})

// ---------------------------------------------------------- diacritic stripping
describe('diacritic stripping', () => {
  it('a fully-vocalized word equals its bare form', () => {
    expect(normalizeAr('بِسْمِ')).toBe('بسم')
    expect(normalizeAr('الْحَمْدُ لِلَّهِ')).toBe(normalizeAr('الحمد لله'))
  })
  it('the vocalized basmala normalizes to the bare basmala', () => {
    expect(normalizeAr('بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ')).toBe('بسم الله الرحمن الرحيم')
  })
})

// ------------------------------------------------------- uthmani vs imlaei
describe('uthmani and imlaei scripts do NOT normalize alike', () => {
  // Real Quran.com fields (text_uthmani / text_imlaei), not approximations.
  // Uthmani writes some full alefs as the combining superscript alef U+0670
  // (often with a tatweel carrier), and normalization strips it — so a whole
  // letter vanishes from the uthmani side. This is exactly why the app diffs
  // ASR output against text_imlaei, never text_uthmani.
  const UTHMANI_1_2 = 'ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَـٰلَمِينَ'
  const IMLAEI_1_2 = 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ'
  const UTHMANI_1_4 = 'مَـٰلِكِ يَوْمِ ٱلدِّينِ'
  const IMLAEI_1_4 = 'مَالِكِ يَوْمِ الدِّينِ'

  it('1:2 — the two scripts of the same verse normalize differently', () => {
    expect(normalizeAr(UTHMANI_1_2)).not.toBe(normalizeAr(IMLAEI_1_2))
    // uthmani loses the alef of العالمين to the superscript-alef strip…
    expect(normalizeAr(UTHMANI_1_2)).toBe('الحمد لله رب العلمين')
    // …while imlaei keeps it, matching what an ASR engine actually writes.
    expect(normalizeAr(IMLAEI_1_2)).toBe('الحمد لله رب العالمين')
  })

  it('1:4 — مالك degrades to ملك on the uthmani side', () => {
    expect(normalizeAr(UTHMANI_1_4)).toBe('ملك يوم الدين')
    expect(normalizeAr(IMLAEI_1_4)).toBe('مالك يوم الدين')
  })

  it('1:3 — الرحمن strips its superscript alef in BOTH scripts', () => {
    // الرحمن is conventionally spelled with the dagger alef even in imlaei, so
    // this one word happens to agree across scripts — the divergence comes from
    // words like العالمين where imlaei writes a full alef. Pinned so nobody
    // "simplifies" the imlaei rule away after spot-checking only الرحمن.
    const UTHMANI_1_3 = 'ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ'
    const IMLAEI_1_3 = 'الرَّحْمَٰنِ الرَّحِيمِ'
    expect(normalizeAr(UTHMANI_1_3)).toBe('الرحمن الرحيم')
    expect(normalizeAr(IMLAEI_1_3)).toBe('الرحمن الرحيم')
  })
})

// ------------------------------------------------------------------ tokenizing
describe('toks', () => {
  it('splits on whitespace after normalization', () => {
    expect(toks('بِسْمِ اللَّهِ')).toEqual(['بسم', 'الله'])
  })
  it('empty and whitespace-only input yield no tokens', () => {
    expect(toks('')).toEqual([])
    expect(toks('   ')).toEqual([])
  })
  it('collapses runs of whitespace', () => {
    expect(toks('  بسم   الله ')).toEqual(['بسم', 'الله'])
  })
  it('non-Arabic characters separate rather than join tokens', () => {
    expect(toks('بسم x123 الله')).toEqual(['بسم', 'الله'])
  })
})

// ------------------------------------------------- Whisper hallucination filter
describe('hypTokens drops the Whisper hallucination stoplist', () => {
  it('the subtitle-credit phrase is removed entirely', () => {
    // "ترجمة نانسي قنقر" is what Whisper hears in silence.
    expect(hypTokens('ترجمة نانسي قنقر')).toEqual([])
  })
  it('a real word mixed with filler keeps only the real word', () => {
    expect(hypTokens('الحمد شكرا')).toEqual(['الحمد'])
  })
  it('the stoplist matches on normalized forms (tanwin, ة/ه)', () => {
    expect(hypTokens('شكراً')).toEqual([])
    expect(hypTokens('ترجمه')).toEqual([])
  })
})
