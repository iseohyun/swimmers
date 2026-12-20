// ==========================================================================
// 대진표 헤더의 작은 아이콘(마이크·데이터 사용량)을 눌렀을 때 "켤까요?" 묻는 작은 말풍선
//   [켜기] → onStart() (패널은 작게 둔 채 바로 켠다) · [패널 보기] → onOpen() · 바깥을 누르면 닫힘
// 쓰는 곳: live-audio-assist.js · data-usage-monitor.js
// ==========================================================================

let openPop = null;

function closePop() {
  if (!openPop) return;
  try { openPop.remove(); } catch (e) {}
  document.removeEventListener("pointerdown", onOutside, true);
  openPop = null;
}

function onOutside(ev) {
  if (openPop && !openPop.contains(ev.target)) closePop();
}

/**
 * @param anchor  누른 아이콘 (말풍선을 그 아래에 띄운다)
 * @param o.question  예) "마이크를 켤까요?"
 * @param o.startLabel 예) "🎙 켜기"
 * @param o.onStart   켜기
 * @param o.onOpen    패널 보기
 */
export function askToStart(anchor, o) {
  closePop();
  const pop = document.createElement("div");
  pop.className = "mini-ask-pop";
  pop.setAttribute("role", "dialog");
  pop.style.cssText = "position:fixed;z-index:100020;background:#0f172a;color:#f8fafc;border:1.5px solid #38bdf8;border-radius:12px;padding:10px 12px;box-shadow:0 12px 28px rgba(15,23,42,.4);font-size:13px;font-weight:800;display:flex;flex-direction:column;gap:8px;min-width:190px;";
  pop.innerHTML = `
    <div>${o.question}</div>
    <div style="display:flex;gap:6px;">
      <button type="button" data-ma="start" style="flex:1;height:34px;border:0;border-radius:8px;background:#16a34a;color:#fff;font-weight:900;font-size:13px;cursor:pointer;">${o.startLabel || "켜기"}</button>
      <button type="button" data-ma="open" style="flex:0 0 auto;height:34px;border:1px solid #475569;border-radius:8px;background:transparent;color:#e2e8f0;font-weight:800;font-size:12px;padding:0 10px;cursor:pointer;">패널 보기</button>
    </div>`;
  document.body.appendChild(pop);
  // 아이콘 아래, 화면 밖으로 나가지 않게
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  pop.style.top = `${Math.round(r.bottom + 8)}px`;
  pop.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)))}px`;
  pop.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-ma]");
    if (!b) return;
    const a = b.getAttribute("data-ma");
    closePop();
    if (a === "start") o.onStart && o.onStart();
    else if (a === "open") o.onOpen && o.onOpen();
  });
  openPop = pop;
  // 이 누름이 끝난 뒤부터 바깥 누름을 받는다
  setTimeout(() => document.addEventListener("pointerdown", onOutside, true), 0);
}
