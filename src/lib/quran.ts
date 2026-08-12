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

/** Ayah number of a verse — `"2:255"` → 255. */
export const ayahOf = (v: Verse) => Number(v.verse_key.split(':')[1])

// What the API actually sends, typed as consumed. These exist so a Quran.com
// shape change becomes a compile error at this boundary instead of NaN or a
// blank gloss surfacing somewhere far away in the UI.
interface ApiWord {
  char_type_name: string
  position: number
  text_uthmani?: string
  text_imlaei?: string
  translation?: { text?: string }
  transliteration?: { text?: string }
}

interface ApiVerse {
  verse_key: string
  text_imlaei: string
  text_uthmani: string
  text_uthmani_tajweed?: string
  words: ApiWord[]
  translations?: Array<{ text?: string }>
}

interface ApiChapter {
  id: number
  name_simple: string
  name_arabic: string
  translated_name?: { name?: string }
  verses_count: number
}

interface ApiVersesPage {
  verses: ApiVerse[]
  pagination?: { next_page?: number | null; total_pages?: number }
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

function mapVerse(v: ApiVerse): Verse {
  const translation = v.translations?.[0]?.text
  return {
    verse_key: v.verse_key,
    text_imlaei: v.text_imlaei,
    text_uthmani: v.text_uthmani,
    text_uthmani_tajweed: v.text_uthmani_tajweed ?? v.text_uthmani,
    translation: typeof translation === 'string' ? cleanTranslation(translation) : undefined,
    words: v.words
      .filter((w) => w.char_type_name === 'word')
      .map((w) => ({
        position: w.position,
        text_uthmani: w.text_uthmani ?? '',
        text_imlaei: w.text_imlaei ?? '',
        translation: w.translation?.text || undefined,
        transliteration: w.transliteration?.text || undefined,
      })),
  }
}

export async function getChapters(): Promise<Chapter[]> {
  const res = await fetch(`${API}/chapters?language=en`)
  if (!res.ok) throw new Error(`chapters: HTTP ${res.status}`)
  const data = (await res.json()) as { chapters: ApiChapter[] }
  return data.chapters.map((c) => ({
    id: c.id,
    name_simple: c.name_simple,
    name_arabic: c.name_arabic,
    translated_name: c.translated_name?.name ?? '',
    verses_count: c.verses_count,
  }))
}

const translationParam = (id?: number) => (id ? `&translations=${id}` : '')

// Quran text is immutable, so a fetched surah never goes stale: toggling the
// translation back, or revisiting a surah, should be instant and free.
const surahCache = new Map<string, Verse[]>()

// Whole surah, paginated (per_page max 50). Page 1 reveals total_pages, and the
// rest are fetched concurrently — Al-Baqarah is 6 pages, and serially that was
// 2-5 s of "Loading surah…" on mobile.
export async function getChapterVerses(chapter: number, translationId?: number, signal?: AbortSignal): Promise<Verse[]> {
  const cacheKey = `${chapter}:${translationId ?? 0}`
  const cached = surahCache.get(cacheKey)
  if (cached) return cached

  const fetchPage = async (page: number): Promise<ApiVersesPage> => {
    const res = await fetch(
      `${API}/verses/by_chapter/${chapter}?${VERSE_FIELDS}&language=en${translationParam(translationId)}&per_page=50&page=${page}`,
      { signal },
    )
    if (!res.ok) throw new Error(`chapter ${chapter}: HTTP ${res.status}`)
    return (await res.json()) as ApiVersesPage
  }

  const first = await fetchPage(1)
  const pages = [first]
  const totalPages = first.pagination?.total_pages
  if (totalPages && totalPages > 1) {
    pages.push(...(await Promise.all(Array.from({ length: totalPages - 1 }, (_, i) => fetchPage(i + 2)))))
  } else {
    // total_pages missing (API variance): fall back to walking next_page.
    let next = first.pagination?.next_page
    while (next) {
      const p = await fetchPage(next)
      pages.push(p)
      next = p.pagination?.next_page
    }
  }

  const verses = pages.flatMap((p) => p.verses.map(mapVerse))
  surahCache.set(cacheKey, verses)
  return verses
}
