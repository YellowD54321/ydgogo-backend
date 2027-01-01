import { RECORD_CONFIG } from '@/constants/db';

/**
 * 檢查並整理棋譜標題：去掉前後空白後要有 1–MAX_TITLE_LENGTH 個字。
 * 字數以 Unicode 字元（code point）計算，中文、emoji 都算一個字。
 * 合法時回傳整理過的標題，不合法回傳 null。
 */
export const normalizeTitle = (title: unknown): string | null => {
  if (typeof title !== 'string') return null;
  const trimmed = title.trim();
  const length = [...trimmed].length;
  if (length < 1 || length > RECORD_CONFIG.MAX_TITLE_LENGTH) return null;
  return trimmed;
};

/**
 * 把列表的 limit 限制在 MAX_LIST_LIMIT 以內，超過的直接降成上限。
 */
export const capListLimit = (limit: number): number =>
  Math.min(limit, RECORD_CONFIG.MAX_LIST_LIMIT);
