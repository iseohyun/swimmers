# -*- coding: utf-8 -*-
"""경남연맹회장배 2026 예상 대진표 만들기 (연맹 참가신청 명단 엑셀 → 대진표 DB 올림용 JSON)

이 스크립트에는 개인정보가 없다. 입력 엑셀과 출력 JSON(선수 실명)은 저장소 밖이나
.gitignore 된 private/ 에만 둔다. 출력 JSON은 tools/upload-bracket.mjs 로 Firestore 에 올린다.

요강 '경기순서': 핀자유형100(일반부) → 자유형50 → 배영50 → 계영200 → 접영50 → 평영50 → 혼계영200
  지난 대회(부산체육회장배 등)처럼 학생부를 먼저 모두 치르고, 이어서 일반부(성인부)를 치른다고 예상한다.
  각 부 안에서는 위 종목 순서, 한 종목 안에서는 그룹(학생부 1G→4G, 일반부 5G→8G) 순, 그룹 안에서는 남 → 여.

조 편성
  같은 그룹 · 같은 성별 · 같은 영법끼리 한 경기. 8레인(10레인 중 대회 8레인)씩 나누어 -1, -2, -3 …
  조 인원은 고르게(앞 조가 1명 더). 같은 팀은 가급적 다른 조로 뗀다('개인'은 팀으로 보지 않음).
  단체전은 명단을 당일 오전에 내므로 부·성별마다 자리 1칸(조 수 미정)만 둔다.

시간
  조당 기준 시간은 2026 부산체육회장배 실제 진행 기록의 종목별 중앙값을 쓴다.
  개회식 휴식(기본 10:00 무렵 20분)은 그 시각에 진행 중인 경기 바로 뒤에 넣는다.

사용:
  python -I tools/build-gyeongnam-bracket.py <참가신청명단.xlsx> <출력 폴더> [--rev preview-1207] [--status preview]
"""
import argparse
import datetime as dt
import io
import json
import math
import os
from collections import Counter, defaultdict

import openpyxl

COMP_ID = "gyeongnam-2026"
LANES = 8
START = "08:30"
CEREMONY = {"at": "10:00", "sec": 1200, "label": "개회식 (예상 20분 휴식)"}

# 부산체육회장배 2026 실측 중앙값(조 시작 → 다음 조 시작, 초)을 반올림
BASE_SEC = {
    "student": {"자유형": 95, "배영": 100, "접영": 100, "평영": 110},
    "adult": {"핀자유형": 120, "자유형": 75, "배영": 95, "접영": 90, "평영": 110},
    "relay": {"계영": 250, "혼계영": 340},
}
DIST = {"핀자유형": "100m", "자유형": "50m", "배영": "50m", "접영": "50m", "평영": "50m", "계영": "200m", "혼계영": "200m"}
ORDER = ["핀자유형", "자유형", "배영", "계영", "접영", "평영", "혼계영"]   # 요강 경기순서
INDIVIDUAL_GROUPS = [("student", g) for g in ("1G", "2G", "3G", "4G")] + [("adult", g) for g in ("5G", "6G", "7G", "8G")]
RELAY_UNITS = [("student", "12세이하부"), ("student", "15세이하부"), ("adult", "일반부")]
NO_TEAM = {"개인", ""}


def parse_event(raw):
    s = str(raw or "").replace(" ", "").strip()
    if not s:
        return None
    for key in ("핀자유형", "자유형", "배영", "접영", "평영"):
        if s.startswith(key):
            return key
    raise ValueError(f"알 수 없는 종목: {raw}")


def read_sheet(ws, label):
    rows, issues = [], []
    for r in ws.iter_rows(min_row=2, values_only=True):
        no, name, team, gender, group = r[0], r[1], r[2], r[3], r[4]
        if not name:
            continue
        group = str(group or "").strip().upper()
        if group.isdigit():
            group += "G"   # 일부 줄은 '1'처럼 G 없이 적혀 있음
        evs = []
        for raw in (r[5], r[6]):
            try:
                e = parse_event(raw)
            except ValueError as ex:
                issues.append(f"{label} {no} {name}: {ex}")
                e = None
            if e and e not in evs:
                evs.append(e)
        rows.append({"no": no, "name": str(name).strip(), "team": str(team or "").strip() or "개인",
                     "gender": str(gender or "").strip(), "group": group, "events": evs})
    return rows, issues


