# race-timeline — 중계 영상 음성으로 경기 구간 나누기

대회 중계 영상(유튜브)의 음성을 듣고, 각 경기가 몇 시 몇 분에 시작하는지 대진표와 맞춰 적어 준다.

```
08:52:00 남자 40~49세이하 배영 50m 결승, 조동우, 변상호, 김종윤, 김대진, 김용민, 최종용, 최민성, 성기혁 (추정)
```

## 준비 (한 번만)

```powershell
pip install faster-whisper yt-dlp nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"
```

- ffmpeg 가 PATH 에 있어야 한다.
- NVIDIA GPU 가 있어야 한다. 10시간 영상을 받아 적는 데 RTX 5060 Ti 기준 약 50분 걸린다.

## 실행 (저장소 루트에서)

```powershell
python -X utf8 tools/race-timeline/race_timeline.py --url "https://www.youtube.com/watch?v=fOmKYOjN2rg" --audio recordings/busan-2026/busan-2026-fOmKYOjN2rg_16k.wav --races data_races_busan_student_2026.json data_races_busan_adult_2026.json --work recordings/busan-2026/work --out recordings/busan-2026/timeline.txt
```

- 음성 파일이 아직 없으면 `--audio` 를 빼면 된다. `--url` 에서 내려받는다.
- 중간 결과(음성인식·출발음)는 `--work` 에 캐시된다. 다시 돌리면 맞추기 단계만 몇 초 만에 끝난다.
- `--anchor start` 를 주면 줄 앞 시각이 안내 시각 대신 출발음 시각이 된다.

## 결과 파일

| 파일 | 내용 |
|---|---|
| `timeline.txt` | `hh:mm:ss 종목, 선수…` 한 줄씩. 유튜브 챕터·댓글에 그대로 붙여 넣을 수 있다 |
| `timeline.json` | 경기번호, 안내 시각, 출발 시각, 근거(`source`), 들린 이름 수, 바로가기 링크 |
| `work/announcements.txt` | 찾아낸 안내 후보와 읽어 낸 특징 (성별/구분/영법/거리/조) |
| `work/beeps_890_1023.json` | 출발음 시각 목록 (초) |

`source` 값은 근거가 강한 것부터 다음과 같다.

- `안내`: 해설의 "다음은 남자 유아부 자유형 50m 결승 3조…"와 맞췄다.
- `선수 이름`: 그 구간 해설에서 대진표 이름이 2명 이상 들렸다.
- `안내(출발음 없음)`: 출발음은 못 잡았고, 안내와 "선수들 출발했습니다"로 맞췄다. 계영처럼 함성이 큰 경기가 여기에 해당한다.
- `추정(출발음 순서)`: 안내도 이름도 없어 출발음 순서로만 정했다. 줄 끝에 `(추정)`이 붙는다.

## 동작 원리

1. **출발음 감지**: 2026 부산 대회의 전자 출발음은 **890Hz 와 1023Hz 가 동시에 0.35~2초** 울린다. 둘 중 하나만 울리는 소리(해설·함성)는 거른다. 10초 안에 이어진 출발음은 하나로 합친다. 첫 안내보다 5분 넘게 앞선 출발음은 시험음으로 보고 버린다.
2. **음성인식**: faster-whisper large-v3 로 30분씩 받아 적는다. 일괄(batched) 모드는 일부 구간을 통째로 빠뜨려서 순차 모드를 쓴다.
3. **안내 읽기**: 영법 낱말 앞뒤에서 성별·나이 구분·거리·조를 읽는다. 오인식 변형(자영·자형=자유형, 개형·계양=계영, 얌자=남자, "50에서 59세" …)도 받아 준다. "총 3조로 진행"은 조 수이므로 그 종목 1조로 본다.
4. **맞추기**: 출발음(시간순)과 경기(번호순)를 하나씩, 둘 다 증가하게 짝짓는 동적 계획법이다. 출발음 직전 안내가 그 경기를 가리키면 가산하고, 다른 경기를 가리키면 감산한다. 그 구간 해설에 나온 선수 이름 수도 가산한다.

## 전광판으로 기록지 만들기 · 경기별 영상 · Firestore 반영

중계 화면은 경기마다 전광판(경기번호·레인·성명·소속·기록·순위)으로 넘어간다. 이를 읽어 기록지를 만든다.

