# /// script
# requires-python = ">=3.10,<3.14"
# dependencies = [
#   "numpy>=1.26",
#   "torch>=2.3",
#   "torchaudio>=2.3",
#   "transformers>=4.45",
#   "soundfile>=0.12",
#   "pykakasi>=2.3",
# ]
# ///
"""
Local precision forced aligner for wisekai.cc voice candidates.

Instead of aligning an entire 1-2 hour livestream, this script aligns ONLY the
short ±pad-second audio window around each LLM-selected candidate phrase.

Backends:
  - wav2vec2 (default): reazon-research/japanese-wav2vec2-base-rs35kh frame-level
    CTC decoding (20ms resolution) + pykakasi kana reading expansion + phonetic
    Smith-Waterman local alignment against candidate `ruby`.
    Fast on CPU and immune to Whisper drift, kanji mismatches, or surrounding chatter.
  - qwen3: Qwen/Qwen3-ForcedAligner-0.6B (requires `--with qwen-asr`).
    Aligns the surrounding context transcript in the window and extracts the exact
    token span matching the target phrase.
"""

from __future__ import annotations

import argparse
import difflib
import gc
import json
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
from pathlib import Path
from typing import Any


PUNCT_RE = re.compile(r"[\s\u3000、。，．！？!?「」『』（）()【】\[\]…・〜~―\-.,'\"`]+")
KANA_STRIP_RE = re.compile(r"[^\u3041-\u3096ー]+")

# Normalize voiced/semi-voiced and small kana to base kana for phonetic similarity scoring
DEVOICE_MAP = str.maketrans(
    "がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽぁぃぅぇぉゃゅょっゎ",
    "かきくけこさしすせそたちつてとはひふへほはひふへほあいうえおやゆよつわ",
)

VOWEL_GROUPS: dict[str, str] = {}
for _v, _chars in {
    "a": "あかさたなはまやらわがざだばぱぁゃゎ",
    "i": "いきしちにひみりぎじぢびぴぃ",
    "u": "うくすつぬふむゆるぐずづぶぷぅゅっ",
    "e": "えけせてねへめれげぜでべぺぇ",
    "o": "おこそとのほもよろをごぞどぼぽぉょ",
    "n": "ん",
}.items():
    for _ch in _chars:
        VOWEL_GROUPS[_ch] = _v


def kata_to_hira(text: str) -> str:
    out = []
    for ch in text:
        code = ord(ch)
        if 0x30A1 <= code <= 0x30F6:
            out.append(chr(code - 0x60))
        else:
            out.append(ch)
    return "".join(out)


def normalize_for_match(text: str) -> str:
    nfkc = unicodedata.normalize("NFKC", text).lower()
    hira = kata_to_hira(nfkc)
    return PUNCT_RE.sub("", hira)


def to_hiragana_reading(text: str, kks: Any) -> str:
    nfkc = unicodedata.normalize("NFKC", text)
    if not nfkc.strip():
        return ""
    parts = kks.convert(nfkc)
    hira = "".join(p.get("hira", "") for p in parts)
    hira = kata_to_hira(hira)
    return KANA_STRIP_RE.sub("", hira)


def phonetic_char_score(a: str, b: str) -> float:
    if a == b:
        return 2.0
    if a == "ー" or b == "ー":
        return 0.4
    if a.translate(DEVOICE_MAP) == b.translate(DEVOICE_MAP):
        return 1.35
    va = VOWEL_GROUPS.get(a)
    vb = VOWEL_GROUPS.get(b)
    if va and vb and va == vb:
        return 0.35
    return -1.25


