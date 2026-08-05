// Quran.com API v4 client (browser fetch). Public API with CORS; the 403 we hit
// in the spike was urllib's default User-Agent — browsers are fine.
//
// We keep BOTH scripts per verse: text_imlaei (for diffing against ASR output)
// and text_uthmani (for beautiful display). Never diff against uthmani.
//
// Per-word meanings cost nothing: the API already returns `translation` and
// `transliteration` on every word by default (measured — Al-Baqarah is 286 KB with
// or without `language=en`). The old client simply discarded them in mapVerse.

const API = 'https://api.quran.com/api/v4'
const VERSE_FIELDS =
  'fields=text_imlaei,text_uthmani,text_uthmani_tajweed&words=true&word_fields=text_uthmani,text_imlaei'

/** Word-by-word recitation audio lives here; `audio_url` is a relative path. */
const WORD_AUDIO_BASE = 'https://audio.qurancdn.com/'

export interface Chapter {
  id: number
  name_simple: string
  name_arabic: string
  translated_name: string
  verses_count: number
}

export interface Word {
  position: number
  text_uthmani: string
  text_imlaei: string
  /** English gloss for this word, e.g. "In (the) name". */
  translation?: string
  /** e.g. "bis'mi" */
  transliteration?: string
  audioUrl?: string
}

export interface Verse {
  verse_key: string
  text_imlaei: string
  text_uthmani: string
  text_uthmani_tajweed: string
  words: Word[]
  /** Present only when a translation was requested. */
  translation?: string
}

export interface TranslationOption {
  id: number
  name: string
  author: string
}

/**
 * English translations this API actually serves — verified against
 * /resources/translations. Note that "The Clear Quran" (Khattab, id 131) is NOT
 * available here despite being widely referenced; requesting it silently returns
 * no translation at all.
 */
export const TRANSLATIONS: TranslationOption[] = [
  { id: 20, name: 'Saheeh International', author: 'Saheeh International' },
  { id: 85, name: 'Abdel Haleem', author: 'M.A.S. Abdel Haleem' },
  { id: 19, name: 'Pickthall', author: 'M. Pickthall' },
  { id: 22, name: 'Yusuf Ali', author: 'A. Yusuf Ali' },
  { id: 84, name: 'Taqi Usmani', author: 'Mufti Taqi Usmani' },
  { id: 203, name: 'Hilali & Khan', author: 'Al-Hilali & Khan' },
]

export const DEFAULT_TRANSLATION = 20

// Several translations embed footnote markup, e.g.
// `Allāh,<sup foot_note=195932>1</sup> the Entirely Merciful`. There is nowhere
// sensible to show a footnote inline, so strip tags and leave the prose.
export function cleanTranslation(html: string): string {
  return html
    .replace(/<sup\b[^>]*>.*?<\/sup>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function mapVerse(v: Record<string, any>): Verse {
  const translation = Array.isArray(v.translations) && v.translations.length ? v.translations[0]?.text : undefined
  return {
    verse_key: v.verse_key,
    text_imlaei: v.text_imlaei,
    text_uthmani: v.text_uthmani,
    text_uthmani_tajweed: v.text_uthmani_tajweed ?? v.text_uthmani,
    translation: typeof translation === 'string' ? cleanTranslation(translation) : undefined,
    words: (v.words as Record<string, any>[])
      .filter((w) => w.char_type_name === 'word')
      .map((w) => ({
        position: w.position,
        text_uthmani: w.text_uthmani ?? '',
        text_imlaei: w.text_imlaei ?? '',
        translation: w.translation?.text || undefined,
        transliteration: w.transliteration?.text || undefined,
        audioUrl: w.audio_url ? WORD_AUDIO_BASE + w.audio_url : undefined,
      })),
  }
}

export async function getChapters(): Promise<Chapter[]> {
  const res = await fetch(`${API}/chapters?language=en`)
  if (!res.ok) throw new Error(`chapters: HTTP ${res.status}`)
  const data = await res.json()
  return (data.chapters as Record<string, any>[]).map((c) => ({
    id: c.id,
    name_simple: c.name_simple,
    name_arabic: c.name_arabic,
    translated_name: c.translated_name?.name ?? '',
    verses_count: c.verses_count,
  }))
}

const translationParam = (id?: number) => (id ? `&translations=${id}` : '')

export async function getVerse(verseKey: string, translationId?: number): Promise<Verse> {
  const res = await fetch(`${API}/verses/by_key/${verseKey}?${VERSE_FIELDS}&language=en${translationParam(translationId)}`)
  if (!res.ok) throw new Error(`verse ${verseKey}: HTTP ${res.status}`)
  return mapVerse((await res.json()).verse)
}

// Whole surah, paginated (per_page max 50).
export async function getChapterVerses(chapter: number, translationId?: number): Promise<Verse[]> {
  const out: Verse[] = []
  let page = 1
  for (;;) {
    const res = await fetch(
      `${API}/verses/by_chapter/${chapter}?${VERSE_FIELDS}&language=en${translationParam(translationId)}&per_page=50&page=${page}`,
    )
    if (!res.ok) throw new Error(`chapter ${chapter}: HTTP ${res.status}`)
    const data = await res.json()
    for (const v of data.verses as Record<string, any>[]) out.push(mapVerse(v))
    const next = data.pagination?.next_page
    if (!next) break
    page = next
  }
  return out
}
