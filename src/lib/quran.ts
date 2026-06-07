// Quran.com API v4 client (browser fetch). Public API with CORS; the 403 we hit
// in the spike was urllib's default User-Agent — browsers are fine.
//
// We keep BOTH scripts per verse: text_imlaei (for diffing against ASR output)
// and text_uthmani (for beautiful display). Never diff against uthmani.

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
}

export interface Verse {
  verse_key: string
  text_imlaei: string
  text_uthmani: string
  text_uthmani_tajweed: string
  words: Word[]
}

function mapVerse(v: Record<string, any>): Verse {
  return {
    verse_key: v.verse_key,
    text_imlaei: v.text_imlaei,
    text_uthmani: v.text_uthmani,
    text_uthmani_tajweed: v.text_uthmani_tajweed ?? v.text_uthmani,
    words: (v.words as Record<string, any>[])
      .filter((w) => w.char_type_name === 'word')
      .map((w) => ({
        position: w.position,
        text_uthmani: w.text_uthmani ?? '',
        text_imlaei: w.text_imlaei ?? '',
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

export async function getVerse(verseKey: string): Promise<Verse> {
  const res = await fetch(`${API}/verses/by_key/${verseKey}?${VERSE_FIELDS}`)
  if (!res.ok) throw new Error(`verse ${verseKey}: HTTP ${res.status}`)
  return mapVerse((await res.json()).verse)
}

// Whole surah, paginated (per_page max 50).
export async function getChapterVerses(chapter: number): Promise<Verse[]> {
  const out: Verse[] = []
  let page = 1
  for (;;) {
    const res = await fetch(`${API}/verses/by_chapter/${chapter}?${VERSE_FIELDS}&per_page=50&page=${page}`)
    if (!res.ok) throw new Error(`chapter ${chapter}: HTTP ${res.status}`)
    const data = await res.json()
    for (const v of data.verses as Record<string, any>[]) out.push(mapVerse(v))
    const next = data.pagination?.next_page
    if (!next) break
    page = next
  }
  return out
}
