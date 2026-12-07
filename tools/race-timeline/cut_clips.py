"""경기(조)마다 중계 영상을 잘라 파일로 보관한다.

구간: 해설 안내(없으면 출발 30초 전) ~ 그 경기 결과 전광판이 끝날 때.
- 영상은 다시 인코딩하지 않고 그대로 잘라 붙인다 (화질 손실 없음, 빠름).
  자르는 시작점은 그 직전 키프레임으로 당긴다 (이 영상은 5초 간격).
- 유튜브 1080p 파일은 영상만 있어서, 따로 받은 음성을 붙여 AAC 로 넣는다.

예:
  python -X utf8 tools/race-timeline/cut_clips.py --video recordings/busan-2026/busan-2026-fOmKYOjN2rg_1080p.mp4 \
      --audio recordings/busan-2026/busan-2026-fOmKYOjN2rg.webm --results recordings/busan-2026/results.json \
      --keyframes recordings/busan-2026/work/scoreboard/keyframes_pts.txt --out recordings/busan-2026/clips
"""
from __future__ import annotations

import argparse
import bisect
import json
import re
import subprocess
import sys
from pathlib import Path

LEAD = 30.0            # 안내 시각이 없을 때 출발 몇 초 전부터 담을지
TAIL = 4.0             # 결과 전광판 마지막 화면 뒤 여유
FALLBACK_LEN = 240.0   # 결과 전광판을 못 찾았을 때 시작부터 담을 길이 (다음 경기 시작에서 끊김)
MAX_BOARD_LEAD = 600.0 # 전광판이 이보다 오래 앞서 보이면 오인식으로 보고 무시


def safe_name(s: str) -> str:
    return re.sub(r'[\\/:*?"<>|]', "_", s).strip()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--video", required=True)
    ap.add_argument("--audio", required=True)
    ap.add_argument("--results", required=True, help="scoreboard.py 가 쓴 results.json")
    ap.add_argument("--timeline", help="race_timeline.py 의 timeline.json (안내 시각)")
    ap.add_argument("--reconciled", help="reconcile.py 의 reconciled.json (확정 출발 시각, 있으면 우선)")
    ap.add_argument("--keyframes", required=True, help="scoreboard.py 가 만든 keyframes_pts.txt")
    ap.add_argument("--out", required=True)
    ap.add_argument("--only", nargs="*", help="이 경기번호만 자르기 (시험용)")
    args = ap.parse_args()

    kf = sorted(float(x) for x in Path(args.keyframes).read_text().split())
    results = json.loads(Path(args.results).read_text(encoding="utf-8"))
    starts = {}
    if args.timeline:
        for r in json.loads(Path(args.timeline).read_text(encoding="utf-8")):
            starts[r["match_no"]] = (r.get("announce_sec"), r.get("start_sec"))

    fixed = {}
    if args.reconciled:
        for x in json.loads(Path(args.reconciled).read_text(encoding="utf-8"))["races"]:
            fixed[x["match_no"]] = x["start_sec"]

    plan = []
    for r in results:
        no = r["match_no"]
        ann, start = starts.get(no, (None, None))
        start = fixed.get(no, start)
        if start is None:
            continue
        a = start - LEAD
        if ann is not None and 0 < start - ann < 180:      # 해설 안내부터
            a = min(a, ann)
        bf = r.get("board_first_sec")
        if bf is not None and 0 < start - bf < 300:          # 경기 전 전광판(선수 소개)부터
            a = min(a, bf - 5)
        b = r.get("board_end_sec")
        b = b + TAIL if b is not None and start < b < start + MAX_BOARD_LEAD else None
        plan.append([no, r["title"], max(0.0, a), b])

    plan.sort(key=lambda p: p[2])
    for i, p in enumerate(plan):            # 전광판 끝을 모르면 다음 경기 시작까지
        if p[3] is None:
            nxt = plan[i + 1][2] if i + 1 < len(plan) else p[2] + FALLBACK_LEN
            p[3] = min(p[2] + FALLBACK_LEN, nxt)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    done = 0
    for no, title, a, b in plan:
        if args.only and no not in args.only:
            continue
        a = kf[max(0, bisect.bisect_right(kf, a) - 1)]   # 직전 키프레임
        f = out / safe_name(f"{no} {title}.mp4")
        if f.exists():
            done += 1
            continue
        # 임시 이름으로 만들고 끝난 뒤에 제 이름으로 바꾼다 — 중간에 끊기면 잘린 파일이 '이미 만든 것'으로 남지 않게
        part = f.with_name(f.stem + ".part.mp4")
        try:
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y",
                            "-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", args.video,
                            "-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", args.audio,
                            "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
                            "-movflags", "+faststart", str(part)], check=True)
            part.replace(f)
        finally:
            if part.exists():
                part.unlink()
        done += 1
        print(f"{no} {int(a)//3600:02d}:{int(a)%3600//60:02d}:{int(a)%60:02d} +{b - a:.0f}s → {f.name}", flush=True)
    print(f"경기 영상 {done}개 → {out}")


if __name__ == "__main__":
    sys.exit(main())
