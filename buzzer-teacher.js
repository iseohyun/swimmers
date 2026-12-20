// ==========================================================================
// 부저 가르치기 · 녹음 모으기 (live-audio-assist.js 가 쓴다)
//
// 사람이 [방금 소리가 부저] 또는 [🔔 부저 울림 표시](B)를 누를 때마다 "이 녹음에는 부저가 반드시 있다"고 보고
//   1) 누르기 전 6.5초 프레임에서 부저(가장 고르게 이어진 음 묶음)를 찾아 예시로 쌓는다 (덮어쓰지 않음, 최근 12개)
//   2) 쌓인 예시들에 공통으로 나오는 음으로 부저 지문을 다시 만든다 (buzzer-model.js buildModel)
//      예시가 3개 이상이면 지문 감지기가 판정한다 (부산 시험: 예시 1개는 기존 방식보다 못하고, 3개부터 낫다)
//   3) 4초 뒤 [부저 45초 전 ~ 3초 뒤] 녹음과 그때의 정답 라벨(경기 번호·조·종목, 진행 상태)을 저장한다
//      노트북에서 node server.js 로 연 화면만: /__lab/clip → recordings/live-clips/<대회>/<날짜>/ 에 wav+json
//      (온라인 사이트로 열었으면 저장하지 않는다 — 녹음은 이 노트북에만 둔다)
//   저장한 녹음은 tools/audio-lab/label.html 에서 부저·음성·안내 구간을 사람이 고쳐 정답지로 만든다.
// ==========================================================================
import { exampleFromFrames, buildModel, createModelDetector, describeModel, BZM } from "./buzzer-model.js?v=20261220v37";

export const TEACH = {
  WINDOW_MS: 6500,         // 누르기 전 몇 초에서 부저를 찾나
  MIN_EXAMPLES: 5,         // 지문으로 판정을 시작하는 예시 수 (부산: 3개는 예시에 따라 헛감지가 크게 튐, 5개부터 안정)
  CLIP_BEFORE_SEC: 45, CLIP_AFTER_SEC: 3,
  SAVE_DELAY_MS: 4000,     // 누른 뒤 이만큼 기다렸다 저장 (부저 뒤 소리 · 넘긴 경기 반영)
  LOCAL_SINK: "/__lab/clip"
};

