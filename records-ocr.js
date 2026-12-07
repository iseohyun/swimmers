// ==========================================================================
// Swimmers - 기록지 이미지 OCR 인식 & 대진표 자동 매칭 모듈
// Tesseract.js 5.1.1 (kor+eng) 온디맨드 로드 · 캔버스 전처리 · 대진표 앵커 매칭
// ==========================================================================

const TESSERACT_CDN_URL = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
const SHEETJS_CDN_URL = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";

let tesseractScriptPromise = null;
let sharedOcrWorkerPromise = null;
let sheetJsScriptPromise = null;

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeComparableRecord(rawSec) {
  const s = String(rawSec ?? "").trim();
  if (!s) return "";
  const norm = normalizeOcrTimeCandidate(s);
  return norm || s;
}

function isRowDifferentFromExisting(existingInputs, entryKey, sec, note) {
  const prev = existingInputs && existingInputs[entryKey];
  const prevSec = normalizeComparableRecord(prev?.sec);
  const prevNote = String(prev?.note ?? "").trim();
  const nextSec = normalizeComparableRecord(sec);
  const nextNote = String(note ?? "").trim();
  return prevSec !== nextSec || prevNote !== nextNote;
}

function loadTesseractScript() {
  if (typeof window !== "undefined" && window.Tesseract) {
    return Promise.resolve(window.Tesseract);
  }
  if (!tesseractScriptPromise) {
    tesseractScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = TESSERACT_CDN_URL;
      script.async = true;
      script.onload = () => {
        if (window.Tesseract) resolve(window.Tesseract);
        else reject(new Error("Tesseract 객체를 불러오지 못했습니다."));
      };
      script.onerror = () => {
        tesseractScriptPromise = null;
        reject(new Error("Tesseract OCR 라이브러리 다운로드에 실패했습니다."));
      };
      document.head.appendChild(script);
    });
  }
  return tesseractScriptPromise;
}

async function getOcrWorker(onProgress) {
  const Tesseract = await loadTesseractScript();
  if (!sharedOcrWorkerPromise) {
    sharedOcrWorkerPromise = Tesseract.createWorker("kor+eng", 1, {
      logger: (m) => {
        if (typeof onProgress === "function") onProgress(m);
      }
    }).then(async (worker) => {
      try {
        await worker.setParameters({
          tessedit_pageseg_mode: "6",
          preserve_interword_spaces: "1"
        });
      } catch (e) {
        console.warn("[RecordsOCR] setParameters warning:", e);
      }
      return worker;
    }).catch((err) => {
      sharedOcrWorkerPromise = null;
      throw err;
    });
  }
  return sharedOcrWorkerPromise;
}

/**
 * OCR 인식률 향상을 위한 캔버스 전처리
 * 1) 해상도 보정
 * 2) 그레이스케일 + 대비 강조
 * 3) 표 가로/세로 격자선 자동 제거 (글자 획보다 훨씬 긴 직선만 흰색으로 지워 Tesseract 표 붕괴 방지)
 */
async function preprocessImageForOcr(source) {
  let srcDrawable = null;
  let naturalW = 0;
  let naturalH = 0;
  let objectUrl = null;
  let previewDataUrl = "";

  try {
    if (typeof HTMLCanvasElement !== "undefined" && source instanceof HTMLCanvasElement) {
      srcDrawable = source;
      naturalW = source.width;
      naturalH = source.height;
      previewDataUrl = source.toDataURL("image/jpeg", 0.86);
    } else {
      objectUrl = URL.createObjectURL(source);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("이미지를 디코딩하지 못했습니다."));
        el.src = objectUrl;
      });
      srcDrawable = img;
      naturalW = img.naturalWidth;
      naturalH = img.naturalHeight;
    }

    const minWidth = 1400;
    const maxWidth = 1800;
    let scale = 1;
    if (naturalW < minWidth) {
      scale = Math.min(2.0, minWidth / Math.max(1, naturalW));
    } else if (naturalW > maxWidth) {
      scale = maxWidth / naturalW;
    }

    const w = Math.max(1, Math.round(naturalW * scale));
    const h = Math.max(1, Math.round(naturalH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(srcDrawable, 0, 0, w, h);

    if (!previewDataUrl) {
      try {
        previewDataUrl = canvas.toDataURL("image/jpeg", 0.82);
      } catch (e) {
        previewDataUrl = "";
      }
    }

    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const grayArr = new Uint8Array(w * h);

    // 1) 그레이스케일 변환 + 연한 배경(표 헤더 회색 등)을 흰색으로 정리
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      grayArr[p] = g >= 210 ? 255 : g;
    }

    // 2) 표 격자선 제거용 마스크 (어두운 픽셀 < 185)
    const isDark = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) {
      isDark[p] = grayArr[p] < 185 ? 1 : 0;
    }

    const eraseMask = new Uint8Array(w * h);
    const minHLineLen = Math.max(110, Math.round(w * 0.12));
    const minVLineLen = Math.max(68, Math.round(h * 0.045));

    // 긴 가로선 탐지 (표 행 경계선)
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      let x = 0;
      while (x < w) {
        if (!isDark[rowOff + x]) { x++; continue; }
        const start = x;
        let gap = 0;
        while (x < w) {
          if (isDark[rowOff + x]) { gap = 0; x++; }
          else if (gap < 2) { gap++; x++; }
          else break;
        }
        const end = x - gap;
        if (end - start >= minHLineLen) {
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            const off = yy * w;
            for (let xx = start; xx < end; xx++) {
              eraseMask[off + xx] = 1;
            }
          }
        }
      }
    }

    // 긴 세로선 탐지 (표 열 경계선)
    for (let x = 0; x < w; x++) {
      let y = 0;
      while (y < h) {
        if (!isDark[y * w + x]) { y++; continue; }
        const start = y;
        let gap = 0;
        while (y < h) {
          if (isDark[y * w + x]) { gap = 0; y++; }
          else if (gap < 2) { gap++; y++; }
          else break;
        }
        const end = y - gap;
        if (end - start >= minVLineLen) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            for (let yy = start; yy < end; yy++) {
              eraseMask[yy * w + xx] = 1;
            }
          }
        }
      }
    }

    // 3) 격자선 픽셀만 흰색(255)으로 제거하고 남은 글자는 선명하게 대비 보정
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      let v = eraseMask[p] ? 255 : grayArr[p];
      if (v < 255) {
        v = Math.round((v - 135) * 1.45 + 135);
        v = v > 220 ? 255 : (v < 25 ? 0 : Math.max(0, Math.min(255, v)));
      }
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
    ctx.putImageData(imgData, 0, 0);

    return {
      previewDataUrl,
      processedCanvas: canvas,
      width: w,
      height: h
    };
  } finally {
    if (objectUrl) {
      try { URL.revokeObjectURL(objectUrl); } catch (e) {}
    }
  }
}