def smith_waterman_align(
    query: str,
    timeline: list[tuple[str, float, float, float]],
    expected_mid: float,
) -> dict[str, Any] | None:
    """
    Find the best local alignment of hiragana `query` inside CTC character `timeline`
    where each item is (char, start_sec, end_sec, prob).
    """
    m = len(query)
    n = len(timeline)
    if m == 0 or n == 0:
        return None

    gap_pen = -1.05
    # DP tables: score, trace (0=stop, 1=diag, 2=up(skip query), 3=left(skip timeline))
    dp = [[0.0] * (n + 1) for _ in range(m + 1)]
    tr = [[0] * (n + 1) for _ in range(m + 1)]

    # Collect top candidate endpoints so proximity to expected_mid breaks ties cleanly
    candidates: list[tuple[float, int, int]] = []
    max_raw = 0.0

    for i in range(1, m + 1):
        qc = query[i - 1]
        dp_i = dp[i]
        dp_prev = dp[i - 1]
        tr_i = tr[i]
        for j in range(1, n + 1):
            tc = timeline[j - 1][0]
            diag = dp_prev[j - 1] + phonetic_char_score(qc, tc)
            up = dp_prev[j] + gap_pen
            left = dp_i[j - 1] + gap_pen

            best = 0.0
            dir_code = 0
            if diag > best:
                best = diag
                dir_code = 1
            if up > best:
                best = up
                dir_code = 2
            if left > best:
                best = left
                dir_code = 3

            dp_i[j] = best
            tr_i[j] = dir_code
            if best > max_raw:
                max_raw = best

    if max_raw <= 0.0:
        return None

    # Gather cells within 88% of max_raw to pick the one closest to expected_mid
    threshold = max_raw * 0.88
    for i in range(1, m + 1):
        for j in range(1, n + 1):
            sc = dp[i][j]
            if sc >= threshold:
                candidates.append((sc, i, j))

    def backtrack(end_i: int, end_j: int) -> dict[str, Any]:
        i, j = end_i, end_j
        q_indices: list[int] = []
        t_indices: list[int] = []
        exact_or_near = 0
        while i > 0 and j > 0 and tr[i][j] != 0:
            code = tr[i][j]
            if code == 1:
                q_indices.append(i - 1)
                t_indices.append(j - 1)
                if phonetic_char_score(query[i - 1], timeline[j - 1][0]) >= 1.0:
                    exact_or_near += 1
                i -= 1
                j -= 1
            elif code == 2:
                i -= 1
            else:
                j -= 1
        return {
            "q_start": min(q_indices) if q_indices else 0,
            "q_end": max(q_indices) if q_indices else 0,
            "t_start": min(t_indices) if t_indices else 0,
            "t_end": max(t_indices) if t_indices else 0,
            "matched_pairs": len(q_indices),
            "exact_or_near": exact_or_near,
        }

    best_pick: dict[str, Any] | None = None
    best_combined = -1e9
    for sc, ei, ej in candidates:
        bt = backtrack(ei, ej)
        if bt["matched_pairs"] == 0:
            continue
        t_st = timeline[bt["t_start"]][1]
        t_ed = timeline[bt["t_end"]][2]
        mid = 0.5 * (t_st + t_ed)
        # Mild proximity preference (0.15 score per second away from expected midpoint)
        combined = sc - min(3.0, abs(mid - expected_mid) * 0.18)
        if combined > best_combined:
            best_combined = combined
            best_pick = {**bt, "raw_score": sc, "t_start_sec": t_st, "t_end_sec": t_ed}

    if best_pick is None:
        return None

    matched_q_len = max(1, best_pick["q_end"] - best_pick["q_start"] + 1)
    matched_dur = max(0.05, best_pick["t_end_sec"] - best_pick["t_start_sec"])
    # Estimate speech rate (sec per mora) clamped to realistic Japanese range
    sec_per_mora = max(0.06, min(0.16, matched_dur / matched_q_len))

    leading_missing = best_pick["q_start"]
    trailing_missing = (m - 1) - best_pick["q_end"]

    est_start = max(0.0, best_pick["t_start_sec"] - leading_missing * sec_per_mora)
    est_end = best_pick["t_end_sec"] + trailing_missing * sec_per_mora

    coverage = best_pick["exact_or_near"] / max(1, m)
    norm_score = best_pick["raw_score"] / max(1.0, m * 2.0)
    confidence = max(0.0, min(1.0, 0.55 * norm_score + 0.45 * coverage))

    return {
        "localStart": est_start,
        "localEnd": est_end,
        "confidence": confidence,
        "coverage": coverage,
        "leadingMissing": leading_missing,
        "trailingMissing": trailing_missing,
    }


