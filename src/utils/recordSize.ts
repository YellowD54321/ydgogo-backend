import { RECORD_CONFIG } from '@/constants/db';

export interface RecordSizeCheck {
  ok: boolean;
  sizeBytes: number;
  maxBytes: number;
}

/**
 * 估算棋譜存進 DynamoDB 的大小（title + gameTree 的 UTF-8 JSON 位元組數），
 * 超過上限時 ok 為 false，讓 handler 在寫入前就回 413。
 */
export const checkRecordSize = (
  title: string,
  gameTree: Record<string, unknown>
): RecordSizeCheck => {
  const sizeBytes = Buffer.byteLength(
    JSON.stringify({ title, gameTree }),
    'utf8'
  );
  const maxBytes = RECORD_CONFIG.MAX_CONTENT_BYTES;
  return { ok: sizeBytes <= maxBytes, sizeBytes, maxBytes };
};

/**
 * DynamoDB 寫入時如果資料超過 400 KB，會丟 ValidationException，
 * 訊息像 "Item size has exceeded the maximum allowed size"（更新時是 "Item size to update has exceeded..."）。
 * 預先檢查是估算值，這裡當最後一道防線。
 */
export const isItemTooLargeError = (error: unknown): boolean =>
  error instanceof Error &&
  error.name === 'ValidationException' &&
  /item size.*exceeded/i.test(error.message);
