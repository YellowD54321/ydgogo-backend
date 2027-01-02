import {
  QueryCommand,
  PutCommand,
  GetCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { getDynamoDBClient, getTableName } from '@/utils';
import { USER_CONFIG, RECORD_CONFIG } from '@/constants/db';
import { v7 as uuidv7 } from 'uuid';

export interface RecordItem {
  recordId: string;
  title: string;
  gameTree: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface RecordListItem {
  recordId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * 更新時帶了 expectedUpdatedAt，但資料庫裡的 updatedAt 已經不一樣（別的裝置先改過）。
 * currentUpdatedAt 是資料庫目前的 updatedAt，讓前端決定要怎麼處理衝突。
 */
export class RecordConflictError extends Error {
  readonly currentUpdatedAt: string;

  constructor(currentUpdatedAt: string) {
    super('Record conflict');
    this.name = 'RecordConflictError';
    this.currentUpdatedAt = currentUpdatedAt;
  }
}

export const isRecordConflictError = (
  error: unknown
): error is RecordConflictError => error instanceof RecordConflictError;

/**
 * 條件檢查失敗時 DynamoDB 回傳的舊資料（ALL_OLD）是原始 AttributeValue 格式
 * （例如 { S: '...' }），lib-dynamodb 不會幫忙轉換，這裡自己取出字串。
 */
const readStringAttribute = (
  item: Record<string, unknown> | undefined,
  name: string
): string | undefined => {
  const value = item?.[name];
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'S' in value) {
    const s = (value as { S?: unknown }).S;
    return typeof s === 'string' ? s : undefined;
  }
  return undefined;
};

/** 棋譜的 listPK：同一個使用者的棋譜放在同一個索引分區（#51） */
export const toListPK = (userId: string): string =>
  `${RECORD_CONFIG.LIST_PK_PREFIX}${userId}`;

export interface ListRecordsResult {
  records: RecordListItem[];
  nextCursor: string | null;
}

export const listRecords = async (
  userId: string,
  limit?: number,
  cursor?: string
): Promise<ListRecordsResult> => {
  const db = getDynamoDBClient();
  const tableName = getTableName();

  const params: Record<string, unknown> = {
    TableName: tableName,
    KeyConditionExpression: 'PK = :pk AND begins_with(SK, :skPrefix)',
    FilterExpression: 'attribute_not_exists(deletedAt)',
    ExpressionAttributeValues: {
      ':pk': `${USER_CONFIG.PK_PREFIX}${userId}`,
      ':skPrefix': RECORD_CONFIG.SK_PREFIX,
    },
    ProjectionExpression: 'recordId, title, createdAt, updatedAt',
    ScanIndexForward: false,
  };

  if (limit) {
    params['Limit'] = limit;
  }

  if (cursor) {
    try {
      params['ExclusiveStartKey'] = JSON.parse(
        Buffer.from(cursor, 'base64').toString('utf-8')
      );
    } catch {
      throw new Error('Invalid cursor');
    }
  }

  const result = await db.send(new QueryCommand(params as any));

  const records: RecordListItem[] = (result.Items ?? []).map((item) => ({
    recordId: item['recordId'] as string,
    title: item['title'] as string,
    createdAt: item['createdAt'] as string,
    updatedAt: item['updatedAt'] as string,
  }));

  let nextCursor: string | null = null;
  if (result.LastEvaluatedKey) {
    nextCursor = Buffer.from(
      JSON.stringify(result.LastEvaluatedKey)
    ).toString('base64');
  }

  return { records, nextCursor };
};

export const getRecord = async (
  userId: string,
  recordId: string
): Promise<RecordItem | null> => {
  const db = getDynamoDBClient();
  const tableName = getTableName();

  const result = await db.send(
    new GetCommand({
      TableName: tableName,
      Key: {
        PK: `${USER_CONFIG.PK_PREFIX}${userId}`,
        SK: `${RECORD_CONFIG.SK_PREFIX}${recordId}`,
      },
    })
  );

  if (!result.Item || result.Item['deletedAt']) return null;

  return {
    recordId: result.Item['recordId'] as string,
    title: result.Item['title'] as string,
    gameTree: result.Item['gameTree'] as Record<string, unknown>,
    createdAt: result.Item['createdAt'] as string,
    updatedAt: result.Item['updatedAt'] as string,
  };
};

export const createRecord = async (
  userId: string,
  title: string,
  gameTree: Record<string, unknown>
): Promise<RecordItem> => {
  const db = getDynamoDBClient();
  const tableName = getTableName();

  const recordId = uuidv7();
  const now = new Date().toISOString();

  await db.send(
    new PutCommand({
      TableName: tableName,
      Item: {
        PK: `${USER_CONFIG.PK_PREFIX}${userId}`,
        SK: `${RECORD_CONFIG.SK_PREFIX}${recordId}`,
        listPK: toListPK(userId),
        recordId,
        title,
        gameTree,
        createdAt: now,
        updatedAt: now,
      },
    })
  );

  return { recordId, title, gameTree, createdAt: now, updatedAt: now };
};

/**
 * 更新棋譜。找不到或已刪除回傳 null。
 * 有帶 expectedUpdatedAt 時，只有資料庫的 updatedAt 跟它一樣才更新，
 * 不一樣就丟 RecordConflictError（沒帶就跟以前一樣直接覆蓋）。
 */
export const updateRecord = async (
  userId: string,
  recordId: string,
  title: string,
  gameTree: Record<string, unknown>,
  expectedUpdatedAt?: string
): Promise<RecordItem | null> => {
  const db = getDynamoDBClient();
  const tableName = getTableName();

  const now = new Date().toISOString();
  const checkVersion = expectedUpdatedAt !== undefined;

  try {
    const result = await db.send(
      new UpdateCommand({
        TableName: tableName,
        Key: {
          PK: `${USER_CONFIG.PK_PREFIX}${userId}`,
          SK: `${RECORD_CONFIG.SK_PREFIX}${recordId}`,
        },
        // 順便補上 listPK，舊棋譜被編輯時也會有（#51）
        UpdateExpression:
          'SET title = :title, gameTree = :gameTree, updatedAt = :updatedAt, listPK = :listPK',
        // 已刪除（有 deletedAt）的棋譜不能再更新；有帶版本時 updatedAt 也要一致
        ConditionExpression: checkVersion
          ? 'attribute_exists(PK) AND attribute_not_exists(deletedAt) AND updatedAt = :expectedUpdatedAt'
          : 'attribute_exists(PK) AND attribute_not_exists(deletedAt)',
        ExpressionAttributeValues: {
          ':title': title,
          ':gameTree': gameTree,
          ':updatedAt': now,
          ':listPK': toListPK(userId),
          ...(checkVersion && { ':expectedUpdatedAt': expectedUpdatedAt }),
        },
        ReturnValues: 'ALL_NEW',
        // 條件失敗時拿回舊資料，才分得出是「不存在」(404) 還是「版本不同」(409)
        ...(checkVersion && {
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD' as const,
        }),
      })
    );

    const attrs = result.Attributes;
    if (!attrs) return null;

    return {
      recordId: attrs['recordId'] as string,
      title: attrs['title'] as string,
      gameTree: attrs['gameTree'] as Record<string, unknown>,
      createdAt: attrs['createdAt'] as string,
      updatedAt: attrs['updatedAt'] as string,
    };
  } catch (error: unknown) {
    if (
      error instanceof Error &&
      error.name === 'ConditionalCheckFailedException'
    ) {
      if (checkVersion) {
        const oldItem = (error as { Item?: Record<string, unknown> }).Item;
        const deletedAt = oldItem?.['deletedAt'];
        const currentUpdatedAt = readStringAttribute(oldItem, 'updatedAt');
        // 棋譜還在、沒被刪除，只是 updatedAt 不同 → 衝突
        if (oldItem && !deletedAt && currentUpdatedAt) {
          throw new RecordConflictError(currentUpdatedAt);
        }
      }
      return null;
    }
    throw error;
  }
};

export const deleteRecord = async (
  userId: string,
  recordId: string
): Promise<boolean> => {
  const db = getDynamoDBClient();
  const tableName = getTableName();

  const now = new Date().toISOString();

  try {
    await db.send(
      new UpdateCommand({
        TableName: tableName,
        Key: {
          PK: `${USER_CONFIG.PK_PREFIX}${userId}`,
          SK: `${RECORD_CONFIG.SK_PREFIX}${recordId}`,
        },
        UpdateExpression: 'SET deletedAt = :deletedAt',
        ConditionExpression:
          'attribute_exists(PK) AND attribute_not_exists(deletedAt)',
        ExpressionAttributeValues: {
          ':deletedAt': now,
        },
      })
    );

    return true;
  } catch (error: unknown) {
    if (
      error instanceof Error &&
      error.name === 'ConditionalCheckFailedException'
    ) {
      return false;
    }
    throw error;
  }
};
