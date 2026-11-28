# Swimmers 프로젝트 아키텍처 규칙

## 1. CSS 스타일링 아키텍처
- **방식**: 기존 `Geoje Swimmers`의 바닐라 CSS 아키텍처(`style.css`, `sidebar.css`, `live-schedule.css` + 페이지별 인라인 스타일)를 그대로 승계한다.
- 새로운 UI(대회 목록 모달, 자료 없음 상태, 공유 카드 등)도 기존 디자인 토큰(`#0f172a`, `#0284c7`, `#f8fafc`, Pretendard 폰트)에 맞춰 일관되게 스타일링한다.

## 2. 이원화 버전 관리 및 캐시 버스팅 체계
- **정식 시맨틱 버전 (`APP_SEMVER`)**: `version.js`에 기록하며, 사용자 승인 시에만 갱신한다. (초기: `1.0.0`)
- **일자 기반 캐시 버스팅 태그 (`CACHE_TAG`)**: `YYYYMMDDvN` 형식(예: `20261128v1`)으로 관리하며, 코드 수정 및 배포 시 자동 갱신하여 브라우저 강제 새로고침 없이 최신 번들이 로드되도록 한다.
- HTML/JS 내 정적 리소스 쿼리스트링(`?v=20261128v1`)은 `version.js`의 `CACHE_TAG`와 동기화한다.

## 3. 멀티 대회 데이터 & DB 아키텍처
- 모든 대회 메타데이터는 `competitions.js`를 단일 진실 공급원(Single Source of Truth)으로 관리한다.
- Firebase 프로젝트(`gmdc-swim-records`)는 기존 DB를 그대로 사용하되, 대회 ID별 문서 키로 분리한다:
  - `geoje-2026`: 기존 문서(`live_status_student_2026`, `live_status_adult_2026`) 그대로 유지
  - `busan-2026`: 신규 문서(`live_status_busan_2026_student`, `live_status_busan_2026_adult`) 사용
- 자료가 존재하지 않는 탭/항목은 빈 화면이나 오류 대신 일관된 **`자료 없음`** 안내 카드를 표시한다.
