"""전광판 결과와 출발음을 맞춰 경기별 실제 출발 시각(한국 시각)을 확정한다.

- 영상 시각 → 실제 시각: 전광판 아래 시계(HH:MM)를 모든 장면에서 읽어 영상 0초의 실제 시각을 1초 안으로 좁힌다.
- 경기마다 출발 시각을 찾는 범위: (앞 경기 결과가 전광판에 마지막으로 보인 때, 이 경기 결과가 마지막으로 보인 때 - 최소 경기 시간).
  그 안의 마지막 출발음(부정출발 뒤 재출발이면 뒤의 것)을 출발 시각으로 쓴다.
- 출발음이 없으면 race_timeline.py 의 시각(해설 "출발했습니다" 등)이 범위 안에 있을 때 쓰고,
  그것도 없으면 같은 종목·거리의 보통 경기 시간으로 결과 시각에서 거꾸로 추정한다.

출력: reconciled.json (경기별 출발 영상초·실제 시각·근거, 타임라인과의 차이)
"""
from __future__ import annotations

import argparse
import glob
import json
import re
import statistics
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
CLOCK_RE = re.compile(r"(\d{2}):(\d{2})")
MIN_SEC_PER_M = 0.4          # 결과 전광판은 출발 후 최소 거리×0.4초 뒤에 뜬다