function levenshtein(a, b) {
  const s = String(a || "");
  const t = String(b || "");
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  const dp = Array.from({ length: s.length + 1 }, () => new Array(t.length + 1).fill(0));
  for (let i = 0; i <= s.length; i++) dp[i][0] = i;
  for (let j = 0; j <= t.length; j++) dp[0][j] = j;
  for (let i = 1; i <= s.length; i++) {
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[s.length][t.length];
}

function normalizeOcrTimeCandidate(rawLine) {
  const cleaned = String(rawLine || "")
    .replace(/[Oo○]/g, "0")
    .replace(/[|｜!]/g, " ")
    .replace(/\s+/g, " ");

  // 1) MM:SS.hh 또는 MM'SS"hh (예: 00:25.24, 00'25"24, 1:05.33)
  const fullMatches = [...cleaned.matchAll(/(\d{1,2})\s*[:;'′]\s*(\d{2})\s*[.,:"″]\s*(\d{2})/g)];
  if (fullMatches.length > 0) {
    // 출전기록과 최종기록이 둘 다 있을 수 있으므로 보통 오른쪽(마지막) 기록을 우선 채택
    const m = fullMatches[fullMatches.length - 1];
    const mins = parseInt(m[1], 10);
    const secs = parseInt(m[2], 10);
    const hun = parseInt(m[3], 10);
    if (mins >= 0 && mins <= 15 && secs >= 0 && secs <= 59 && (mins > 0 || secs >= 10)) {
      return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(hun).padStart(2, "0")}`;
    }
  }

  // 2) SS.hh (예: 25.24, 31"05)
  const shortMatches = [...cleaned.matchAll(/(?<!\d)(\d{2})\s*[.,"]\s*(\d{2})(?!\d)/g)];
  if (shortMatches.length > 0) {
    const m = shortMatches[shortMatches.length - 1];
    const secs = parseInt(m[1], 10);
    const hun = parseInt(m[2], 10);
    if (secs >= 10 && secs <= 59) {
      return `00:${String(secs).padStart(2, "0")}.${String(hun).padStart(2, "0")}`;
    }
  }

  return "";
}

function extractStatusNote(rawLine) {
  const s = String(rawLine || "");
  if (/기권|불참|\bDNS\b/i.test(s)) return "기권";
  if (/실격|\bDQ\b|부정출발|출발위반/i.test(s)) return "실격";
  if (/\bDNF\b|미완주/i.test(s)) return "DNF";
  return "";
}

function findFuzzyKoreanNameInLine(lineCompact, targetName) {
  const cleanName = String(targetName || "").replace(/\s+/g, "");
  if (cleanName.length < 2) return false;
  if (lineCompact.includes(cleanName)) return "exact";

  // 3글자 이상 한글 이름은 1글자 오인식(편집거리 1)까지 허용
  if (cleanName.length >= 3) {
    const len = cleanName.length;
    for (let i = 0; i <= lineCompact.length - len; i++) {
      const sub = lineCompact.slice(i, i + len);
      if (levenshtein(sub, cleanName) <= 1) return "fuzzy";
    }
  }
  return false;
}

/**
 * OCR 원문 텍스트를 현재 대회 대진표(racesData)와 대조하여 기록 매칭 결과 배열 반환
 */
export function parseOcrTextToScheduleMatches(rawText, racesData = []) {
  const racesByMatchNo = new Map();
  const nameToSingleEntry = new Map();
  const ambiguousNames = new Set();

  for (const race of racesData) {
    const mNo = String(race.primary_match_no || "").trim();
    if (mNo) racesByMatchNo.set(mNo, race);
    for (const lane of (race.lanes || [])) {
      const nm = String(lane.name || "").replace(/\s+/g, "");
      if (nm.length >= 2) {
        if (nameToSingleEntry.has(nm)) {
          ambiguousNames.add(nm);
        } else {
          nameToSingleEntry.set(nm, { race, lane });
        }
      }
    }
  }

  const lines = String(rawText || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let activeRace = null;
  const matchedByKey = new Map();

  for (const line of lines) {
    // 1. 경기번호 헤더 탐지 (예: "203-1 남자 29세이하 자유형 50m 결승")
    const hdrMatch = line.match(/(?:^|\s)(\d{1,3})\s*[-~–]\s*(\d{1,2})(?:\s|\.|남|여|$)/);
    if (hdrMatch) {
      const candidateNo = `${hdrMatch[1]}-${hdrMatch[2]}`;
      if (racesByMatchNo.has(candidateNo)) {
        activeRace = racesByMatchNo.get(candidateNo);
        continue;
      }
    }

    const sec = normalizeOcrTimeCandidate(line);
    const note = extractStatusNote(line);
    if (!sec && !note) continue;

    const lineCompact = line.replace(/[^가-힣a-zA-Z0-9]/g, "");
    let matchedRace = null;
    let matchedLane = null;
    let confidence = "lane";

    // 2. 현재 활성 경기 내에서 이름 매칭 우선 시도 (정확 일치 전수 검사 후 유사 일치 검사)
    if (activeRace && Array.isArray(activeRace.lanes)) {
      for (const lane of activeRace.lanes) {
        if (findFuzzyKoreanNameInLine(lineCompact, lane.name) === "exact") {
          matchedRace = activeRace;
          matchedLane = lane;
          confidence = "exact";
          break;
        }
      }
      if (!matchedLane) {
        for (const lane of activeRace.lanes) {
          if (findFuzzyKoreanNameInLine(lineCompact, lane.name) === "fuzzy") {
            matchedRace = activeRace;
            matchedLane = lane;
            confidence = "fuzzy";
            break;
          }
        }
      }

      // 3. 이름 매칭 실패 시 선두 레인 번호(1~8) 기반 폴백 매칭
      if (!matchedLane) {
        const stripped = line.replace(/^[\s|｜\[\]().,'`-]+/, "");
        const laneM = stripped.match(/^([1-8])(?:\s|[|｜가-힣a-zA-Z])/);
        if (laneM) {
          const laneNum = parseInt(laneM[1], 10);
          const found = activeRace.lanes.find(l => Number(l.lane) === laneNum);
          if (found) {
            matchedRace = activeRace;
            matchedLane = found;
            confidence = "lane";
          }
        }
      }
    }

    // 4. 활성 경기 헤더가 잘린 사진인 경우 전체 대진표에서 고유 이름 매칭 시도
    if (!matchedLane) {
      for (const [nm, info] of nameToSingleEntry.entries()) {
        if (ambiguousNames.has(nm)) continue;
        if (lineCompact.includes(nm)) {
          matchedRace = info.race;
          matchedLane = info.lane;
          confidence = "exact";
          activeRace = info.race;
          break;
        }
      }
    }

    if (matchedRace && matchedLane) {
      const entryKey = `${matchedRace.primary_match_no}_${matchedLane.lane}`;
      const existing = matchedByKey.get(entryKey);
      const rankScore = { exact: 3, fuzzy: 2, lane: 1 };
      if (!existing || rankScore[confidence] >= rankScore[existing.confidence]) {
        matchedByKey.set(entryKey, {
          entryKey,
          matchNo: String(matchedRace.primary_match_no),
          raceTitle: matchedRace.title || "",
          lane: Number(matchedLane.lane),
          name: matchedLane.name || matchedLane.team || "-",
          team: matchedLane.team || "개인",
          sec,
          note,
          confidence,
          rawLine: line
        });
      }
    }
  }

  return Array.from(matchedByKey.values()).sort((a, b) => {
    if (a.matchNo !== b.matchNo) return a.matchNo.localeCompare(b.matchNo, "ko", { numeric: true });
    return a.lane - b.lane;
  });
}

