export const USER_CONFIG = {
  PK_PREFIX: 'USER#',
  SK_PROFILE: 'PROFILE',
  AUTH_GOOGLE: 'AUTH#GOOGLE',
  // 每個 Google 帳號一筆的佔位資料，讓註冊可以用條件寫入防止重複建立帳號
  GOOGLE_SUB_PK_PREFIX: 'GOOGLESUB#',
  GOOGLE_SUB_SK: 'UNIQUE',
};

export const USER_ALREADY_EXISTS_ERROR = 'UserAlreadyExistsError';

export const RECORD_CONFIG = {
  SK_PREFIX: 'RECORD#',
  // DynamoDB 一筆資料上限 400 KB（409,600 bytes），含 PK、SK、時間等欄位。
  // 這裡用 title + gameTree 的 JSON 大小檢查，留約 20 KB 給其他欄位和格式差異。
  MAX_CONTENT_BYTES: 380 * 1024,
};

export const RECORD_TOO_LARGE_ERROR = 'Record too large';