```powershell
pip install rapidocr_onnxruntime opencv-python-headless
yt-dlp --js-runtimes node -f 299 --http-chunk-size 10M -o recordings/busan-2026/busan-2026-fOmKYOjN2rg_1080p.mp4 "https://www.youtube.com/watch?v=fOmKYOjN2rg"
python -X utf8 tools/race-timeline/scoreboard.py --video recordings/busan-2026/busan-2026-fOmKYOjN2rg_1080p.mp4 --races data_races_busan_student_2026.json data_races_busan_adult_2026.json --timeline recordings/busan-2026/timeline.json --work recordings/busan-2026/work --out recordings/busan-2026/results.txt --url "https://www.youtube.com/watch?v=fOmKYOjN2rg"
python -X utf8 tools/race-timeline/reconcile.py --results recordings/busan-2026/results.json --timeline recordings/busan-2026/timeline.json --beeps recordings/busan-2026/work/beeps_890_1023.json --ocr recordings/busan-2026/work/scoreboard/ocr --date 2026-11-29 --out recordings/busan-2026/reconciled.json
python -X utf8 tools/race-timeline/cut_clips.py --video recordings/busan-2026/busan-2026-fOmKYOjN2rg_1080p.mp4 --audio recordings/busan-2026/busan-2026-fOmKYOjN2rg.webm --results recordings/busan-2026/results.json --timeline recordings/busan-2026/timeline.json --keyframes recordings/busan-2026/work/scoreboard/keyframes_pts.txt --out recordings/busan-2026/clips
python -X utf8 tools/race-timeline/publish_firebase.py --races data_races_busan_student_2026.json data_races_busan_adult_2026.json --reconciled recordings/busan-2026/reconciled.json --results recordings/busan-2026/results.json --backup recordings/busan-2026/work/firestore
```

- `scoreboard.py`: 키프레임에서 화면 대부분이 어두운 장면(전광판)을 찾고, 2초 간격으로 OCR 한다. 경기번호는 머리글에서, 기록은 레인 줄 위치에서 읽는다. 카메라 확대가 장면마다 달라 머리글과 `SAMIK` 상표 사이 거리로 줄 간격을 잰다. 이름·소속은 대진표에서 가져오고, 순위는 조 안의 기록 순서로 매긴다(전광판 순위는 대조용).
- `reconcile.py`: 전광판 아래 시계(HH:MM)로 영상 0초의 실제 시각을 잡고, (앞 경기 결과가 뜬 때, 이 경기 결과가 뜬 때) 사이의 마지막 출발음을 실제 출발 시각으로 정한다.
- `cut_clips.py`: 조마다 (안내 ~ 결과 전광판 끝) 구간을 다시 인코딩 없이 잘라 음성을 붙인다.
- `drive_links.py`: 잘라낸 영상을 구글 드라이브 데스크톱 앱의 동기화 폴더(공유 폴더)에 넣은 뒤 돌린다. 앱이 PC에 두는 메타데이터 DB 사본에서 파일 이름 → 파일 ID 를 읽어 `race-videos.js` 를 채운다(기록지DB·결과분석의 ▶ 영상 링크). 업로드 중인 파일은 ID 가 아직 없으니 끝난 뒤 다시 돌린다.
  `python -X utf8 tools/race-timeline/drive_links.py --folder-id 17lb55NDT6Hhz_waDIimCMJlZ_F0ODATA --comp busan-2026 --out race-videos.js`
- `publish_firebase.py`: 실시간 진행 상태 문서의 history 를 실제 출발 시각으로, 기록지 DB(`ocr_results_*`)를 전광판 기록으로 채운다. 기본은 미리보기, `--apply` 로 반영(기존 문서는 백업).

## 다른 대회에 쓸 때

- 출발음 기계가 다르면 주파수가 다를 수 있다. 출발 직전 몇 초의 스펙트럼을 보고 `--beep-hz 주파수1 주파수2` 로 바꾼다.
- 대진표는 `data_races_*.json` 형식(`primary_match_no`, `title`, `lanes[].name`)이면 된다.

## 2026 부산 대회 결과 (fOmKYOjN2rg, 10시간 9분)

- 293경기 중 284경기를 찾았다: 안내 76, 선수 이름 83, 출발음 없는 안내 4, 추정 121.
- 출발음 298개를 감지했다.
- 검증
  - 종목명이 분명한 안내 43건 중 42건이 바로 다음 출발음에 배정된 경기와 종목이 일치했다.
  - 이름과 어긋나는 배정은 283건 중 4건이었다. 그중 2건은 같은 학생이 나오는 계영이다.
- 해설 마이크가 꺼진 구간이 있다(04:00~04:30 등). 그 구간은 출발음 순서로만 정해져서 `(추정)`이 많다.
- 알려진 오류: 222-1/222-2 는 해설의 조 번호 오인식 때문에 한 칸 어긋나 있다.
