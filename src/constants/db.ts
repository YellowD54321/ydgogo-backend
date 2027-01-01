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
  // 標題去掉前後空白後要有 1–100 個字（以 Unicode 字元計，中文一字算一個）
  MAX_TITLE_LENGTH: 100,
  // GET /records 一頁最多幾筆；超過的 limit 直接降成這個數字
  MAX_LIST_LIMIT: 100,
};

export const INVALID_TITLE_ERROR = 'Missing or invalid title';

export const RECORD_TOO_LARGE_ERROR = 'Record too large';

export const RECORD_CONFLICT_ERROR = 'Record was changed on another device';

export const INVALID_EXPECTED_UPDATED_AT_ERROR = 'Invalid expectedUpdatedAt';