def extract_wav_slice(audio_path: str, start_sec: float, duration_sec: float, out_wav: str) -> float:
    cmd = [
        "ffmpeg",
        "-v",
        "error",
        "-y",
        "-ss",
        f"{max(0.0, start_sec):.3f}",
        "-t",
        f"{max(0.3, duration_sec):.3f}",
        "-i",
        audio_path,
        "-ac",
        "1",
        "-ar",
        "16000",
        "-c:a",
        "pcm_s16le",
        out_wav,
    ]
    subprocess.run(cmd, check=True)
    size = max(0, os.path.getsize(out_wav) - 44)
    return size / (16000 * 2)


def find_best_token_span(
    tokens: list[dict[str, Any]],
    target_text: str,
    target_ruby: str,
    expected_local_start: float,
    expected_local_end: float,
) -> tuple[float, float, float] | None:
    if not tokens:
        return None

    target_norms = [t for t in [normalize_for_match(target_text), normalize_for_match(target_ruby)] if t]
    if not target_norms:
        return None

    tok_norms = [normalize_for_match(str(t["text"])) for t in tokens]
    n = len(tokens)
    best_score = -1.0
    best_span: tuple[float, float] | None = None
    expected_mid = 0.5 * (expected_local_start + expected_local_end)

    for i in range(n):
        if not tok_norms[i]:
            continue
        acc = ""
        for j in range(i, min(n, i + 40)):
            acc += tok_norms[j]
            if not acc:
                continue
            sim = max(difflib.SequenceMatcher(None, acc, tn).ratio() for tn in target_norms)
            if sim < 0.45:
                if len(acc) > max(len(tn) for tn in target_norms) * 2 + 4:
                    break
                continue
            span_start = float(tokens[i]["start"])
            span_end = float(tokens[j]["end"])
            span_mid = 0.5 * (span_start + span_end)
            dist_penalty = min(0.25, abs(span_mid - expected_mid) * 0.03)
            score = sim - dist_penalty
            if score > best_score:
                best_score = score
                best_span = (span_start, span_end)

    if best_span is None or best_score < 0.45:
        return None
    return best_span[0], best_span[1], max(0.0, min(1.0, best_score))


