# Swimmers 설계서

> 버전 1.0 · 최종 수정 2026-12-21 · 상태: 운영 중 (경남 2026 대회 뒤 마이크 자동 진행 개선 중)

이 폴더는 Swimmers의 **설계**를 담습니다. 무엇을, 왜 만드는지 적는 곳입니다.
WebApp Common GUI 「문서 작성 표준」(`sh-standard/webapp-common-gui/rules/docs-standard.md`)을 따릅니다.

- 실행 방법과 메뉴: [README](../../README.md)
- 코드 구조와 지킬 것: [프로젝트 규칙](../../.agents/rules/project_architecture.md)
- 소리 시험대 · 실측 · 명령: [audio-lab README](https://github.com/iseohyun/swimmers-audio-lab/blob/main/audio-lab/README.md)
- 구현 현황: 아직 따로 두지 않습니다. 각 문서의 「지금 상태」 절이 대신합니다.

## 문서 목록

| 번호 | 문서 | 다루는 내용 |
| :---: | --- | --- |
| 1 | [개요](01_개요.md) | 한 줄 요약, 핵심 목표(P1~P4), 메뉴 흐름, 범위와 제약 |
| 2 | [마이크 자동 진행](02_마이크_자동_진행.md) | 부저 · 사회자 안내로 지금 경기를 넘기는 기능의 원칙, 판단 흐름, 결정 기록, 실측, 다음 단계 |

## 읽는 순서

| 읽는 사람 | 추천 순서 |
| --- | --- |
| 처음 보는 사람 | 1 |
| 마이크 자동 진행 개발 | 2 → [audio-lab README](https://github.com/iseohyun/swimmers-audio-lab/blob/main/audio-lab/README.md) |

## 작성 양식 · 표기 · 인용

- 양식과 표기는 Common GUI 「문서 작성 표준」을 그대로 씁니다. 날짜 `YYYY-MM-DD`, 시각 `HH:MM`, *(YYYY-MM-DD 확정)* · *(구현 기준)* · *(추정)*.
- 절은 파일 번호를 따라 `2.3`처럼 붙입니다. 코드 주석은 `SPEC 2.3`, 결정은 `SPEC D-07`처럼 인용합니다.
- 결정 `D-xx` · 미결 `Q-xx` 번호는 프로젝트 전체에서 하나뿐이며, 끝나도 다시 쓰지 않습니다.

## 변경 이력

| 버전 | 날짜 | 내용 |
| --- | --- | --- |
| 1.0 | 2026-12-21 | 설계서 폴더를 만들었습니다. `.agents/rules/live_audio_concept.md`의 마이크 자동 진행 컨셉을 표준 양식으로 옮겼습니다(2, D-01 ~ D-08, Q-01 ~ Q-04). 개요를 새로 썼습니다(1). |