/**
 * 기록지 OCR 업로드 · 인식 · 검토 · DB 반영 모달 열기
 */
export function openRecordsOcrModal({
  compTitle = "",
  divisionLabel = "성인부",
  firestoreTargetLabel = "",
  racesData = [],
  existingInputs = {},
  onApply = async () => {}
}) {
  const existingOverlay = document.getElementById("recordsOcrModalOverlay");
  if (existingOverlay) existingOverlay.remove();

  const overlay = document.createElement("div");
  overlay.id = "recordsOcrModalOverlay";
  overlay.style.cssText = [
    "position:fixed;inset:0;z-index:10050;background:rgba(15,23,42,0.62);",
    "display:flex;align-items:center;justify-content:center;padding:14px;backdrop-filter:blur(3px);"
  ].join("");

  overlay.innerHTML = `
    <div style="width:min(860px,100%);max-height:92vh;background:#ffffff;border-radius:16px;box-shadow:0 24px 60px rgba(15,23,42,0.35);display:flex;flex-direction:column;overflow:hidden;font-family:Pretendard,sans-serif;">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:14px 18px;background:#0f172a;color:#ffffff;gap:10px;">
        <div>
          <div style="font-size:15.5px;font-weight:900;">📷 기록지 이미지 OCR 자동 입력 (${escapeHtml(divisionLabel)})</div>
          <div style="font-size:12px;color:#94a3b8;margin-top:2px;">${escapeHtml(compTitle)}${firestoreTargetLabel ? ` · 저장 대상: ${escapeHtml(firestoreTargetLabel)}` : ""}</div>
        </div>
        <button type="button" id="btnCloseOcrModal" style="background:rgba(255,255,255,0.14);border:none;color:#ffffff;width:32px;height:32px;border-radius:8px;font-size:16px;cursor:pointer;">✕</button>
      </div>

      <div style="padding:16px 18px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:14px;">
        <div style="border:2px dashed #93c5fd;background:#f0f9ff;border-radius:12px;padding:16px;text-align:center;">
          <div style="font-size:13.5px;font-weight:800;color:#0369a1;margin-bottom:8px;">기록지 사진 또는 스캔 이미지(PNG/JPG)를 선택하세요</div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;">
            <label style="display:inline-flex;align-items:center;gap:6px;padding:9px 16px;border-radius:9px;background:#0284c7;color:#ffffff;font-size:13px;font-weight:800;cursor:pointer;">
              <span>📁 이미지 선택</span>
              <input type="file" id="ocrImageFileInput" accept="image/*" style="position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;">
            </label>
            <button type="button" id="btnOpenInAppCamera" style="display:inline-flex;align-items:center;gap:6px;padding:9px 16px;border-radius:9px;border:none;background:#0f766e;color:#ffffff;font-size:13px;font-weight:800;cursor:pointer;">
              <span>📸 카메라 촬영</span>
            </button>
            <input type="file" id="ocrImageCameraInput" accept="image/*" capture="environment" style="position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;">
          </div>
          <div style="font-size:11.5px;color:#475569;margin-top:8px;">브라우저 내 Tesseract.js(한국어+영어)로 인식 후 현재 대진표(${racesData.length}경기)와 자동 매칭합니다.</div>
        </div>

        <div id="ocrInAppCameraBox" style="display:none;background:#0f172a;border-radius:12px;padding:12px;text-align:center;">
          <video id="ocrCameraVideo" autoplay playsinline muted style="width:100%;max-height:52vh;border-radius:8px;background:#000000;object-fit:contain;"></video>
          <div style="display:flex;gap:8px;justify-content:center;margin-top:10px;flex-wrap:wrap;">
            <button type="button" id="btnCaptureCameraFrame" style="padding:10px 22px;border-radius:9px;border:none;background:#10b981;color:#ffffff;font-size:13.5px;font-weight:900;cursor:pointer;">📷 지금 촬영하기</button>
            <button type="button" id="btnFallbackNativeCamera" style="padding:10px 14px;border-radius:9px;border:1px solid rgba(255,255,255,0.28);background:transparent;color:#e2e8f0;font-size:12.5px;font-weight:700;cursor:pointer;">기본 카메라 앱</button>
            <button type="button" id="btnCloseInAppCamera" style="padding:10px 14px;border-radius:9px;border:none;background:#475569;color:#ffffff;font-size:12.5px;font-weight:700;cursor:pointer;">닫기</button>
          </div>
        </div>

        <div id="ocrProgressWrap" style="display:none;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:12px 14px;">
          <div style="display:flex;justify-content:space-between;font-size:12.5px;font-weight:800;color:#1e293b;margin-bottom:6px;">
            <span id="ocrProgressLabel">OCR 준비 중...</span>
            <span id="ocrProgressPct">0%</span>
          </div>
          <div style="height:8px;background:#e2e8f0;border-radius:999px;overflow:hidden;">
            <div id="ocrProgressBar" style="height:100%;width:0%;background:linear-gradient(90deg,#0284c7,#10b981);transition:width 0.15s;"></div>
          </div>
        </div>

        <div id="ocrPreviewRow" style="display:none;gap:12px;align-items:flex-start;flex-wrap:wrap;">
          <img id="ocrPreviewImg" alt="업로드 기록지 미리보기" style="max-height:170px;max-width:260px;border-radius:8px;border:1px solid #cbd5e1;object-fit:contain;background:#f8fafc;">
          <div id="ocrSummaryBox" style="flex:1;min-width:220px;font-size:12.5px;color:#334155;line-height:1.55;"></div>
        </div>

        <div id="ocrResultTableWrap" style="display:none;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:13.5px;color:#0f172a;">매칭된 기록 검토 (필요 시 직접 수정 가능)</strong>
            <label style="font-size:12px;font-weight:700;color:#334155;display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
              <input type="checkbox" id="ocrCheckAll" checked> 전체 선택
            </label>
          </div>
          <div style="overflow-x:auto;border:1px solid #cbd5e1;border-radius:10px;max-height:310px;overflow-y:auto;">
            <table style="width:100%;border-collapse:collapse;font-size:12.5px;">
              <thead>
                <tr style="background:#f1f5f9;color:#334155;text-align:center;position:sticky;top:0;z-index:1;">
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;width:36px;">선택</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;">경기</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;width:44px;">레인</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;text-align:left;">선수 (소속)</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;width:116px;">인식 기록</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;width:82px;">비고</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;width:66px;">신뢰도</th>
                </tr>
              </thead>
              <tbody id="ocrResultTbody"></tbody>
            </table>
          </div>
          <details style="margin-top:8px;">
            <summary style="font-size:12px;color:#64748b;cursor:pointer;font-weight:700;">OCR 원문 텍스트 펼쳐보기</summary>
            <pre id="ocrRawTextPre" style="margin-top:6px;padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:11.5px;max-height:160px;overflow:auto;white-space:pre-wrap;"></pre>
          </details>
        </div>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 18px;background:#f8fafc;border-top:1px solid #e2e8f0;gap:10px;flex-wrap:wrap;">
        <span id="ocrFooterStatus" style="font-size:12px;color:#64748b;font-weight:700;">이미지를 선택하면 자동으로 OCR 인식을 시작합니다.</span>
        <div style="display:flex;gap:8px;">
          <button type="button" id="btnCancelOcrModal" style="padding:8px 14px;border-radius:8px;border:1px solid #cbd5e1;background:#ffffff;color:#334155;font-size:13px;font-weight:700;cursor:pointer;">닫기</button>
          <button type="button" id="btnApplyOcrResults" disabled style="padding:8px 16px;border-radius:8px;border:none;background:#0284c7;color:#ffffff;font-size:13px;font-weight:800;cursor:pointer;opacity:0.5;">선택 항목 DB에 저장</button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const btnClose = overlay.querySelector("#btnCloseOcrModal");
  const btnCancel = overlay.querySelector("#btnCancelOcrModal");
  const btnApply = overlay.querySelector("#btnApplyOcrResults");
  const fileInput = overlay.querySelector("#ocrImageFileInput");
  const cameraInput = overlay.querySelector("#ocrImageCameraInput");
  const btnOpenCamera = overlay.querySelector("#btnOpenInAppCamera");
  const cameraBox = overlay.querySelector("#ocrInAppCameraBox");
  const cameraVideo = overlay.querySelector("#ocrCameraVideo");
  const btnCaptureCamera = overlay.querySelector("#btnCaptureCameraFrame");
  const btnFallbackNativeCamera = overlay.querySelector("#btnFallbackNativeCamera");
  const btnCloseCamera = overlay.querySelector("#btnCloseInAppCamera");
  const progressWrap = overlay.querySelector("#ocrProgressWrap");
  const progressLabel = overlay.querySelector("#ocrProgressLabel");
  const progressPct = overlay.querySelector("#ocrProgressPct");
  const progressBar = overlay.querySelector("#ocrProgressBar");
  const previewRow = overlay.querySelector("#ocrPreviewRow");
  const previewImg = overlay.querySelector("#ocrPreviewImg");
  const summaryBox = overlay.querySelector("#ocrSummaryBox");
  const resultWrap = overlay.querySelector("#ocrResultTableWrap");
  const resultTbody = overlay.querySelector("#ocrResultTbody");
  const rawTextPre = overlay.querySelector("#ocrRawTextPre");
  const checkAll = overlay.querySelector("#ocrCheckAll");
  const footerStatus = overlay.querySelector("#ocrFooterStatus");

  let parsedRows = [];
  let activeCameraStream = null;

  const stopInAppCamera = () => {
    if (activeCameraStream) {
      try { activeCameraStream.getTracks().forEach(t => t.stop()); } catch (e) {}
      activeCameraStream = null;
    }
    if (cameraVideo) cameraVideo.srcObject = null;
    if (cameraBox) cameraBox.style.display = "none";
  };

  const closeModal = () => {
    stopInAppCamera();
    overlay.remove();
  };
  btnClose?.addEventListener("click", closeModal);
  btnCancel?.addEventListener("click", closeModal);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeModal();
  });

  function updateApplyButtonState() {
    const checkedCount = resultTbody.querySelectorAll("input.ocr-row-check:checked").length;
    btnApply.disabled = checkedCount === 0;
    btnApply.style.opacity = checkedCount === 0 ? "0.5" : "1";
    btnApply.textContent = checkedCount > 0 ? `선택 항목 DB에 저장 (${checkedCount}건)` : "선택 항목 DB에 저장";
  }

  checkAll?.addEventListener("change", () => {
    const checked = checkAll.checked;
    resultTbody.querySelectorAll("input.ocr-row-check").forEach(cb => { cb.checked = checked; });
    updateApplyButtonState();
  });

  resultTbody.addEventListener("change", (e) => {
    if (e.target.classList.contains("ocr-row-check")) {
      updateApplyButtonState();
    }
  });
  resultTbody.addEventListener("input", (e) => {
    const tr = e.target.closest("tr[data-ocr-row-idx]");
    if (!tr) return;
    const idx = Number(tr.getAttribute("data-ocr-row-idx"));
    const base = parsedRows[idx];
    if (!base) return;
    const sec = tr.querySelector("input.ocr-edit-sec")?.value || "";
    const note = tr.querySelector("input.ocr-edit-note")?.value || "";
    const diff = isRowDifferentFromExisting(existingInputs, base.entryKey, sec, note);
    tr.style.background = diff ? "#fef9c3" : "#ffffff";
  });

  async function handleFileSelected(file) {
    if (!file) return;
    progressWrap.style.display = "block";
    progressLabel.textContent = "이미지 전처리 중...";
    progressPct.textContent = "5%";
    progressBar.style.width = "5%";
    resultWrap.style.display = "none";
    btnApply.disabled = true;
    btnApply.style.opacity = "0.5";
    footerStatus.textContent = "OCR 분석을 진행하고 있습니다...";

    try {
      const { previewDataUrl, processedCanvas } = await preprocessImageForOcr(file);
      previewImg.src = previewDataUrl;
      previewRow.style.display = "flex";
      summaryBox.innerHTML = `<div style="font-weight:800;color:#0284c7;">⏳ Tesseract.js OCR 인식 중...</div><div style="margin-top:4px;color:#64748b;">최초 1회 한국어 학습 모델 다운로드로 5~10초 정도 걸릴 수 있습니다.</div>`;

      const worker = await getOcrWorker((m) => {
        if (!m || !m.status) return;
        const pct = Math.round((Number(m.progress) || 0) * 100);
        const labelMap = {
          "loading tesseract core": "OCR 엔진 로딩 중...",
          "initializing tesseract": "OCR 엔진 초기화 중...",
          "loading language traineddata": "한국어·영어 언어 모델 불러오는 중...",
          "initializing api": "인식기 준비 중...",
          "recognizing text": "기록지 텍스트 인식 중..."
        };
        progressLabel.textContent = labelMap[m.status] || m.status;
        progressPct.textContent = `${pct}%`;
        progressBar.style.width = `${Math.max(8, pct)}%`;
      });

      const { data } = await worker.recognize(processedCanvas);
      const rawText = String(data?.text || "");
      rawTextPre.textContent = rawText || "(인식된 텍스트 없음)";

      parsedRows = parseOcrTextToScheduleMatches(rawText, racesData);
      progressBar.style.width = "100%";
      progressPct.textContent = "100%";
      progressLabel.textContent = `인식 완료 (${parsedRows.length}건 매칭됨)`;

      const exactCount = parsedRows.filter(r => r.confidence === "exact").length;
      const fuzzyCount = parsedRows.filter(r => r.confidence === "fuzzy").length;
      const laneCount = parsedRows.filter(r => r.confidence === "lane").length;
      const uniqueMatches = [...new Set(parsedRows.map(r => r.matchNo))];

      const diffCount = parsedRows.filter(r => isRowDifferentFromExisting(existingInputs, r.entryKey, r.sec, r.note)).length;
      const sameCount = parsedRows.length - diffCount;

      summaryBox.innerHTML = `
        <div style="font-weight:900;color:#0f172a;font-size:13.5px;margin-bottom:4px;">✅ 매칭 결과 요약: 총 ${parsedRows.length}건</div>
        <div>• 인식된 경기: <strong>${uniqueMatches.length > 0 ? escapeHtml(uniqueMatches.join(", ")) : "없음"}</strong></div>
        <div>• 매칭 상세: 이름 정확 ${exactCount}건 · 이름 유사 ${fuzzyCount}건 · 레인 기준 ${laneCount}건</div>
        <div>• 변경 비교: <strong style="background:#fef9c3;padding:1px 6px;border-radius:4px;color:#854d0e;">기존과 다름 ${diffCount}건</strong> · 기존 동일 ${sameCount}건</div>
        <div style="color:#64748b;margin-top:4px;">노란색으로 표시된 항목이 기존 DB와 다르거나 새로 입력되는 기록입니다. 검토 후 <strong>[선택 항목 DB에 저장]</strong>을 누르세요.</div>
      `;

      resultWrap.style.display = "block";
      if (parsedRows.length === 0) {
        resultTbody.innerHTML = `<tr><td colspan="7" style="padding:20px;text-align:center;color:#64748b;">대진표와 일치하는 기록을 찾지 못했습니다. 하단 'OCR 원문 텍스트'를 확인해 주세요.</td></tr>`;
        footerStatus.textContent = "매칭된 기록이 없습니다.";
        updateApplyButtonState();
        return;
      }

      const confBadge = (c) => {
        if (c === "exact") return `<span style="background:#dcfce7;color:#15803d;padding:2px 6px;border-radius:999px;font-size:11px;font-weight:800;">정확</span>`;
        if (c === "fuzzy") return `<span style="background:#fef9c3;color:#a16207;padding:2px 6px;border-radius:999px;font-size:11px;font-weight:800;">유사</span>`;
        return `<span style="background:#e0f2fe;color:#0369a1;padding:2px 6px;border-radius:999px;font-size:11px;font-weight:800;">레인</span>`;
      };

      resultTbody.innerHTML = parsedRows.map((row, idx) => {
        const prev = existingInputs[row.entryKey];
        const isDiff = isRowDifferentFromExisting(existingInputs, row.entryKey, row.sec, row.note);
        const prevHint = prev && (prev.sec || prev.note)
          ? `<div style="font-size:10.5px;color:${isDiff ? "#b45309" : "#94a3b8"};">기존: ${escapeHtml(prev.sec || prev.note)}${isDiff ? " → 변경" : " (동일)"}</div>`
          : "";
        return `
          <tr data-ocr-row-idx="${idx}" style="border-bottom:1px solid #e2e8f0;background:${isDiff ? "#fef9c3" : "#ffffff"};">
            <td style="text-align:center;padding:6px;"><input type="checkbox" class="ocr-row-check" checked></td>
            <td style="text-align:center;padding:6px;font-weight:800;color:#0369a1;">${escapeHtml(row.matchNo)}</td>
            <td style="text-align:center;padding:6px;font-weight:700;">${row.lane}</td>
            <td style="padding:6px;">
              <div style="font-weight:800;color:#0f172a;">${escapeHtml(row.name)} <span style="font-weight:600;color:#64748b;font-size:11.5px;">(${escapeHtml(row.team)})</span></div>
              ${prevHint}
            </td>
            <td style="padding:6px;text-align:center;">
              <input type="text" class="ocr-edit-sec" value="${escapeHtml(row.sec)}" placeholder="00:00.00" style="width:96px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:12.5px;font-weight:800;text-align:center;">
            </td>
            <td style="padding:6px;text-align:center;">
              <input type="text" class="ocr-edit-note" value="${escapeHtml(row.note)}" placeholder="비고" style="width:66px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:12px;text-align:center;">
            </td>
            <td style="text-align:center;padding:6px;">${confBadge(row.confidence)}</td>
          </tr>
        `;
      }).join("");

      checkAll.checked = true;
      footerStatus.textContent = `${parsedRows.length}건이 인식·매칭되었습니다. 검토 후 저장하세요.`;
      updateApplyButtonState();
    } catch (err) {
      console.error("[RecordsOCR] error:", err);
      progressLabel.textContent = "OCR 처리 실패";
      summaryBox.innerHTML = `<div style="color:#dc2626;font-weight:800;">오류: ${escapeHtml(err?.message || err)}</div>`;
      footerStatus.textContent = "OCR 인식 중 오류가 발생했습니다.";
    }
  }

  async function startInAppCamera() {
    stopInAppCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cameraInput?.click();
      return;
    }
    footerStatus.textContent = "후면 카메라를 연결하고 있습니다...";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      });
      activeCameraStream = stream;
      cameraVideo.srcObject = stream;
      await cameraVideo.play().catch(() => {});
      cameraBox.style.display = "block";
      footerStatus.textContent = "기록지가 화면에 선명하게 보이도록 맞춘 뒤 [지금 촬영하기]를 누르세요.";
    } catch (err) {
      console.warn("[RecordsOCR] in-app camera fallback:", err);
      footerStatus.textContent = "앱 내 카메라를 열 수 없어 기본 카메라로 전환합니다.";
      cameraInput?.click();
    }
  }

  btnOpenCamera?.addEventListener("click", startInAppCamera);
  btnCloseCamera?.addEventListener("click", () => {
    stopInAppCamera();
    footerStatus.textContent = "카메라를 닫았습니다.";
  });
  btnFallbackNativeCamera?.addEventListener("click", () => {
    stopInAppCamera();
    cameraInput?.click();
  });
  btnCaptureCamera?.addEventListener("click", () => {
    if (!cameraVideo || !cameraVideo.videoWidth || !cameraVideo.videoHeight) return;
    const snapCanvas = document.createElement("canvas");
    snapCanvas.width = cameraVideo.videoWidth;
    snapCanvas.height = cameraVideo.videoHeight;
    const sCtx = snapCanvas.getContext("2d");
    sCtx.drawImage(cameraVideo, 0, 0, snapCanvas.width, snapCanvas.height);
    stopInAppCamera();
    handleFileSelected(snapCanvas);
  });

  fileInput?.addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) handleFileSelected(f);
    e.target.value = "";
  });
  cameraInput?.addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) handleFileSelected(f);
    e.target.value = "";
  });

  btnApply?.addEventListener("click", async () => {
    const rowsToSave = [];
    resultTbody.querySelectorAll("tr[data-ocr-row-idx]").forEach((tr) => {
      const cb = tr.querySelector("input.ocr-row-check");
      if (!cb || !cb.checked) return;
      const idx = Number(tr.getAttribute("data-ocr-row-idx"));
      const base = parsedRows[idx];
      if (!base) return;
      const sec = String(tr.querySelector("input.ocr-edit-sec")?.value || "").trim();
      const note = String(tr.querySelector("input.ocr-edit-note")?.value || "").trim();
      if (!sec && !note) return;
      rowsToSave.push({
        entryKey: base.entryKey,
        matchNo: base.matchNo,
        lane: base.lane,
        name: base.name,
        sec,
        note
      });
    });

    if (rowsToSave.length === 0) return;
    btnApply.disabled = true;
    btnApply.textContent = "Firestore 저장 중...";
    footerStatus.textContent = `${rowsToSave.length}건을 Firestore DB에 저장하는 중입니다...`;

    try {
      const res = await onApply(rowsToSave);
      if (res?.ok === false && !res.savedLocally) {
        // 어디에도 저장되지 않았다 — 창을 닫지 않고 입력을 그대로 둔 채 다시 시도할 수 있게 한다
        btnApply.disabled = false;
        updateApplyButtonState();
        footerStatus.textContent = `저장 실패: ${res.error || "네트워크 오류"} · 입력은 그대로 있으니 다시 시도해 주세요.`;
        return;
      }
      footerStatus.textContent = res?.ok === false
        ? `이 기기에 저장했습니다 (Firestore 동기화 대기: ${res.error || "오프라인"})`
        : `✅ ${rowsToSave.length}건이 Firestore DB에 저장되었습니다!`;
      setTimeout(() => closeModal(), res?.ok === false ? 1800 : 700);
    } catch (err) {
      btnApply.disabled = false;
      updateApplyButtonState();
      footerStatus.textContent = `저장 실패: ${err?.message || err}`;
    }
  });
}