class Wav2Vec2CtcLocalAligner:
    def __init__(self, model_id: str) -> None:
        import pykakasi
        import torch
        from transformers import Wav2Vec2ForCTC, Wav2Vec2Processor

        self.torch = torch
        self.kks = pykakasi.kakasi()
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        print(f"[align:wav2vec2] Loading {model_id} on {self.device}...", file=sys.stderr)
        self.processor = Wav2Vec2Processor.from_pretrained(model_id)
        self.model = Wav2Vec2ForCTC.from_pretrained(model_id).to(self.device)
        self.model.eval()

        self.vocab: dict[str, int] = self.processor.tokenizer.get_vocab()
        self.id2tok: dict[int, str] = {v: k for k, v in self.vocab.items()}
        # IMPORTANT: ReazonSpeech wav2vec2 uses model.config.pad_token_id (0) as CTC blank
        self.blank_id: int = (
            int(self.model.config.pad_token_id)
            if self.model.config.pad_token_id is not None
            else 0
        )
        self.skip_ids: set[int] = {self.blank_id}
        for attr in ("pad_token_id", "bos_token_id", "eos_token_id", "unk_token_id"):
            val = getattr(self.processor.tokenizer, attr, None)
            if isinstance(val, int):
                self.skip_ids.add(val)

    def _decode_kana_timeline(
        self, logits: Any, actual_dur: float
    ) -> list[tuple[str, float, float, float]]:
        probs = self.torch.softmax(logits, dim=-1)
        best_probs, pred_ids = probs.max(dim=-1)
        pred_list = pred_ids.tolist()
        prob_list = best_probs.tolist()
        num_frames = len(pred_list)
        frame_dur = actual_dur / max(1, num_frames)

        # Group consecutive non-blank tokens with frame boundaries
        token_spans: list[tuple[str, float, float, float]] = []
        i = 0
        while i < num_frames:
            tid = pred_list[i]
            j = i + 1
            while j < num_frames and pred_list[j] == tid:
                j += 1
            if tid not in self.skip_ids:
                tok_str = self.id2tok.get(tid, "").replace("▁", "").replace("|", "")
                if tok_str and not (tok_str.startswith("<") and tok_str.endswith(">")):
                    st = i * frame_dur
                    # Add slight acoustic tail (CTC emissions peak near consonant/vowel onset)
                    ed = min(actual_dur, j * frame_dur + 0.05)
                    avg_p = sum(prob_list[i:j]) / max(1, j - i)
                    token_spans.append((tok_str, st, ed, avg_p))
            i = j

        # Expand kanji/subword tokens to per-character hiragana timeline
        timeline: list[tuple[str, float, float, float]] = []
        for tok_str, st, ed, avg_p in token_spans:
            reading = to_hiragana_reading(tok_str, self.kks)
            if not reading:
                continue
            step = (ed - st) / len(reading)
            for k, ch in enumerate(reading):
                timeline.append((ch, st + k * step, st + (k + 1) * step, avg_p))
        return timeline

    def align_window(
        self,
        wav_path: str,
        actual_dur: float,
        text: str,
        ruby: str,
        local_coarse_start: float,
        local_coarse_end: float,
        context_text: str | None = None,
    ) -> dict[str, Any]:
        import soundfile as sf
        import torchaudio

        audio, sr = sf.read(wav_path, dtype="float32")
        if audio.ndim > 1:
            audio = audio.mean(axis=1)
        if sr != 16000:
            wav_t = self.torch.from_numpy(audio).unsqueeze(0)
            audio = torchaudio.functional.resample(wav_t, sr, 16000).squeeze(0).numpy()

        query = to_hiragana_reading(ruby if ruby.strip() else text, self.kks)
        if not query or len(audio) < 1600:
            return {"ok": False, "reason": "Empty hiragana query or audio too short"}

        inputs = self.processor(audio, sampling_rate=16000, return_tensors="pt")
        with self.torch.no_grad():
            logits = self.model(inputs.input_values.to(self.device)).logits[0].cpu()

        timeline = self._decode_kana_timeline(logits, actual_dur)
        if not timeline:
            return {"ok": False, "reason": "CTC decoder produced no speech tokens"}

        expected_mid = 0.5 * (local_coarse_start + local_coarse_end)
        matched = smith_waterman_align(query, timeline, expected_mid)
        if matched is None or matched["confidence"] < 0.25:
            return {
                "ok": False,
                "reason": f"Low match confidence against CTC stream (decoded={''.join(t[0] for t in timeline)[:28]})",
            }

        start_sec = max(0.0, float(matched["localStart"]))
        end_sec = min(actual_dur, max(start_sec + 0.2, float(matched["localEnd"])))
        warnings: list[str] = []
        if matched["leadingMissing"] >= 3:
            warnings.append(f"head_extrapolated ({matched['leadingMissing']} chars)")
        if matched["trailingMissing"] >= 3:
            warnings.append(f"tail_extrapolated ({matched['trailingMissing']} chars)")
        if matched["coverage"] < 0.5:
            warnings.append(f"partial_match ({round(matched['coverage'] * 100)}%)")

        return {
            "ok": True,
            "localStart": round(start_sec, 3),
            "localEnd": round(end_sec, 3),
            "confidence": round(float(matched["confidence"]), 3),
            "warnings": warnings,
        }