def split_heats(swimmers):
    """명단 순서의 선수 목록 → 조 목록 (같은 팀은 가급적 다른 조로)"""
    n = len(swimmers)
    h = max(1, math.ceil(n / LANES))
    base, extra = divmod(n, h)
    caps = [base + (1 if i < extra else 0) for i in range(h)]
    heats = [[] for _ in range(h)]
    team_cnt = [Counter() for _ in range(h)]
    by_team, loners = defaultdict(list), []
    for s in swimmers:
        (loners if s["team"] in NO_TEAM else by_team[s["team"]]).append(s)
    for team, members in sorted(by_team.items(), key=lambda kv: (-len(kv[1]), kv[1][0]["no"])):
        for s in members:
            best = min((i for i in range(h) if len(heats[i]) < caps[i]),
                       key=lambda i: (team_cnt[i][team], -(caps[i] - len(heats[i])), i))
            heats[best].append(s)
            team_cnt[best][team] += 1
    for s in loners:
        best = min((i for i in range(h) if len(heats[i]) < caps[i]), key=lambda i: (-(caps[i] - len(heats[i])), i))
        heats[best].append(s)
    out = []
    for hs in heats:   # 조 안: 명단 순서, 같은 팀이 옆 레인에 붙지 않게
        pool, arranged = sorted(hs, key=lambda s: s["no"]), []
        while pool:
            pick = next((s for s in pool if not arranged or s["team"] in NO_TEAM or s["team"] != arranged[-1]["team"]), pool[0])
            arranged.append(pick)
            pool.remove(pick)
        out.append(arranged)
    return out


def hm_to_sec(hm):
    h, m = hm.split(":")
    return int(h) * 3600 + int(m) * 60


def build(stu_rows, adu_rows):
    rows = {"student": stu_rows, "adult": adu_rows}
    buckets = defaultdict(list)
    for div, rs in rows.items():
        for s in rs:
            for e in s["events"]:
                buckets[(e, div, s["group"], s["gender"])].append(s)

    seq, report = [], []   # seq: 대회 전체 경기 순서 (한 조 = 한 항목) — 학생부 전부 → 일반부 전부
    event_no, same_team, unavoidable = 1, 0, 0
    for cur_div, stroke in [(d, st) for d in ("student", "adult") for st in ORDER]:
        if stroke in ("계영", "혼계영"):
            for div, unit in RELAY_UNITS:
                if div != cur_div:
                    continue
                for gender in ("남", "여"):
                    g_label = "남자" if gender == "남" else "여자"
                    no = f"{event_no}-1"
                    seq.append({"div": div, "n": no, "t": f"{g_label} {unit} {stroke} 200m (명단 당일 제출 · 조 수 미정)",
                                "g": g_label, "s": stroke, "d": "200m", "gr": unit, "r": 1,
                                "b": BASE_SEC["relay"][stroke], "l": []})
                    report.append(f"  {event_no:>3}  {g_label} {unit} {stroke}200m: 단체전 자리 (조 수 미정)")
                    event_no += 1
            continue
        for div, group in INDIVIDUAL_GROUPS:
            if div != cur_div or (stroke == "핀자유형" and div != "adult"):
                continue
            for gender in ("남", "여"):
                sw = buckets.pop((stroke, div, group, gender), [])
                if not sw:
                    continue
                g_label = "남자" if gender == "남" else "여자"
                heats = split_heats(sw)
                tc = Counter(s["team"] for s in sw if s["team"] not in NO_TEAM)
                unavoidable += sum(max(0, c - len(heats)) for c in tc.values())
                for hi, heat in enumerate(heats, start=1):
                    htc = Counter(s["team"] for s in heat if s["team"] not in NO_TEAM)
                    same_team += sum(c - 1 for c in htc.values() if c > 1)
                    seq.append({"div": div, "n": f"{event_no}-{hi}", "t": f"{g_label} {group} {stroke} {DIST[stroke]}",
                                "g": g_label, "s": stroke, "d": DIST[stroke], "gr": group, "r": 0,
                                "b": BASE_SEC[div][stroke],
                                "l": [[li, s["name"], s["team"]] for li, s in enumerate(heat, start=1)]})
                report.append(f"  {event_no:>3}  {g_label} {group} {stroke}{DIST[stroke]}: {len(sw)}명 → {len(heats)}조 ({'/'.join(str(len(h)) for h in heats)})")
                event_no += 1

    # 전체 시간표: o = 경기 시작부터 이 경기까지 누적 초 (다른 부 경기 포함, 휴식은 빼고 —
    # 휴식은 앱이 '예정 휴식' 카드로 따로 더한다). 개회식은 그 시각에 진행 중인 경기 바로 뒤.
    t0, cer_at = hm_to_sec(START), hm_to_sec(CEREMONY["at"])
    acc, ceremony_after = 0, None
    for i, race in enumerate(seq):
        race["o"] = acc
        acc += race["b"]
        if ceremony_after is None and t0 + acc >= cer_at:
            ceremony_after = i
    end_sec = t0 + acc + (CEREMONY["sec"] if ceremony_after is not None else 0)
    # 일반부 시작 = 학생부 마지막 경기가 끝나는 시각(개회식 휴식 포함), 분 단위로 올림.
    # 일반부 경기가 하나도 없는 명단이면(단체전 자리도 없을 때) 전체가 끝나는 시각으로 둔다.
    first_adult = next((i for i, r in enumerate(seq) if r["div"] == "adult"), None)
    if first_adult is None:
        adult_start = end_sec
    else:
        adult_start = t0 + seq[first_adult]["o"] + (CEREMONY["sec"] if ceremony_after is not None and ceremony_after < first_adult else 0)
    adult_start = (adult_start + 59) // 60 * 60
    return seq, report, ceremony_after, end_sec, (same_team, unavoidable), buckets, adult_start