// ==========================================================================
//  기록지 엑셀(.xlsx / .xls / .csv) 직접 업로드 & 대진표 자동 매칭
// ==========================================================================

function loadSheetJsScript() {
  if (typeof window !== "undefined" && window.XLSX) {
    return Promise.resolve(window.XLSX);
  }
  if (!sheetJsScriptPromise) {
    sheetJsScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SHEETJS_CDN_URL;
      script.async = true;
      script.onload = () => {
        if (window.XLSX) resolve(window.XLSX);
        else reject(new Error("SheetJS(XLSX) 객체를 불러오지 못했습니다."));
      };
      script.onerror = () => {
        sheetJsScriptPromise = null;
        reject(new Error("엑셀 파서 라이브러리(SheetJS) 다운로드에 실패했습니다."));
      };
      document.head.appendChild(script);
    });
  }
  return sheetJsScriptPromise;
}

/**
 * 엑셀 2차원 배열 행(rows)을 대진표(racesData)와 매칭하여 DB 입력 항목 배열 반환
 * - 블록형(부산 회장배 대진표/기록지): "203-1 ..." 헤더 + "레인|성명|소속|출전기록|순위|기록|비고"
 * - 플랫형(일반 기록표): 컬럼 헤더에 경기번호·레인·성명·기록·비고 포함
 */
