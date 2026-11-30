"""중계 영상의 전광판 화면을 읽어 경기별 기록지를 만든다.

중계 화면이 경기마다 전광판(경기번호·레인·성명·소속·기록·순위)으로 넘어가는 점을 이용한다.
1. 키프레임을 작게 뽑아, 화면 대부분이 어두운 장면(전광판)을 찾는다.
2. 그 장면을 2초 간격으로 원본 화질로 뽑아 OCR 한다 (rapidocr, 숫자 위주).
3. 머리글의 경기번호(예: 226-3)로 경기를 확정하고, 기록이 가장 많이 찬 화면을 결과로 쓴다.
4. 선수 이름·소속은 대진표의 같은 레인에서 가져온다 (전광판 한글 OCR 은 쓰지 않는다).

사용법은 README.md 참고.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

import numpy as np

THUMB_W, THUMB_H = 192, 108
# 전광판 장면 판정: 화면 가운데 영역에서 어두운 픽셀 비율
BOARD_BOX = (35, 10, 155, 95)        # 썸네일 좌표 (x0, y0, x1, y1)
DARK_LEVEL = 60
DARK_RATIO = 0.6
GROUP_GAP = 12.0                     # 이 간격(초) 안의 전광판 키프레임은 한 장면으로 묶는다
PAD = 5.0                            # 장면 앞뒤 여유(초)
STEP = 2                             # 장면 안에서 OCR 할 간격(초)

# 전광판 배치. 카메라 확대가 장면마다 조금씩 달라서, 머리글 경기번호 글상자(hx, hy)와
# 오른쪽 아래 'SAMIK' 상표 글상자 사이 거리로 세로 배율을 잰 뒤 상대 위치로 찾는다.
# 기준값은 226-3 화면 (머리글 326,100 / SAMIK 1500,982).
REF_HDR_TO_LOGO_Y = 882
ROW0_DY = 314                        # 머리글 → 1레인 기록 글상자 위쪽 y
ROW_PITCH = 68.6
ROW_TOL = 0.38                       # 줄 간격 대비 허용 오차
REC_DX = (760, 980)                  # 머리글 x → 기록 글상자 왼쪽 x
RANK_DX = (990, 1160)                # 머리글 x → 순위 글상자 왼쪽 x
RANK_DY = 14                         # 순위 글상자는 기록보다 약간 아래에 잡힌다

NO_RE = re.compile(r"(\d{3})\s*[-~]\s*(\d{1,2})")
TIME_RE = re.compile(r"^(?:(\d{1,2})[:.;])?(\d{2})[.,:](\d{2})$")


# ---------------------------------------------------------------- 1. 장면 찾기
def keyframes(video: Path, work: Path) -> tuple[np.ndarray, np.ndarray]:
    raw = work / f"keyframes_{THUMB_W}x{THUMB_H}.gray"
    pts_f = work / "keyframes_pts.txt"
    if not raw.exists():
        print("키프레임 추출 중 (10시간 영상 약 30분)…", flush=True)
        with open(raw, "wb") as fh:
            subprocess.run(["ffmpeg", "-loglevel", "error", "-skip_frame", "nokey", "-i", str(video),
                            "-vf", f"scale={THUMB_W}:{THUMB_H},format=gray", "-fps_mode", "passthrough",
                            "-f", "rawvideo", "-"], stdout=fh, check=True)
    if not pts_f.exists():
        out = subprocess.run(["ffprobe", "-v", "error", "-skip_frame", "nokey", "-select_streams", "v",
                              "-show_entries", "frame=pts_time", "-of", "csv=p=0", str(video)],
                             capture_output=True, text=True, check=True).stdout
        pts_f.write_text(out)
    pts = np.array([float(x) for x in pts_f.read_text().split()])
    frames = np.fromfile(raw, dtype=np.uint8).reshape(-1, THUMB_H, THUMB_W)
    n = min(len(pts), len(frames))
    return pts[:n], frames[:n]


def board_scenes(pts: np.ndarray, frames: np.ndarray) -> list[tuple[float, float]]:
    x0, y0, x1, y1 = BOARD_BOX
    dark = (frames[:, y0:y1, x0:x1] < DARK_LEVEL).mean(axis=(1, 2))
    hits = pts[dark > DARK_RATIO]
    scenes: list[list[float]] = []
    for t in hits:
        if scenes and t - scenes[-1][1] <= GROUP_GAP:
            scenes[-1][1] = t
        else:
            scenes.append([t, t])
    return [(max(0.0, a - PAD), b + PAD) for a, b in scenes]


# ---------------------------------------------------------------- 2. OCR
def ocr_scene(video: Path, start: float, end: float, ocr, cache: Path) -> list[dict]:
    """장면을 STEP 초 간격으로 뽑아 OCR. [{t, boxes:[(text, x, y, conf)]}]"""
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    out = []
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", f"{start:.2f}", "-i", str(video),
                        "-t", f"{end - start:.2f}", "-vf", f"fps=1/{STEP}", "-q:v", "2",
                        str(Path(tmp) / "f_%04d.jpg")], check=True)
        for i, f in enumerate(sorted(Path(tmp).glob("f_*.jpg"))):
            res, _ = ocr(str(f))
            boxes = [(txt, int(b[0][0]), int(b[0][1]), round(float(c), 3)) for b, txt, c in (res or [])]
            out.append({"t": round(start + i * STEP, 2), "boxes": boxes})
    cache.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


def norm_time(txt: str) -> str | None:
    s = txt.replace(" ", "").replace("O", "0").replace("o", "0")
    m = TIME_RE.match(s)
    if not m:
        # 콜론이 빠진 1분 넘는 기록: '10532' → 1:05.32
        d = re.sub(r"\D", "", s)
        if len(d) in (5, 6) and re.fullmatch(r"\d+[.,]\d{2}", s):
            return f"{int(d[:-4])}:{d[-4:-2]}.{d[-2:]}"
        return None
    mm, ss, cc = m.groups()
    if mm is not None and mm != "0":
        return f"{int(mm)}:{ss}.{cc}"
    return f"{int(ss)}.{cc}"


def parse_frame(boxes: list) -> dict | None:
    """화면 하나 → {no, records{lane: [record, board_rank]}} 또는 None(경기 결과 화면 아님)."""
    hdr = [(b, NO_RE.search(b[0])) for b in boxes if b[2] < 260 and b[1] < 900]
    hdr = [(b, m) for b, m in hdr if m]
    if not hdr:
        return None
    b, m = hdr[0]
    no = f"{m.group(1)}-{int(m.group(2))}"
    hx, hy = b[1], b[2]
    logo = [bb for bb in boxes if "SAMIK" in bb[0].upper() and bb[2] > hy + 600]
    sy = (logo[0][2] - hy) / REF_HDR_TO_LOGO_Y if logo else 1.0
    pitch = ROW_PITCH * sy

    def lane_of(y: float) -> int | None:
        k = (y - hy - ROW0_DY * sy) / pitch
        lane = round(k) + 1
        return lane if 1 <= lane <= 10 and abs(k - (lane - 1)) <= ROW_TOL else None

    recs: dict[int, list] = {}
    for txt, x, y, _c in boxes:
        dx = x - hx
        if REC_DX[0] <= dx < REC_DX[1] and (lane := lane_of(y)):
            rec = norm_time(txt)
            note = None if rec else re.sub(r"\s+", "", txt).upper()
            if rec or note in ("DNS", "DQ", "DSQ", "기권", "실격", "NS"):
                recs.setdefault(lane, [None, None])[0] = rec or note
        elif RANK_DX[0] <= dx < RANK_DX[1] and re.fullmatch(r"\d{1,2}", txt.strip()) \
                and (lane := lane_of(y - RANK_DY * sy)):
            recs.setdefault(lane, [None, None])[1] = int(txt.strip())
    return {"no": no, "records": recs}


def to_sec(rec: str | None) -> float | None:
    if not rec or not rec[0].isdigit():
        return None
    m, _, sec = rec.rpartition(":")
    return (int(m) * 60 if m else 0) + float(sec)


def fullness(p: dict) -> int:
    return sum(2 if r and k else 1 for r, k in p["records"].values())


# ---------------------------------------------------------------- 3. 묶기·출력
def load_bracket(files: list[str]) -> dict[str, dict]:
    out = {}
    for f in files:
        for r in json.loads(Path(f).read_text(encoding="utf-8")):
            out[r["primary_match_no"]] = {
                "title": re.sub(r"\s+", " ", r["title"]).strip(),
                "lanes": {l["lane"]: (re.sub(r"\s+", " ", l["name"]).strip(), (l.get("team") or "").strip())
                          for l in r["lanes"]},
            }
    return out


def hms(sec: float) -> str:
    s = int(round(sec))
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--video", required=True, help="1080p 중계 영상")
    ap.add_argument("--races", nargs="+", required=True, help="대진표 data_races_*.json")
    ap.add_argument("--timeline", help="race_timeline.py 의 timeline.json (줄 앞 시각에 씀)")
    ap.add_argument("--work", required=True)
    ap.add_argument("--out", required=True, help="기록지 txt (같은 이름 .json 도 씀)")
    ap.add_argument("--url", help="바로가기 링크용 유튜브 주소")
    args = ap.parse_args()

    video, work = Path(args.video), Path(args.work) / "scoreboard"
    (work / "ocr").mkdir(parents=True, exist_ok=True)

    pts, frames = keyframes(video, work)
    scenes = board_scenes(pts, frames)
    print(f"전광판 장면 {len(scenes)}개", flush=True)

    from rapidocr_onnxruntime import RapidOCR
    ocr = RapidOCR()
    best: dict[str, dict] = {}       # 경기번호 → 가장 많이 찬 결과 화면
    votes: dict[str, dict[int, list]] = {}   # 경기번호 → 레인 → [기록 Counter, 순위 Counter]
    seen: dict[str, list] = {}       # 경기번호 → [처음 보인 시각, 기록이 보인 마지막 시각, 기록이 처음 보인 시각]
    for i, (a, b) in enumerate(scenes):
        shots = ocr_scene(video, a, b, ocr, work / "ocr" / f"{int(a):05d}.json")
        for shot in shots:
            p = parse_frame(shot["boxes"])
            if not p:
                continue
            p["t"] = shot["t"]
            sn = seen.setdefault(p["no"], [shot["t"], None, None])
            if p["records"]:
                sn[1] = shot["t"]
                if sn[2] is None:
                    sn[2] = shot["t"]
            for lane, (rec, rk) in p["records"].items():     # 화면 여러 장의 레인 값 다수결
                v = votes.setdefault(p["no"], {}).setdefault(lane, [Counter(), Counter()])
                if rec:
                    v[0][rec] += 1
                if rk is not None:
                    v[1][rk] += 1
            p["score"] = fullness(p)
            old = best.get(p["no"])
            if old is None or p["score"] >= old["score"]:
                best[p["no"]] = p
        if (i + 1) % 20 == 0:
            print(f"  {i + 1}/{len(scenes)} 장면, 경기 {len(best)}개", flush=True)

    for no, p in best.items():
        p["records"] = {lane: [v[0].most_common(1)[0][0] if v[0] else None,
                               v[1].most_common(1)[0][0] if v[1] else None]
                        for lane, v in votes.get(no, {}).items()}

    bracket = load_bracket(args.races)
    times = {}
    if args.timeline:
        for r in json.loads(Path(args.timeline).read_text(encoding="utf-8")):
            t = r.get("announce_sec") or r.get("start_sec")
            if t is not None:
                times[r["match_no"]] = t

    key = lambda no: tuple(map(int, no.split("-")))
    lines, data, missing, rank_mismatch = [], [], [], []
    for no in sorted(bracket, key=key):
        race, p = bracket[no], best.get(no)
        t = times.get(no, p["t"] if p else None)
        head = f"{hms(t) if t is not None else '--:--:--'} {race['title']}"
        rows = []
        for lane, (name, team) in sorted(race["lanes"].items()):
            rec, board_rank = (p["records"].get(lane) if p else None) or (None, None)
            rows.append({"lane": lane, "name": name, "team": team, "record": rec,
                         "rank": None, "board_rank": board_rank})
        # 순위는 그 조 안의 기록 순서로 매긴다 (전광판 순위 OCR 은 자주 빠져서 검증용으로만 쓴다)
        timed = sorted((to_sec(r["record"]), r["lane"]) for r in rows if to_sec(r["record"]) is not None)
        for r in rows:
            sec = to_sec(r["record"])
            if sec is not None:
                r["rank"] = 1 + sum(1 for s2, _ in timed if s2 < sec)
                if r["board_rank"] is not None and r["board_rank"] != r["rank"]:
                    rank_mismatch.append(f"{no} {r['lane']}레인")
        rows.sort(key=lambda r: (r["rank"] is None, r["rank"] or 0, r["lane"]))
        if not p or not any(r["record"] for r in rows):
            missing.append(no)
            head += " (전광판 기록 없음)"
        lines.append(head)
        for r in rows:
            rk = f"{r['rank']}위" if r["rank"] else "  -"
            lines.append(f"  {rk:>4} {r['lane']}레인 {r['name']} ({r['team']}) {r['record'] or '-'}")
        lines.append("")
        data.append({"match_no": no, "title": race["title"], "time_sec": t,
                     "board_sec": p["t"] if p else None,
                     "board_first_sec": seen.get(no, [None])[0],
                     "board_end_sec": seen.get(no, [None, None, None])[1],
                     "board_result_first_sec": seen.get(no, [None, None, None])[2],
                     "link": f"{args.url}&t={int(p['t'])}s" if p and args.url else None,
                     "lanes": rows})

    out = Path(args.out)
    out.write_text("\n".join(lines), encoding="utf-8")
    out.with_suffix(".json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    extra = sorted(set(best) - set(bracket), key=key)
    print(f"기록 찾음 {len(bracket) - len(missing)}/{len(bracket)}경기 → {out}")
    if missing:
        print("기록 없음:", ", ".join(missing))
    if rank_mismatch:
        print(f"전광판 순위와 기록 순서가 다른 곳 {len(rank_mismatch)}건:", ", ".join(rank_mismatch[:30]))
    if extra:
        print("대진표에 없는 경기번호(OCR 오인식 가능):", ", ".join(extra))


if __name__ == "__main__":
    sys.exit(main())