def fmt(sec):
    return f"{sec // 3600:02d}:{sec % 3600 // 60:02d}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("xlsx")
    ap.add_argument("outdir")
    ap.add_argument("--rev", default="preview-1208")
    ap.add_argument("--status", default="preview", choices=["preview", "final"])
    ap.add_argument("--source", default="2026경남연맹회장배 참가신청 명단 (경상남도수영연맹, 12. 7 받음)")
    a = ap.parse_args()

    wb = openpyxl.load_workbook(a.xlsx, data_only=True)
    sheets = {ws.title.strip(", "): ws for ws in wb.worksheets}
    stu_rows, i1 = read_sheet(sheets["학생부"], "학생부")
    adu_rows, i2 = read_sheet(sheets["일반부"], "일반부")
    seq, report, cer_after, end_sec, (same, unav), left, adult_start = build(stu_rows, adu_rows)

    os.makedirs(a.outdir, exist_ok=True)
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).isoformat(timespec="seconds")
    for div in ("student", "adult"):
        races = []
        for gi, race in enumerate(seq):
            if race["div"] != div:
                continue
            r = {k: v for k, v in race.items() if k != "div"}
            r["q"] = gi + 1           # 대회 전체 순서
            races.append(r)
        # 부의 시작 시각과 o(그 부 시작부터의 누적 초): 학생부 08:30, 일반부는 학생부가 끝난 뒤
        base_o = races[0]["o"] if races else 0
        for r in races:
            r["o"] -= base_o
        div_start = START if div == "student" else fmt(adult_start)
        # 개회식 휴식: 이 부 목록에서 휴식 직전(전체 순서상 휴식 앞)의 마지막 경기 뒤
        breaks = []
        if cer_after is not None:
            local_after = max((i + 1 for i, r in enumerate(races) if r["q"] - 1 <= cer_after), default=None)
            if local_after:
                cer_race = seq[cer_after]
                breaks.append({"after": local_after, "sec": CEREMONY["sec"], "label": CEREMONY["label"], "id": "sched_brk_ceremony",
                               "o": cer_race["o"] + cer_race["b"] - base_o})   # 휴식 시작의 전체 순서상 시각
        payload = {
            "v": 1, "comp_id": COMP_ID, "division": div, "rev": a.rev, "status": a.status,
            "source": a.source, "generated_at": now, "start": div_start, "breaks": breaks,
            "total_races": len(seq),
            "order_note": "학생부를 먼저 모두 치르고 일반부를 이어서 치른다고 예상 · 부마다 요강 경기순서: 핀자유형100(일반부) → 자유형50 → 배영50 → 계영200 → 접영50 → 평영50 → 혼계영200",
            "races": races,
        }
        path = os.path.join(a.outdir, f"{COMP_ID}_{div}.json")
        with io.open(path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        print(f"{path}: {len(races)}경기, {os.path.getsize(path):,} bytes")

    cer = seq[cer_after] if cer_after is not None else None
    with io.open(os.path.join(a.outdir, f"{COMP_ID}_report.txt"), "w", encoding="utf-8") as f:
        f.write(f"전체 {len(seq)}경기 / 학생부 시작 {START} / 일반부 시작 {fmt(adult_start)} / 예상 종료 {fmt(end_sec)}\n")
        if cer:
            f.write(f"개회식 휴식: {cer['n']} ({cer['t']}) 뒤, 예상 {fmt(hm_to_sec(START) + cer['o'] + cer['b'])}부터 {CEREMONY['sec'] // 60}분\n")
        f.write(f"같은 조에 남은 같은 팀 {same}건 (팀 인원이 조 수보다 많아 피할 수 없는 최소 {unav}건)\n")
        f.write(f"순서에 없는 묶음: {dict((k, len(v)) for k, v in left.items())}\n\n")
        f.write("\n".join(report) + "\n")
        if i1 or i2:
            f.write("\n확인할 점\n" + "\n".join("- " + x for x in i1 + i2) + "\n")
    print(open(os.path.join(a.outdir, f"{COMP_ID}_report.txt"), encoding="utf-8").read()[:600])


if __name__ == "__main__":
    main()