export function parseExcelRowsToScheduleMatches(allSheetRows = [], racesData = []) {
  const racesByMatchNo = new Map();
  for (const race of racesData) {
    const mNo = String(race.primary_match_no || "").trim();
    if (mNo) racesByMatchNo.set(mNo, race);
  }

  const matchedByKey = new Map();
  let activeRace = null;
  let colMap = { matchNo: -1, lane: 0, name: 1, team: 2, record: 5, note: 6 };

  for (const rawRow of allSheetRows) {
    if (!Array.isArray(rawRow)) continue;
    const cells = rawRow.map(c => String(c ?? "").trim());
    if (cells.every(c => !c)) continue;

    // 1. 경기번호 블록 헤더 행 탐지 (예: "203-1 남자 29세이하 자유형 50m 결승")
    const firstNonEmpty = cells.find(Boolean) || "";
    const blockHdr = firstNonEmpty.match(/^(\d{1,3})\s*[-~–]\s*(\d{1,2})(?:\s|\.|남|여|$)/);
    if (blockHdr && cells.filter(Boolean).length <= 2) {
      const candidateNo = `${blockHdr[1]}-${blockHdr[2]}`;
      if (racesByMatchNo.has(candidateNo)) {
        activeRace = racesByMatchNo.get(candidateNo);
        continue;
      }
    }

    // 2. 컬럼 헤더 행 탐지 ("레인", "성명", "기록" 등)
    const hasLaneHdr = cells.some(c => /^레인$/.test(c));
    const hasRecordHdr = cells.some(c => /^(기록|최종기록|경기기록)$/.test(c));
    if (hasLaneHdr || (hasRecordHdr && cells.some(c => /^(성명|이름|선수명)$/.test(c)))) {
      colMap = {
        matchNo: cells.findIndex(c => /^(경기번호|경기|조|번호)$/.test(c)),
        lane: cells.findIndex(c => /^레인$/.test(c)),
        name: cells.findIndex(c => /^(성명|이름|선수명)$/.test(c)),
        team: cells.findIndex(c => /^(소속|소속팀|팀)$/.test(c)),
        record: cells.findIndex(c => /^(기록|최종기록|경기기록)$/.test(c)),
        note: cells.findIndex(c => /^(비고|상태|판정)$/.test(c))
      };
      continue;
    }

    // 3. 데이터 행 파싱
    const rowMatchNoRaw = colMap.matchNo >= 0 ? (cells[colMap.matchNo] || "") : "";
    let targetRace = activeRace;
    if (rowMatchNoRaw) {
      const m = rowMatchNoRaw.match(/(\d{1,3})\s*[-~–]\s*(\d{1,2})/);
      const keyNo = m ? `${m[1]}-${m[2]}` : rowMatchNoRaw;
      if (racesByMatchNo.has(keyNo)) {
        targetRace = racesByMatchNo.get(keyNo);
      }
    }
    if (!targetRace || !Array.isArray(targetRace.lanes)) continue;

    const laneCell = colMap.lane >= 0 ? (cells[colMap.lane] || "") : cells[0];
    const nameCell = colMap.name >= 0 ? (cells[colMap.name] || "") : "";
    const recCell = colMap.record >= 0 ? (cells[colMap.record] || "") : "";
    const noteCell = colMap.note >= 0 ? (cells[colMap.note] || "") : "";

    const sec = normalizeOcrTimeCandidate(recCell);
    const note = extractStatusNote(noteCell) || extractStatusNote(recCell) || (noteCell && !sec ? noteCell : "");
    if (!sec && !note) continue;

    let targetLane = null;
    const laneNumMatch = laneCell.match(/^([1-8])$/);
    if (laneNumMatch) {
      const laneNum = parseInt(laneNumMatch[1], 10);
      targetLane = targetRace.lanes.find(l => Number(l.lane) === laneNum) || null;
    }
    if (!targetLane && nameCell) {
      const cleanNm = nameCell.replace(/\s+/g, "");
      targetLane = targetRace.lanes.find(l => String(l.name || "").replace(/\s+/g, "") === cleanNm) || null;
    }
    if (!targetLane) continue;

    const entryKey = `${targetRace.primary_match_no}_${targetLane.lane}`;
    matchedByKey.set(entryKey, {
      entryKey,
      matchNo: String(targetRace.primary_match_no),
      raceTitle: targetRace.title || "",
      lane: Number(targetLane.lane),
      name: targetLane.name || targetLane.team || "-",
      team: targetLane.team || "개인",
      sec,
      note,
      confidence: "exact"
    });
  }

  return Array.from(matchedByKey.values()).sort((a, b) => {
    if (a.matchNo !== b.matchNo) return a.matchNo.localeCompare(b.matchNo, "ko", { numeric: true });
    return a.lane - b.lane;
  });
}