function muLaw(int16) {
  const out = new Uint8Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    let x = int16[i];
    const sign = x < 0 ? 0x80 : 0;
    if (x < 0) x = -x;
    x = Math.min(32635, x) + 0x84;
    let exp = 7;
    for (let m = 0x4000; (x & m) === 0 && exp > 0; m >>= 1) exp--;
    out[i] = ~(sign | (exp << 4) | ((x >> (exp + 3)) & 0x0f)) & 0xff;
  }
  return out;
}
function b64(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
/**
 * @param o compId, recent(ms) → createBuzzerDetector 프레임들, getClip(atMs, beforeSec, afterSec) → Int16Array(16kHz),
 *          sampleRate, label() → 정답 라벨 객체, log(msg, kind), dbg(type, data)
 */
// 놓친 부저 다시 훑기: 지문 문턱을 3dB 낮추고, 최소 길이를 0.85배로 (경남 12-20 녹음에 함성을 섞어 시험: 묻힌 부저 20→25 · 13→24 · 4→21개 회복)
export const RESCAN = { KEEP_MS: 60000, LOOSEN_DB: 3, DMIN_SHARE: 0.85 };

export function createBuzzerTeacher(o) {
  const key = `swimmers_buzzer_examples_${o.compId}`;
  let examples = [];
  try { examples = JSON.parse(localStorage.getItem(key) || "[]").filter(e => e && e.s); } catch (e) { examples = []; }
  let model = null, det = null;
  const frames = [];   // [h, frameSec] 최근 60초 (다시 훑기용)
  const save = () => { try { localStorage.setItem(key, JSON.stringify(examples)); } catch (e) {} };

  function rebuild() {
    model = buildModel(examples);
    det = model && model.examples >= TEACH.MIN_EXAMPLES ? createModelDetector(model, { onDebug: ev => o.dbg && o.dbg("model-tone-end", ev) }) : null;
  }
  rebuild();

  /** 사람이 부저를 알렸을 때. kind: "learn"([방금 소리가 부저]) | "mark"([🔔 부저 울림 표시]) */
  function teach(pressedAt, kind) {
    const frames = o.recent(TEACH.WINDOW_MS, pressedAt);
    const ex = frames.length ? exampleFromFrames(frames, o.binHz()) : { error: "들은 소리가 없습니다." };
    let found = null;
    if (ex.error) {
      o.log(`부저 예시를 찾지 못했습니다(${ex.error}) — 녹음은 저장해 두니 나중에 라벨링 도구에서 표시해 주세요.`, "warn");
    } else {
      examples.push({ ...ex, kind, savedAt: new Date(pressedAt).toISOString() });
      examples = examples.slice(-BZM.MAX_EXAMPLES);
      save();
      const before = model ? describeModel(model) : null;
      rebuild();
      found = { at: ex.at, hz: ex.hz, dur: ex.dur };
      const state = det ? `지문으로 감지 중: ${describeModel(model)}`
        : `예시 ${examples.length}개 — ${TEACH.MIN_EXAMPLES}개부터 지문으로 감지합니다${model ? ` (지금 지문 ${describeModel(model)})` : ""}`;
      o.log(`부저 예시 추가: ${Math.round(ex.hz)}Hz · ${ex.dur}초 (누르기 ${((pressedAt - ex.at) / 1000).toFixed(1)}초 전) · ${state}${before && det && before !== describeModel(model) ? ` · 이전 ${before}` : ""}`, "ok");
      o.dbg && o.dbg("teach", { kind, example: { hz: ex.hz, dur: ex.dur, at: ex.at }, model });
    }
    const atMs = found ? found.at : pressedAt - 1500;
    setTimeout(() => archive(atMs, pressedAt, kind, found).catch(e => o.log(`녹음 저장 실패: ${e.message || e}`, "error")), TEACH.SAVE_DELAY_MS);
    return found;
  }

  /** 자동 감지로 넘긴 부저도 녹음은 남긴다 (사람 확인 전이라 kind "auto") */
  function archiveAuto(atMs) {
    setTimeout(() => archive(atMs, null, "auto", null).catch(() => {}), TEACH.SAVE_DELAY_MS);
  }

  async function archive(atMs, pressedAt, kind, found) {
    const clip = o.getClip(atMs, TEACH.CLIP_BEFORE_SEC, TEACH.CLIP_AFTER_SEC);
    if (!clip) return;
    const sr = o.sampleRate;
    const label = {
      v: 1, comp_id: o.compId, kind,
      buzzer_at: new Date(atMs).toISOString(), pressed_at: pressedAt ? new Date(pressedAt).toISOString() : null,
      sample_rate: sr, clip_sec: Math.round(clip.length / sr * 100) / 100,
      // 녹음 안 부저 위치(초). found 가 없으면(못 찾음) 누른 시각 1.5초 전으로 어림
      buzzer_in_clip: Math.round((clip.length / sr - TEACH.CLIP_AFTER_SEC) * 100) / 100,
      buzzer_found: found, model: model ? describeModel(model) : null,
      ...o.label(atMs)
    };
    const audio = muLaw(clip);
    // 노트북의 로컬 서버(node server.js)에만 저장한다
    let r = null;
    try { r = await fetch(TEACH.LOCAL_SINK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label, encoding: "mulaw", audio: b64(audio) }) }); } catch (e) {}
    if (r && r.ok) { const j = await r.json().catch(() => ({})); o.log(`녹음 저장: ${j.file || "recordings/live-clips"}`, "info"); return; }
    if (!archive.warned) { archive.warned = true; o.log("녹음은 노트북에서 node server.js 로 연 화면에서만 저장됩니다 (지금은 저장 안 함).", "warn"); }
  }

  return {
    teach, archiveAuto,
    /** 지문 감지기에 프레임 하나 (createBuzzerDetector 의 last). 지문이 없으면 null */
    push(h, frameSec) {
      if (h) {   // 나중에 다시 훑을 수 있게 최근 60초 프레임을 둔다
        frames.push([h, frameSec]);
        while (frames.length && frames[0][0].t < h.t - RESCAN.KEEP_MS) frames.shift();
      }
      return det && h ? det.push(h, frameSec) : null;
    },
    /**
     * 놓친 부저 다시 찾기: fromMs~toMs 사이 보관된 프레임을 조금 느슨한 지문으로 다시 훑는다.
     * (안내 목소리가 나왔는데 부저가 안 잡혔을 때 live-audio-assist.js 가 부른다) → { at, dur, hz, ratio } | null
     */
    rescan(fromMs, toMs) {
      if (!det || !model) return null;
      const loose = { ...model, tones: model.tones.map(t => ({ ...t, thrDb: t.thrDb - RESCAN.LOOSEN_DB })),
        dmin: Math.max(BZM.DUR_HARD_MIN, model.dmin * RESCAN.DMIN_SHARE) };
      const d2 = createModelDetector(loose, { refractoryMs: 0 });
      let best = null;
      for (const [h, fs] of frames) {
        if (h.t < fromMs - 1000 || h.t > toMs + 3000) continue;
        const ev = d2.push(h, fs);
        if (ev && ev.at >= fromMs && ev.at <= toMs && (!best || ev.ratio > best.ratio)) best = ev;
      }
      o.dbg && o.dbg("rescan", { fromMs, toMs, frames: frames.length, found: best && { at: best.at, dur: best.dur, hz: best.hz, ratio: best.ratio } });
      return best;
    },
    mark(atMs) { if (det) det.mark(atMs); },
    get active() { return Boolean(det); },
    get model() { return model; },
    get count() { return examples.length; },
    describe() { return model ? describeModel(model) : "지문 없음"; },
    /** 마지막 예시 빼기 (잘못 누름) */
    dropLast() { examples.pop(); save(); rebuild(); },
    forget() { examples = []; save(); rebuild(); }
  };
}
