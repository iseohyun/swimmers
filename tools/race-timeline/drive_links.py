"""구글 드라이브(데스크톱 앱)로 올린 경기 영상의 링크를 race-videos.js 에 채운다.

구글 드라이브 데스크톱 앱이 PC에 두는 메타데이터 DB(mirror_metadata_sqlite.db)의 사본을 읽어
공유 폴더 안 파일 이름(예: '226-3 남자 40~49세이하 배영 50m 결승.mp4') → 클라우드 파일 ID 를 얻는다.
업로드 중인 파일은 아직 ID 가 없을 수 있으니, 업로드가 끝난 뒤 다시 돌리면 나머지가 채워진다.
원본 DB 는 건드리지 않고 임시 사본만 읽는다.

예:
  python -X utf8 tools/race-timeline/drive_links.py --folder-id 17lb55NDT6Hhz_waDIimCMJlZ_F0ODATA --comp busan-2026 --out race-videos.js
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

NO_RE = re.compile(r"^(\d{3}-\d{1,2})\s")
HEADER = """// ==========================================================================
// Swimmers - 경기(조)별 중계 영상 링크 (구글 드라이브 공유 폴더의 파일)
// tools/race-timeline/drive_links.py 가 만든다. 직접 고치지 말고 스크립트를 다시 돌린다.
// 형식: RACE_VIDEO_LINKS[대회ID][경기번호] = "https://drive.google.com/file/d/<파일ID>/view"
// ==========================================================================

export const RACE_VIDEO_LINKS = """


def find_db() -> Path:
    base = Path(os.environ["LOCALAPPDATA"]) / "Google" / "DriveFS"
    cands = sorted(glob.glob(str(base / "*" / "mirror_metadata_sqlite.db")), key=os.path.getmtime, reverse=True)
    if not cands:
        raise SystemExit("구글 드라이브 데스크톱 앱의 mirror_metadata_sqlite.db 를 찾지 못했습니다")
    return Path(cands[0])


def read_links(db: Path, folder_id: str) -> tuple[dict[str, str], int]:
    with tempfile.TemporaryDirectory() as tmp:
        copy = Path(tmp) / "meta.db"
        shutil.copyfile(db, copy)
        con = sqlite3.connect(copy)
        try:
            row = con.execute("select stable_id from items where id = ?", (folder_id,)).fetchone()
            if not row:
                raise SystemExit(f"폴더 {folder_id} 가 동기화 목록에 없습니다")
            rows = con.execute(
                "select i.id, i.local_title, s.cloud_id from items i "
                "join stable_parents sp on sp.item_stable_id = i.stable_id "
                "left join stable_ids s on s.stable_id = i.stable_id "
                "where sp.parent_stable_id = ? and i.trashed = 0", row).fetchall()
        finally:
            con.close()
    links = {}
    for item_id, title, cloud_id in rows:
        fid = item_id if not item_id.startswith("local-") else cloud_id
        m = NO_RE.match(title or "")
        if m and fid and not fid.startswith("local"):
            links[m.group(1)] = f"https://drive.google.com/file/d/{fid}/view"
    return links, len(rows)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--folder-id", required=True, help="공유 폴더 ID (drive.google.com/drive/folders/<ID>)")
    ap.add_argument("--comp", required=True, help="대회 ID (예: busan-2026)")
    ap.add_argument("--out", required=True, help="race-videos.js")
    ap.add_argument("--db", help="mirror_metadata_sqlite.db 경로 (기본: 자동 찾기)")
    args = ap.parse_args()

    links, total = read_links(Path(args.db) if args.db else find_db(), args.folder_id)
    out = Path(args.out)
    data = {}
    if out.exists():
        m = re.search(r"RACE_VIDEO_LINKS\s*=\s*(\{.*\});?\s*$", out.read_text(encoding="utf-8"), re.S)
        if m:
            data = json.loads(m.group(1))
    data.setdefault(args.comp, {}).update(links)
    data[args.comp] = dict(sorted(data[args.comp].items(), key=lambda kv: tuple(map(int, kv[0].split("-")))))
    out.write_text(HEADER + json.dumps(data, ensure_ascii=False, indent=2) + ";\n", encoding="utf-8")
    print(f"폴더 안 파일 {total}개 중 링크 {len(links)}개 → {out} (대회 {args.comp} 전체 {len(data[args.comp])}개)")


if __name__ == "__main__":
    sys.exit(main())
