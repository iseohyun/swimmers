// ==========================================================================
// Swimmers - 공용 상수 (관리자 계정 · 기록 수정 마감)
// auth.js 가 가져다 쓴다.
// 값을 바꾸면 권한 판정에 바로 반영된다.
// ==========================================================================

// ─── Admin & Access Control ───────────────────────────────────────────────
/**
 * List of admin email addresses (lowercase).
 * Add additional admins here — no code logic changes needed.
 */
export const ADMIN_EMAILS = ['iseohyun@hanmail.net'];

/**
 * Deadline for non-admin record edits (ISO 8601 + KST offset)
 */
export const DEADLINE_ISO = '2026-09-01T18:00:00+09:00';
