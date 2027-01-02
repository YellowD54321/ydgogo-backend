/**
 * 一次性腳本（#51）：幫還沒有 listPK 的舊棋譜補上 listPK = PK（USER#{userId}）。
 * 之後 #52 的索引用 listPK + updatedAt 依最後編輯時間排序。
 *
 * 預設只試跑（dry run），列出會改幾筆，不寫入；加 --apply 才真的寫入。
 * 已經有 listPK 的棋譜不會動，重跑也安全。
 *
 * 用法：
 *   TABLE_NAME=ydgogo-dev-ydgogo npm run db:backfill-list-pk            # 試跑
 *   TABLE_NAME=ydgogo-dev-ydgogo npm run db:backfill-list-pk -- --apply # 寫入
 * 連 DynamoDB Local 時另外設 DYNAMODB_ENDPOINT=http://localhost:8000。
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  ScanCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { RECORD_CONFIG, USER_CONFIG } from '@/constants/db';

type SendClient = Pick<DynamoDBDocumentClient, 'send'>;

export interface BackfillOptions {
  db: SendClient;
  tableName: string;
  apply: boolean;
  log?: (message: string) => void;
}

export interface BackfillResult {
  /** 掃到、還沒有 listPK 的棋譜數 */
  found: number;
  /** 實際寫入 listPK 的筆數（試跑時是 0） */
  updated: number;
  /** 寫入時發現已經有 listPK 或已不存在，略過的筆數 */
  skipped: number;
}

const isConditionalCheckFailed = (error: unknown): boolean =>
  error instanceof Error && error.name === 'ConditionalCheckFailedException';

export const backfillListPK = async ({
  db,
  tableName,
  apply,
  log = () => undefined,
}: BackfillOptions): Promise<BackfillResult> => {
  const result: BackfillResult = { found: 0, updated: 0, skipped: 0 };
  let startKey: Record<string, unknown> | undefined;

  do {
    const page = await db.send(
      new ScanCommand({
        TableName: tableName,
        FilterExpression:
          'begins_with(SK, :recordPrefix) AND attribute_not_exists(listPK)',
        ExpressionAttributeValues: { ':recordPrefix': RECORD_CONFIG.SK_PREFIX },
        ProjectionExpression: 'PK, SK',
        ...(startKey && { ExclusiveStartKey: startKey }),
      })
    );

    for (const item of page.Items ?? []) {
      const pk = item['PK'];
      const sk = item['SK'];
      // 棋譜一定放在使用者底下（USER#...），其他資料不碰
      if (typeof pk !== 'string' || typeof sk !== 'string') continue;
      if (!pk.startsWith(USER_CONFIG.PK_PREFIX)) continue;

      result.found += 1;
      if (!apply) {
        log(`[dry run] would set listPK on ${pk} ${sk}`);
        continue;
      }

      try {
        await db.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: pk, SK: sk },
            UpdateExpression: 'SET listPK = :listPK',
            // 只補缺的；這段時間被使用者編輯過（已經有 listPK）或刪掉的就略過
            ConditionExpression:
              'attribute_exists(PK) AND attribute_not_exists(listPK)',
            ExpressionAttributeValues: { ':listPK': pk },
          })
        );
        result.updated += 1;
      } catch (error: unknown) {
        if (!isConditionalCheckFailed(error)) throw error;
        result.skipped += 1;
      }
    }

    startKey = page.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (startKey);

  return result;
};

const main = async (): Promise<void> => {
  const tableName = process.env['TABLE_NAME'];
  if (!tableName) {
    throw new Error('TABLE_NAME environment variable is required');
  }
  const apply = process.argv.includes('--apply');
  const endpoint = process.env['DYNAMODB_ENDPOINT'];

  const db = DynamoDBDocumentClient.from(
    new DynamoDBClient(endpoint ? { endpoint } : {})
  );

  console.log(
    `${apply ? 'Applying' : 'Dry run'}: backfill listPK on table ${tableName}`
  );
  const result = await backfillListPK({
    db,
    tableName,
    apply,
    log: (message) => console.log(message),
  });
  console.log(
    `Found ${result.found}, updated ${result.updated}, skipped ${result.skipped}.`
  );
  if (!apply && result.found > 0) {
    console.log('Nothing was written. Run again with --apply to write.');
  }
};

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
