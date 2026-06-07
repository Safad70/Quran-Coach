#!/usr/bin/env python3
"""
DISCRIMINATING TEST — does Whisper "snap" a wrong word back to the canonical verse?

We splice a FOREIGN word into a correct Al-Fatiha recitation, transcribe it, and check:
  - wrong word SURVIVES in the transcript  -> good: word-ASR detects real mistakes
  - wrong word AUTO-CORRECTED to canonical  -> bad: false negative; need phoneme/alignment engine

Method: get Whisper word timestamps for the target verse (1:2) and a donor verse (1:3),
cut a donor word, and ffmpeg-splice it in place of a target word. Then transcribe the result.
"""
import json, subprocess, sys
sys.path.insert(0, "/root/quran-coach/spike")
import run_spike as r

AUDIO = r.AUDIO
WORK = AUDIO / "splice"; WORK.mkdir(exist_ok=True)

def groq_words(path):
    """Transcribe with verbose_json + word timestamps."""
    cmd = ["curl", "-sS", "--max-time", "90",
           "https://api.groq.com/openai/v1/audio/transcriptions",
           "-H", f"Authorization: Bearer {r.GROQ_KEY}",
           "-F", f"file=@{path}", "-F", "model=whisper-large-v3",
           "-F", "language=ar", "-F", "temperature=0",
           "-F", "response_format=verbose_json",
           "-F", "timestamp_granularities[]=word"]
    out = subprocess.run(cmd, capture_output=True, text=True).stdout
    try:
        d = json.loads(out)
    except Exception:
        print("  verbose_json parse failed:", out[:300]); return []
    words = d.get("words")
    if not words and "segments" in d:                      # fallback
        words = [w for s in d["segments"] for w in s.get("words", [])]
    return words or []

def find(words, norm):
    for w in words:
        if r.normalize_ar(w.get("word", "")) == norm:
            return w
    return None

def seg(src, dst, start, end):
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", str(start), "-to", str(end),
                    "-i", str(src), str(dst)], capture_output=True, text=True)

def concat_n(parts, dst):
    inputs = []
    for p in parts: inputs += ["-i", str(p)]
    n = len(parts)
    filt = "".join(f"[{i}:a]" for i in range(n)) + f"concat=n={n}:v=0:a=1[o]"
    subprocess.run(["ffmpeg", "-y", "-v", "error", *inputs,
                    "-filter_complex", filt, "-map", "[o]", str(dst)],
                   capture_output=True, text=True)

def splice(tgt, donor, tw_word, dw_word, dur, tag):
    parts = []
    if tw_word["start"] > 0.03:
        h = WORK / f"{tag}_h.mp3"; seg(tgt, h, 0, tw_word["start"]); parts.append(h)
    m = WORK / f"{tag}_m.mp3"; seg(donor, m, dw_word["start"], dw_word["end"]); parts.append(m)
    if dur - tw_word["end"] > 0.03:
        t = WORK / f"{tag}_t.mp3"; seg(tgt, t, tw_word["end"], dur); parts.append(t)
    out = WORK / f"{tag}.mp3"; concat_n(parts, out); return out

def main():
    r.download(r.everyayah_url("Alafasy_128kbps", 1, 2), AUDIO / "001002_alafasy.mp3")  # الحمد لله رب العالمين
    r.download(r.everyayah_url("Alafasy_128kbps", 1, 3), AUDIO / "001003_alafasy.mp3")  # الرحمن الرحيم
    tgt = AUDIO / "001002_alafasy.mp3"; donor = AUDIO / "001003_alafasy.mp3"
    dur = r.ffprobe_dur(tgt)

    tw = groq_words(tgt); dw = groq_words(donor)
    print("target 1:2 words:", [(w["word"], round(w["start"], 2), round(w["end"], 2)) for w in tw])
    print("donor  1:3 words:", [(w["word"], round(w["start"], 2), round(w["end"], 2)) for w in dw])
    if not tw or not dw:
        print("\nNo word timestamps returned — cannot splice. Inspect output above."); return

    canon_ref = r.toks("الحمد لله رب العالمين")

    # Each experiment: replace target word X with donor word Y -> a known WRONG word in correct context.
    experiments = [
        ("rab_to_raheem",   "رب",       "الرحيم"),   # middle-word swap
        ("alamin_to_rahman","العالمين", "الرحمن"),   # last-word swap
    ]
    for tag, tgt_norm, donor_norm in experiments:
        tww = find(tw, r.normalize_ar(tgt_norm)); dww = find(dw, r.normalize_ar(donor_norm))
        print(f"\n=== {tag}: replace '{tgt_norm}' with '{donor_norm}' ===")
        if not tww or not dww:
            print(f"  could not locate words (target={bool(tww)} donor={bool(dww)}); skipping"); continue
        out = splice(tgt, donor, tww, dww, dur, tag)
        hyp_raw = r.transcribe(out)
        hyp = r.toks(hyp_raw)
        survived = r.normalize_ar(donor_norm) in hyp
        snapped  = r.normalize_ar(tgt_norm) in hyp and not survived
        _, st = r.align(canon_ref, hyp)
        print(f"  spliced audio says (intended): ...{tgt_norm}->{donor_norm}...")
        print(f"  whisper heard : {r.normalize_ar(hyp_raw)}")
        print(f"  vs canonical  : WER={st['wer']*100:.0f}%  (S={st['S']} D={st['D']} I={st['I']})  {r.fmt_ops(_)}")
        if survived:
            print(f"  VERDICT: WRONG WORD SURVIVED ✓  (word-ASR would flag this mistake)")
        elif snapped:
            print(f"  VERDICT: SNAPPED BACK ✗  (Whisper auto-corrected -> FALSE NEGATIVE, tool blind)")
        else:
            print(f"  VERDICT: inconclusive (wrong word gone but canonical not restored either)")

if __name__ == "__main__":
    main()
