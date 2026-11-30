"""영상에서 확정한 출발 시각과 전광판 기록을 Firestore 에 반영한다.

1. 실시간 진행 상태 (attendance/live_status_<대회>_<부>): history 의 경기별 시작·종료 시각을 실제 출발 시각으로 바꾼다.
   - 휴게(breaks)는 기존 항목을 그대로 두고 시각만 (앞 경기 결과 시각 ~ 다음 경기 출발)로 맞춘다.
2. 기록지 DB (competition_live_status/ocr_results_<대회>_<부>): entries["경기번호_레인"] = {sec, note, updatedAt}.

기본은 미리보기(쓰기 없음). --apply 를 주면 기존 문서를 work 폴더에 백업한 뒤 덮어쓴다.
Firestore 규칙상 이 두 컬렉션은 로그인 없이 쓸 수 있다(attendanceEdit=all, competition_live_status 공개).
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

PROJECT = "gmdc-swim-records"
BASE = f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents"


# ---------------------------------------------------------------- Firestore REST
def to_value(v):
    if v is None:
        return {"nullValue": None}
    if isinstance(v, bool):
        return {"booleanValue": v}
    if isinstance(v, int):
        return {"integerValue": str(v)}
    if isinstance(v, float):
        return {"doubleValue": v}
    if isinstance(v, str):
        return {"stringValue": v}
    if isinstance(v, list):
        return {"arrayValue": {"values": [to_value(x) for x in v]}}
    if isinstance(v, dict):
        return {"mapValue": {"fields": {k: to_value(x) for k, x in v.items()}}}
    raise TypeError(type(v))


def from_value(v):
    (k, x), = v.items()
    if k == "integerValue":
        return int(x)
    if k == "arrayValue":
        return [from_value(y) for y in x.get("values", [])]
    if k == "mapValue":
        return {a: from_value(b) for a, b in x.get("fields", {}).items()}
    return x


def get_doc(path: str) -> dict | None:
    try:
        with urllib.request.urlopen(f"{BASE}/{path}") as r:
            j = json.load(r)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    return {k: from_value(v) for k, v in j.get("fields", {}).items()}


def put_doc(path: str, data: dict) -> None:
    body = json.dumps({"fields": {k: to_value(v) for k, v in data.items()}}).encode()
    req = urllib.request.Request(f"{BASE}/{path}", data=body, method="PATCH",
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req) as r:
        r.read()


# ---------------------------------------------------------------- 만들기
def iso(dt_str: str) -> str:
    """'2026-11-29T08:31:51.2+09:00' → UTC 'Z' 표기 (앱이 쓰는 형식)."""
    d = datetime.fromisoformat(dt_str).astimezone(timezone.utc)
    return d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond // 1000:03d}Z"


def build_live(division: str, order: list[str], rec: dict, old: dict | None, offset_iso) -> dict:
    """order: 이 부의 경기번호(앱 race_index 순서). rec: 경기번호 → reconciled 항목."""
    starts = [rec[no]["start_kst"] for no in order]
    if any(s is None for s in starts):
        missing = [no for no, s in zip(order, starts) if s is None]
        raise SystemExit(f"{division}: 출발 시각이 없는 경기 {missing}")
    breaks = [dict(b) for b in (old or {}).get("breaks", []) if isinstance(b, dict)]
    # 현장에서 ▶를 늦게 누르면 휴게 위치가 몇 경기 어긋난다. 앞뒤 5경기 안의 가장 긴 공백(10분 이상)으로 옮긴다.
    st_sec = [_sec(iso(x)) for x in starts]
    for b in breaks:
        k = b.get("after_race_index")
        if k is None:
            continue
        k = int(k)
        window = [j for j in range(max(1, k - 5), min(len(order) - 1, k + 5) + 1)]
        best = max(window, key=lambda j: st_sec[j] - st_sec[j - 1]) if window else k
        if st_sec[best] - st_sec[best - 1] >= 600 and best != k:
            print(f"  [{division}] 휴게 {b.get('id')}: {k}번째 경기 뒤 → {best}번째 경기 뒤 (실제 공백 "
                  f"{int((st_sec[best] - st_sec[best - 1]) // 60)}분)")
            b["after_race_index"] = best
    brk_after = {int(b["after_race_index"]): b for b in breaks if b.get("after_race_index") is not None}

    hist = []
    for i, no in enumerate(order, start=1):
        st = iso(starts[i - 1])
        result = rec[no].get("result_sec")
        if i < len(order):
            fin = iso(starts[i])
            if i in brk_after:              # 휴게 앞 경기는 결과가 뜬 때(없으면 출발 90초 뒤) 끝난 것으로
                fin = offset_iso(result) if result is not None else iso_add(st, 90)
                if _sec(fin) >= _sec(iso(starts[i])):
                    fin = st
                brk_after[i]["started_at"] = fin
                brk_after[i]["finished_at"] = iso(starts[i])
                brk_after[i]["duration_sec"] = int(round(_sec(iso(starts[i])) - _sec(fin)))
                brk_after[i]["state"] = "finished"
        else:
            fin = offset_iso(result) if result is not None else st
        hist.append({
            "race_index": i,
            "started_at": st,
            "finished_at": fin,
            "duration_sec": max(0, int(round(_sec(fin) - _sec(st)))),
            "is_interpolated": not rec[no]["source"] in ("출발음", "해설(출발했습니다)"),
        })
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
    return {
        "division": division,
        "status": "finished",
        "current_race_index": len(order),
        "started_at": hist[0]["started_at"],
        "current_race_started_at": hist[-1]["started_at"],
        "finished_at": hist[-1]["finished_at"],
        "is_paused": False,
        "pause_started_at": None,
        "total_paused_sec": 0,
        "history": hist,
        "breaks": breaks,
        "removed_scheduled_break_ids": (old or {}).get("removed_scheduled_break_ids") or [],
        "pending_sync": False,
        "has_unmerged_interpolation": False,
        "last_action_type": "video_restore",
        "local_action_id": f"video_restore_{int(time.time() * 1000)}",
        "updated_at": now,
        "updated_by": "영상 보정",
    }


def iso_add(z: str, sec: float) -> str:
    d = datetime.fromisoformat(z.replace("Z", "+00:00")) + timedelta(seconds=sec)
    return d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond // 1000:03d}Z"


def _sec(z: str) -> float:
    return datetime.fromisoformat(z.replace("Z", "+00:00")).timestamp()


def to_seconds(rec: str) -> str:
    m, _, s = rec.rpartition(":")
    return f"{(int(m) * 60 if m else 0) + float(s):.2f}"


def build_results(order: list[str], results: dict) -> dict:
    now = int(time.time() * 1000)
    entries = {}
    for no in order:
        for lane in results.get(no, {}).get("lanes", []):
            r = lane.get("record")
            if not r:
                continue
            if r[0].isdigit():
                entries[f"{no}_{lane['lane']}"] = {"sec": to_seconds(r), "note": "", "updatedAt": now}
            else:
                entries[f"{no}_{lane['lane']}"] = {"sec": "", "note": r, "updatedAt": now}
    return entries


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--comp", default="busan-2026")
    ap.add_argument("--live-docs", nargs=2, metavar=("STUDENT", "ADULT"),
                    default=["live_status_busan_2026_student", "live_status_busan_2026_adult"])
    ap.add_argument("--races", nargs=2, metavar=("STUDENT_JSON", "ADULT_JSON"), required=True)
    ap.add_argument("--reconciled", required=True)
    ap.add_argument("--results", required=True)
    ap.add_argument("--backup", required=True, help="기존 문서를 저장할 폴더")
    ap.add_argument("--apply", action="store_true", help="실제로 쓴다 (없으면 미리보기)")
    args = ap.parse_args()

    recd = json.loads(Path(args.reconciled).read_text(encoding="utf-8"))
    rec = {x["match_no"]: x for x in recd["races"]}
    from datetime import timedelta
    day0 = datetime.fromisoformat(recd["video_start_kst"])
    offset_iso = lambda video_sec: iso((day0 + timedelta(seconds=video_sec)).isoformat())
    results = {x["match_no"]: x for x in json.loads(Path(args.results).read_text(encoding="utf-8"))}
    backup = Path(args.backup)
    backup.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")

    for division, races_json, live_doc in zip(("student", "adult"), args.races, args.live_docs):
        order = [r["primary_match_no"] for r in json.loads(Path(races_json).read_text(encoding="utf-8"))]
        live_path = f"attendance/{live_doc}"
        res_path = f"competition_live_status/ocr_results_{args.comp}_{division}"
        old_live, old_res = get_doc(live_path), get_doc(res_path)
        new_live = build_live(division, order, rec, old_live, offset_iso)
        entries = build_results(order, results)
        new_res = {"entries": entries, "compId": args.comp,
                   "updated_at": new_live["updated_at"], "updated_by": "영상 전광판 OCR"}
        if old_res and isinstance(old_res.get("entries"), dict):
            # 이미 사람이 넣은 기록이 있으면 지우지 않고 그 위에 덮는다
            new_res["entries"] = {**old_res["entries"], **entries}

        h = new_live["history"]
        print(f"[{division}] {len(h)}경기 {h[0]['started_at']} ~ {h[-1]['finished_at']}, "
              f"실측 {sum(not x['is_interpolated'] for x in h)} / 추정 {sum(x['is_interpolated'] for x in h)}, "
              f"휴게 {len(new_live['breaks'])}개, 기록 {len(entries)}건 "
              f"(기존 진행 기록 {len((old_live or {}).get('history', []))}건, 기존 기록 {len((old_res or {}).get('entries', {}) or {})}건)")
        (backup / f"new_{live_doc}.json").write_text(json.dumps(new_live, ensure_ascii=False, indent=1), encoding="utf-8")
        (backup / f"new_ocr_results_{args.comp}_{division}.json").write_text(
            json.dumps(new_res, ensure_ascii=False, indent=1), encoding="utf-8")
        if args.apply:
            (backup / f"backup_{stamp}_{live_doc}.json").write_text(
                json.dumps(old_live, ensure_ascii=False, indent=1), encoding="utf-8")
            (backup / f"backup_{stamp}_ocr_results_{args.comp}_{division}.json").write_text(
                json.dumps(old_res, ensure_ascii=False, indent=1), encoding="utf-8")
            put_doc(live_path, new_live)
            put_doc(res_path, new_res)
            print(f"  → {live_path}, {res_path} 반영 (백업: {backup})")
    if not args.apply:
        print("미리보기만 했습니다. --apply 로 실제 반영합니다.")


if __name__ == "__main__":
    sys.exit(main())
