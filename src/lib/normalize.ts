// Arabic normalization for comparing recitation transcripts against verse text.
// Ported 1:1 from the validated spike (run_spike.py), with the double-ya fix
// (ئ -> ي was producing يئوده -> ييوده on rare words) folded in.
//
// IMPORTANT: apply the SAME normalization to both the reference (Quran.com
// text_imlaei) and the hypothesis (ASR output) before diffing. Diff against
// imlaei, never uthmani — uthmani uses a superscript alef that normalization
// strips, manufacturing false errors.

// harakat/tanwin, superscript alef, quranic annotation + waqf marks, tatweel
const DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g

export function normalizeAr(text: string): string {
  if (!text) return ''
  let t = text.replace(DIACRITICS, '')
  t = t.replace(/[آأإٱٲٳ]/g, 'ا') // آأإ ٱ ... -> ا
  t = t.replace(/ؤ/g, 'و')   // ؤ -> و
  t = t.replace(/ئ/g, 'ي')   // ئ -> ي
  t = t.replace(/ى/g, 'ي')   // ى (alef maqsura) -> ي
  t = t.replace(/ة/g, 'ه')   // ة (ta marbuta) -> ه
  t = t.replace(/ء/g, '')         // drop bare hamza ء
  t = t.replace(/([اوي])\1+/g, '$1') // collapse alef/waw/ya doubled by hamza mapping
  t = t.replace(/[^ا-ي\s]/g, ' ')         // keep arabic letters + whitespace only
  t = t.replace(/\s+/g, ' ').trim()
  return t
}

export function toks(text: string): string[] {
  const n = normalizeAr(text)
  return n ? n.split(' ') : []
}

// Common Whisper-Arabic hallucinations on silence/noise (e.g. the "ترجمة نانسي
// قنقر" subtitle-credit phrase, "شكراً", subscribe/credits filler). Strip them
// from ASR output before diffing so empty/quiet clips don't invent "extra words".
const HALLUCINATIONS = new Set(
  [
    'ترجمة', 'ترجمه', 'الترجمة', 'نانسي', 'قنقر', 'شكرا', 'شكراً', 'اشتركوا',
    'اشتراك', 'القناة', 'تابعونا', 'المهندس', 'الفيديو', 'يوتيوب', 'الحلقة', 'مشاهدة',
  ].map((w) => normalizeAr(w)),
)

// Hypothesis tokens with hallucination filler removed.
export function hypTokens(text: string): string[] {
  return toks(text).filter((t) => t.length > 0 && !HALLUCINATIONS.has(t))
}
