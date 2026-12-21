# Swimmers - 수영대회 기록 통합 포털

여러 대회를 지원하는 모집서 · 대회요강 · 실시간 대진표 · 대회결과 통합 웹 애플리케이션입니다.

## 등록된 대회
1. **2026 경남수영연맹 회장배 전국 마스터즈 수영대회 (2026. 12. 20)** — 개인 출전 대회(우리 팀 기본값 없음, 각자 이름을 등록). 처음 접속하면 여는 기본 대회
2. **제4회 부산광역시체육회장배 전국 생활체육 수영대회 (2026. 11. 29)** — 우리 팀: `파닥`
3. **제19회 거제시장배 전국 마스터즈 수영대회 (2026. 10. 24 ~ 25)** — 우리 팀: `거제몽꾸`, `거제야르`

대회 설정은 `competitions.js` 한 곳에서 관리합니다. 기본 대회는 `DEFAULT_COMPETITION_ID` 로 정합니다.

## 메뉴 구성
- 상단 **현재 대회 이름** 클릭: 등록된 대회 목록 모달 팝업에서 대회 전환
- `1. 모집` (모집서 작성 · 모집현황)
- `2. 대회요강` (모집요강 · 감독자회의 · 진행요약 — 진행요약은 학생부·성인부를 합쳐 보는 대회만)
- `3. 학생부` (대진표 · 접수분석 · 진행요약 · 결과분석 · 기록지DB)
- `4. 성인부` (대진표 · 접수분석 · 진행요약 · 결과분석 · 기록지DB)
- `5. 설정` (기본 설정 · 우리팀 설정 · 권한 설정 · 공유 · 가상 테스트)

## 대진표 자료
- **경남 2026**: Firestore `competition_brackets/<대회>_<부>` 에서 읽습니다 (선수 명단을 저장소에 두지 않음).
  만들기 `tools/build-gyeongnam-bracket.py`, 올리기 `tools/upload-bracket.mjs`
- **부산 · 거제 2026**: 저장소의 `races-data-busan.js`, `races-data-geoje.js`

## 실행 방법
```bash
node server.js
```
브라우저에서 `http://localhost:3000` 접속 (처음 접속하면 기본 대회의 첫 화면으로 이동).

- 포트는 환경 변수 `PORT` 로 바꿉니다. (PowerShell 예: `$env:PORT=5174; node server.js`)
- 기본은 이 컴퓨터에서만 접속됩니다. 같은 와이파이의 휴대폰으로 보려면 `HOST=0.0.0.0` 으로 실행합니다. (PowerShell 예: `$env:HOST='0.0.0.0'; node server.js`)
- 개인정보 폴더(`private/`, `excel/`, `photos/`, `recordings/`)와 점(.)으로 시작하는 경로는 제공하지 않습니다.

## 작업 PC에서 하기
- 작업 PC(`ssh mainpc`)의 `C:\git\swimmers` 에도 같은 저장소와 녹음이 있습니다. 실행 방법은 위와 같습니다.
- 맞추기 (노트북에서): `node tools/sync-pc.mjs`
  - 코드: PC가 GitHub 최신 커밋을 받습니다(`git pull`). 커밋 · 푸시하지 않은 변경은 가지 않으니 먼저 커밋 · 푸시합니다.
  - 녹음 · 개인 자료(`recordings/` · `private/` · `excel/` · `photos/`): PC에 없거나 크기가 다른 파일만 ssh 로 보냅니다. 지운 것은 옮기지 않습니다.
  - `--pull`: PC에만 있는 것을 노트북으로 받습니다(200MB 넘는 원본 영상은 `--big` 일 때만). `--dry-run`: 목록만 봅니다.
  - 노트북에 `C:\git\swimmers-audio-lab` 이 있으면 PC의 같은 자리도 `git pull` 합니다(PC에 없으면 받는 명령을 알려 줍니다).
- PC에는 whisper 서버 · 학습 도구(Python 3.12, faster-whisper, torch, transformers, peft)와 ffmpeg · yt-dlp 가 있습니다.

## 개발자 도구 (별도 저장소)
- 마이크 자동 진행을 개발 · 시험하는 소리 분석 도구는 **[swimmers-audio-lab](https://github.com/iseohyun/swimmers-audio-lab)** 에 있습니다. 앱 사용에는 필요 없습니다.
- 필요할 때 이 폴더 옆에 받습니다: `git clone https://github.com/iseohyun/swimmers-audio-lab.git C:\git\swimmers-audio-lab`
- 옆에 있으면 `node server.js` 가 녹음 모으기 · 라벨링(`/tools/audio-lab/label.html`)을 켭니다. 다른 곳에 두었으면 `SWIMMERS_LAB_DIR` 로 알려 줍니다.
- 녹음은 여전히 이 폴더의 `recordings/` 에 쌓입니다(저장소에 올리지 않음).

## 개발 문서
- 아키텍처 규칙: `.agents/rules/project_architecture.md`
- 설계서(컨셉 · 결정 · 미결): `docs/spec/README.md`
  - 마이크 자동 진행: `docs/spec/02_마이크_자동_진행.md`
