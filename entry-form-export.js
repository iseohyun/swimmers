// ==========================================================================
// Swimmers - 참가신청서 엑셀(연맹 양식) 채우기
// 연맹이 배포한 xlsx 양식을 그대로 열어 셀 값만 바꾼다(서식·병합 유지).
// 양식: 대회참가신청서(팀 정보·인원) / 참가신청서(학생) / 참가신청서(일반) / 단체전(당일 제출이라 비워 둠)
// 개인 명단은 시트마다 5~24행(20명). 넘치면 파일을 나눠 만든다.
// ==========================================================================

const JSZIP_CDN_URL = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const ROWS_PER_SHEET = 20;
const FIRST_ROW = 5;

function loadJsZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = JSZIP_CDN_URL;
    s.async = true;
    s.onload = () => (window.JSZip ? resolve(window.JSZip) : reject(new Error("JSZip을 불러오지 못했습니다.")));
    s.onerror = () => reject(new Error("JSZip을 불러오지 못했습니다. 인터넷 연결을 확인하세요."));
    document.head.appendChild(s);
  });
}

// 칸별 작성 요령은 대회 양식마다 다르다. competitions.js 의 entryFormTemplate 에 정해 두면 여기서 맞춰 쓴다.

/** 종목 표기. "compact": "자유형 50m" → "자유형50" / "label": 그대로 */
export function formEventLabel(label, format = "compact") {
  const s = String(label || "").trim();
  if (format === "label") return s;
  return s.replace(/\s+/g, "").replace(/m$/i, "");
}

/**
 * 생년월일 표기.
 * "yymmdd-g": "850101-1" (뒷자리 첫 숫자: 1900년대 남1·여2, 2000년대 남3·여4)
 * "yymmdd": "850101" / "yyyy.mm.dd": "1985.01.01" / "yyyy-mm-dd": 그대로
 */
export function formBirthCode(birthDate, gender, format = "yymmdd-g") {
  const m = String(birthDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  if (format === "yyyy-mm-dd") return `${m[1]}-${m[2]}-${m[3]}`;
  if (format === "yyyy.mm.dd") return `${m[1]}.${m[2]}.${m[3]}`;
  const yymmdd = `${m[1].slice(2)}${m[2]}${m[3]}`;
  if (format === "yymmdd") return yymmdd;
  const y = Number(m[1]);
  const male = gender !== "여";
  const digit = y >= 2000 ? (male ? 3 : 4) : (male ? 1 : 2);
  return `${yymmdd}-${digit}`;
}

function colIndex(ref) {
  const letters = ref.match(/^[A-Z]+/)[0];
  return [...letters].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0);
}

function setCell(doc, ref, value) {
  const rowNum = Number(ref.match(/\d+$/)[0]);
  const sheetData = doc.getElementsByTagNameNS(NS_MAIN, "sheetData")[0];
  let row = [...sheetData.getElementsByTagNameNS(NS_MAIN, "row")].find(r => Number(r.getAttribute("r")) === rowNum);
  if (!row) {
    row = doc.createElementNS(NS_MAIN, "row");
    row.setAttribute("r", String(rowNum));
    const after = [...sheetData.getElementsByTagNameNS(NS_MAIN, "row")].find(r => Number(r.getAttribute("r")) > rowNum);
    sheetData.insertBefore(row, after || null);
  }
  let cell = [...row.getElementsByTagNameNS(NS_MAIN, "c")].find(c => c.getAttribute("r") === ref);
  if (!cell) {
    cell = doc.createElementNS(NS_MAIN, "c");
    cell.setAttribute("r", ref);
    const after = [...row.getElementsByTagNameNS(NS_MAIN, "c")].find(c => colIndex(c.getAttribute("r")) > colIndex(ref));
    row.insertBefore(cell, after || null);
  }
  while (cell.firstChild) cell.removeChild(cell.firstChild);
  cell.removeAttribute("t");
  if (value === null || value === undefined || value === "") return;
  if (typeof value === "number") {
    const v = doc.createElementNS(NS_MAIN, "v");
    v.textContent = String(value);
    cell.appendChild(v);
    return;
  }
  cell.setAttribute("t", "inlineStr");
  const is = doc.createElementNS(NS_MAIN, "is");
  const t = doc.createElementNS(NS_MAIN, "t");
  t.setAttribute("xml:space", "preserve");
  t.textContent = String(value);
  is.appendChild(t);
  cell.appendChild(is);
}

