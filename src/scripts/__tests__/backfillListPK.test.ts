import { ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { backfillListPK } from '../backfillListPK';

const TABLE = 'test-table';

const conditionalCheckFailed = () => {
  const error = new Error('The conditional request failed');
  error.name = 'ConditionalCheckFailedException';
  return error;
};

describe('backfillListPK', () => {
  const send = jest.fn();
  const db = { send } as never;

  beforeEach(() => {
    send.mockReset();
  });

  const updateCalls = () =>
    send.mock.calls
      .map(([command]) => command)
      .filter((command) => command instanceof UpdateCommand)
      .map((command: UpdateCommand) => command.input);

  it('scans only records without listPK', async () => {
    send.mockResolvedValueOnce({ Items: [] });

    await backfillListPK({ db, tableName: TABLE, apply: true });

    const scan = send.mock.calls[0][0];
    expect(scan).toBeInstanceOf(ScanCommand);
    expect(scan.input).toEqual(
      expect.objectContaining({
        TableName: TABLE,
        FilterExpression:
          'begins_with(SK, :recordPrefix) AND attribute_not_exists(listPK)',
        ExpressionAttributeValues: { ':recordPrefix': 'RECORD#' },
      })
    );
  });

  it('writes nothing in a dry run', async () => {
    send.mockResolvedValueOnce({
      Items: [{ PK: 'USER#u1', SK: 'RECORD#r1' }],
    });

    const result = await backfillListPK({ db, tableName: TABLE, apply: false });

    expect(result).toEqual({ found: 1, updated: 0, skipped: 0 });
    expect(updateCalls()).toHaveLength(0);
  });

  it('sets listPK to the record PK across all scan pages', async () => {
    send
      .mockResolvedValueOnce({
        Items: [{ PK: 'USER#u1', SK: 'RECORD#r1' }],
        LastEvaluatedKey: { PK: 'USER#u1', SK: 'RECORD#r1' },
      })
      .mockResolvedValueOnce({}) // update r1
      .mockResolvedValueOnce({
        Items: [{ PK: 'USER#u2', SK: 'RECORD#r2' }],
      })
      .mockResolvedValueOnce({}); // update r2

    const result = await backfillListPK({ db, tableName: TABLE, apply: true });

    expect(result).toEqual({ found: 2, updated: 2, skipped: 0 });
    const secondScan = send.mock.calls[2][0] as ScanCommand;
    expect(secondScan.input.ExclusiveStartKey).toEqual({
      PK: 'USER#u1',
      SK: 'RECORD#r1',
    });
    expect(updateCalls()).toEqual([
      expect.objectContaining({
        Key: { PK: 'USER#u1', SK: 'RECORD#r1' },
        UpdateExpression: 'SET listPK = :listPK',
        ConditionExpression:
          'attribute_exists(PK) AND attribute_not_exists(listPK)',
        ExpressionAttributeValues: { ':listPK': 'USER#u1' },
      }),
      expect.objectContaining({
        Key: { PK: 'USER#u2', SK: 'RECORD#r2' },
        ExpressionAttributeValues: { ':listPK': 'USER#u2' },
      }),
    ]);
  });

  it('skips items that are not under a user', async () => {
    send.mockResolvedValueOnce({
      Items: [{ PK: 'GOOGLESUB#abc', SK: 'RECORD#odd' }],
    });

    const result = await backfillListPK({ db, tableName: TABLE, apply: true });

    expect(result).toEqual({ found: 0, updated: 0, skipped: 0 });
    expect(updateCalls()).toHaveLength(0);
  });

  it('counts records that got listPK meanwhile as skipped', async () => {
    send
      .mockResolvedValueOnce({
        Items: [{ PK: 'USER#u1', SK: 'RECORD#r1' }],
      })
      .mockRejectedValueOnce(conditionalCheckFailed());

    const result = await backfillListPK({ db, tableName: TABLE, apply: true });

    expect(result).toEqual({ found: 1, updated: 0, skipped: 1 });
  });

  it('stops on other DynamoDB errors', async () => {
    send
      .mockResolvedValueOnce({
        Items: [{ PK: 'USER#u1', SK: 'RECORD#r1' }],
      })
      .mockRejectedValueOnce(new Error('Throttled'));

    await expect(
      backfillListPK({ db, tableName: TABLE, apply: true })
    ).rejects.toThrow('Throttled');
  });
});
