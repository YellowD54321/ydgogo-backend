import { updateRecordHandler } from '../updateRecord';
import { APIGatewayProxyEvent, Context } from 'aws-lambda';

const mockAuthenticate = jest.fn();
jest.mock('@/middleware/authMiddleware', () => ({
  authenticate: (...args: unknown[]) => mockAuthenticate(...args),
}));

const mockUpdateRecord = jest.fn();
jest.mock('@/services/recordService', () => {
  const actual = jest.requireActual('@/services/recordService');
  return {
    updateRecord: (...args: unknown[]) => mockUpdateRecord(...args),
    RecordConflictError: actual.RecordConflictError,
    isRecordConflictError: actual.isRecordConflictError,
  };
});

const { RecordConflictError } = jest.requireActual('@/services/recordService');

const MOCK_GAME_TREE = {
  nodes: { root: { move: null } },
  rootNodeId: 'root',
  pointer: { currentNodeId: 'root', currentMoveNumber: 0, totalMoveNumber: 0 },
};

const createEvent = (overrides: Partial<APIGatewayProxyEvent> = {}): APIGatewayProxyEvent =>
  ({
    httpMethod: 'PUT',
    body: JSON.stringify({ title: 'Updated Game', gameTree: MOCK_GAME_TREE }),
    headers: { Authorization: 'Bearer valid-token' },
    pathParameters: { recordId: 'record-456' },
    queryStringParameters: null,
    multiValueHeaders: {},
    multiValueQueryStringParameters: null,
    isBase64Encoded: false,
    path: '/records/record-456',
    requestContext: {} as any,
    resource: '',
    stageVariables: null,
    ...overrides,
  }) as APIGatewayProxyEvent;

const context = {} as Context;
const MOCK_USER = { userId: 'user-123', email: 'test@example.com' };

