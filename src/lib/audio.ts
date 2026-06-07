// Reference recitation audio from EveryAyah (per-ayah mp3 files, public).
// URL shape: https://everyayah.com/data/<reciter>/<SSS><AAA>.mp3

export interface Reciter {
  folder: string
  name: string
  style?: string
}

export const RECITERS: Reciter[] = [
  { folder: 'Alafasy_128kbps', name: 'Mishary Alafasy' },
  { folder: 'Husary_128kbps', name: 'Mahmoud Khalil Al-Husary' },
  { folder: 'Minshawy_Murattal_128kbps', name: 'Al-Minshawi', style: 'Murattal' },
  { folder: 'Abdul_Basit_Murattal_128kbps', name: 'Abdul Basit', style: 'Murattal' },
]

const pad3 = (n: number) => String(n).padStart(3, '0')

export function everyAyahUrl(reciterFolder: string, surah: number, ayah: number): string {
  return `https://everyayah.com/data/${reciterFolder}/${pad3(surah)}${pad3(ayah)}.mp3`
}
