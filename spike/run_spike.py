#!/usr/bin/env python3
"""
Step-0 accuracy spike for the Quran recitation coach.

Answers two questions, with numbers:
  (1) On CORRECT recitation, does ASR-then-diff stay clean (~0 phantom word errors)?
  (2) On recitation with an INJECTED error, does the diff catch it?

Engine under test: generic Whisper-large-v3 via Groq (the yardstick / upper-bound baseline).
Nothing runs locally; transcription is hosted. Pure stdlib + curl + ffmpeg.
"""

import json, os, re, subprocess, sys, time, urllib.request, difflib, pathlib, statistics

ROOT  = pathlib.Path("/root/quran-coach/spike")
AUDIO = ROOT / "audio"
OUT   = ROOT / "out"
AUDIO.mkdir(parents=True, exist_ok=True)
OUT.mkdir(parents=True, exist_ok=True)


def load_key():
    for line in pathlib.Path("/root/quran-coach/.env").read_text().splitlines():
        line = line.strip()
        if line.startswith("GROQ_API_KEY="):
            return line.split("=", 1)[1].strip()
    sys.exit("GROQ_API_KEY not found in /root/quran-coach/.env")

GROQ_KEY = load_key()

# ---------- Arabic normalization (applied identically to reference + hypothesis) ----------
# Strip harakat/tanwin, superscript alef, quranic annotation + waqf marks, and tatweel.
DIACRITICS = re.compile("[ؐ-ًؚ-ٰٟۖ-ۭ࣓-ࣿـ]")

def normalize_ar(text):
    if not text:
        return ""
    text = DIACRITICS.sub("", text)
    text = re.sub("[آأإٱٲٳ]", "ا", text)  # آأإ ٱ ... -> ا
    text = text.replace("ؤ", "و").replace("ئ", "ي")       # ؤ->و  ئ->ي
    text = text.replace("ى", "ي").replace("ة", "ه")       # ى->ي  ة->ه
    text = text.replace("ء", "")                                          # drop bare hamza ء
    text = re.sub("[^ا-ي\\s]", " ", text)                            # keep arabic letters + ws
    text = re.sub(r"\s+", " ", text).strip()
    return text

def toks(text):
    return normalize_ar(text).split()

# ---------- word-level alignment (Levenshtein-style via difflib) ----------
def align(ref, hyp):
    sm = difflib.SequenceMatcher(a=ref, b=hyp, autojunk=False)
    ops = []; M = S = D = I = 0
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                ops.append(("ok", ref[i1 + k], hyp[j1 + k])); M += 1
        elif tag == "replace":
            rseg, hseg = ref[i1:i2], hyp[j1:j2]
            for k in range(max(len(rseg), len(hseg))):
                r = rseg[k] if k < len(rseg) else None
                h = hseg[k] if k < len(hseg) else None
                if r is not None and h is not None: ops.append(("sub", r, h)); S += 1
                elif r is not None:                 ops.append(("del", r, None)); D += 1
                else:                               ops.append(("ins", None, h)); I += 1
        elif tag == "delete":
            for k in range(i1, i2): ops.append(("del", ref[k], None)); D += 1
        elif tag == "insert":
            for k in range(j1, j2): ops.append(("ins", None, hyp[k])); I += 1
    N = len(ref)
    return ops, dict(M=M, S=S, D=D, I=I, N=N, wer=(S + D + I) / N if N else 0.0)

def fmt_ops(ops):
    subs = [f"{r}→{h}" for t, r, h in ops if t == "sub"]
    dels = [r for t, r, h in ops if t == "del"]
    ins  = [h for t, r, h in ops if t == "ins"]
    bits = []
    if subs: bits.append("sub: " + ", ".join(subs))
    if dels: bits.append("del: " + ", ".join(dels))
    if ins:  bits.append("ins: " + ", ".join(ins))
    return "  |  ".join(bits)

# ---------- data ----------
UA = "Mozilla/5.0 (X11; Linux x86_64) quran-spike/0.1"

def fetch_text(verse_key):
    url = f"https://api.quran.com/api/v4/verses/by_key/{verse_key}?fields=text_imlaei,text_uthmani"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        v = json.load(r)["verse"]
    return v["text_imlaei"], v["text_uthmani"]

def everyayah_url(folder, s, a):
    return f"https://everyayah.com/data/{folder}/{s:03d}{a:03d}.mp3"

def download(url, path):
    if path.exists() and path.stat().st_size > 2000:
        return
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r, open(path, "wb") as f:
        f.write(r.read())

def transcribe(path, prompt=None, retries=4):
    err = ""
    for attempt in range(retries):
        cmd = ["curl", "-sS", "--max-time", "90",
               "https://api.groq.com/openai/v1/audio/transcriptions",
               "-H", f"Authorization: Bearer {GROQ_KEY}",
               "-F", f"file=@{path}",
               "-F", "model=whisper-large-v3",
               "-F", "language=ar", "-F", "temperature=0",
               "-F", "response_format=json"]
        if prompt:
            cmd += ["-F", f"prompt={prompt}"]
        r = subprocess.run(cmd, capture_output=True, text=True)
        try:
            data = json.loads(r.stdout)
        except Exception:
            data = None
        if isinstance(data, dict) and "text" in data:
            return data["text"].strip()
        err = (r.stdout or "")[:200] + (r.stderr or "")[:100]
        time.sleep(2 * (attempt + 1))  # back off on rate limit / transient error
    return f"__ERROR__ {err}"