async function sheetPathsByName(zip) {
  const parser = new DOMParser();
  const wb = parser.parseFromString(await zip.file("xl/workbook.xml").async("string"), "application/xml");
  const rels = parser.parseFromString(await zip.file("xl/_rels/workbook.xml.rels").async("string"), "application/xml");
  const targetById = {};
  for (const r of rels.getElementsByTagName("Relationship")) {
    const target = r.getAttribute("Target").replace(/^\/?xl\//, "");
    targetById[r.getAttribute("Id")] = `xl/${target}`;
  }
  const out = {};
  for (const s of wb.getElementsByTagNameNS(NS_MAIN, "sheet")) {
    out[s.getAttribute("name")] = targetById[s.getAttributeNS(NS_REL, "id")];
  }
  return out;
}

async function editSheet(zip, path, edits) {
  const xml = await zip.file(path).async("string");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  edits(doc);
  zip.file(path, new XMLSerializer().serializeToString(doc));
}

function fillRoster(doc, rows) {
  for (let i = 0; i < ROWS_PER_SHEET; i++) {
    const r = FIRST_ROW + i;
    const p = rows[i];
    setCell(doc, `B${r}`, p ? p.name : "");
    setCell(doc, `C${r}`, p ? p.gender : "");
    setCell(doc, `D${r}`, p ? p.group : "");
    setCell(doc, `E${r}`, p ? p.birthCode : "");
    setCell(doc, `F${r}`, p ? p.event1 : "");
    setCell(doc, `G${r}`, p ? p.event2 : "");
    setCell(doc, `H${r}`, p ? p.address : "");
    setCell(doc, `I${r}`, p ? p.note : "");
  }
}

/**
 * 연맹 양식을 채운 xlsx Blob 목록을 만든다 (20명 넘는 부가 있으면 여러 개).
 * team: { name, address, rep, phone }
 * students / adults: [{ name, gender, group, birthCode, event1, event2, address, note }]
 */
export async function buildEntryFormFiles({ templateUrl, team, students, adults, today = new Date() }) {
  const JSZip = await loadJsZip();
  const res = await fetch(templateUrl, { cache: "no-store" });
  if (!res.ok) throw new Error(`양식 파일을 받지 못했습니다 (${res.status}).`);
  const template = await res.arrayBuffer();

  const count = (list, g) => list.filter(p => p.gender === g).length;
  const totals = {
    stuM: count(students, "남"), stuF: count(students, "여"),
    adM: count(adults, "남"), adF: count(adults, "여")
  };
  const parts = Math.max(1, Math.ceil(students.length / ROWS_PER_SHEET), Math.ceil(adults.length / ROWS_PER_SHEET));
  const files = [];

  for (let part = 0; part < parts; part++) {
    const zip = await JSZip.loadAsync(template);
    const paths = await sheetPathsByName(zip);
    const pStudents = students.slice(part * ROWS_PER_SHEET, (part + 1) * ROWS_PER_SHEET);
    const pAdults = adults.slice(part * ROWS_PER_SHEET, (part + 1) * ROWS_PER_SHEET);
    const dateText = `${today.getFullYear()} 년   ${today.getMonth() + 1} 월   ${today.getDate()} 일`;

    if (paths["대회참가신청서"]) {
      await editSheet(zip, paths["대회참가신청서"], doc => {
        setCell(doc, "B3", team.name || "");
        setCell(doc, "B4", team.address || "");
        setCell(doc, "B5", team.rep || "");
        setCell(doc, "E5", team.phone || "");
        setCell(doc, "D11", `${totals.stuM} 명`);
        setCell(doc, "F11", `${totals.stuF} 명`);
        setCell(doc, "D12", `${totals.adM} 명`);
        setCell(doc, "F12", `${totals.adF} 명`);
        setCell(doc, "F14", `※ 총 참가인원 :  ${students.length + adults.length} 명`);
        setCell(doc, "A26", dateText);
        setCell(doc, "A29", `팀   대표자   ${team.rep || ""}   (인)`);
      });
    }
    for (const [sheetName, rows] of [["참가신청서(학생)", pStudents], ["참가신청서(일반)", pAdults]]) {
      if (!paths[sheetName]) continue;
      await editSheet(zip, paths[sheetName], doc => {
        fillRoster(doc, rows);
        setCell(doc, "E28", team.name || "");
        setCell(doc, "G28", team.phone || "");
        setCell(doc, "E29", team.rep || "");
      });
    }
    const blob = await zip.generateAsync({
      type: "blob",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    files.push(blob);
  }
  return files;
}

export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
