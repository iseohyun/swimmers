"""대회 중계 영상의 음성에서 경기 구간을 찾아 대진표와 맞춘 타임라인을 만든다.

출력 예 (유튜브 챕터·댓글 타임스탬프 형식):
    02:13:45 남자 40~49세이하 배영 50m 결승, 조동우, 변상호, 김종윤, ...

동작 순서 (각 단계 결과는 --work 폴더에 캐시되어 다시 실행하면 건너뛴다)
  1) 음성 받기        : yt-dlp 로 음성만 받고 ffmpeg 로 16kHz 모노 wav 로 바꾼다.
  2) 음성인식         : faster-whisper(GPU)로 30분씩 받아 적는다 (단어별 시각 포함, 조각마다 캐시).
  3) 출발음 감지      : 전자 출발음 = 890Hz + 1023Hz 두 음이 동시에 0.35초 이상 (2026 부산 대회 기준).
  4) 안내 찾기        : "남자 유아부 자유형 50m 결승 3조" / "경기번호 226-3" 류 안내를 찾아 점수화.
  5) 대진표와 맞추기  : 안내(시간순)와 경기(번호순)를 둘 다 증가하도록 짝짓는다 (가중 정렬 DP).
                        안내를 못 들은 경기는 앞뒤 경기 사이의 출발음으로 채운다(추정 표시).

사용 예 (저장소 루트에서)
  python -X utf8 tools/race-timeline/race_timeline.py ^
      --audio recordings/busan-2026/busan-2026-fOmKYOjN2rg_16k.wav ^
      --url "https://www.youtube.com/watch?v=fOmKYOjN2rg" ^
      --races data_races_busan_student_2026.json data_races_busan_adult_2026.json ^
      --work recordings/busan-2026/work --out recordings/busan-2026/timeline.txt
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

SR = 16000

# ---------------------------------------------------------------------------
# 1) 음성 받기
# ---------------------------------------------------------------------------

def ensure_wav(url: str | None, audio: str | None, work: Path) -> Path:
    if audio and audio.lower().endswith(".wav"):
        return Path(audio)
    wav = work / "audio16k.wav"
    if wav.exists():
        return wav
    if audio:
        src = Path(audio)
    else:
        if not url:
            sys.exit("--url 또는 --audio 중 하나가 필요합니다.")
        dl = work / "download"
        dl.mkdir(parents=True, exist_ok=True)
        found = list(dl.glob("audio.*"))
        if not found:
            print("[1/5] 음성 내려받는 중 ...", flush=True)
            subprocess.run(["yt-dlp", "-f", "bestaudio", "-o", str(dl / "audio.%(ext)s"), url], check=True)
            found = list(dl.glob("audio.*"))
        src = found[0]
    print(f"[1/5] wav 변환: {src.name}", flush=True)
    subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", str(src),
                    "-ac", "1", "-ar", str(SR), "-c:a", "pcm_s16le", str(wav)], check=True)
    return wav


def read_wav(wav: Path) -> np.ndarray:
    """16비트 PCM 모노 wav 를 int16 memmap 으로 연다 (10시간 = 약 1.1GB 라 통째로 올리지 않음)."""
    with open(wav, "rb") as f:
        head = f.read(4096)
    pos = head.find(b"data")
    if pos < 0:
        sys.exit("wav 의 data 청크를 찾지 못했습니다.")
    return np.memmap(wav, dtype="<i2", mode="r", offset=pos + 8)


# ---------------------------------------------------------------------------
# 2) 음성인식
# ---------------------------------------------------------------------------

# 주의: 이 프롬프트에 "테이크 유어 마크"를 넣으면 조용한 구간에서 그 말을 지어내므로 넣지 않는다.
ASR_PROMPT = ("다음으로는 남자 유아부 자유형 50m 결승 3조 경기로 진행되겠습니다. "
              "여자 초등1,2부 평영, 남자 40~49세이하 배영, 접영, 개인혼영, 계영, 혼계영, 중등부, 성인부.")
CHUNK_SEC = 1800


def add_cuda_dll_paths() -> None:
    """pip 의 nvidia-cublas-cu12 / nvidia-cudnn-cu12 DLL 을 찾을 수 있게 한다 (Windows)."""
    try:
        import nvidia.cublas, nvidia.cudnn  # type: ignore
    except ImportError:
        return
    for m in (nvidia.cublas, nvidia.cudnn):
        p = os.path.join(list(m.__path__)[0], "bin")
        if os.path.isdir(p):
            os.add_dll_directory(p)
            os.environ["PATH"] = p + os.pathsep + os.environ["PATH"]


def transcribe(wav: Path, work: Path, model_name: str, batched: bool = False) -> list[dict]:
    data = read_wav(wav)
    total = len(data) / SR
    n_chunks = int(np.ceil(total / CHUNK_SEC))
    # 일괄(batched) 모드는 빠르지만 30분 조각 일부를 통째로 빠뜨리는 일이 있어 기본은 순차 모드
    cdir = work / f"asr_{model_name}{'_batched' if batched else ''}"
    cdir.mkdir(parents=True, exist_ok=True)
    model = pipe = None
    result: list[dict] = []
    for c in range(n_chunks):
        cache = cdir / f"chunk_{c:03d}.json"
        if not cache.exists():
            if model is None:
                add_cuda_dll_paths()
                from faster_whisper import WhisperModel, BatchedInferencePipeline
                print(f"[2/5] 음성인식 모델 불러오기 ({model_name}, GPU)", flush=True)
                model = WhisperModel(model_name, device="cuda", compute_type="float16")
                pipe = BatchedInferencePipeline(model=model) if batched else None
            t0 = c * CHUNK_SEC
            a = np.asarray(data[t0 * SR:(t0 + CHUNK_SEC) * SR]).astype(np.float32) / 32768.0
            opts = dict(language="ko", vad_filter=True, word_timestamps=True,
                        initial_prompt=ASR_PROMPT, condition_on_previous_text=False)
            if pipe is not None:
                segs, _ = pipe.transcribe(a, batch_size=16, **opts)
            else:
                segs, _ = model.transcribe(a, **opts)
            out = [{"start": round(s.start + t0, 2), "end": round(s.end + t0, 2), "text": s.text.strip(),
                    "words": [{"s": round(w.start + t0, 2), "e": round(w.end + t0, 2), "w": w.word}
                              for w in (s.words or [])]} for s in segs]
            cache.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
            print(f"    {c + 1}/{n_chunks} 조각 완료 ({fmt_ts(t0)}~, {len(out)}문장)", flush=True)
        result.extend(json.loads(cache.read_text(encoding="utf-8")))
    return result


# ---------------------------------------------------------------------------
# 3) 출발음 감지
# ---------------------------------------------------------------------------

def detect_start_beeps(wav: Path, work: Path, freqs: list[float], ratio: float = 18.0,
                       min_dur: float = 0.35, max_dur: float = 2.0) -> list[float]:
    """freqs 의 모든 음이 동시에 (300~4000Hz 중앙값 대비 ratio 배 이상) min_dur~max_dur 이어지면 출발음."""
    tag = "_".join(str(int(f)) for f in freqs)
    cache = work / f"beeps_{tag}.json"
    if cache.exists():
        return json.loads(cache.read_text())
    data = read_wav(wav)
    n_fft, hop = 2048, 800  # 128ms 창, 50ms 간격
    fr = np.fft.rfftfreq(n_fft, 1 / SR)
    win = np.hanning(n_fft).astype(np.float32)
    bands = [(fr > f - 15) & (fr < f + 15) for f in freqs]
    ref = (fr > 300) & (fr < 4000)
    chunk = SR * 300
    flags = []
    for start in range(0, len(data), chunk):
        seg = np.asarray(data[start:start + chunk + n_fft]).astype(np.float32)
        n = (len(seg) - n_fft) // hop
        if n <= 0:
            break
        n = min(n, chunk // hop)
        idx = np.arange(n_fft)[None, :] + hop * np.arange(n)[:, None]
        spec = np.abs(np.fft.rfft(seg[idx] * win, axis=1))
        med = np.median(spec[:, ref], axis=1) + 1e-6
        ok = np.ones(n, bool)
        for b in bands:
            ok &= spec[:, b].max(1) / med > ratio
        flags.append(ok)
    flag = np.concatenate(flags)
    fps = SR / hop
    hits, i = [], 0
    while i < len(flag):
        if flag[i]:
            j, gap = i, 0
            while j + 1 < len(flag) and gap <= 2:      # 2프레임(100ms)까지 끊겨도 이어 본다
                j += 1
                gap = 0 if flag[j] else gap + 1
            end = j - gap
            dur = (end - i + 1) / fps
            if min_dur <= dur <= max_dur:
                hits.append(round(i / fps, 2))
            i = end + 1
        else:
            i += 1
    cache.write_text(json.dumps(hits))
    return hits


# ---------------------------------------------------------------------------
# 4) 안내 찾기
# ---------------------------------------------------------------------------

KNUM = {"영": 0, "공": 0, "일": 1, "한": 1, "이": 2, "두": 2, "삼": 3, "세": 3, "사": 4, "네": 4,
        "오": 5, "다섯": 5, "육": 6, "여섯": 6, "칠": 7, "일곱": 7, "팔": 8, "여덟": 8, "구": 9, "아홉": 9}


def korean_to_int(s: str) -> int | None:
    """'226' -> 226, '이백이십육' -> 226, '삼' -> 3, '십이' -> 12, '세' -> 3."""
    s = s.strip()
    if s.isdigit():
        return int(s)
    if s in KNUM:
        return KNUM[s]
    total, cur = 0, 0
    for ch in s:
        if ch in KNUM:
            cur = KNUM[ch]
        elif ch in "백십":
            total += (cur or 1) * (100 if ch == "백" else 10)
            cur = 0
        else:
            return None
    return total + cur


STROKES = [("혼계영", r"혼계\s*영|혼\s*계영"), ("개인혼영", r"개인\s*혼영"), ("계영", r"계\s*영|개형|계양|개영"),
           ("울트라핀", r"울트라\s*핀|울트라"), ("자유형", r"자유\s*형|자유|자형|자영|자율형"),
           ("평영", r"평\s*영"), ("배영", r"배\s*영"), ("접영", r"접\s*영")]


def stroke_of(text: str) -> str | None:
    for name, pat in STROKES:
        if re.search(pat, text):
            return name
    return None


def gender_of(text: str) -> str | None:
    t = text.replace(" ", "")
    if re.search(r"남(자|,|·)?여자|남녀|혼성", t):
        return "혼성"
    if re.search(r"(남자|남자부|얌자|남성)", t):
        return "남자"
    if re.search(r"(여자|여자부|여성)", t):
        return "여자"
    return None


def division_of(text: str) -> str | None:
    """나이·학년 구분을 대표 키로: 유아 / 초12 / 초34 / 초56 / 초등 / 중등 / 29 / 30 / 40 / 50 / 60 / 성인."""
    t = text.replace(" ", "")
    if re.search(r"유아", t):
        return "유아"
    # "초등1,2부" "초등 5,6학년부" "남초 3, 4학년부" ("32초 66" 같은 기록과 헷갈리지 않게 '초' 단독은 안 봄)
    m = re.search(r"(?:초등|남초|여초)(?:부|학교)?([1-6일이삼사오육])", t)
    if m:
        g = korean_to_int(m.group(1)) or 0
        return {1: "초12", 2: "초12", 3: "초34", 4: "초34", 5: "초56", 6: "초56"}.get(g)
    if "초등" in t:
        return "초등"
    if re.search(r"중등|중학", t):
        return "중등"
    if re.search(r"60세|육십세|60대|60세이상", t):
        return "60"
    sep = r"(?:~|-|에서|부터|에)?"   # "30~39" "30-39" "30에서 39세"
    for k, pat in (("29", r"29세|이십구세|20대"), ("30", rf"30{sep}39|30대|삼십"),
                   ("40", rf"40{sep}49|40대|사십"), ("50", rf"50{sep}59|50대|오십")):
        if re.search(pat, t):
            return k
    if "성인" in t:
        return "성인"
    return None


HEAT_RE = re.compile(r"(\d{1,2}|[일이삼사오육칠팔구십]{1,2}|한|두|세|네|다섯|여섯|일곱|여덟|아홉)\s*조")
NO_RE = re.compile(r"([1-3]\d\d)\s*(?:[-–.·]|의|다시|대시|에)\s*(\d{1,2})")


@dataclass
class Announce:
    t: float
    text: str
    gender: str | None
    division: str | None
    stroke: str | None
    distance: int | None
    heat: int | None
    number: tuple[int, int] | None


STROKE_ANY = re.compile("|".join(f"(?:{p})" for _, p in STROKES))
DIST_RE = re.compile(r"(50|100|200|오십|이백)\s*(?:m|M|미터|메터|엠)")


def flatten(segments: list[dict]) -> tuple[str, list[tuple[int, float]]]:
    """모든 문장을 단어 단위로 이어 한 줄 글로 만들고, (글자 위치, 단어 시작 시각) 목록을 함께 준다.
    일괄 모드에서는 한 문장이 30초 가까이 길어 문장 시작 시각만으로는 안내 시점을 알 수 없다."""
    parts, marks, pos = [], [], 0
    for seg in segments:
        words = seg.get("words") or [{"s": seg["start"], "w": " " + seg["text"]}]
        for w in words:
            marks.append((pos, w["s"]))
            parts.append(w["w"])
            pos += len(w["w"])
        parts.append(" ")
        pos += 1
    return "".join(parts), marks


def time_at(marks: list[tuple[int, float]], char_pos: int) -> float:
    lo, hi = 0, len(marks) - 1
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if marks[mid][0] <= char_pos:
            lo = mid
        else:
            hi = mid - 1
    return marks[lo][1]


def find_announcements(segments: list[dict]) -> list[Announce]:
    """영법 낱말(자유형·평영 …)이나 경기번호를 중심으로 앞 30자 · 뒤 25자 창을 잘라 특징을 읽는다."""
    text, marks = flatten(segments)
    hits = [(m.start(), m.end()) for m in STROKE_ANY.finditer(text)]
    hits += [(m.start(), m.end()) for m in NO_RE.finditer(text)]
    hits.sort()
    found: list[Announce] = []
    for s, e in hits:
        a, b = max(0, s - 30), min(len(text), e + 25)
        win = text[a:b]
        core = text[max(0, s - 30):e]                  # 성별·구분은 영법 앞에 온다
        hm = HEAT_RE.search(text[s:b])                 # 조는 영법 뒤에 온다
        heat = korean_to_int(hm.group(1)) if hm else None
        if hm and (re.search(r"총\s*$", text[s:s + hm.start()]) or re.match(r"\s*(?:개|로\s*편성)", text[s + hm.end():])):
            heat = 1                                   # "총 3조로 진행" = 조 수 → 이제 1조 시작
        nm = NO_RE.search(win)
        stroke = stroke_of(text[s:e])
        if not nm and not (stroke and (hm or re.search(r"결승|경기|진행|준비", win))):
            continue
        gender, division = gender_of(core), division_of(core)
        if not nm and gender is None and division is None and hm is None:
            continue                                   # "평영 동작이 좋네요" 같은 해설
        dm = DIST_RE.search(win)
        # 안내 시각 = 성별·구분 낱말이 시작하는 곳 (없으면 영법 낱말)
        lead = re.search(r"(다음|남자|여자|남녀|얌자|남초|여초|경기\s*번호)", core)
        t_pos = a + lead.start() if lead else s
        found.append(Announce(
            t=time_at(marks, t_pos), text=re.sub(r"\s+", " ", win).strip(),
            gender=gender, division=division, stroke=stroke,
            distance=korean_to_int(dm.group(1)) if dm else None,
            heat=heat,
            number=(int(nm.group(1)), int(nm.group(2))) if nm else None,
        ))
    # 같은 안내에서 여러 낱말이 걸리면(8초 안) 특징이 가장 많은 것 하나만 남긴다
    def richness(a: Announce) -> int:
        return sum(x is not None for x in (a.gender, a.division, a.stroke, a.distance, a.heat)) + 3 * (a.number is not None)
    merged: list[Announce] = []
    for a in sorted(found, key=lambda x: x.t):
        if merged and a.t - merged[-1].t < 8:
            if richness(a) > richness(merged[-1]):
                merged[-1] = a
        else:
            merged.append(a)
    return merged


# ---------------------------------------------------------------------------
# 5) 대진표와 맞추기
# ---------------------------------------------------------------------------

@dataclass
class Race:
    no: str
    major: int
    minor: int
    title: str
    names: list[str]
    gender: str | None
    division: str | None
    stroke: str | None
    distance: int | None
    t: float | None = None          # 안내 시각
    start: float | None = None      # 출발음 시각
    source: str = ""
    evidence: str = ""
    names_heard: int = 0            # 그 경기 구간 해설에서 들린 대진표 이름 수


def load_races(files: list[str]) -> list[Race]:
    races = []
    for f in files:
        for r in json.loads(Path(f).read_text(encoding="utf-8")):
            major, minor = map(int, r["primary_match_no"].split("-"))
            title = re.sub(r"\s+", " ", r["title"]).strip()
            names = [re.sub(r"\s+", " ", l["name"]).strip()
                     for l in sorted(r["lanes"], key=lambda l: l["lane"])]
            dist = re.search(r"(\d+)m", title)
            races.append(Race(r["primary_match_no"], major, minor, title, names,
                              gender_of(title), division_of(title), stroke_of(title),
                              int(dist.group(1)) if dist else None))
    races.sort(key=lambda r: (r.major, r.minor))
    return races


def score(a: Announce, r: Race) -> float:
    """안내 a 가 경기 r 을 가리킬 점수. 3 미만이면 짝지을 수 없음."""
    if a.number:
        if a.number == (r.major, r.minor):
            return 10.0
        if a.number[0] == r.major:
            return 4.0
    s = 0.0
    for got, want, w in ((a.stroke, r.stroke, 1.5), (a.division, r.division, 1.5),
                         (a.gender, r.gender, 1.0), (a.distance, r.distance, 0.5)):
        if got is None or want is None:
            continue
        if got == want or (want == "혼성") or (got == "초등" and str(want).startswith("초")):
            s += w
        else:
            return 0.0
    if a.heat is not None:
        s += 2.0 if a.heat == r.minor else -10.0
    return s


def align(races: list[Race], ann: list[Announce], min_score: float = 3.0) -> None:
    """안내(시간순) i 와 경기(번호순) j 를 둘 다 증가하도록 짝지어 점수 합을 최대로 (가중 LCS)."""
    A, R = len(ann), len(races)
    if not A:
        return
    S = np.array([[score(a, r) for r in races] for a in ann], dtype=np.float32)
    S[S < min_score] = -np.inf
    dp = np.zeros((A + 1, R + 1), dtype=np.float32)
    back = np.zeros((A + 1, R + 1), dtype=np.int8)  # 0=짝, 1=안내 건너뜀, 2=경기 건너뜀
    for i in range(1, A + 1):
        for j in range(1, R + 1):
            best, b = dp[i - 1, j], 1
            if dp[i, j - 1] > best:
                best, b = dp[i, j - 1], 2
            m = dp[i - 1, j - 1] + S[i - 1, j - 1]
            if m > best:
                best, b = m, 0
            dp[i, j], back[i, j] = best, b
    i, j = A, R
    while i > 0 and j > 0:
        b = back[i, j]
        if b == 0:
            r, a = races[j - 1], ann[i - 1]
            r.t, r.source, r.evidence = a.t, "안내", a.text
            i, j = i - 1, j - 1
        elif b == 1:
            i -= 1
        else:
            j -= 1


def attach_starts(races: list[Race], beeps: list[float]) -> None:
    """안내 뒤 첫 출발음 = 출발. 안내를 못 들은 경기는 앞 경기 출발 뒤의 다음 출발음으로 채운다."""
    if not beeps:
        return
    bi = np.array(sorted(beeps))
    used: set[int] = set()

    def first_after(t: float, until: float) -> int | None:
        k = int(np.searchsorted(bi, t))
        while k < len(bi) and bi[k] < until:
            if k not in used:
                return k
            k += 1
        return None

    def next_announced(idx: int) -> float:
        nxt = next((x.t for x in races[idx + 1:] if x.t is not None), None)
        return nxt if nxt is not None else float("inf")

    for idx, r in enumerate(races):
        if r.t is not None:
            k = first_after(r.t - 5, min(r.t + 240, next_announced(idx)))
            if k is not None:
                r.start = float(bi[k])
                used.add(k)
    for idx, r in enumerate(races):
        if r.t is None and idx > 0 and races[idx - 1].start is not None:
            k = first_after(races[idx - 1].start + 25, min(races[idx - 1].start + 900, next_announced(idx)))
            if k is not None:
                r.start = float(bi[k])
                r.source = "추정(출발음)"
                used.add(k)


def clean_beeps(beeps: list[float], ann: list[Announce], races: list[Race], min_score: float,
                merge_gap: float = 10.0, pre_margin: float = 300.0) -> list[float]:
    """10초 안에 이어진 출발음은 하나로 합치고, 첫 경기 안내보다 pre_margin 초 넘게 앞선 출발음(시험음)은 버린다."""
    merged: list[float] = []
    for b in sorted(beeps):
        if merged and b - merged[-1] < merge_gap:
            continue
        merged.append(b)
    first = next((a.t for a in ann if max(score(a, r) for r in races) >= min_score), None)
    if first is not None:
        merged = [b for b in merged if b >= first - pre_margin]
    return merged


def name_hits(segments: list[dict], beeps: list[float], races: list[Race]) -> np.ndarray:
    """출발음 k ~ 다음 출발음 사이 해설에서 경기 j 의 선수 이름이 몇 명 들렸는지 (K, R).
    해설이 "5레인의 남무빈 선수"처럼 이름을 부르므로 어느 경기인지 가리는 강한 근거가 된다."""
    starts = np.array([s["start"] for s in segments])
    K = len(beeps)
    hits = np.zeros((K, len(races)), dtype=np.float32)
    name_sets = [[n for n in set(r.names) if len(n) >= 2 and not re.search(r"[A-Za-z]{3}|팀|클럽|스포츠", n)]
                 for r in races]
    for k, b in enumerate(beeps):
        end = beeps[k + 1] if k + 1 < K else b + 300
        i0, i1 = np.searchsorted(starts, b - 5), np.searchsorted(starts, min(end, b + 300))
        text = " ".join(seg["text"] for seg in segments[i0:i1]).replace(" ", "")
        if not text:
            continue
        for j, names in enumerate(name_sets):
            hits[k, j] = sum(1 for n in names if n in text)
    return hits


def align_with_beeps(races: list[Race], ann: list[Announce], beeps: list[float],
                     min_score: float = 3.0, window: float = 300.0,
                     spoken_starts: list[float] | None = None,
                     segments: list[dict] | None = None) -> None:
    """출발음을 뼈대로 쓰는 정렬: 출발음(시간순) k 와 경기(번호순) j 를 하나씩, 둘 다 증가하게 짝짓는다.
    출발음 k 직전 구간(앞 출발음 ~ k, 최대 window 초)에 들린 안내가 경기 j 를 가리키면 가산,
    다른 경기를 뚜렷이 가리키면 감산한다. 여분 출발음(시험·부정출발)과 출발음을 못 잡은 경기는 건너뛴다."""
    bi = clean_beeps(beeps, ann, races, min_score)
    K, R = len(bi), len(races)
    if not K:
        return align(races, ann, min_score)
    at = np.array([a.t for a in ann]) if ann else np.array([])
    win_anns: list[list[Announce]] = []
    for k, b in enumerate(bi):
        lo = max(bi[k - 1] + 3 if k else 0.0, b - window)
        i0, i1 = np.searchsorted(at, lo), np.searchsorted(at, b + 2)
        win_anns.append(ann[i0:i1])
    BASE, SKIP_BEEP, SKIP_RACE = 0.6, -0.4, -1.5
    gain = np.zeros((K, R), dtype=np.float32)
    best_ann: dict[tuple[int, int], Announce] = {}
    for k in range(K):
        for a in win_anns[k]:
            sc = np.array([score(a, r) for r in races], dtype=np.float32)
            clear = sc.max() >= min_score
            for j in range(R):
                if sc[j] >= min_score:
                    if sc[j] > gain[k, j]:
                        gain[k, j] = sc[j]
                        best_ann[(k, j)] = a
                elif clear and gain[k, j] <= 0:
                    gain[k, j] = -2.0
    nh = np.zeros((K, R), dtype=np.float32)
    if segments:
        nh = name_hits(segments, bi, races)
        gain += np.minimum(nh, 4) * 2.0          # 이름 1명당 2점, 최대 4명
    dp = np.full((K + 1, R + 1), -np.inf, dtype=np.float32)
    back = np.zeros((K + 1, R + 1), dtype=np.int8)
    dp[0, 0] = 0
    for k in range(K + 1):
        for j in range(R + 1):
            if k == 0 and j == 0:
                continue
            cands = []
            if k > 0:
                cands.append((dp[k - 1, j] + SKIP_BEEP, 1))
            if j > 0:
                cands.append((dp[k, j - 1] + SKIP_RACE, 2))
            if k > 0 and j > 0:
                cands.append((dp[k - 1, j - 1] + BASE + gain[k - 1, j - 1], 0))
            dp[k, j], back[k, j] = max(cands, key=lambda x: x[0])
    k, j = K, R
    while k > 0 or j > 0:
        b = back[k, j]
        if b == 0:
            r = races[j - 1]
            r.start = bi[k - 1]
            r.names_heard = int(nh[k - 1, j - 1])
            a = best_ann.get((k - 1, j - 1))
            if a is not None:
                r.t, r.source, r.evidence = a.t, "안내", a.text
            elif r.names_heard >= 2:
                r.source = "선수 이름"
            else:
                r.source = "추정(출발음 순서)"
            k, j = k - 1, j - 1
        elif b == 1:
            k -= 1
        else:
            j -= 1
    fill_from_announcements(races, ann, min_score, spoken_starts)


def fill_from_announcements(races: list[Race], ann: list[Announce], min_score: float,
                            spoken_starts: list[float] | None = None) -> None:
    """출발음과 짝짓지 못한 경기(예: 함성에 묻힌 계영 출발)는 앞뒤 경기 사이에 들린 안내로 채우고,
    출발 시각은 그 뒤 해설의 "선수들 출발했습니다" 시각으로 잡는다."""
    def anchor(r: Race) -> float | None:
        return r.t if r.t is not None else r.start

    used_spoken: set[float] = set()

    for j, r in enumerate(races):
        if r.start is not None or r.t is not None:
            continue
        lo = next((anchor(x) for x in reversed(races[:j]) if anchor(x) is not None), 0.0)
        hi = next((anchor(x) for x in races[j + 1:] if anchor(x) is not None), float("inf"))
        best = max((a for a in ann if lo < a.t < hi), key=lambda a: score(a, r), default=None)
        if best is not None and score(best, r) >= min_score:
            r.t, r.source, r.evidence = best.t, "안내(출발음 없음)", best.text
    # 안내 시각을 모두 정한 뒤에 출발 발화를 붙인다 (다음 경기 안내 전까지만)
    for j, r in enumerate(races):
        if r.source != "안내(출발음 없음)":
            continue
        hi = next((anchor(x) for x in races[j + 1:] if anchor(x) is not None), float("inf"))
        st = next((x for x in (spoken_starts or [])
                   if r.t < x < min(r.t + 240, hi) and x not in used_spoken), None)
        if st is not None:
            r.start = st
            used_spoken.add(st)


# ---------------------------------------------------------------------------
# 출력
# ---------------------------------------------------------------------------

def fmt_ts(sec: float) -> str:
    sec = max(0, int(sec))
    return f"{sec // 3600:02d}:{sec % 3600 // 60:02d}:{sec % 60:02d}"


def write_outputs(races: list[Race], out: Path, anchor: str, url: str | None, lead: float) -> None:
    lines, rows, missing = [], [], []
    for r in races:
        if anchor == "start" and r.start is not None:
            t = r.start
        elif r.t is not None:
            t = r.t
        elif r.start is not None:
            t = r.start - lead
        else:
            missing.append(r.no)
            continue
        mark = " (추정)" if r.source.startswith("추정") else ""
        lines.append((t, f"{fmt_ts(t)} {r.title}, {', '.join(r.names)}{mark}"))
        rows.append({"match_no": r.no, "title": r.title, "names": r.names,
                     "announce_sec": r.t, "start_sec": r.start, "source": r.source,
                     "names_heard": r.names_heard,
                     "evidence": r.evidence, "link": f"{url}&t={int(t)}s" if url else None})
    lines.sort()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(l for _, l in lines) + "\n", encoding="utf-8")
    out.with_suffix(".json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    n_ann = sum(1 for r in races if r.source == "안내")
    n_est = sum(1 for r in races if r.source.startswith("추정"))
    n_name = sum(1 for r in races if r.source == "선수 이름")
    n_beep = sum(1 for r in races if r.start is not None)
    print(f"\n찾은 경기 {len(lines)} / {len(races)} (안내 {n_ann}, 선수 이름 {n_name}, 추정 {n_est}, 출발음 연결 {n_beep}) → {out}")
    if missing:
        print(f"못 찾은 경기 {len(missing)}: {', '.join(missing)}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", help="유튜브 주소 (음성 받기 + 결과 JSON 의 바로가기 링크용)")
    ap.add_argument("--audio", help="이미 받은 음성/영상 파일 (16kHz 모노 wav 면 그대로 씀)")
    ap.add_argument("--races", nargs="+", required=True, help="대진표 JSON (data_races_*.json)")
    ap.add_argument("--work", required=True, help="중간 결과 캐시 폴더")
    ap.add_argument("--out", required=True, help="타임라인 txt (같은 이름의 .json 도 만든다)")
    ap.add_argument("--model", default="large-v3")
    ap.add_argument("--batched", action="store_true", help="일괄 음성인식 (빠르지만 일부 구간을 빠뜨릴 수 있음)")
    ap.add_argument("--beep-hz", type=float, nargs="*", default=[890.6, 1023.4],
                    help="출발음 주파수들 (모두 동시에 울려야 출발음). 비우면 출발음 감지 안 함")
    ap.add_argument("--anchor", choices=["announce", "start"], default="announce",
                    help="줄 앞 시각: announce=안내 시각(기본), start=출발음 시각")
    ap.add_argument("--lead", type=float, default=30, help="안내 없이 출발음만 있을 때 몇 초 앞을 줄 시각으로 쓸지")
    args = ap.parse_args()

    work = Path(args.work)
    work.mkdir(parents=True, exist_ok=True)
    wav = ensure_wav(args.url, args.audio, work)
    segments = transcribe(wav, work, args.model, args.batched)

    beeps: list[float] = []
    if args.beep_hz:
        print(f"[3/5] 출발음 감지 ({' + '.join(f'{f:.0f}Hz' for f in args.beep_hz)})", flush=True)
        beeps = detect_start_beeps(wav, work, args.beep_hz)
        print(f"    출발음 {len(beeps)}개")

    print("[4/5] 경기 안내 찾기", flush=True)
    ann = find_announcements(segments)
    print(f"    안내 후보 {len(ann)}개")
    (work / "announcements.txt").write_text(
        "\n".join(f"{fmt_ts(a.t)} [{a.gender}/{a.division}/{a.stroke}/{a.distance}/{a.heat}조/{a.number}] {a.text}"
                  for a in ann), encoding="utf-8")

    print("[5/5] 대진표와 맞추기", flush=True)
    races = load_races(args.races)
    if beeps:
        spoken = [s["start"] for s in segments if re.search(r"출발했습니다|출발하였습니다", s["text"])]
        align_with_beeps(races, ann, beeps, spoken_starts=spoken, segments=segments)
    else:
        align(races, ann)
    write_outputs(races, Path(args.out), args.anchor, args.url, args.lead)


if __name__ == "__main__":
    main()
