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
};
