// ==========================================================================
// Swimmers - Multi-Competition Prospectus Content (모집요강 콘텐츠)
// ==========================================================================

const GN_FORMS = "reference/gyeongnam-2026";

export const PROSPECTUS_BY_COMP = {
  "gyeongnam-2026": {
    metaBar: "2026. 12. 20(일) 08:30 ~ · 창원실내수영장 · 개회식 11:30 · 최종 대진표 12. 18",
    // 단톡방 등에 붙여 넣는 출전 안내문 (대회요강 위 '안내문 복사' 버튼)
    noticeText: `[2026 경남수영연맹회장배 출전 안내]

■ 일시·장소: 2026. 12. 20(일) / 창원실내수영장
■ 종별(한국 나이 = 2026 - 출생연도 + 1)
 - 12세이하부: 1G 7~8세 / 2G 9~10세 / 3G 11~12세
 - 15세이하부: 4G 13~15세
 - 일반부: 5G 16~29세 / 6G 30대 / 7G 40대 / 8G 50세 이상
■ 종목: 자유형·배영·접영·평영 50m, 핀자유형 100m(일반부만), 계영·혼계영 200m(단체)
■ 개인전은 1인 2종목까지 (단체전 제외)
■ 참가비: 1인 30,000원 — 12/8(화) 17:00까지 경남은행 207-0126-1116-06 (예금주 경상남도수영연맹)
   개인은 본인 이름, 팀은 대표자 이름으로 일괄 입금 (개별 입금 금지)
■ 접수: 마감 (12/6 17:00)
■ 신청: Swimmers > 1. 모집 > 모집서 작성 (이름·성별·생년월일·주민등록상 시군·종목)
■ 준비물: 신분증 (일반부: 주민등록증·운전면허증·여권 등 / 학생부: 학생증·청소년증 등, 사본 가능), 상해보험 가입 권장
■ 주민등록 주소가 경남이면 2027 전국생활체육대축전 경남선발전 대상
■ 환불: 대회 당일 출전 불가 진단서(부상·감염병)를 낸 경우만
■ 대진표: 12/18 연맹 최종 대진표 — Swimmers 대회요강 > 대진표 (학생부·일반부 한 순서 · 실시간 진행·호출 알림)
■ 관중석: 2층 일반부·학생부 따로 추첨 배정 (토요일) — Swimmers 대회요강 > 자리안내
■ 당일: 06:00 입장 · 07:00 감독자 회의 · 08:05 워밍업 끝 · 08:30 경기 시작 · 10:00 단체전 오더지 마감 · 11:30 개회식`,
    html: `<h2 class="rules-main-title">2026 경남수영연맹 회장배 전국 마스터즈 수영대회 요강</h2>
<div class="rules-revision-banner" style="background:#eff6ff; border:1px solid #bfdbfe; border-left:4px solid #2563eb; padding:12px 16px; border-radius:8px; margin-bottom:20px;">
  <div style="display:flex; align-items:center; gap:6px; font-weight:800; color:#1d4ed8; font-size:14px; margin-bottom:4px;">
    <span>2027년 전국생활체육대축전 수영경기 경남선발전 겸임</span>
    <span style="font-size:11px; background:#dbeafe; color:#1e40af; padding:1px 6px; border-radius:4px;">공식 요강 11.25</span>
  </div>
  <p style="font-size:12.5px; color:#1e293b; margin:0; line-height:1.55;">
    <strong>대회일:</strong> 2026. 12. 20(일) &nbsp;|&nbsp; <strong>접수:</strong> 마감 (12. 6 17:00) &nbsp;|&nbsp; <strong>대진표:</strong> 12. 18 연맹 최종 대진표 — <a href="#" data-goto-view="bracket" style="color:#0284c7;font-weight:800;">대회요강 &gt; 대진표</a>
  </p>
</div>

<h3 class="rules-section-title">공지. 대회 참가 접수 마감 및 참가비 납부 안내 <span style="font-size:11px; background:#fee2e2; color:#b91c1c; padding:1px 6px; border-radius:4px; vertical-align:middle;">추가 공지</span></h3>
<div class="rules-card-box" style="line-height:1.7; border-left:4px solid #dc2626;">
  참가 신청 접수가 마감되어 참가비 납부 방법을 안내합니다. <span style="color:#64748b;">(경상남도수영연맹)</span>
  <div style="margin-top:8px;"><strong>■ 참가비 납부</strong></div>
  <ul class="rules-list" style="margin:4px 0 0;">
    <li><strong>납부기한:</strong> <span style="color:#dc2626;font-weight:800;">2026. 12. 8(화) 17:00까지</span></li>
    <li><strong>입금계좌:</strong> 경남은행 <code>207-0126-1116-06</code> (예금주: 경상남도수영연맹)</li>
  </ul>
  <div style="margin-top:8px;"><strong>■ 입금자명 및 납부 방법</strong></div>
  <ul class="rules-list" style="margin:4px 0 0;">
    <li><strong>개인 참가자:</strong> 참가 신청자 본인 이름으로 입금</li>
    <li><strong>단체 참가자:</strong> 참가비를 모아 참가 신청 때 등록한 <strong>대표자 이름</strong>으로 한 번에 입금 (개별 입금 금지)</li>
  </ul>
  <div style="margin-top:8px;"><strong>■ 유의사항</strong></div>
  <ul class="rules-list" style="margin:4px 0 0;">
    <li>입금 내역은 차례로 확인하며 미입금자에게만 따로 연락 — 입금 확인 개별 문의는 자제</li>
    <li>환불은 부상·감염병으로 대회 당일(12. 20) 출전이 불가능하다는 의학적 소견이 적힌 의료기관 진단서를 낸 경우에만 예외로 가능</li>
  </ul>
</div>

<h3 class="rules-section-title">0. 우리 팀 출전 안내</h3>
<div class="rules-card-box" style="line-height:1.7;">
  <strong>① 모집서 작성</strong> — <a href="#" data-goto-view="recruit-form" style="color:#0284c7;font-weight:800;">1. 모집 &gt; 모집서 작성</a>에서 이름·성별·생년월일·주민등록상 시군·출전종목(최대 2개)을 입력합니다.<br/>
  <strong>② 접수현황 확인</strong> — <a href="#" data-goto-view="recruit-status" style="color:#0284c7;font-weight:800;">모집현황</a>에서 우리 명단과 대회 전체 접수현황(연맹 발표 명단)을 봅니다.<br/>
  <strong>③ 참가신청서 제출</strong> — 모집현황의 <strong>참가신청서 엑셀 만들기</strong>로 연맹 양식을 채워 <strong>gn_aquatics@naver.com</strong>으로 보냅니다.<br/>
  &nbsp;&nbsp;&nbsp;메일·파일 제목: <code>2026 경남수영연맹회장배 참가신청(부별/팀명/인원)</code> &nbsp;예) <code>2026 경남수영연맹회장배 참가신청(일반부/개인/1)</code><br/>
  <strong>④ 참가비 입금</strong> — 1인 30,000원, <strong>12. 8(화) 17:00까지</strong> 경남은행 207-0126-1116-06(경상남도수영연맹). 개인은 본인 이름, 팀은 대표자 이름으로 일괄 입금.<br/>
  <strong>⑤ 대회 당일</strong> — 신분증(사본 가능) 지참, 상해보험 가입 권장, 단체전 명단은 당일 오전 제출.
</div>

<h3 class="rules-section-title">1. 대회 개요</h3>
<div class="rules-info-vertical">
  <div class="rules-info-item"><strong>• 대회명:</strong> 2026 경남수영연맹 회장배 전국 마스터즈 수영대회 겸 2027년 전국생활체육대축전 수영경기 경남선발전</div>
  <div class="rules-info-item"><strong>• 기간:</strong> 2026년 12월 20일(일)</div>
  <div class="rules-info-item"><strong>• 장소:</strong> 창원실내수영장</div>
  <div class="rules-info-item"><strong>• 주최 / 주관 / 후원:</strong> 경상남도수영연맹 / 경상남도수영연맹 / 경상남도체육회</div>
  <div class="rules-info-item"><strong>• 종별:</strong> 12세이하부, 15세이하부, 일반부(고등부 포함)</div>
  <div class="rules-info-item"><strong>• 경기방법:</strong> 클럽 및 개인전, 예선 없이 타임레이스, 전자계시장비 사용</div>
</div>

<h3 class="rules-section-title">2. 종별 및 그룹 (한국 나이: 2026 − 출생연도 + 1)</h3>
<table class="rules-table">
  <thead><tr><th>종별</th><th>그룹</th><th>나이</th><th>출생연도</th><th>학년(참고)</th></tr></thead>
  <tbody>
    <tr><td rowspan="3" style="text-align:center;font-weight:700;">12세이하부</td><td style="text-align:center;">1G</td><td style="text-align:center;">7~8세</td><td style="text-align:center;">2019~2020</td><td>7세 ~ 1학년</td></tr>
    <tr><td style="text-align:center;">2G</td><td style="text-align:center;">9~10세</td><td style="text-align:center;">2017~2018</td><td>초2 ~ 3학년</td></tr>
    <tr><td style="text-align:center;">3G</td><td style="text-align:center;">11~12세</td><td style="text-align:center;">2015~2016</td><td>초4 ~ 5학년</td></tr>
    <tr><td style="text-align:center;font-weight:700;">15세이하부</td><td style="text-align:center;">4G</td><td style="text-align:center;">13~15세</td><td style="text-align:center;">2012~2014</td><td>초6 ~ 중2</td></tr>
    <tr><td rowspan="4" style="text-align:center;font-weight:700;">일반부</td><td style="text-align:center;">5G (1부)</td><td style="text-align:center;">16~29세</td><td style="text-align:center;">1998~2011</td><td>중3부터, 고등·대학부 포함</td></tr>
    <tr><td style="text-align:center;">6G (2부)</td><td style="text-align:center;">30~39세</td><td style="text-align:center;">1988~1997</td><td></td></tr>
    <tr><td style="text-align:center;">7G (3부)</td><td style="text-align:center;">40~49세</td><td style="text-align:center;">1978~1987</td><td></td></tr>
    <tr><td style="text-align:center;">8G (4부)</td><td style="text-align:center;">50세 이상</td><td style="text-align:center;">~1977</td><td></td></tr>
  </tbody>
</table>

<h3 class="rules-section-title">3. 경기종목</h3>
<table class="rules-table">
  <thead><tr><th>종목</th><th>12세이하부 (1~3G)</th><th>15세이하부 (4G)</th><th>일반부 (5~8G)</th></tr></thead>
  <tbody>
    <tr><td style="font-weight:700;">핀자유형 100m</td><td style="text-align:center;">-</td><td style="text-align:center;">-</td><td style="text-align:center;">○</td></tr>
    <tr><td style="font-weight:700;">자유형 · 배영 · 접영 · 평영 50m</td><td style="text-align:center;">○</td><td style="text-align:center;">○</td><td style="text-align:center;">○</td></tr>
    <tr><td style="font-weight:700;">계영 · 혼계영 200m (단체)</td><td style="text-align:center;">○</td><td style="text-align:center;">○</td><td style="text-align:center;">○</td></tr>
  </tbody>
</table>
<ul class="rules-list" style="margin-top:8px;">
  <li>모든 종목 남·여 구분. 개인전은 <strong>1인 2종목</strong>까지 (단체전 제외)</li>
  <li><strong>경기순서:</strong> 핀자유형100(일반부) → 자유형50 → 배영50 → 계영200 → 접영50 → 평영50 → 혼계영200</li>
  <li>조 편성·레인 배정은 연맹이 정하며, 진행 상황에 따라 일부 종목을 통합할 수 있음</li>
</ul>

<h3 class="rules-section-title">4. 단체전 구성</h3>
<ul class="rules-list">
  <li><strong>일반부:</strong> 1부(5G)·2부(6G)·3부(7G)·4부(8G) 각 1명씩 4명</li>
  <li><strong>12세이하부:</strong> 그룹별 1명씩 + 추가 1명(연령 구분 없음) <span style="color:#94a3b8;">※ 원문 일부 글자가 깨져 있어 연맹 확인 필요</span></li>
  <li><strong>15세이하부:</strong> 학년 상관없이 4명 (초6~중2)</li>
  <li>단체전 선수 명단은 <strong>경기 당일 오전</strong> 제출 (참가신청서의 단체전 시트)</li>
</ul>

<h3 class="rules-section-title">5. 참가자격</h3>
<ul class="rules-list">
  <li><strong>일반부:</strong> 최근 5년간 대한수영연맹 및 시·도 수영연맹에 전문체육 목적으로 등록한 사실이 없는 사람</li>
  <li><strong>학생부:</strong> 올해 대한수영연맹에 전문체육 목적으로 등록한 선수는 참가 불가</li>
  <li>완영이 가능하고 건강에 이상이 없는 사람</li>
  <li><strong>인원:</strong> 대회 전체 선착순 1,000명, 클럽·팀당 40명까지</li>
  <li>일반 참가자는 전국 수영동호인. <strong>선발전 대상</strong>은 대회일 기준 주민등록 주소가 경상남도인 사람</li>
  <li>참가자격 위배가 확인되면 실격, 해당 클럽은 해당 종목 차기대회 출전 금지</li>
</ul>

<h3 class="rules-section-title">6. 신청방법 · 참가비 · 환불</h3>
<ul class="rules-list">
  <li><strong>접수:</strong> 2026. 11. 30(월) 09:00 ~ 12. 6(일) 17:00 선착순</li>
  <li><strong>제출:</strong> 연맹 양식의 대회 참가 신청서 1부 — 성명, 성별, 생년월일, 주민등록상 주소지(시·군)를 정확히 기입</li>
  <li><strong>E-mail:</strong> gn_aquatics@naver.com &nbsp;/&nbsp; 메일·파일 제목 <code>2026 경남수영연맹회장배 참가신청(부별/팀명/인원)</code> 엄수</li>
  <li><strong>참가비:</strong> 일반부·학생부 모두 1인 30,000원, 단체전 참가비 없음. <strong>12. 8(화) 17:00까지</strong> 경남은행 207-0126-1116-06 (경상남도수영연맹) — 위 추가 공지 참고</li>
  <li><strong>환불:</strong> 신청 마감 전 취소 건만 (개인은 본인 계좌, 팀은 대표자 계좌로 일괄, 신분증 사본 필요). 마감 후에는 상해·질병으로 대회 기간이 포함된 진단서를 낸 경우에만 환불</li>
</ul>

<h3 class="rules-section-title">7. 경기 운영 · 이의신청</h3>
<ul class="rules-list">
  <li>대한수영연맹 및 AQUA(2023~2025) 경기규칙 적용, 심판은 경남수영연맹 공인심판</li>
  <li>전자계시장비 사용 (전광판 기록 미표출 시 백업·계시·착순·심판장 확인 후 결정)</li>
  <li>이의신청: 해당 종목 경기 종료 후 30분 이내 지도자(감독·코치)가 서면으로 심판장에게 제출, 상소위원회 판결이 최종 (1차 10만원, 2차 20만원)</li>
  <li>경기 중 상해 시 경기장에서 1차 응급치료 후 필요하면 인근 병원 후송</li>
</ul>

<h3 class="rules-section-title">8. 채점 및 시상</h3>
<table class="rules-table">
  <thead><tr><th>구분</th><th>1위</th><th>2위</th><th>3위</th><th>4위</th><th>5위</th><th>6위</th></tr></thead>
  <tbody>
    <tr><td style="text-align:center;font-weight:700;">개인전</td><td style="text-align:center;">7</td><td style="text-align:center;">5</td><td style="text-align:center;">4</td><td style="text-align:center;">3</td><td style="text-align:center;">2</td><td style="text-align:center;">1</td></tr>
    <tr><td style="text-align:center;font-weight:700;">단체전</td><td style="text-align:center;">14</td><td style="text-align:center;">10</td><td style="text-align:center;">8</td><td style="text-align:center;">6</td><td style="text-align:center;">4</td><td style="text-align:center;">2</td></tr>
  </tbody>
</table>
<ul class="rules-list" style="margin-top:8px;">
  <li>단체경기에 출전하지 않은 팀은 종합채점 제외, 학생부 종합은 12세이하·15세이하 합산, 동점이면 1위가 많은 팀 우선</li>
</ul>
<table class="rules-table">
  <thead><tr><th>구분</th><th>종합 우승</th><th>준우승</th><th>3위</th><th>최우수선수(남·여)</th></tr></thead>
  <tbody>
    <tr><td style="text-align:center;font-weight:700;">일반부</td><td>상장·트로피 / 100만원</td><td>상장·트로피 / 70만원</td><td>상장·트로피 / 50만원</td><td>상장·트로피 / 10만원</td></tr>
    <tr><td style="text-align:center;font-weight:700;">학생부</td><td>상장·트로피 / 50만원</td><td>상장·트로피 / 30만원</td><td>상장·트로피 / 20만원</td><td>상장·트로피 / 10만원</td></tr>
  </tbody>
</table>
<ul class="rules-list" style="margin-top:8px;">
  <li>개인전·단체전 1~3위 상장과 메달, 참가 선수 전원 기념품. 종합 시상은 모든 경기 종료 후 30분 이내</li>
</ul>

<h3 class="rules-section-title">9. 주의사항 · 준비물</h3>
<ul class="rules-list">
  <li><strong>신분증 필수 (사본 인정):</strong> 일반부 — 주민등록증, 운전면허증, 여권, 전자신분증, 내 생애 주기 캡처 중 1 / 학생부 — 학생증, 재학증명서, 청소년증, 전자신분증, 여권, 학교생활기록부 사본, 내 생애 주기 캡처 중 1 (내 생애 주기: 스포츠지원포털)</li>
  <li>상해보험 등 가입으로 대회 중 상해 사고 대비를 미리 마련</li>
  <li>건강 이상자·음주자 출전 불가 (선수 소집 시 건강상태 확인서 제출, 무작위 음주 측정)</li>
  <li>나이·선수경력·대리출전 등으로 물의를 빚은 팀은 해당 경기 실격</li>
  <li>경기 진행표 오류 정정은 대표자 회의에서. 상장·메달은 배부처에서 배부</li>
</ul>

<h3 class="rules-section-title">10. 2027 전국생활체육대축전 경남 선발 기준</h3>
<ul class="rules-list">
  <li><strong>일반부:</strong> 2026년 경상남도 도민체육대회 및 대한수영연맹 주관·개최 마스터즈 대회 기록 인정</li>
  <li><strong>학생부:</strong> 2026년 경상남도수영연맹 및 대한수영연맹 주관·개최 마스터즈 대회 기록 인정</li>
  <li>공식 기록으로 확인 가능한 자료만 인정 — 기록증, 경기 결과표 등 증빙자료 제출 필요</li>
  <li>제출된 기록·증빙으로 참가 자격과 기록을 확인해 선발</li>
</ul>

<h3 class="rules-section-title">11. 심판 실습 신청 (3급 신규 심판강습회)</h3>
<ul class="rules-list">
  <li>2026년 수영(경영) 심판 실습신청서 — 이 대회를 <strong>실습신청대회</strong>로 적어 경상남도수영연맹 회장 앞으로 제출</li>
  <li><strong>기재 항목:</strong> 성명, 생년월일, 성별, 신청 급수, 이메일, 휴대폰, 소속(직장), 현 주소, 실습신청대회·날짜, 이론 이수 연맹·일자</li>
  <li><strong>증명사진 반드시 첨부</strong>, 서명(또는 인), 개인정보 수집·이용 동의 체크 (강습회 종료 3개월 후 폐기)</li>
  <li>제출 방법·기한은 양식에 적혀 있지 않음 — 연맹 안내 확인</li>
</ul>

<h3 class="rules-section-title">12. 세부운영지침 · 감독자 회의 · 자리안내 <span style="font-size:11px; background:#dbeafe; color:#1e40af; padding:1px 6px; border-radius:4px; vertical-align:middle;">12. 18</span></h3>
<ul class="rules-list">
  <li>당일 06:00 입장 · 07:00 감독자 회의 · 08:05 워밍업 끝 · <strong>08:30 경기 시작</strong> · 10:00 단체전 오더지 마감 · <strong>11:30 개회식</strong></li>
  <li>워밍업 레인·스타트, 소집, 출입 유의사항(그림 포함 원문) — <a href="#" data-goto-view="ops-guide" style="color:#0284c7;font-weight:800;">대회요강 &gt; 세부운영지침</a></li>
  <li>경기 주의 사항·이의 신청·기념품 배부 — <a href="#" data-goto-view="coach-meeting" style="color:#0284c7;font-weight:800;">대회요강 &gt; 감독자회의</a></li>
  <li>대진표(학생부·일반부 한 순서) — <a href="#" data-goto-view="bracket" style="color:#0284c7;font-weight:800;">대회요강 &gt; 대진표</a></li>
  <li>관중석 자리 배정(2층, 일반부·학생부 따로 추첨) — <a href="#" data-goto-view="seat-guide" style="color:#0284c7;font-weight:800;">대회요강 &gt; 자리안내</a></li>
</ul>

<h3 class="rules-section-title">13. 서식 내려받기 · 문의</h3>
<div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
  <a class="btn btn-secondary" style="font-size:12.5px;text-decoration:none;" href="${GN_FORMS}/참가요강.hwp" download>참가요강 (hwp)</a>
  <a class="btn btn-secondary" style="font-size:12.5px;text-decoration:none;" href="${GN_FORMS}/참가신청서.xlsx" download>참가신청서 양식 (xlsx)</a>
  <a class="btn btn-secondary" style="font-size:12.5px;text-decoration:none;" href="${GN_FORMS}/심판실습신청서.hwp" download>심판 실습신청서 (hwp)</a>
  <a class="btn btn-secondary" style="font-size:12.5px;text-decoration:none;" href="${GN_FORMS}/세부운영지침.pdf" target="_blank" rel="noopener">세부운영지침 12.18 (pdf)</a>
  <a class="btn btn-secondary" style="font-size:12.5px;text-decoration:none;" href="${GN_FORMS}/감독자회의자료.pdf" target="_blank" rel="noopener">감독자 회의 자료 (pdf)</a>
</div>
<ul class="rules-list">
  <li><strong>대회 문의:</strong> 경상남도수영연맹 전무이사 010-3139-6081</li>
  <li><strong>신청서 접수·확인:</strong> 경기이사 010-3117-8164 / 총무이사 010-3133-3200 / gn_aquatics@naver.com</li>
</ul>`
  },
  "busan-2026": {
    metaBar: "2026. 11. 29(일) 08:30 ~ · 부산사직실내수영장",
    html: `<h2 class="rules-main-title">
  <svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 제4회 부산광역시체육회장배 전국 생활체육 수영대회 개최요강
</h2>
<div class="rules-revision-banner" style="background:#eff6ff; border:1px solid #bfdbfe; border-left:4px solid #2563eb; padding:12px 16px; border-radius:8px; margin-bottom:20px;">
  <div style="display:flex; align-items:center; gap:6px; font-weight:800; color:#1d4ed8; font-size:14px; margin-bottom:4px;">
    <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg> 2027 전국생활체육 대축전 부산대표 선발전 겸임</span>
    <span style="font-size:11px; background:#dbeafe; color:#1e40af; padding:1px 6px; border-radius:4px;">공식 요강</span>
  </div>
  <p style="font-size:12.5px; color:#1e293b; margin:0; line-height:1.55;">
    <strong>경기시작:</strong> 오전 08:30 (점심시간 없이 연속 진행) &nbsp;|&nbsp; <strong>웜업:</strong> 06:00 ~ 07:30 &nbsp;|&nbsp; <strong>개회식 및 추첨:</strong> 오전 10:00<br/>
    <strong>대진표 공지 원문:</strong> <a href="http://www.busanswimming.kr/BoardView.asp?idx=873&gubun=notice&page=1&searchCode=&searchStr=" target="_blank" rel="noopener noreferrer" style="color:#0284c7; font-weight:800; text-decoration:underline;">부산광역시수영연맹 공식 대진표 바로가기 ↗</a>
  </p>
</div>

<h3 class="rules-section-title">1. 대회 개요</h3>
<div class="rules-info-vertical">
  <div class="rules-info-item"><strong>• 대회명:</strong> 제4회 부산광역시체육회장배 전국 생활체육 수영대회 (2027 전국생활체육 대축전 부산대표 선발전)</div>
  <div class="rules-info-item"><strong>• 일시:</strong> 2026년 11월 29일(일) [경기시작 08:30 / 개회식 및 추첨 10:00]</div>
  <div class="rules-info-item"><strong>• 장소:</strong> 부산사직실내수영장</div>
  <div class="rules-info-item"><strong>• 주최 / 주관:</strong> 부산광역시체육회 / 부산광역시수영연맹</div>
  <div class="rules-info-item"><strong>• 후원 / 특별후원:</strong> 부산광역시체육회, 부산광역시수영연맹 / ㈜매일마린</div>
</div>

<h3 class="rules-section-title">2. 종별 및 경기종목</h3>
<ul class="rules-list">
  <li><strong>학생부:</strong> 유아부, 초등부(1~2학년, 3~4학년, 5~6학년), 중등부</li>
  <li><strong>성인부:</strong> 고등부, 성인부</li>
</ul>
<table class="rules-table">
  <thead>
    <tr>
      <th colspan="2">구분</th>
      <th>자유형</th>
      <th>평영</th>
      <th>배영</th>
      <th>접영</th>
      <th>계영</th>
      <th>혼계영</th>
      <th>울트라핀</th>
    </tr>
  </thead>
  <tbody>
    <tr><td rowspan="2" style="text-align:center;font-weight:700;">학생부</td><td style="text-align:center;">남</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">200</td><td style="text-align:center;">200</td><td style="text-align:center;">-</td></tr>
    <tr><td style="text-align:center;">여</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">200</td><td style="text-align:center;">200</td><td style="text-align:center;">-</td></tr>
    <tr><td rowspan="2" style="text-align:center;font-weight:700;">성인부</td><td style="text-align:center;">남</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">200</td><td style="text-align:center;">200</td><td style="text-align:center;">200</td></tr>
    <tr><td style="text-align:center;">여</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">50</td><td style="text-align:center;">200</td><td style="text-align:center;">200</td><td style="text-align:center;">200</td></tr>
  </tbody>
</table>
<ul class="rules-list" style="margin-top:8px;">
  <li>※ 핀수영은 <strong>단체전(성인부 울트라핀)</strong>에 한하여 참가 가능 (그룹 상관없이 5명 한 팀, 남·여 각 1팀, 5명 동시 벽터치 출발 후 마지막 영자 기록 측정)</li>
  <li>※ 단체전은 팀당 남·여 각 1팀 출전 가능</li>
</ul>

<h3 class="rules-section-title">3. 참가자격 및 인원</h3>
<ul class="rules-list">
  <li><strong>성인부(고등부):</strong> 최근 5년간(2021년 이후) 대한수영연맹 및 시·도 연맹 선수등록 사실이 없는 자 (핀수영, 근대3·5종, 철인3종, 수구, 아티스틱스위밍 포함)</li>
  <li><strong>초등부:</strong> 2026년도 선수등록 사실이 없는 자 / <strong>중등부:</strong> 최근 3년간 선수등록 사실이 없는 자</li>
  <li><strong>참가인원:</strong> 1,000명 (선착순 및 입금순, 타시도 동호회 및 개인 참가 가능 — 단, 타시도 선수는 부산대표 선발전 제외)</li>
</ul>

<h3 class="rules-section-title">4. 참가구분 및 경기순서</h3>
<div class="rules-sub-sub-title"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg> 학생부 그룹 구분</div>
<table class="rules-table">
  <thead><tr><th>구분</th><th>대상 / 학년</th></tr></thead>
  <tbody>
    <tr><td style="text-align:center;font-weight:700;">유아부</td><td>50m 완영 가능 출전 (개인전만 출전 가능)</td></tr>
    <tr><td style="text-align:center;font-weight:700;">초등부</td><td>1G (1~2학년) / 2G (3~4학년) / 3G (5~6학년) — 단체전은 1G, 2G, 3G 각 1명 + 전체그룹 중 1명</td></tr>
    <tr><td style="text-align:center;font-weight:700;">중등부</td><td>1~3학년 (개인전만 출전 가능)</td></tr>
  </tbody>
</table>

<div class="rules-sub-sub-title"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg> 성인부 연령 그룹 구분</div>
<table class="rules-table">
  <thead><tr><th>1G (고등~29세)</th><th>2G (30~39세)</th><th>3G (40~49세)</th><th>4G (50~59세)</th><th>5G (60세이상)</th></tr></thead>
  <tbody>
    <tr>
      <td style="text-align:center;">~97.12.31</td>
      <td style="text-align:center;">96.1.1~87.12.31</td>
      <td style="text-align:center;">86.1.1~77.12.31</td>
      <td style="text-align:center;">76.1.1~67.12.31</td>
      <td style="text-align:center;">66.1.1~</td>
    </tr>
  </tbody>
</table>
<p style="font-size:12.5px; color:#475569;">※ 성인부 단체전(계영/혼계영): 1G(고등+20대), 2G(30대), 3G(40대), 4G+5G(50세이상) 각 1명 구성 / 울트라핀: 그룹 무관 5명</p>

<div class="rules-sub-sub-title"><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z"/></svg> 경기순서 (08:30 시작 · 점심시간 없음)</div>
<div class="rules-card-box">
  <strong>계영 200m → 자유형 50m → 평영 50m → 배영 50m → 접영 50m → 혼계영 200m → 울트라핀(단체) 200m</strong><br/>
  <span style="font-size:12.5px; color:#475569;">※ 학생부 남·여(101~143번) 경기 종료 후 성인부 남·여(201~242번) 경기 바로 시작</span>
</div>

<h3 class="rules-section-title">5. 출전요령 및 대회운영</h3>
<ul class="rules-list">
  <li>개인전은 <strong>1인 2종목</strong>까지 출전 가능 (단체전 출전선수는 개인참가신청서 등록 선수에 한함)</li>
  <li>핀수영(울트라핀): 오리발(롱·숏 모두 가능) 지참, 스노쿨링 사용 금지</li>
  <li>수영복 규정: 남자 허리~무릎, 여자 어깨~무릎까지 허용 (9부 및 전신수영복 금지)</li>
  <li>경기진행: 예선전 없이 <strong>타임레이스</strong>, 전자계시장비 사용 (울트라핀은 백업 및 초시계 측정)</li>
  <li>스타트: 스타트대, 스타트대 옆, 아래 물속에서 출발 가능</li>
  <li>이의신청: 경기종료 후 30분 이내 지도자가 서면 제출 (1차 10만원, 2차 20만원)</li>
</ul>

<h3 class="rules-section-title">6. 채점방법 및 시상계획</h3>
<table class="rules-table">
  <thead><tr><th>구분</th><th>1위</th><th>2위</th><th>3위</th><th>4위</th><th>5위</th><th>6위</th></tr></thead>
  <tbody>
    <tr><td style="text-align:center;font-weight:700;">개인전</td><td style="text-align:center;">7</td><td style="text-align:center;">5</td><td style="text-align:center;">4</td><td style="text-align:center;">3</td><td style="text-align:center;">2</td><td style="text-align:center;">1</td></tr>
    <tr><td style="text-align:center;font-weight:700;">단체전</td><td style="text-align:center;">14</td><td style="text-align:center;">10</td><td style="text-align:center;">8</td><td style="text-align:center;">6</td><td style="text-align:center;">4</td><td style="text-align:center;">2</td></tr>
  </tbody>
</table>
<ul class="rules-list" style="margin-top:8px;">
  <li>출전자 1인 = 1점 종합점수 가산 / 팀당 1그룹 종목당 상위 6위 선수 점수까지만 가산 / 단체경기 미출전 팀 종합채점 제외</li>
  <li><strong>종합 시상:</strong> 종합 우승 상금 200만원+트로피 / 준우승 100만원+트로피 / 3위 50만원+트로피</li>
  <li><strong>종목 시상:</strong> 개인 1~3위 상장·메달, 단체전 1~3위 상장, 경품추첨</li>
</ul>

<h3 class="rules-section-title">7. 웜업 및 현장 주의사항</h3>
<ul class="rules-list">
  <li><strong>웜업 시간:</strong> 대회 당일 <strong>06:00 ~ 07:30</strong> (스타트레인 1·2·7·8 / 배영스타트 0·9 / 워밍업 3·4·5·6)</li>
  <li><strong>신분증 지참 필수:</strong> 소집 시 신분증 확인 (학생부: 재학증명서·가족관계증명서·여권 등 / 성인부: 주민등록증·운전면허증·여권)</li>
  <li><strong>탈의실:</strong> 2층 선수전용 탈의실 단독 개방 (열쇠 없음, 귀중품 별도 보관)</li>
  <li><strong>관중석 입장:</strong> 단체는 감독자회의 추첨순 05:40부터, 개인은 선착순 입장 / 2층 관중석 뒤 복도 돗자리·도시락 허용 (가스버너·주류 반입 금지)</li>
  <li><strong>문의처:</strong> 부산광역시수영연맹 <svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg> 051-503-8494 (<a href="http://www.busanswimming.kr" target="_blank" rel="noopener noreferrer" style="color:#0284c7;">www.busanswimming.kr</a>)</li>
</ul>`
  },
  "geoje-2026": {
    metaBar: "2026. 10. 24(토) ~ 10. 25(일) · 거제 동부학생수영장",
    html: `<h2 class="rules-main-title">
  <svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg> 2026년 제19회 거제시장배 전국 마스터즈 수영대회 요강
</h2>
<div class="rules-revision-banner" style="background:#eff6ff; border:1px solid #bfdbfe; border-left:4px solid #2563eb; padding:12px 16px; border-radius:8px; margin-bottom:20px;">
  <div style="display:flex; align-items:center; gap:6px; font-weight:800; color:#1d4ed8; font-size:14px; margin-bottom:4px;">
    <span><svg class="ui-svg-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/></svg> 대회 일정 및 경기순서 변경 안내 (개정 반영)</span>
    <span style="font-size:11px; background:#dbeafe; color:#1e40af; padding:1px 6px; border-radius:4px;">최신 개정</span>
  </div>
  <p style="font-size:12.5px; color:#1e293b; margin:0; line-height:1.5;">
    대회 운영 효율화 및 선수 집중 관리를 위해 <strong>10/24(토) 학생부 전 종목 집중 개최</strong>, <strong>10/25(일) 성인부 전 종목 집중 개최</strong>로 경기 일정이 개정되었습니다.
  </p>
</div>

<h3 class="rules-section-title">1. 대회 개요</h3>
<div class="rules-info-vertical">
  <div class="rules-info-item"><strong>• 대회명:</strong> 2026년 제19회 거제시장배 전국 마스터즈 수영대회</div>
  <div class="rules-info-item"><strong>• 일시:</strong> 2026. 10. 24(토) ~ 10. 25(일) (2일간)</div>
  <div class="rules-info-item"><strong>• 개회식:</strong> 2026. 10. 24(토) 오전 10:00</div>
  <div class="rules-info-item"><strong>• 장소:</strong> 거제 동부학생수영장, 동부실내체육관</div>
  <div class="rules-info-item"><strong>• 주최 / 주관:</strong> 거제시체육회 / 거제시수영연맹</div>
  <div class="rules-info-item"><strong>• 후원:</strong> 거제시, 거제도해수온천, 거제파노라마 케이블카, 블루핸즈 거제현대서비스</div>
</div>

<h3 class="rules-section-title">2. 참가 자격</h3>
<ul class="rules-list">
  <li><strong>가.</strong> 최근 5년간 대한수영연맹 및 각 시·도 수영연맹에 선수로 등록한 사실이 없어야 한다.</li>
  <li><strong>나.</strong> 심장 관련 질환 및 기타 건강상의 이상이 없는 자로 해당 종목 신청 후 완영이 가능하여야 한다.</li>
  <li><strong>다.</strong> 각 클럽 참가 인원은 10명 이상 ~ 30명 이하로 단체명을 구성 후 출전한다.</li>
  <li><strong>라.</strong> 신분 확인이 안 되거나 부정 선수 출전 시 모든 성적을 몰수 패 처리한다.</li>
</ul>

<h3 class="rules-section-title">3. 경기 종목 및 그룹 구분</h3>
<h4 class="rules-sub-title">3.1 성인부</h4>
<p><strong>개인 종목 (남·녀 1~6그룹):</strong> 자유형 50m, 배영 50m, 평영 50m, 접영 50m, 핀자유형 50m, 핀접영 50m</p>
<table class="rules-table">
  <thead><tr><th style="width:25%;">그룹</th><th>대상 연령 / 출생년도</th></tr></thead>
  <tbody>
    <tr><td style="text-align:center; font-weight:700;">1그룹</td><td>고등부 ~ 2007년생</td></tr>
    <tr><td style="text-align:center; font-weight:700;">2그룹</td><td>2006년 ~ 1997년생</td></tr>
    <tr><td style="text-align:center; font-weight:700;">3그룹</td><td>1996년 ~ 1987년생</td></tr>
    <tr><td style="text-align:center; font-weight:700;">4그룹</td><td>1986년 ~ 1977년생</td></tr>
    <tr><td style="text-align:center; font-weight:700;">5그룹</td><td>1976년 ~ 1967년생</td></tr>
    <tr><td style="text-align:center; font-weight:700;">6그룹</td><td>1966년 ~ 1962년생까지</td></tr>
  </tbody>
</table>
<table class="rules-table" style="margin-top:8px;">
  <thead><tr><th>단체전 종목</th><th style="width:25%;">규격 및 인원</th><th>참가 조건</th></tr></thead>
  <tbody>
    <tr><td style="font-weight:700;">계영 200m</td><td style="text-align:center;">50m × 4명</td><td>4명 나이 합계 <strong>160세 이상</strong> (남자부 / 여자부)</td></tr>
    <tr><td style="font-weight:700;">혼계영 200m (배-평-접-자)</td><td style="text-align:center;">50m × 4명</td><td>4명 나이 합계 <strong>160세 이상</strong> (남자부 / 여자부)</td></tr>
    <tr><td style="font-weight:700;">혼성 핀계영 300m</td><td style="text-align:center;">50m × 6명</td><td>6명 나이 합계 <strong>240세 이상</strong> (남 3명, 여 3명)</td></tr>
  </tbody>
</table>

<h4 class="rules-sub-title">3.2 학생부</h4>
<p><strong>개인 종목 (남·녀 1~7그룹):</strong> 자유형 50m, 배영 50m, 평영 50m, 접영 50m (1~6그룹: 초등 1~6학년, 7그룹: 중등부)</p>
<p><strong>단체전:</strong> 혼계영 200m, 계영 200m (남자부 / 여자부)</p>

<h3 class="rules-section-title">4. 경기 운영 및 채점 기준</h3>
<ul class="rules-list">
  <li>예선 없이 <strong>타임 레이스</strong>, <strong>수동계시(스톱워치)</strong> 적용, 스타트는 단 1회 규정</li>
  <li>채점: 1~6위 <strong>7, 5, 4, 3, 2, 1점</strong> (단체전 2배수), 1~3위 상장 및 메달 수여</li>
  <li>개인전은 1인 2개 종목 출전 가능 / 모든 경기 스노클 착용 금지</li>
</ul>

<h3 class="rules-section-title">5. 경기 일정 및 순서</h3>
<table class="rules-table">
  <thead>
    <tr>
      <th style="width:12%;">구분</th>
      <th style="width:44%; background:#fef3c7; color:#92400e;">10월 24일(토) - 학생부 (1일차)</th>
      <th style="width:44%; background:#e0f2fe; color:#0369a1;">10월 25일(일) - 성인부 (2일차)</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td style="text-align:center; font-weight:700;">일정</td>
      <td>워밍업 06:30~08:00 / 대회 시작 08:30~</td>
      <td>워밍업 06:30~08:00 / 대회 시작 08:30~</td>
    </tr>
    <tr>
      <td style="text-align:center; font-weight:700;">경기순서</td>
      <td>1. 계영 200m → 2. 접영 50m → 3. 배영 50m → 4. 평영 50m → 5. 자유형 50m → 6. 혼계영 200m</td>
      <td>1. 핀접영 50m → 2. 배영 50m → 3. 계영 200m → 4. 접영 50m → 5. 핀자유형 50m → 6. 평영 50m → 7. 혼계영 200m → 8. 자유형 50m → 9. 혼성핀계영 300m</td>
    </tr>
  </tbody>
</table>

<h3 class="rules-section-title">6. 시상 내역</h3>
<table class="rules-table">
  <thead><tr><th style="width:20%;">구분</th><th>종합 우승</th><th>종합 준우승</th><th>종합 3위</th></tr></thead>
  <tbody>
    <tr><td style="text-align:center; font-weight:700;">성인부</td><td>상장, 트로피 / 100만원</td><td>상장, 트로피 / 70만원</td><td>상장, 트로피 / 50만원</td></tr>
    <tr><td style="text-align:center; font-weight:700;">학생부</td><td>상장, 트로피 / 50만원</td><td>상장, 트로피 / 30만원</td><td>상장, 트로피 / 20만원</td></tr>
  </tbody>
</table>`
  }
};
