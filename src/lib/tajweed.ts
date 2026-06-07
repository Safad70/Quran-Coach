// Parse Quran.com `text_uthmani_tajweed` inline markup into coloured runs.
// Example markup:
//   بِسْمِ <tajweed class=ham_wasl>ٱ</tajweed>للَّهِ … <span class=end>١</span>

export interface TajweedRun {
  text: string
  rule?: string
}

export interface TajweedRule {
  color: string
  label: string
}

// Quran.com tajweed classes → colour + readable label.
export const TAJWEED_RULES: Record<string, TajweedRule> = {
  ham_wasl: { color: '#9aa0a6', label: 'Hamzat al-waṣl (silent)' },
  laam_shamsiyah: { color: '#9aa0a6', label: 'Sun lām (silent)' },
  slnt: { color: '#9aa0a6', label: 'Silent' },
  madda_normal: { color: '#d9a300', label: 'Madd — natural' },
  madda_permissible: { color: '#e07b39', label: 'Madd — permissible' },
  madda_obligatory: { color: '#e2562a', label: 'Madd — obligatory' },
  madda_necessary: { color: '#d32f2f', label: 'Madd — necessary' },
  ghunnah: { color: '#1a936f', label: 'Ghunnah (nasal)' },
  qalaqah: { color: '#2563eb', label: 'Qalqalah (echo)' },
  ikhfa: { color: '#7c3aed', label: 'Ikhfāʾ' },
  ikhfa_shafawi: { color: '#7c3aed', label: 'Ikhfāʾ shafawī' },
  iqlab: { color: '#0891b2', label: 'Iqlāb' },
  idgham_ghunnah: { color: '#0d9488', label: 'Idghām w/ ghunnah' },
  idgham_wo_ghunnah: { color: '#0d9488', label: 'Idghām w/o ghunnah' },
  idgham_shafawi: { color: '#0d9488', label: 'Idghām shafawī' },
  idgham_mutajanisayn: { color: '#0d9488', label: 'Idghām mutajānisayn' },
  idgham_mutaqaribayn: { color: '#0d9488', label: 'Idghām mutaqāribayn' },
}

const END_SPAN = /<span class=end>[\s\S]*?<\/span>/g
const TAJWEED_TAG = /<tajweed class=([a-z_]+)>([\s\S]*?)<\/tajweed>/g

export function parseTajweed(markup: string): TajweedRun[] {
  if (!markup) return []
  const s = markup.replace(END_SPAN, '')
  const runs: TajweedRun[] = []
  let last = 0
  let m: RegExpExecArray | null
  TAJWEED_TAG.lastIndex = 0
  while ((m = TAJWEED_TAG.exec(s)) !== null) {
    if (m.index > last) runs.push({ text: s.slice(last, m.index) })
    runs.push({ text: m[2], rule: m[1] })
    last = TAJWEED_TAG.lastIndex
  }
  if (last < s.length) runs.push({ text: s.slice(last) })
  return runs.filter((r) => r.text.length > 0)
}

export function tajweedColor(rule?: string): string | undefined {
  return rule ? (TAJWEED_RULES[rule]?.color ?? '#475569') : undefined
}