/**
 * 기록지 엑셀(.xlsx/.xls/.csv) 업로드 · 매칭 검토 · DB 저장 모달 열기
 */
export function openRecordsExcelImportModal({
  compTitle = "",
  divisionLabel = "성인부",
  firestoreTargetLabel = "",
  racesData = [],
  existingInputs = {},
  onApply = async () => {}
}) {
  const existingOverlay = document.getElementById("recordsExcelModalOverlay");
  if (existingOverlay) existingOverlay.remove();

  const overlay = document.createElement("div");
  overlay.id = "recordsExcelModalOverlay";
  overlay.style.cssText = [
    "position:fixed;inset:0;z-index:10050;background:rgba(15,23,42,0.62);",
    "display:flex;align-items:center;justify-content:center;padding:14px;backdrop-filter:blur(3px);"
  ].join("");

  overlay.innerHTML = `
    <div style="width:min(860px,100%);max-height:92vh;background:#ffffff;border-radius:16px;box-shadow:0 24px 60px rgba(15,23,42,0.35);display:flex;flex-direction:column;overflow:hidden;font-family:Pretendard,sans-serif;">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:14px 18px;background:#065f46;color:#ffffff;gap:10px;">
        <div>
          <div style="font-size:15.5px;font-weight:900;">📊 기록지 엑셀 일괄 DB 입력 (${escapeHtml(divisionLabel)})</div>
          <div style="font-size:12px;color:#a7f3d0;margin-top:2px;">${escapeHtml(compTitle)}${firestoreTargetLabel ? ` · 저장 대상: ${escapeHtml(firestoreTargetLabel)}` : ""}</div>
        </div>
        <button type="button" id="btnCloseExcelModal" style="background:rgba(255,255,255,0.16);border:none;color:#ffffff;width:32px;height:32px;border-radius:8px;font-size:16px;cursor:pointer;">✕</button>
      </div>

      <div style="padding:16px 18px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:14px;">
        <div style="border:2px dashed #6ee7b7;background:#ecfdf5;border-radius:12px;padding:16px;text-align:center;">
          <div style="font-size:13.5px;font-weight:800;color:#065f46;margin-bottom:8px;">공식 기록지 엑셀 파일(.xlsx / .xls / .csv)을 선택하세요</div>
          <label style="display:inline-flex;align-items:center;gap:6px;padding:9px 18px;border-radius:9px;background:#059669;color:#ffffff;font-size:13px;font-weight:800;cursor:pointer;">
            <span>📂 엑셀 파일 선택</span>
            <input type="file" id="excelFileInput" accept=".xlsx,.xls,.csv" style="display:none;">
          </label>
          <div style="font-size:11.5px;color:#047857;margin-top:8px;">대진표 블록 형식(경기번호 + 레인/성명/기록)과 일반 기록표 형식을 모두 자동 인식하여 대진표(${racesData.length}경기)와 매칭합니다.</div>
        </div>

        <div id="excelSummaryBox" style="display:none;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:11px 14px;font-size:12.5px;color:#334155;line-height:1.55;"></div>

        <div id="excelResultTableWrap" style="display:none;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:13.5px;color:#0f172a;">입력 가능한 기록 내역 검토</strong>
            <label style="font-size:12px;font-weight:700;color:#334155;display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
              <input type="checkbox" id="excelCheckAll" checked> 전체 선택
            </label>
          </div>
          <div style="overflow-x:auto;border:1px solid #cbd5e1;border-radius:10px;max-height:340px;overflow-y:auto;">
            <table style="width:100%;border-collapse:collapse;font-size:12.5px;">
              <thead>
                <tr style="background:#f1f5f9;color:#334155;text-align:center;position:sticky;top:0;z-index:1;">
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;width:36px;">선택</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;">경기</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;width:44px;">레인</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;text-align:left;">선수 (소속)</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;width:116px;">기록</th>
                  <th style="padding:8px 6px;border-bottom:1px solid #cbd5e1;width:82px;">비고</th>
                </tr>
              </thead>
              <tbody id="excelResultTbody"></tbody>
            </table>
          </div>
        </div>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 18px;background:#f8fafc;border-top:1px solid #e2e8f0;gap:10px;flex-wrap:wrap;">
        <span id="excelFooterStatus" style="font-size:12px;color:#64748b;font-weight:700;">엑셀 파일을 선택하면 입력 가능한 기록 내역을 즉시 표시합니다.</span>
        <div style="display:flex;gap:8px;">
          <button type="button" id="btnCancelExcelModal" style="padding:8px 14px;border-radius:8px;border:1px solid #cbd5e1;background:#ffffff;color:#334155;font-size:13px;font-weight:700;cursor:pointer;">닫기</button>
          <button type="button" id="btnApplyExcelResults" disabled style="padding:8px 16px;border-radius:8px;border:none;background:#059669;color:#ffffff;font-size:13px;font-weight:800;cursor:pointer;opacity:0.5;">선택 항목 DB에 저장</button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const btnClose = overlay.querySelector("#btnCloseExcelModal");
  const btnCancel = overlay.querySelector("#btnCancelExcelModal");
  const btnApply = overlay.querySelector("#btnApplyExcelResults");
  const fileInput = overlay.querySelector("#excelFileInput");
  const summaryBox = overlay.querySelector("#excelSummaryBox");
  const resultWrap = overlay.querySelector("#excelResultTableWrap");
  const resultTbody = overlay.querySelector("#excelResultTbody");
  const checkAll = overlay.querySelector("#excelCheckAll");
  const footerStatus = overlay.querySelector("#excelFooterStatus");

  let parsedRows = [];

  const closeModal = () => overlay.remove();
  btnClose?.addEventListener("click", closeModal);
  btnCancel?.addEventListener("click", closeModal);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeModal();
  });

  function updateApplyButtonState() {
    const checkedCount = resultTbody.querySelectorAll("input.excel-row-check:checked").length;
    btnApply.disabled = checkedCount === 0;
    btnApply.style.opacity = checkedCount === 0 ? "0.5" : "1";
    btnApply.textContent = checkedCount > 0 ? `선택 항목 DB에 저장 (${checkedCount}건)` : "선택 항목 DB에 저장";
  }

  checkAll?.addEventListener("change", () => {
    const checked = checkAll.checked;
    resultTbody.querySelectorAll("input.excel-row-check").forEach(cb => { cb.checked = checked; });
    updateApplyButtonState();
  });

  resultTbody.addEventListener("change", (e) => {
    if (e.target.classList.contains("excel-row-check")) {
      updateApplyButtonState();
    }
  });
  resultTbody.addEventListener("input", (e) => {
    const tr = e.target.closest("tr[data-excel-row-idx]");
    if (!tr) return;
    const idx = Number(tr.getAttribute("data-excel-row-idx"));
    const base = parsedRows[idx];
    if (!base) return;
    const sec = tr.querySelector("input.excel-edit-sec")?.value || "";
    const note = tr.querySelector("input.excel-edit-note")?.value || "";
    const diff = isRowDifferentFromExisting(existingInputs, base.entryKey, sec, note);
    tr.style.background = diff ? "#fef9c3" : "#ffffff";
  });

  fileInput?.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;

    summaryBox.style.display = "block";
    summaryBox.innerHTML = `<div style="font-weight:800;color:#059669;">⏳ 엑셀 파일 분석 중... (${escapeHtml(file.name)})</div>`;
    resultWrap.style.display = "none";
    btnApply.disabled = true;
    btnApply.style.opacity = "0.5";
    footerStatus.textContent = "엑셀 시트를 읽고 있습니다...";

    try {
      const XLSX = await loadSheetJsScript();
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });

      const allRows = [];
      for (const sheetName of wb.SheetNames) {
        const ws = wb.Sheets[sheetName];
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" });
        allRows.push(...rows);
      }

      parsedRows = parseExcelRowsToScheduleMatches(allRows, racesData);
      const uniqueMatches = [...new Set(parsedRows.map(r => r.matchNo))];
      const normalCount = parsedRows.filter(r => r.sec).length;
      const noteOnlyCount = parsedRows.filter(r => !r.sec && r.note).length;

      const diffCount = parsedRows.filter(r => isRowDifferentFromExisting(existingInputs, r.entryKey, r.sec, r.note)).length;
      const sameCount = parsedRows.length - diffCount;

      summaryBox.innerHTML = `
        <div style="font-weight:900;color:#0f172a;font-size:13.5px;margin-bottom:4px;">✅ 엑셀 파싱 완료: 입력 가능 ${parsedRows.length}건 (${escapeHtml(file.name)})</div>
        <div>• 매칭 경기 (${uniqueMatches.length}개): <strong>${uniqueMatches.length > 0 ? escapeHtml(uniqueMatches.slice(0, 12).join(", ")) + (uniqueMatches.length > 12 ? ` 외 ${uniqueMatches.length - 12}개` : "") : "없음"}</strong></div>
        <div>• 내역: 완주 기록 ${normalCount}건 · 기권/실격 등 비고 ${noteOnlyCount}건</div>
        <div>• 변경 비교: <strong style="background:#fef9c3;padding:1px 6px;border-radius:4px;color:#854d0e;">기존과 다름 ${diffCount}건</strong> · 기존 동일 ${sameCount}건</div>
      `;

      resultWrap.style.display = "block";
      if (parsedRows.length === 0) {
        resultTbody.innerHTML = `<tr><td colspan="6" style="padding:20px;text-align:center;color:#64748b;">대진표와 일치하는 기록 행을 찾지 못했습니다. (경기번호·레인·기록 열을 확인해 주세요.)</td></tr>`;
        footerStatus.textContent = "입력 가능한 기록이 없습니다.";
        updateApplyButtonState();
        return;
      }

      resultTbody.innerHTML = parsedRows.map((row, idx) => {
        const prev = existingInputs[row.entryKey];
        const isDiff = isRowDifferentFromExisting(existingInputs, row.entryKey, row.sec, row.note);
        const prevHint = prev && (prev.sec || prev.note)
          ? `<div style="font-size:10.5px;color:${isDiff ? "#b45309" : "#94a3b8"};">기존: ${escapeHtml(prev.sec || prev.note)}${isDiff ? " → 변경" : " (동일)"}</div>`
          : "";
        return `
          <tr data-excel-row-idx="${idx}" style="border-bottom:1px solid #e2e8f0;background:${isDiff ? "#fef9c3" : "#ffffff"};">
            <td style="text-align:center;padding:6px;"><input type="checkbox" class="excel-row-check" checked></td>
            <td style="text-align:center;padding:6px;font-weight:800;color:#047857;">${escapeHtml(row.matchNo)}</td>
            <td style="text-align:center;padding:6px;font-weight:700;">${row.lane}</td>
            <td style="padding:6px;">
              <div style="font-weight:800;color:#0f172a;">${escapeHtml(row.name)} <span style="font-weight:600;color:#64748b;font-size:11.5px;">(${escapeHtml(row.team)})</span></div>
              ${prevHint}
            </td>
            <td style="padding:6px;text-align:center;">
              <input type="text" class="excel-edit-sec" value="${escapeHtml(row.sec)}" placeholder="00:00.00" style="width:96px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:12.5px;font-weight:800;text-align:center;">
            </td>
            <td style="padding:6px;text-align:center;">
              <input type="text" class="excel-edit-note" value="${escapeHtml(row.note)}" placeholder="비고" style="width:66px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:12px;text-align:center;">
            </td>
          </tr>
        `;
      }).join("");

      checkAll.checked = true;
      footerStatus.textContent = `${parsedRows.length}건을 바로 DB에 입력할 수 있습니다.`;
      updateApplyButtonState();
    } catch (err) {
      console.error("[RecordsExcel] error:", err);
      summaryBox.innerHTML = `<div style="color:#dc2626;font-weight:800;">엑셀 읽기 오류: ${escapeHtml(err?.message || err)}</div>`;
      footerStatus.textContent = "엑셀 파일을 읽는 중 오류가 발생했습니다.";
    }
  });

  btnApply?.addEventListener("click", async () => {
    const rowsToSave = [];
    resultTbody.querySelectorAll("tr[data-excel-row-idx]").forEach((tr) => {
      const cb = tr.querySelector("input.excel-row-check");
      if (!cb || !cb.checked) return;
      const idx = Number(tr.getAttribute("data-excel-row-idx"));
      const base = parsedRows[idx];
      if (!base) return;
      const sec = String(tr.querySelector("input.excel-edit-sec")?.value || "").trim();
      const note = String(tr.querySelector("input.excel-edit-note")?.value || "").trim();
      if (!sec && !note) return;
      rowsToSave.push({
        entryKey: base.entryKey,
        matchNo: base.matchNo,
        lane: base.lane,
        name: base.name,
        sec,
        note
      });
    });

    if (rowsToSave.length === 0) return;
    btnApply.disabled = true;
    btnApply.textContent = "Firestore 저장 중...";
    footerStatus.textContent = `${rowsToSave.length}건을 Firestore DB에 저장하는 중입니다...`;

    try {
      const res = await onApply(rowsToSave);
      if (res?.ok === false && !res.savedLocally) {
        // 어디에도 저장되지 않았다 — 창을 닫지 않고 입력을 그대로 둔 채 다시 시도할 수 있게 한다
        btnApply.disabled = false;
        updateApplyButtonState();
        footerStatus.textContent = `저장 실패: ${res.error || "네트워크 오류"} · 입력은 그대로 있으니 다시 시도해 주세요.`;
        return;
      }
      footerStatus.textContent = res?.ok === false
        ? `이 기기에 저장했습니다 (Firestore 동기화 대기: ${res.error || "오프라인"})`
        : `✅ ${rowsToSave.length}건이 Firestore DB에 저장되었습니다!`;
      setTimeout(() => closeModal(), res?.ok === false ? 1800 : 700);
    } catch (err) {
      btnApply.disabled = false;
      updateApplyButtonState();
      footerStatus.textContent = `저장 실패: ${err?.message || err}`;
    }
  });
}
