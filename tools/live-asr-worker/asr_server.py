# -*- coding: utf-8 -*-
"""whisper 일꾼의 음성인식 부분 (worker.mjs 가 띄워 계속 쓴다).

표준입력 한 줄 = {"id": "...", "wav": "<16kHz mono 16bit wav 경로>"}
표준출력 한 줄 = {"id": "...", "text": "...", "segments": [{"start", "end", "text"}]} 또는 {"id", "error"}

모델은 한 번만 올려 둔다 (large-v3, GPU float16 → 안 되면 CPU int8).
프롬프트는 낱말 목록만 쓴다: 부산 녹음 시험에서 예시 문장 프롬프트는 "결승 3조" 같은 글을 지어내 틀리게 만들었다.
"""
from __future__ import annotations

import json
import os
import sys
import re
import wave

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "race-timeline"))
from race_timeline import add_cuda_dll_paths  # noqa: E402

VOCAB_PROMPT = ("경기번호 다시 남자 여자 학생부 일반부 12세이하 15세이하 1그룹 2그룹 3그룹 4그룹 5그룹 6그룹 7그룹 8그룹 "
                "핀자유형 자유형 배영 평영 접영 계영 혼계영 50m 100m 200m 결승 1조 2조 경기.")
# 소리가 거의 없거나 알아듣기 어려울 때 whisper 가 지어내는 글 (12-20 경남 대회장 녹음에서 실제로 나온 것 포함)
HALLUCINATIONS = ("시청해주셔서 감사합니다", "시청해 주셔서 감사합니다", "구독과 좋아요", "MBC 뉴스", "다음 영상에서 만나요",
                  "한국국토정보공사", "자막 제공", "자막은 설정", "한글자막", "자막제공", "배달의민족", "기상캐스터",
                  "이 시각 세계", "광고를 포함", "인터넷 방송국", "안녕히 계세요")
VOCAB_WORDS = set(VOCAB_PROMPT.replace(".", " ").split())


def is_prompt_echo(text: str) -> bool:
    """글이 모두 프롬프트 낱말뿐이면 소리를 들은 게 아니라 프롬프트를 따라 쓴 것.
    진짜 안내에는 '일일구'·'삼' 같은 번호 읽기가 들어 있어 이 낱말들만으로는 이뤄지지 않는다."""
    words = [w for w in text.replace(".", " ").replace(",", " ").split() if w]
    # "2조 1그룹 5그룹 … 10그룹" 처럼 숫자만 바꿔 늘어놓은 것도 따라 쓴 것
    return len(words) >= 1 and all(w in VOCAB_WORDS or re.fullmatch(r"\d+(그룹|조|m)", w) for w in words)


MIN_LOGPROB = -1.0   # 이보다 자신 없는 조각은 버린다


def load_model(name: str):
    add_cuda_dll_paths()
    from faster_whisper import WhisperModel
    try:
        return WhisperModel(name, device="cuda", compute_type="float16"), "cuda"
    except Exception as e:  # GPU 가 없으면 CPU (느림)
        print(json.dumps({"log": f"GPU 사용 불가 → CPU: {e}"}, ensure_ascii=False), flush=True)
        return WhisperModel(name, device="cpu", compute_type="int8"), "cpu"


def read_wav(path: str) -> np.ndarray:
    with wave.open(path, "rb") as w:
        raw = w.readframes(w.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def voice_regions(x: np.ndarray, sr: int = 16000):
    """소리 세기로 안내 목소리 구간 찾기 (race-infer.js createVoiceTracker 와 같은 규칙)"""
    hop = int(sr * 0.05)
    pre = np.append(x[:1], x[1:] - 0.95 * x[:-1])
    n = len(x) // hop
    if n < 20:
        return []
    db = 10 * np.log10(np.mean(pre[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    floor = np.sort(db)[int(n * 0.2)]
    on = db > floor + 12
    out, s = [], -1
    for k in range(n + 1):
        if k < n and on[k]:
            if s < 0:
                s = k
            continue
        if s >= 0:
            out.append([s * 0.05, k * 0.05])
            s = -1
    merged = []
    for r in out:
        if merged and r[0] - merged[-1][1] < 0.6:
            merged[-1][1] = r[1]
        else:
            merged.append(r)
    return [r for r in merged if 3.0 <= r[1] - r[0] <= 12.0]


def score_candidates(model, audio: np.ndarray, candidates, buzzer_in_clip):
    """안내 목소리 구간을 후보 안내 문장마다 맞춰 보고 평균 로그 확률을 준다 (높을수록 그 문장에 가깝다).
    받아 적기는 대회장 녹음에서 환각이 많아(12-20 경남), 정해진 문장 중 고르는 쪽이 낫다."""
    import ctranslate2
    sr = 16000
    bz = buzzer_in_clip if buzzer_in_clip is not None else len(audio) / sr - 3
    regs = [r for r in voice_regions(audio) if bz - 32 <= r[0] <= bz - 4]
    if not regs:
        return [], None
    r = max(regs, key=lambda r: r[1] - r[0])
    seg = audio[max(0, int((r[0] - 0.5) * sr)): int((r[1] + 0.5) * sr)]
    seg = seg / (np.max(np.abs(seg)) + 1e-6) * 0.9
    feat = model.feature_extractor(seg)
    nf = min(feat.shape[-1], 3000)
    pad = np.zeros((feat.shape[0], 3000), np.float32)
    pad[:, :nf] = feat[:, :nf]
    enc = model.model.encode(ctranslate2.StorageView.from_array(pad[None]), to_cpu=False)
    tok = model.hf_tokenizer
    sot = [tok.token_to_id(t) for t in ("<|startoftranscript|>", "<|ko|>", "<|transcribe|>", "<|notimestamps|>")]
    out = []
    for c in candidates:
        ids = tok.encode(" " + c["text"]).ids
        a = model.model.align(enc, sot, [ids], nf // 2)[0]
        out.append({"no": c["no"], "score": round(float(np.mean(np.log(np.array(a.text_token_probs) + 1e-9))), 4)})
    return out, [round(r[0], 2), round(r[1], 2)]


def main() -> None:
    name = sys.argv[1] if len(sys.argv) > 1 else "large-v3"
    model, dev = load_model(name)
    print(json.dumps({"ready": True, "model": name, "device": dev}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        job = json.loads(line)
        try:
            audio = read_wav(job["wav"])
            segs, _ = model.transcribe(audio, language="ko", vad_filter=True, beam_size=5,
                                       initial_prompt=VOCAB_PROMPT, condition_on_previous_text=False)
            out = []
            for s in segs:
                t = s.text.strip()
                if not t or any(h in t for h in HALLUCINATIONS) or is_prompt_echo(t) or s.avg_logprob < MIN_LOGPROB:
                    continue
                out.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": t})
            scores, region = [], None
            if job.get("candidates"):
                try:
                    scores, region = score_candidates(model, audio, job["candidates"], job.get("buzzer_in_clip"))
                except Exception as e:  # 맞춰 보기가 안 돼도 받아 적은 글은 보낸다
                    print(json.dumps({"log": f"맞춰 보기 실패: {e}"}, ensure_ascii=False), flush=True)
            print(json.dumps({"id": job["id"], "text": " ".join(x["text"] for x in out), "segments": out,
                              "scores": scores, "region": region}, ensure_ascii=False), flush=True)
        except Exception as e:
            print(json.dumps({"id": job.get("id"), "error": str(e)}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
