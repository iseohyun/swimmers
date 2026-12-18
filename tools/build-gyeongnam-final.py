# -*- coding: utf-8 -*-
"""경남연맹회장배 2026 확정 대진표 만들기 (연맹 최종 대진표 엑셀 → 대진표 DB 올림용 JSON 1개)

이 스크립트에는 개인정보가 없다. 입력 엑셀과 출력 JSON(선수 실명)은 저장소 밖이나
.gitignore 된 private/ 에만 둔다. 출력 JSON은 tools/upload-bracket.mjs 로 Firestore 에 올린다.

예상 대진표(build-gyeongnam-bracket.py)와 다른 점
  - 실제 대회는 학생부·일반부가 종목마다 번갈아 진행된다 (핀자유형100 일반부 → 자유형50 학생부 → 자유형50 일반부 …).
    그래서 부별 문서 2개가 아니라 대회 전체를 한 줄로 담은 문서 1개(<대회>_all)를 만든다.
    경기마다 dv(학생부/성인부)를 적어 두어 화면이 부별로 걸러 볼 수 있게 한다.
  - 경기 번호·조·레인은 연맹 대진표 그대로. 단체전은 소속(팀 이름)만 있어 이름 칸에도 팀 이름을 넣는다.

시간 (예상)
  - 경기 시작 08:30 (세부운영지침), 개회식 11:30 (감독자 회의 자료) — 그 시각에 진행 중인 경기 바로 뒤에 휴식.
  - 조당 기준 시간은 2026 부산체육회장배 실제 진행 기록의 종목별 중앙값 (예상 대진표와 같은 값).

사용:
  python -I tools/build-gyeongnam-final.py <대진표(최종).xlsx> <출력 폴더> [--rev final-1218] [--ceremony-min 20]
"""
import argparse
import datetime as dt
import io
import json
import os
import re

import openpyxl

COMP_ID = "gyeongnam-2026"
START = "08:30"
CEREMONY_AT = "11:30"

# 부산체육회장배 2026 실측 중앙값(조 시작 → 다음 조 시작, 초)을 반올림 — build-gyeongnam-bracket.py 와 같은 값
BASE_SEC = {
    "student": {"자유형": 95, "배영": 100, "접영": 100, "평영": 110},
    "adult": {"핀자유형": 120, "자유형": 75, "배영": 95, "접영": 90, "평영": 110},
    "relay": {"계영": 250, "혼계영": 340},
}
STROKES = ["혼계영", "핀자유형", "자유형", "배영", "계영", "접영", "평영"]   # 앞에서부터 찾는다 (혼계영 > 계영, 핀자유형 > 자유형)
HEAD_RE = re.compile(r"^(\d{3})(?:-(\d+))?$")   # 조가 하나뿐인 종목은 '143' 처럼 조 번호 없이 적혀 있다


def hm_to_sec(hm):
    h, m = hm.split(":")
    return int(h) * 3600 + int(m) * 60


def fmt(sec):
    return f"{sec // 3600:02d}:{sec % 3600 // 60:02d}"


def parse_title(raw):
    """'남자 학생부 2G 자유형50 결승' → (성별, 부, 그룹, 영법, 거리, 화면 제목)"""
    t = re.sub(r"\s+", " ", str(raw or "")).strip()
    gender = "남자" if t.startswith("남자") else "여자" if t.startswith("여자") else "혼성"
    div = "student" if "학생부" in t else "adult" if "일반부" in t else None
    if div is None:
        raise ValueError(f"부를 알 수 없는 경기: {raw}")
    stroke = next((s for s in STROKES if s in t.replace(" ", "")), None)
    if stroke is None:
        raise ValueError(f"영법을 알 수 없는 경기: {raw}")
    m = re.search(stroke + r"\s*(\d+)", t)
    dist = f"{m.group(1)}m" if m else ""
    gm = re.search(r"(\d+G|\d+세이하)", t)
    group = gm.group(1) if gm else ("일반부" if div == "adult" else "학생부")
    title = re.sub(stroke + r"\s*(\d+)", lambda x: f"{stroke} {x.group(1)}m", t)   # 자유형50 → 자유형 50m
    return gender, div, group, stroke, dist, title


