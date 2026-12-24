import { OAuth2Client } from 'google-auth-library';
import { GOOGLE_TOKEN_ISSUERS } from '@/constants';
import {
  QueryCommand,
  TransactWriteCommand,
  GetCommand,
} from '@aws-sdk/lib-dynamodb';
import { getDynamoDBClient, getTableName, getGsiGoogleSubName } from '@/utils';
import { getGoogleClientId } from '@/services/ssmService';
import { v7 as uuidv7 } from 'uuid';
import { USER_CONFIG, USER_ALREADY_EXISTS_ERROR } from '@/constants/db';

export interface GoogleUserInfo {
  sub: string;
  email: string;
}

let cachedOAuth2Client: OAuth2Client | null = null;
let cachedClientId: string | null = null;

const getOAuth2Client = async (): Promise<OAuth2Client> => {
  const googleClientId = await getGoogleClientId();

  if (cachedOAuth2Client && cachedClientId === googleClientId) {
    return cachedOAuth2Client;
  }

  cachedOAuth2Client = new OAuth2Client(googleClientId);
  cachedClientId = googleClientId;
  return cachedOAuth2Client;
};

/**
 * 驗證 Google ID Token
 * @param idToken Google ID Token
 * @returns GoogleUserInfo
 * @throws Error 如果驗證失敗或配置錯誤
 */
export const verifyGoogleIdToken = async (
  idToken: string
): Promise<GoogleUserInfo> => {
  try {
    const oauthClient = await getOAuth2Client();
    const googleClientId = await getGoogleClientId();

    const ticket = await oauthClient.verifyIdToken({
      idToken,
      audience: googleClientId,
    });

    const payload = ticket.getPayload();

    if (!payload) {
      console.error('No payload found in Google ID token');
      throw new Error('No payload found in Google ID token');
    }

    if (!payload.sub || !payload.email) {
      console.error('Missing required fields in Google ID token payload');
      throw new Error('Missing required fields in Google ID token payload');
    }

    if (
      !payload.iss ||
      !GOOGLE_TOKEN_ISSUERS.includes(
        payload.iss as (typeof GOOGLE_TOKEN_ISSUERS)[number]
      )
    ) {
      console.error('Invalid Google ID token issuer');
      throw new Error('Invalid Google ID token issuer');
    }

    return {
      sub: payload.sub,
      email: payload.email,
    };
  } catch (error) {
    console.error('Error verifyGoogleIdToken:', error);
    throw error;
  }
};

export const getUserByGoogleSub = async (googleSub: string): Promise<any> => {
  try {
    const db = getDynamoDBClient();
    const tableName = getTableName();
    const gsiName = getGsiGoogleSubName();

    const params = {
      TableName: tableName,
      IndexName: gsiName,
      KeyConditionExpression: 'googleSub = :sub',
      ExpressionAttributeValues: {
        ':sub': googleSub,
      },
    };

    const result = await db.send(new QueryCommand(params));

    if (result.Items && result.Items.length > 0) {
      return result.Items[0];
    }

    return null;
  } catch (error) {
    console.error('Error getUserByGoogleSub:', error);
    throw error;
  }
};

export const checkExistingUser = async (googleSub: string): Promise<any> => {
  try {
    const user = await getUserByGoogleSub(googleSub);

    if (user) {
      return true;
    }

    return false;
  } catch (error) {
    console.error('Error checkExistingUser:', error);
    throw error;
  }
};

/**
 * 建立新使用者。
 * 用 TransactWrite 一次寫入三筆（全部成功或全部失敗）：
 * - 使用者 PROFILE
 * - Google 登入資料
 * - 以 googleSub 為 key 的佔位資料，條件為不存在，
 *   同一個 Google 帳號同時註冊兩次時，第二次會失敗並丟出 UserAlreadyExistsError
 */
export const createNewUser = async (
  googleUserInfo: GoogleUserInfo
): Promise<{ userId: string; email: string; createdAt: string }> => {
  try {
    const db = getDynamoDBClient();
    const tableName = getTableName();

    const userId = uuidv7();
    const userPK = `${USER_CONFIG.PK_PREFIX}${userId}`;
    const now = new Date().toISOString();

    const transactParams = {
      TransactItems: [
        {
          Put: {
            TableName: tableName,
            Item: {
              PK: `${USER_CONFIG.GOOGLE_SUB_PK_PREFIX}${googleUserInfo.sub}`,
              SK: USER_CONFIG.GOOGLE_SUB_SK,
              userId: userId,
              createdAt: now,
            },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
        {
          Put: {
            TableName: tableName,
            Item: {
              PK: userPK,
              SK: USER_CONFIG.SK_PROFILE,
              userId: userId,
              createdAt: now,
              updatedAt: now,
            },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
        {
          Put: {
            TableName: tableName,
            Item: {
              PK: userPK,
              SK: USER_CONFIG.AUTH_GOOGLE,
              googleSub: googleUserInfo.sub,
              email: googleUserInfo.email,
              authProvider: 'Google',
            },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
      ],
    };

    try {
      await db.send(new TransactWriteCommand(transactParams));
    } catch (error: unknown) {
      if (isGoogleSubTaken(error)) {
        const existsError = new Error('User already exists');
        existsError.name = USER_ALREADY_EXISTS_ERROR;
        throw existsError;
      }
      throw error;
    }

    return {
      userId,
      email: googleUserInfo.email,
      createdAt: now,
    };
  } catch (error) {
    console.error('Error createNewUser:', error);
    throw error;
  }
};

/**
 * TransactWrite 失敗時，判斷是不是 googleSub 佔位資料的條件不成立（第一筆）。
 */
const isGoogleSubTaken = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  if (error.name !== 'TransactionCanceledException') return false;
  const reasons = (error as Error & {
    CancellationReasons?: { Code?: string }[];
  }).CancellationReasons;
  return reasons?.[0]?.Code === 'ConditionalCheckFailed';
};

export const getUserProfile = async (userId: string): Promise<any> => {
  try {
    const db = getDynamoDBClient();
    const tableName = getTableName();

    const params = {
      TableName: tableName,
      Key: {
        PK: `${USER_CONFIG.PK_PREFIX}${userId}`,
        SK: USER_CONFIG.SK_PROFILE,
      },
    };

    const result = await db.send(new GetCommand(params));

    return result.Item || null;
  } catch (error) {
    console.error('Error getUserProfile:', error);
    throw error;
  }
};