class Qwen3LocalAligner:
    def __init__(self, model_id: str) -> None:
        import pykakasi
        import torch
        from qwen_asr import Qwen3ForcedAligner

        self.torch = torch
        self.kks = pykakasi.kakasi()
        use_cuda = torch.cuda.is_available()
        dtype = torch.bfloat16 if use_cuda else torch.float32
        device_map = "cuda:0" if use_cuda else "cpu"
        print(f"[align:qwen3] Loading {model_id} on {device_map} ({dtype})...", file=sys.stderr)
        self.aligner = Qwen3ForcedAligner.from_pretrained(
            model_id,
            dtype=dtype,
            device_map=device_map,
        )

    def _normalize_items(self, raw_result: Any, max_dur: float) -> list[dict[str, Any]]:
        seq = raw_result[0] if isinstance(raw_result, (list, tuple)) and len(raw_result) > 0 else raw_result
        items: list[dict[str, Any]] = []
        raw_max = 0.0
        for it in seq:
            st = float(getattr(it, "start_time", 0.0))
            ed = float(getattr(it, "end_time", 0.0))
            txt = str(getattr(it, "text", ""))
            raw_max = max(raw_max, st, ed)
            items.append({"text": txt, "start": st, "end": ed})
        scale = 0.001 if raw_max > max_dur * 2.5 else 1.0
        for it in items:
            it["start"] = it["start"] * scale
            it["end"] = it["end"] * scale
        return items

    def align_window(
        self,
        wav_path: str,
        actual_dur: float,
        text: str,
        ruby: str,
        local_coarse_start: float,
        local_coarse_end: float,
        context_text: str | None = None,
    ) -> dict[str, Any]:
        # Use full window transcript so the audio window and text match 1:1 without edge stretching
        query_text = context_text.strip() if context_text and len(context_text.strip()) >= len(text.strip()) else text.strip()
        raw = self.aligner.align(audio=wav_path, text=query_text, language="Japanese")
        items = self._normalize_items(raw, actual_dur)
        if not items:
            return {"ok": False, "reason": "Qwen3ForcedAligner returned empty timestamps"}

        if query_text != text.strip():
            # 1) Try exact/normalized token span match first
            matched = find_best_token_span(
                items, text, ruby, local_coarse_start, local_coarse_end
            )
            if matched is not None and matched[2] >= 0.72:
                st, ed, conf = matched
                return {
                    "ok": True,
                    "localStart": round(st, 3),
                    "localEnd": round(ed, 3),
                    "confidence": round(conf, 3),
                    "warnings": [],
                }

            # 2) Phonetic hiragana Smith-Waterman match across aligned token readings
            #    (handles ASR misspellings like 異世界上長 -> ヰ世界情緒, ごめんなさ -> ゴミダスッ)
            timeline: list[tuple[str, float, float, float]] = []
            for it in items:
                reading = to_hiragana_reading(str(it["text"]), self.kks)
                if not reading:
                    continue
                st_i = float(it["start"])
                ed_i = max(st_i + 0.02, float(it["end"]))
                step = (ed_i - st_i) / len(reading)
                for k, ch in enumerate(reading):
                    timeline.append((ch, st_i + k * step, st_i + (k + 1) * step, 1.0))

            target_hira = to_hiragana_reading(ruby if ruby.strip() else text, self.kks)
            expected_mid = 0.5 * (local_coarse_start + local_coarse_end)
            sw = smith_waterman_align(target_hira, timeline, expected_mid)
            if sw is not None and sw["confidence"] >= 0.35:
                st = max(0.0, float(sw["localStart"]))
                ed = min(actual_dur, max(st + 0.2, float(sw["localEnd"])))
                warnings: list[str] = []
                if sw["coverage"] < 0.55:
                    warnings.append(f"phonetic_partial_match ({round(sw['coverage'] * 100)}%)")
                return {
                    "ok": True,
                    "localStart": round(st, 3),
                    "localEnd": round(ed, 3),
                    "confidence": round(float(sw["confidence"]), 3),
                    "warnings": warnings,
                }

            if matched is not None:
                st, ed, conf = matched
                return {
                    "ok": True,
                    "localStart": round(st, 3),
                    "localEnd": round(ed, 3),
                    "confidence": round(conf, 3),
                    "warnings": ["fuzzy_span_match"],
                }

        st = items[0]["start"]
        ed = items[-1]["end"]
        return {
            "ok": True,
            "localStart": round(st, 3),
            "localEnd": round(ed, 3),
            "confidence": 0.65,
            "warnings": ["context_match_fallback"] if query_text != text.strip() else [],
        }