describe('updateRecordHandler', () => {
  beforeEach(() => jest.clearAllMocks());

  it('should return 401 when not authenticated', async () => {
    mockAuthenticate.mockResolvedValue(null);

    const result = await updateRecordHandler(createEvent(), context);

    expect(result.statusCode).toBe(401);
  });

  it('should update record and return 200', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    const mockResult = {
      recordId: 'record-456',
      title: 'Updated Game',
      gameTree: MOCK_GAME_TREE,
      createdAt: '2024-01-01',
      updatedAt: '2024-01-02',
    };
    mockUpdateRecord.mockResolvedValue(mockResult);

    const result = await updateRecordHandler(createEvent(), context);

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual(mockResult);
    expect(mockUpdateRecord).toHaveBeenCalledWith(
      'user-123', 'record-456', 'Updated Game', MOCK_GAME_TREE, undefined
    );
  });

  it('should return 404 when record not found', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    mockUpdateRecord.mockResolvedValue(null);

    const result = await updateRecordHandler(createEvent(), context);

    expect(result.statusCode).toBe(404);
  });

  it('should return 400 when recordId is missing', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await updateRecordHandler(
      createEvent({ pathParameters: null }),
      context
    );

    expect(result.statusCode).toBe(400);
  });

  it('should return 400 when body is missing', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await updateRecordHandler(
      createEvent({ body: null }),
      context
    );

    expect(result.statusCode).toBe(400);
  });

  it('should return 400 for invalid JSON', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await updateRecordHandler(
      createEvent({ body: 'not-json' }),
      context
    );

    expect(result.statusCode).toBe(400);
  });

  it('should return 400 when title is missing', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await updateRecordHandler(
      createEvent({ body: JSON.stringify({ gameTree: MOCK_GAME_TREE }) }),
      context
    );

    expect(result.statusCode).toBe(400);
  });

  it('should return 400 when gameTree is missing', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await updateRecordHandler(
      createEvent({ body: JSON.stringify({ title: 'Game' }) }),
      context
    );

    expect(result.statusCode).toBe(400);
  });

  it('should return 500 on unexpected error', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    mockUpdateRecord.mockRejectedValue(new Error('DynamoDB error'));

    const result = await updateRecordHandler(createEvent(), context);

    expect(result.statusCode).toBe(500);
  });
  it('should return 413 without writing when the record is too large', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    const bigGameTree = { ...MOCK_GAME_TREE, padding: 'x'.repeat(400 * 1024) };

    const result = await updateRecordHandler(
      createEvent({ body: JSON.stringify({ title: 'Updated Game', gameTree: bigGameTree }) }),
      context
    );

    expect(result.statusCode).toBe(413);
    const body = JSON.parse(result.body);
    expect(body.error).toBe('Record too large');
    expect(body.details.maxBytes).toBe(380 * 1024);
    expect(body.details.sizeBytes).toBeGreaterThan(body.details.maxBytes);
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });

  it('should return 413 when DynamoDB rejects the item size', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    const dynamoError = new Error('Item size has exceeded the maximum allowed size');
    dynamoError.name = 'ValidationException';
    mockUpdateRecord.mockRejectedValue(dynamoError);

    const result = await updateRecordHandler(createEvent(), context);

    expect(result.statusCode).toBe(413);
    expect(JSON.parse(result.body).error).toBe('Record too large');
  });

  it('should return 400 when the title is only spaces', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await updateRecordHandler(
      createEvent({ body: JSON.stringify({ title: '   ', gameTree: MOCK_GAME_TREE }) }),
      context
    );

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).error).toBe('Missing or invalid title');
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });

  it('should store the trimmed title', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    mockUpdateRecord.mockResolvedValue({ recordId: 'record-456', title: 'Updated Game' });

    const result = await updateRecordHandler(
      createEvent({ body: JSON.stringify({ title: '  Updated Game ', gameTree: MOCK_GAME_TREE }) }),
      context
    );

    expect(result.statusCode).toBe(200);
    expect(mockUpdateRecord).toHaveBeenCalledWith(
      'user-123', 'record-456', 'Updated Game', MOCK_GAME_TREE, undefined
    );
  });

  it('should accept a 100-character title and reject 101 characters', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    mockUpdateRecord.mockResolvedValue({ recordId: 'record-456', title: 'a'.repeat(100) });

    const ok = await updateRecordHandler(
      createEvent({ body: JSON.stringify({ title: 'a'.repeat(100), gameTree: MOCK_GAME_TREE }) }),
      context
    );
    const tooLong = await updateRecordHandler(
      createEvent({ body: JSON.stringify({ title: 'a'.repeat(101), gameTree: MOCK_GAME_TREE }) }),
      context
    );

    expect(ok.statusCode).toBe(200);
    expect(tooLong.statusCode).toBe(400);
    expect(mockUpdateRecord).toHaveBeenCalledTimes(1);
  });

  describe('expectedUpdatedAt (conflict check)', () => {
    const bodyWith = (expectedUpdatedAt: unknown) =>
      JSON.stringify({ title: 'Updated Game', gameTree: MOCK_GAME_TREE, expectedUpdatedAt });

    it('passes expectedUpdatedAt to the service and returns 200 when it matches', async () => {
      mockAuthenticate.mockResolvedValue(MOCK_USER);
      mockUpdateRecord.mockResolvedValue({ recordId: 'record-456', updatedAt: '2024-01-03' });

      const result = await updateRecordHandler(
        createEvent({ body: bodyWith('2024-01-02T00:00:00.000Z') }),
        context
      );

      expect(result.statusCode).toBe(200);
      expect(mockUpdateRecord).toHaveBeenCalledWith(
        'user-123', 'record-456', 'Updated Game', MOCK_GAME_TREE, '2024-01-02T00:00:00.000Z'
      );
    });

    it('returns 409 with the current updatedAt when it does not match', async () => {
      mockAuthenticate.mockResolvedValue(MOCK_USER);
      mockUpdateRecord.mockRejectedValue(new RecordConflictError('2024-01-05T00:00:00.000Z'));

      const result = await updateRecordHandler(
        createEvent({ body: bodyWith('2024-01-02T00:00:00.000Z') }),
        context
      );

      expect(result.statusCode).toBe(409);
      const body = JSON.parse(result.body);
      expect(body.error).toBe('Record was changed on another device');
      expect(body.details.currentUpdatedAt).toBe('2024-01-05T00:00:00.000Z');
    });

    it('returns 404 when the record does not exist', async () => {
      mockAuthenticate.mockResolvedValue(MOCK_USER);
      mockUpdateRecord.mockResolvedValue(null);

      const result = await updateRecordHandler(
        createEvent({ body: bodyWith('2024-01-02T00:00:00.000Z') }),
        context
      );

      expect(result.statusCode).toBe(404);
    });

    it('treats null like a missing field', async () => {
      mockAuthenticate.mockResolvedValue(MOCK_USER);
      mockUpdateRecord.mockResolvedValue({ recordId: 'record-456' });

      const result = await updateRecordHandler(createEvent({ body: bodyWith(null) }), context);

      expect(result.statusCode).toBe(200);
      expect(mockUpdateRecord.mock.calls[0][4]).toBeUndefined();
    });

    it.each([123, '', {}, true])('returns 400 for an invalid value (%p)', async (value) => {
      mockAuthenticate.mockResolvedValue(MOCK_USER);

      const result = await updateRecordHandler(createEvent({ body: bodyWith(value) }), context);

      expect(result.statusCode).toBe(400);
      expect(JSON.parse(result.body).error).toBe('Invalid expectedUpdatedAt');
      expect(mockUpdateRecord).not.toHaveBeenCalled();
    });
  });
});
