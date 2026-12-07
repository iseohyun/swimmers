"""공식 기록지(사진을 사람이/모델이 옮겨 적은 텍스트)를 대진표와 맞춰 기록 DB 에 반영한다.

입력 transcribed.txt 형식:
  EVENT|여자 29세이하 자유형 50m 결승
  순위|성명|소속|기록|비고        (순위·기록 없으면 빈칸, 비고: DQ, DQ? 등)

- 같은 경기명(조 합침)의 대진표 레인에서 이름으로 찾고, 같은 이름이 둘이면 소속으로 가린다.
- 기록 있음 → sec, DQ → sec 빈칸 + note "DQ(기록)", 기록 없음 → note "DNS".
- 영상(전광판 OCR) 기록과 비교해 일치/차이/새로 채움을 보고한다.
- --apply 면 competition_live_status/ocr_results_<대회>_<부> 의 해당 레인을 덮어쓴다(나머지는 유지).
  덮어쓰기 전에 기존 문서를 항상 백업한다: --backup 폴더, 주지 않으면 --out 파일이 있는 폴더.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from publish_firebase import get_doc, put_doc  # noqa: E402


def norm(s: str) -> str:
    return re.sub(r"\s+", "", str(s or "")).replace("(", "").replace(")", "")


def to_sec(rec: str | None) -> float | None:
    if not rec:
        return None
    m, _, s = rec.rpartition(":")
    return (int(m) * 60 if m else 0) + float(s)


def parse(path: Path) -> list[dict]:
    events, cur = [], None
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("EVENT|"):
            cur = {"title": line[6:].strip(), "rows": []}
            events.append(cur)
            continue
        rank, name, team, rec, note = (line.split("|") + [""] * 5)[:5]
        cur["rows"].append({"rank": int(rank) if rank.strip() else None, "name": name.strip(),
                            "team": team.strip(), "record": rec.strip() or None, "note": note.strip()})
    return events


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sheets", required=True)
    ap.add_argument("--races", required=True, help="이 부의 data_races_*.json")
    ap.add_argument("--division", required=True, choices=["student", "adult"])
    ap.add_argument("--video", help="scoreboard.py 의 results.json (영상 기록과 비교)")
    ap.add_argument("--comp", default="busan-2026")
    ap.add_argument("--out", required=True, help="대응 결과 json")
    ap.add_argument("--backup", help="--apply 때 기존 문서 백업 폴더 (기본: --out 파일이 있는 폴더)")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    races = json.loads(Path(args.races).read_text(encoding="utf-8"))
    by_title: dict[str, list] = {}
    for r in races:
        t = re.sub(r"\s+", " ", r["title"]).strip()
        for l in r["lanes"]:
            by_title.setdefault(t, []).append({"no": r["primary_match_no"], "lane": l["lane"],
                                               "name": l["name"], "team": l.get("team") or ""})
    video = {}
    if args.video:
        for x in json.loads(Path(args.video).read_text(encoding="utf-8")):
            for l in x["lanes"]:
                video[f"{x['match_no']}_{l['lane']}"] = l.get("record")

    matched, problems = [], []
    for ev in parse(Path(args.sheets)):
        lanes = by_title.get(ev["title"])
        if lanes is None:
            problems.append(f"[경기명 없음] {ev['title']}")
            continue
        used = set()
        for row in ev["rows"]:
            cands = [l for l in lanes if norm(l["name"]) == norm(row["name"]) and (l["no"], l["lane"]) not in used]
            if len(cands) > 1:
                cands = [l for l in cands if norm(l["team"]) == norm(row["team"])] or cands
            if not cands:                       # 괄호 숫자(동명이인 표시) 등 앞부분만 같은 경우
                cands = [l for l in lanes if norm(l["name"]).startswith(norm(row["name"])[:3])
                         and norm(l["team"]) == norm(row["team"]) and (l["no"], l["lane"]) not in used]
            moved = False
            if not cands:                       # 대진표의 다른 경기명에 있는 선수 (현장에서 조를 옮겨 뛴 경우)
                others = [dict(l, title=t) for t, ls in by_title.items() if t != ev["title"] for l in ls
                          if norm(l["name"]) == norm(row["name"])
                          and norm(l["team"]).startswith(norm(row["team"]))]
                if len(others) == 1:
                    cands, moved = others, True
            if len(cands) != 1:
                problems.append(f"[대진표에서 {'못 찾음' if not cands else '여러 명'}] {ev['title']} {row['name']}({row['team']})")
                continue
            l = cands[0]
            used.add((l["no"], l["lane"]))
            key = f"{l['no']}_{l['lane']}"
            note = row["note"].rstrip("?")
            if note == "DQ":
                sec, note_out = "", f"DQ({row['record']})" if row["record"] else "DQ"
            elif row["record"]:
                sec, note_out = f"{to_sec(row['record']):.2f}", ""
            else:
                sec, note_out = "", "DNS"
            v = video.get(key)
            vs = to_sec(v) if v and v[0].isdigit() else None
            cmp = ("새로 채움" if vs is None and sec else
                   "일치" if vs is not None and sec and abs(vs - float(sec)) < 0.005 else
                   "차이" if vs is not None and sec else
                   "영상에만 기록" if vs is not None and not sec else "-")
            matched.append({"key": key, "title": ev["title"], "name": row["name"], "team": row["team"],
                            "rank": row["rank"], "record": row["record"], "sec": sec, "note": note_out,
                            "uncertain": row["note"].endswith("?"), "video": v, "compare": cmp,
                            "moved_from": l.get("title") if moved else None})
            if moved:
                problems.append(f"[다른 종목 기록지에 있음] {row['name']}: 대진표 {l['title']} {l['no']} {l['lane']}레인 → 기록지 {ev['title']} (대진표 자리에 반영)")
        for l in lanes:
            if (l["no"], l["lane"]) not in used and f"{l['no']}_{l['lane']}" not in {m["key"] for m in matched}:
                problems.append(f"[기록지에 없음] {ev['title']} {l['no']} {l['lane']}레인 {l['name']}({l['team']})")

    Path(args.out).write_text(json.dumps({"matched": matched, "problems": problems}, ensure_ascii=False, indent=1),
                              encoding="utf-8")
    from collections import Counter
    print(f"대응 {len(matched)}건:", dict(Counter(m["compare"] for m in matched)))
    for m in matched:
        if m["compare"] in ("차이", "영상에만 기록") or m["uncertain"]:
            print(f"  {m['compare']}{' (불확실)' if m['uncertain'] else ''}: {m['key']} {m['name']} 기록지 {m['record'] or '-'} {m['note']} / 영상 {m['video']}")
    print(f"문제 {len(problems)}건")
    for p in problems:
        print("  " + p)

    if args.apply:
        path = f"competition_live_status/ocr_results_{args.comp}_{args.division}"
        old = get_doc(path) or {}
        # 덮어쓰기 전에 기존 문서를 항상 남긴다 (되돌릴 수 있게). 백업을 못 쓰면 여기서 멈추고 DB 는 건드리지 않는다.
        backup_dir = Path(args.backup) if args.backup else Path(args.out).resolve().parent
        backup_dir.mkdir(parents=True, exist_ok=True)
        backup_file = backup_dir / f"backup_{time.strftime('%Y%m%d_%H%M%S')}_official_{args.comp}_{args.division}.json"
        backup_file.write_text(json.dumps(old, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"기존 문서 백업 → {backup_file}")
        entries = dict(old.get("entries") or {})
        now = int(time.time() * 1000)
        for m in matched:
            entries[m["key"]] = {"sec": m["sec"], "note": m["note"], "updatedAt": now, "source": "official_sheet"}
        new = {**old, "entries": entries, "compId": args.comp,
               "updated_at": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()),
               "updated_by": "공식 기록지 사진 + 영상 전광판 OCR"}
        put_doc(path, new)
        print(f"→ {path} 에 {len(matched)}건 반영")


if __name__ == "__main__":
    sys.exit(main())