def clock_offset(ocr_dir: Path) -> tuple[float, int]:
    """영상 0초의 실제 시각(자정부터 초). 전광판 아래 시계 HH:MM 를 모아 구간을 좁힌다."""
    pts = []
    for f in glob.glob(str(ocr_dir / "*.json")):
        for sh in json.loads(Path(f).read_text(encoding="utf-8")):
            for txt, _x, y, c in sh["boxes"]:
                m = CLOCK_RE.fullmatch(txt.strip())
                if m and y > 900 and c > 0.9:
                    pts.append((sh["t"], int(m[1]) * 3600 + int(m[2]) * 60))
    if not pts:
        raise SystemExit("전광판 시계를 찾지 못했습니다")
    mode = statistics.mode(int((w - t) // 60) for t, w in pts)
    ins = [(t, w) for t, w in pts if abs((w - t) / 60 - mode) <= 2]
    lo = max(w - t for t, w in ins)
    hi = min(w - t + 60 for t, w in ins)
    if lo > hi:                    # 시계가 영상 중간에 끊겼거나 오독이 많음 → 가운데 값
        lo = hi = statistics.median(w - t + 30 for t, w in ins)
    return (lo + hi) / 2, len(ins)


def longest_increasing(items: list[tuple[int, float]]) -> set[int]:
    """(번호, 값) 목록에서 값이 늘어나는 가장 긴 부분열의 번호 집합."""
    import bisect
    tails, tails_idx, parent = [], [], {}
    for i, t in items:
        k = bisect.bisect_left(tails, t)
        parent[i] = tails_idx[k - 1] if k > 0 else None
        if k == len(tails):
            tails.append(t); tails_idx.append(i)
        else:
            tails[k] = t; tails_idx[k] = i
    out, cur = set(), (tails_idx[-1] if tails_idx else None)
    while cur is not None:
        out.add(cur)
        cur = parent[cur]
    return out


def distance_of(title: str) -> int:
    m = re.search(r"(\d+)m", title)
    return int(m.group(1)) if m else 50


def event_key(title: str) -> str:
    m = re.search(r"(자유형|배영|평영|접영|개인혼영|혼계영|계영)\s*(\d+m)", title)
    return f"{m.group(1)} {m.group(2)}" if m else title


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--results", required=True, help="scoreboard.py 의 results.json")
    ap.add_argument("--timeline", required=True, help="race_timeline.py 의 timeline.json")
    ap.add_argument("--beeps", required=True, help="work/beeps_*.json")
    ap.add_argument("--ocr", required=True, help="work/scoreboard/ocr")
    ap.add_argument("--date", required=True, help="대회 날짜 YYYY-MM-DD (한국 시각)")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    offset, n_clock = clock_offset(Path(args.ocr))
    day0 = datetime.fromisoformat(args.date).replace(tzinfo=KST)
    beeps = sorted(json.loads(Path(args.beeps).read_text()))
    tl = {r["match_no"]: r for r in json.loads(Path(args.timeline).read_text(encoding="utf-8"))}
    res = json.loads(Path(args.results).read_text(encoding="utf-8"))
    key = lambda no: tuple(map(int, no.split("-")))
    res.sort(key=lambda r: key(r["match_no"]))

    # 결과가 마지막으로 보인 시각(경기 직후 결과 화면)은 경기 순서대로 늘어나야 한다. 경기번호 오독으로 어긋난 값은 버린다(최장 증가 부분열).
    res_t = [r.get("board_end_sec") for r in res]
    keep = longest_increasing([(i, t) for i, t in enumerate(res_t) if t is not None])
    res_t = [t if i in keep else None for i, t in enumerate(res_t)]

    # 1차: 출발음 또는 타임라인으로 확정
    rows, prev_fin, prev_res = [], None, None
    for idx, r in enumerate(res):
        no, title = r["match_no"], r["title"]
        fin = res_t[idx]
        dist = distance_of(title)
        tl_t = (tl.get(no) or {}).get("start_sec")
        start, source = None, None
        cand = []
        if fin is not None:
            lo = prev_fin if prev_fin is not None else fin - (dist * 2 + 90)
            bf = r.get("board_first_sec")                 # 경기 전 전광판(선수 소개)이 처음 보인 때
            if bf is not None and bf < fin - dist * MIN_SEC_PER_M and (prev_res is None or bf > prev_res):
                lo = min(lo, bf) if prev_res is None else max(prev_res, min(lo, bf))
            lo = max(lo, fin - (dist * 2 + 300))      # 한 경기가 이보다 오래 걸리지는 않는다
            hi = fin - dist * MIN_SEC_PER_M
            cand = [b for b in beeps if lo < b < hi]
            if tl_t is not None and any(abs(tl_t - b) < 1 for b in cand):
                start, source = tl_t, "출발음"                     # 음성 타임라인과 전광판이 일치
            elif len(cand) == 1:
                start, source = cand[0], "출발음"
            elif cand:
                source = "출발음"                                   # 여러 개면 2차에서 보통 경기 시간으로 고른다
            elif tl_t is not None and lo < tl_t < hi:
                start, source = tl_t, "해설(출발했습니다)"
        else:
            nxt = next((t for t in res_t[idx + 1:] if t is not None), None)
            if tl_t is not None and (prev_fin is None or tl_t > prev_fin) and (nxt is None or tl_t < nxt):
                start, source = tl_t, "타임라인(전광판 결과 없음)"
        rows.append({"match_no": no, "title": title, "start_sec": start, "source": source,
                     "result_sec": fin, "timeline_sec": tl_t, "candidates": cand,
                     "timeline_source": (tl.get(no) or {}).get("source")})
        if fin is not None:
            prev_fin = prev_res = fin
        elif start is not None:
            prev_fin = start

    # 2차: 남은 경기는 같은 종목의 보통 경기 시간(결과 시각 - 출발)으로 추정, 그것도 없으면 앞뒤 사이 보간
    dur: dict[str, list[float]] = {}
    for x in rows:
        if x["start_sec"] is not None and x["result_sec"] is not None and x["source"] == "출발음":
            dur.setdefault(event_key(x["title"]), []).append(x["result_sec"] - x["start_sec"])
    allmed = statistics.median([v for d in dur.values() for v in d]) if dur else 60
    for x in rows:                       # 출발음 후보가 여럿이면 보통 경기 시간에 가장 맞는 것
        if x["start_sec"] is None and len(x["candidates"]) > 1:
            med = statistics.median(dur.get(event_key(x["title"]), [allmed]))
            x["start_sec"] = min(x["candidates"], key=lambda b: abs((x["result_sec"] - b) - med))
    for i, x in enumerate(rows):
        if x["start_sec"] is not None:
            continue
        d = dur.get(event_key(x["title"]))
        if x["result_sec"] is not None and d:
            x["start_sec"], x["source"] = x["result_sec"] - statistics.median(d), "추정(결과 시각-보통 경기 시간)"
            continue
        prev = next((y["start_sec"] for y in reversed(rows[:i]) if y["start_sec"] is not None), None)
        nxt = next((y["start_sec"] for y in rows[i + 1:] if y["start_sec"] is not None), None)
        if prev is not None and nxt is None:
            gaps = [rows[k + 1]["start_sec"] - rows[k]["start_sec"] for k in range(i - 1)
                    if rows[k]["start_sec"] is not None and rows[k + 1]["start_sec"] is not None]
            x["start_sec"] = prev + (statistics.median(gaps[-20:]) if gaps else 90)
            x["source"] = "추정(앞 경기 + 보통 간격)"
            continue
        if prev is not None and nxt is not None:
            j0 = max(k for k in range(i) if rows[k]["start_sec"] is not None)
            j1 = min(k for k in range(i + 1, len(rows)) if rows[k]["start_sec"] is not None)
            x["start_sec"] = prev + (nxt - prev) * (i - j0) / (j1 - j0)
            x["source"] = "추정(앞뒤 경기 사이 보간)"

    for x in rows:
        x.pop("candidates", None)
        s = x["start_sec"]
        x["start_kst"] = (day0 + timedelta(seconds=offset + s)).isoformat() if s is not None else None
        x["diff_vs_timeline"] = round(s - x["timeline_sec"], 1) if s is not None and x["timeline_sec"] is not None else None

    out = {"video_offset_sec": offset, "video_start_kst": (day0 + timedelta(seconds=offset)).isoformat(),
           "clock_samples": n_clock, "races": rows}
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")

    from collections import Counter
    print(f"영상 0초 = {out['video_start_kst']} (전광판 시계 {n_clock}개)")
    print("출발 시각 근거:", dict(Counter(x["source"] for x in rows)))
    diffs = [x for x in rows if x["diff_vs_timeline"] is not None]
    same = sum(1 for x in diffs if abs(x["diff_vs_timeline"]) < 2)
    print(f"음성 타임라인과 비교: {len(diffs)}경기 중 {same}경기 일치(2초 안), {len(diffs) - same}경기 다름")
    for x in diffs:
        if abs(x["diff_vs_timeline"]) >= 2:
            print(f"  {x['match_no']} {x['diff_vs_timeline']:+.0f}s  ({x['timeline_source']} → {x['source']})")


if __name__ == "__main__":
    sys.exit(main())