def read_bracket(path):
    ws = openpyxl.load_workbook(path, data_only=True).worksheets[0]
    races, cur, issues = [], None, []
    for row in ws.iter_rows(values_only=True):
        first = str(row[0]).strip() if row[0] is not None else ""
        if first.endswith(".0"):
            first = first[:-2]
        # 경기 머리 줄: 번호 + 제목('… 결승'). 번호만 보면 레인 숫자와 헷갈리므로 제목 칸도 본다
        if HEAD_RE.match(first) and isinstance(row[1], str) and "결승" in row[1]:
            gender, div, group, stroke, dist, title = parse_title(row[1])
            cur = {"n": first, "t": title, "g": gender, "s": stroke, "d": dist, "gr": group,
                   "r": 1 if stroke in ("계영", "혼계영") else 0, "div": div, "l": []}
            races.append(cur)
            continue
        if cur is None or not isinstance(row[0], (int, float)):
            continue
        lane = int(row[0])
        name = str(row[1]).strip() if row[1] else ""
        team = str(row[2]).strip() if row[2] else ""
        if not name and not team:
            continue                                   # 빈 레인
        if cur["r"]:
            name = name or team                        # 단체전: 영자 명단은 당일 제출이라 팀 이름만
        elif not name:
            issues.append(f"{cur['n']} {lane}레인: 이름 없이 소속만 ({team})")
        cur["l"].append([lane, name, team])
    return races, issues


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("xlsx")
    ap.add_argument("outdir")
    ap.add_argument("--rev", default="final-1218")
    ap.add_argument("--status", default="final", choices=["preview", "final"])
    ap.add_argument("--ceremony-min", type=int, default=20)
    ap.add_argument("--source", default="제4회 경남수영연맹회장배 대진표(최종) (경상남도수영연맹, 12. 18 받음)")
    a = ap.parse_args()

    races, issues = read_bracket(a.xlsx)
    t0, cer_at = hm_to_sec(START), hm_to_sec(CEREMONY_AT)
    acc, cer_after = 0, None
    for i, r in enumerate(races):
        r["b"] = BASE_SEC["relay"][r["s"]] if r["r"] else BASE_SEC[r["div"]][r["s"]]
        r["o"] = acc                                   # 08:30 부터 이 경기까지 누적 초 (휴식 제외)
        r["q"] = i + 1                                 # 대회 전체 순서
        r["dv"] = "학생부" if r["div"] == "student" else "성인부"
        acc += r["b"]
        if cer_after is None and t0 + acc >= cer_at:
            cer_after = i                              # 11:30 에 진행 중인 경기
    cer_sec = a.ceremony_min * 60
    breaks = []
    if cer_after is not None:
        cr = races[cer_after]
        breaks.append({"after": cer_after + 1, "sec": cer_sec, "label": f"개회식 (11:30, 예상 {a.ceremony_min}분 휴식)",
                       "id": "sched_brk_ceremony", "o": cr["o"] + cr["b"]})
    end_sec = t0 + acc + (cer_sec if cer_after is not None else 0)

    out_races = [{k: v for k, v in r.items() if k != "div"} for r in races]
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).isoformat(timespec="seconds")
    payload = {
        "v": 1, "comp_id": COMP_ID, "division": "all", "rev": a.rev, "status": a.status,
        "source": a.source, "generated_at": now, "start": START, "breaks": breaks,
        "total_races": len(out_races),
        "order_note": "연맹 최종 대진표 순서 그대로 (학생부·일반부가 종목마다 번갈아 진행)",
        "races": out_races,
    }
    os.makedirs(a.outdir, exist_ok=True)
    path = os.path.join(a.outdir, f"{COMP_ID}_all.json")
    with io.open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

    n_stu = sum(1 for r in races if r["div"] == "student")
    lines = [f"전체 {len(races)}경기 (학생부 {n_stu} · 성인부 {len(races) - n_stu}) / 시작 {START} / 예상 종료 {fmt(end_sec)}",
             f"선수 칸 {sum(len(r['l']) for r in races)}개 / 파일 {os.path.getsize(path):,} bytes"]
    if cer_after is not None:
        cr = races[cer_after]
        lines.append(f"개회식 휴식: {cr['n']} ({cr['t']}) 뒤, 예상 {fmt(t0 + cr['o'] + cr['b'])}부터 {a.ceremony_min}분")
    if issues:
        lines.append("확인할 점")
        lines += ["- " + x for x in issues]
    report = "\n".join(lines) + "\n"
    with io.open(os.path.join(a.outdir, f"{COMP_ID}_all_report.txt"), "w", encoding="utf-8") as f:
        f.write(report)
    print(path)
    print(report)


if __name__ == "__main__":
    main()
