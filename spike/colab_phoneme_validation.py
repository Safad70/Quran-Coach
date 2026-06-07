# Iqra'Eval phoneme-model validation — run on a FREE Colab GPU.
#
# WHY: does a Quran-tuned wav2vec2 *phoneme* model (a) transcribe correct
# recitation faithfully, and (b) flag mispronunciations that Whisper's
# word-level ASR misses? This is the spike that gates the Phase-2 engine.
#
# HOW: Colab menu -> Runtime -> Change runtime type -> T4 GPU -> Save.
#      Paste this whole script into one cell, run it, paste the output back.
#
# Official model notebook (fallback reference if anything errors):
#   https://colab.research.google.com/drive/1UE-JbKuES2tnP5WWlAym921CAqqldRWc

# ruff: noqa  (this file is meant to be pasted into Colab, not built by the app)
get_ipython().system('pip -q install -U transformers datasets librosa soundfile')  # type: ignore
# NOTE: do NOT add `torch` here — Colab ships a matched torch/torchvision/CUDA,
# and upgrading torch breaks it (torchvision::nms error -> AutoProcessor fails).

import torch, numpy as np, librosa
from transformers import AutoProcessor, AutoModelForCTC
from datasets import load_dataset

MODEL = "IqraEval/Iqra_wav2vec2_base"
device = "cuda" if torch.cuda.is_available() else "cpu"
print("Device:", device, "(if this says cpu, set Runtime -> GPU and re-run)")

# --- load the Quran-tuned phoneme model ---
try:
    proc = AutoProcessor.from_pretrained(MODEL)
except Exception as e:
    from transformers import Wav2Vec2Processor
    print("AutoProcessor failed, falling back to Wav2Vec2Processor:", e)
    proc = Wav2Vec2Processor.from_pretrained(MODEL)
model = AutoModelForCTC.from_pretrained(MODEL).to(device).eval()
print("Model loaded. Output vocab size:", model.config.vocab_size)
try:
    vocab = proc.tokenizer.get_vocab()
    print("Phoneme vocab (sample):", sorted(vocab, key=vocab.get)[:50])
except Exception as e:
    print("vocab introspection:", e)

# --- load the mispronunciation benchmark (real correct + wrong samples) ---
ds = load_dataset("IqraEval/QuranMB.v2", split="test")
print("\nDataset columns:", ds.column_names, "| rows:", len(ds))
print("First example fields:")
for k, v in ds[0].items():
    print(f"  {k}: {str(v)[:140]}")


def phonemize(arr, sr):
    a = np.asarray(arr, dtype="float32")
    if sr != 16000:
        a = librosa.resample(a, orig_sr=sr, target_sr=16000)
    inp = proc(a, sampling_rate=16000, return_tensors="pt").to(device)
    with torch.no_grad():
        logits = model(**inp).logits
    return proc.batch_decode(logits.argmax(-1))[0]


# --- predicted phonemes vs the benchmark's reference, first 8 samples ---
print("\n=== MODEL phonemes vs reference (first 8 samples) ===")
text_fields = [c for c in ds.column_names if c != "audio"]
for i in range(min(8, len(ds))):
    ex = ds[i]
    pred = phonemize(ex["audio"]["array"], ex["audio"]["sampling_rate"])
    print(f"\n#{i}")
    for f in text_fields:
        print(f"   {f}: {str(ex[f])[:180]}")
    print(f"   >> PREDICTED: {pred[:220]}")

print("\nDone — paste this whole output back and we'll confirm whether it catches the mistakes.")