# ---------- test set ----------
RECITERS = {"alafasy": "Alafasy_128kbps", "husary": "Husary_128kbps"}
VERSES = [(1, 1), (1, 2), (1, 3), (1, 4), (1, 5), (1, 6), (1, 7),   # Al-Fatiha
          (112, 1), (112, 2), (112, 3), (112, 4),                    # Al-Ikhlas
          (2, 255)]                                                  # Ayat al-Kursi (long, heavy madd)

def run_clean():
    print("=== CLEAN RECITATION TEST  (want: WER~0, zero phantom S/D/I) ===")
    lines = ["=== CLEAN ==="]; wers = []; perfect = 0; total = 0
    for (s, a) in VERSES:
        key = f"{s}:{a}"
        try:
            imlaei, uth = fetch_text(key)
        except Exception as e:
            print(f"{key:>7} text fetch failed: {e}"); continue
        ref = toks(imlaei)
        for rn, folder in RECITERS.items():
            p = AUDIO / f"{s:03d}{a:03d}_{rn}.mp3"
            try:
                download(everyayah_url(folder, s, a), p)
            except Exception as e:
                print(f"{key:>7} {rn:8} download failed: {e}"); continue
            hyp_raw = transcribe(p)
            if hyp_raw.startswith("__ERROR__"):
                print(f"{key:>7} {rn:8} TRANSCRIBE FAILED: {hyp_raw}"); continue
            ops, st = align(ref, toks(hyp_raw))
            total += 1; wers.append(st["wer"])
            clean = (st["S"] + st["D"] + st["I"]) == 0
            perfect += clean
            detail = fmt_ops(ops)
            line = (f"{key:>7} {rn:8} WER={st['wer']*100:5.1f}%  "
                    f"(M={st['M']} S={st['S']} D={st['D']} I={st['I']}) "
                    f"{'CLEAN' if clean else '     '}  {('| ' + detail) if detail else ''}")
            print(line)
            lines += [line, f"    ref: {normalize_ar(imlaei)}", f"    hyp: {normalize_ar(hyp_raw)}"]
            time.sleep(0.6)
    if wers:
        s = (f"\nCLEAN SUMMARY: clips={total}  perfectly-clean={perfect}/{total}  "
             f"mean WER={statistics.mean(wers)*100:.1f}%  median={statistics.median(wers)*100:.1f}%  "
             f"max={max(wers)*100:.1f}%")
        print(s); lines.append(s)
    return lines

# ---------- injected-error tests (catch-rate) ----------
def ffprobe_dur(path):
    r = subprocess.run(["ffprobe", "-i", str(path), "-show_entries", "format=duration",
                        "-v", "quiet", "-of", "csv=p=0"], capture_output=True, text=True)
    try: return float(r.stdout.strip())
    except Exception: return None

def run_injected():
    print("\n=== INJECTED-ERROR TESTS  (want: errors clearly detected) ===")
    lines = ["\n=== INJECTED ==="]

    # 1) Wrong verse: correct audio of 1:2, but scored against the WRONG text (1:3).
    hyp12 = toks(transcribe(AUDIO / "001002_alafasy.mp3"))
    wrong_ref, _ = fetch_text("1:3"); right_ref, _ = fetch_text("1:2")
    _, stw = align(toks(wrong_ref), hyp12)
    _, str_ = align(toks(right_ref), hyp12)
    a = f"[wrong-verse] 1:2 audio vs 1:3 text -> WER={stw['wer']*100:.0f}% (S={stw['S']} D={stw['D']} I={stw['I']})  [want HIGH]"
    b = f"[wrong-verse] 1:2 audio vs 1:2 text -> WER={str_['wer']*100:.0f}%  [want ~0, control]"
    print(a); print(b); lines += [a, b]

    # 2) Skip the tail: keep only ~60% of Ayat al-Kursi, expect the dropped words as deletions.
    src = AUDIO / "002255_alafasy.mp3"; dst = AUDIO / "002255_alafasy_trunc60.mp3"
    dur = ffprobe_dur(src)
    if dur:
        keep = round(dur * 0.6, 2)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(src), "-t", str(keep), str(dst)],
                       capture_output=True, text=True)
        ref, _ = fetch_text("2:255")
        _, sf = align(toks(ref), toks(transcribe(src)))
        _, stc = align(toks(ref), toks(transcribe(dst)))
        c = f"[skip-tail] 2:255 full ({dur:.0f}s)      -> WER={sf['wer']*100:.0f}% D={sf['D']}  [control]"
        d = f"[skip-tail] 2:255 first {keep:.0f}s (~60%) -> WER={stc['wer']*100:.0f}% D={stc['D']}  [want many tail deletions]"
        print(c); print(d); lines += [c, d]
    return lines

def main():
    lines = run_clean() + run_injected()
    (OUT / "report.txt").write_text("\n".join(lines))
    print(f"\nfull report -> {OUT/'report.txt'}")

if __name__ == "__main__":
    main()