def run_job(
    aligner: Any,
    backend: str,
    audio_path: str,
    input_path: str,
    output_path: str,
    window_pad: float,
    label: str = "",
) -> None:
    candidates = json.loads(Path(input_path).read_text(encoding="utf-8"))
    if not isinstance(candidates, list):
        raise ValueError(f"Input JSON must be a list of candidate objects: {input_path}")

    prefix = f"[{label}] " if label else ""
    results: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory(prefix="wisekai_align_") as tmp_dir:
        for idx, cand in enumerate(candidates):
            coarse_start = float(cand["start"])
            coarse_end = float(cand.get("end", coarse_start + float(cand.get("duration", 2.0))))
            text = str(cand.get("text", ""))
            ruby = str(cand.get("ruby", ""))
            context_text = cand.get("windowText") or cand.get("contextText")
            win_start = float(cand.get("windowStart", max(0.0, coarse_start - window_pad)))
            win_end = float(cand.get("windowEnd", coarse_end + window_pad))
            win_dur = max(1.5, win_end - win_start)
            wav_path = os.path.join(tmp_dir, f"cand_{idx:03d}.wav")

            try:
                actual_dur = extract_wav_slice(audio_path, win_start, win_dur, wav_path)
                res = aligner.align_window(
                    wav_path=wav_path,
                    actual_dur=actual_dur,
                    text=text,
                    ruby=ruby,
                    local_coarse_start=coarse_start - win_start,
                    local_coarse_end=coarse_end - win_start,
                    context_text=context_text if isinstance(context_text, str) else None,
                )
                if res.get("ok"):
                    abs_start = round(win_start + float(res["localStart"]), 3)
                    abs_end = round(win_start + float(res["localEnd"]), 3)
                    results.append(
                        {
                            "index": idx,
                            "ok": True,
                            "backend": backend,
                            "alignedStart": abs_start,
                            "alignedEnd": max(abs_start + 0.2, abs_end),
                            "confidence": float(res.get("confidence", 0.5)),
                            "warnings": list(res.get("warnings", [])),
                        }
                    )
                    print(
                        f"  {prefix}[{idx + 1}/{len(candidates)}] {text[:18]} -> {abs_start:.2f}s..{abs_end:.2f}s (conf={res.get('confidence', 0):.2f})",
                        file=sys.stderr,
                    )
                else:
                    results.append(
                        {
                            "index": idx,
                            "ok": False,
                            "backend": backend,
                            "confidence": 0.0,
                            "warnings": [str(res.get("reason", "alignment_failed"))],
                        }
                    )
                    print(
                        f"  {prefix}[{idx + 1}/{len(candidates)}] {text[:18]} -> fallback ({res.get('reason')})",
                        file=sys.stderr,
                    )
            except Exception as exc:  # noqa: BLE001
                results.append(
                    {
                        "index": idx,
                        "ok": False,
                        "backend": backend,
                        "confidence": 0.0,
                        "warnings": [f"align_error: {exc}"],
                    }
                )
                print(
                    f"  {prefix}[{idx + 1}/{len(candidates)}] {text[:18]} -> error: {exc}",
                    file=sys.stderr,
                )

    Path(output_path).write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    gc.collect()


def main() -> int:
    parser = argparse.ArgumentParser(description="Local precision forced aligner for voice candidates")
    parser.add_argument("--audio", default="", help="Path to source audio file (single mode)")
    parser.add_argument("--input", default="", help="Path to input candidates JSON (single mode)")
    parser.add_argument("--output", default="", help="Path to output aligned JSON (single mode)")
    parser.add_argument("--batch", default="", help="Path to batch jobs JSON [{label, audio, input, output}]")
    parser.add_argument("--backend", choices=["wav2vec2", "qwen3"], default="wav2vec2")
    parser.add_argument("--model", default="", help="Optional Hugging Face model ID override")
    parser.add_argument("--window-pad", type=float, default=3.0, help="Context padding seconds around each candidate")
    args = parser.parse_args()

    if not args.batch and not (args.audio and args.input and args.output):
        parser.error("Provide either --batch or all of --audio, --input, --output")

    if args.backend == "qwen3":
        model_id = args.model or "Qwen/Qwen3-ForcedAligner-0.6B"
        aligner: Any = Qwen3LocalAligner(model_id)
    else:
        model_id = args.model or "reazon-research/japanese-wav2vec2-base-rs35kh"
        aligner = Wav2Vec2CtcLocalAligner(model_id)

    if args.batch:
        jobs = json.loads(Path(args.batch).read_text(encoding="utf-8"))
        for j_idx, job in enumerate(jobs):
            label = str(job.get("label", f"job{j_idx + 1}"))
            print(f"[batch {j_idx + 1}/{len(jobs)}] Aligning {label}...", file=sys.stderr)
            run_job(
                aligner=aligner,
                backend=args.backend,
                audio_path=str(job["audio"]),
                input_path=str(job["input"]),
                output_path=str(job["output"]),
                window_pad=args.window_pad,
                label=label,
            )
    else:
        run_job(
            aligner=aligner,
            backend=args.backend,
            audio_path=args.audio,
            input_path=args.input,
            output_path=args.output,
            window_pad=args.window_pad,
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
