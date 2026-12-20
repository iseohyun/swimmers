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
    return len(words) >= 1 and all(w in VOCAB_WORDS for w in words)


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
            print(json.dumps({"id": job["id"], "text": " ".join(x["text"] for x in out), "segments": out},
                             ensure_ascii=False), flush=True)
        except Exception as e:
            print(json.dumps({"id": job.get("id"), "error": str(e)}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
