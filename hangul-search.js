// 한글 검색 도우미: 초성 검색 ("ㄱㅈㅎ" → 김주현)
const CHO = ["ㄱ","ㄲ","ㄴ","ㄷ","ㄸ","ㄹ","ㅁ","ㅂ","ㅃ","ㅅ","ㅆ","ㅇ","ㅈ","ㅉ","ㅊ","ㅋ","ㅌ","ㅍ","ㅎ"];
const CHO_ONLY = /^[ㄱ-ㅎ\s]+$/;

/** 글자를 초성으로 (한글 음절만 바꾸고 나머지는 그대로) */
export function chosungOf(str) {
  let out = "";
  for (const ch of String(str || "")) {
    const c = ch.charCodeAt(0) - 0xac00;
    out += (c >= 0 && c <= 11171) ? CHO[Math.floor(c / 588)] : ch;
  }
  return out;
}

/** 검색어가 초성만으로 이뤄졌나 */
export function isChosungQuery(q) {
  return CHO_ONLY.test(String(q || "").trim());
}

/** text 에 q 가 들어 있나 (대소문자 무시 · q 가 초성만이면 초성끼리 비교) */
export function textMatches(text, q) {
  const t = String(text || "").toLowerCase();
  const qq = String(q || "").trim().toLowerCase();
  if (!qq) return true;
  if (t.includes(qq)) return true;
  if (isChosungQuery(qq)) return chosungOf(t).replace(/\s+/g, "").includes(qq.replace(/\s+/g, ""));
  return false;
}
