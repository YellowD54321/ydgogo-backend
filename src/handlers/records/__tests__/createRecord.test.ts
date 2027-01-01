import { createRecordHandler } from '../createRecord';
import { APIGatewayProxyEvent, Context } from 'aws-lambda';

const mockAuthenticate = jest.fn();
jest.mock('@/middleware/authMiddleware', () => ({
  authenticate: (...args: unknown[]) => mockAuthenticate(...args),
}));

const mockCreateRecord = jest.fn();
jest.mock('@/services/recordService', () => ({
  createRecord: (...args: unknown[]) => mockCreateRecord(...args),
}));

const MOCK_GAME_TREE = {
  nodes: { root: { move: null } },
  rootNodeId: 'root',
  pointer: { currentNodeId: 'root', currentMoveNumber: 0, totalMoveNumber: 0 },
};

const createEvent = (overrides: Partial<APIGatewayProxyEvent> = {}): APIGatewayProxyEvent =>
  ({
    httpMethod: 'POST',
    body: JSON.stringify({ title: 'New Game', gameTree: MOCK_GAME_TREE }),
    headers: { Authorization: 'Bearer valid-token' },
    pathParameters: null,
    queryStringParameters: null,
    multiValueHeaders: {},
    multiValueQueryStringParameters: null,
    isBase64Encoded: false,
    path: '/records',
    requestContext: {} as any,
    resource: '',
    stageVariables: null,
    ...overrides,
  }) as APIGatewayProxyEvent;

const context = {} as Context;
const MOCK_USER = { userId: 'user-123', email: 'test@example.com' };

describe('createRecordHandler', () => {
  beforeEach(() => jest.clearAllMocks());

  it('should return 401 when not authenticated', async () => {
    mockAuthenticate.mockResolvedValue(null);

    const result = await createRecordHandler(createEvent(), context);

    expect(result.statusCode).toBe(401);
  });

  it('should create record and return 201', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    const mockResult = {
      recordId: 'new-id',
      title: 'New Game',
      gameTree: MOCK_GAME_TREE,
      createdAt: '2024-01-01',
      updatedAt: '2024-01-01',
    };
    mockCreateRecord.mockResolvedValue(mockResult);

    const result = await createRecordHandler(createEvent(), context);

    expect(result.statusCode).toBe(201);
    expect(JSON.parse(result.body)).toEqual({
      recordId: 'new-id',
      title: 'New Game',
      createdAt: '2024-01-01',
      updatedAt: '2024-01-01',
    });
    expect(mockCreateRecord).toHaveBeenCalledWith('user-123', 'New Game', MOCK_GAME_TREE);
  });

  it('should return 400 when body is missing', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await createRecordHandler(
      createEvent({ body: null }),
      context
    );

    expect(result.statusCode).toBe(400);
  });

  it('should return 400 for invalid JSON', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await createRecordHandler(
      createEvent({ body: 'not-json' }),
      context
    );

    expect(result.statusCode).toBe(400);
  });

  it('should return 400 when title is missing', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await createRecordHandler(
      createEvent({ body: JSON.stringify({ gameTree: MOCK_GAME_TREE }) }),
      context
    );

    expect(result.statusCode).toBe(400);
  });

  it('should return 400 when gameTree is missing', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await createRecordHandler(
      createEvent({ body: JSON.stringify({ title: 'Game' }) }),
      context
    );

    expect(result.statusCode).toBe(400);
  });

  it('should return 500 on unexpected error', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    mockCreateRecord.mockRejectedValue(new Error('DynamoDB error'));

    const result = await createRecordHandler(createEvent(), context);

    expect(result.statusCode).toBe(500);
  });
  it('should return 413 without writing when the record is too large', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    const bigGameTree = { ...MOCK_GAME_TREE, padding: 'x'.repeat(400 * 1024) };

    const result = await createRecordHandler(
      createEvent({ body: JSON.stringify({ title: 'New Game', gameTree: bigGameTree }) }),
      context
    );

    expect(result.statusCode).toBe(413);
    const body = JSON.parse(result.body);
    expect(body.error).toBe('Record too large');
    expect(body.details.maxBytes).toBe(380 * 1024);
    expect(body.details.sizeBytes).toBeGreaterThan(body.details.maxBytes);
    expect(mockCreateRecord).not.toHaveBeenCalled();
  });

  it('should return 413 when DynamoDB rejects the item size', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    const dynamoError = new Error('Item size has exceeded the maximum allowed size');
    dynamoError.name = 'ValidationException';
    mockCreateRecord.mockRejectedValue(dynamoError);

    const result = await createRecordHandler(createEvent(), context);

    expect(result.statusCode).toBe(413);
    expect(JSON.parse(result.body).error).toBe('Record too large');
  });

  it('should return 400 when the title is only spaces', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);

    const result = await createRecordHandler(
      createEvent({ body: JSON.stringify({ title: '   ', gameTree: MOCK_GAME_TREE }) }),
      context
    );

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).error).toBe('Missing or invalid title');
    expect(mockCreateRecord).not.toHaveBeenCalled();
  });

  it('should store the trimmed title', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    mockCreateRecord.mockResolvedValue({
      recordId: 'new-id',
      title: 'New Game',
      createdAt: '2024-01-01',
      updatedAt: '2024-01-01',
    });

    const result = await createRecordHandler(
      createEvent({ body: JSON.stringify({ title: '  New Game  ', gameTree: MOCK_GAME_TREE }) }),
      context
    );

    expect(result.statusCode).toBe(201);
    expect(mockCreateRecord).toHaveBeenCalledWith('user-123', 'New Game', MOCK_GAME_TREE);
  });

  it('should accept a 100-character title and reject 101 characters', async () => {
    mockAuthenticate.mockResolvedValue(MOCK_USER);
    mockCreateRecord.mockResolvedValue({
      recordId: 'new-id',
      title: 'a'.repeat(100),
      createdAt: '2024-01-01',
      updatedAt: '2024-01-01',
    });

    const ok = await createRecordHandler(
      createEvent({ body: JSON.stringify({ title: 'a'.repeat(100), gameTree: MOCK_GAME_TREE }) }),
      context
    );
    const tooLong = await createRecordHandler(
      createEvent({ body: JSON.stringify({ title: 'a'.repeat(101), gameTree: MOCK_GAME_TREE }) }),
      context
    );

    expect(ok.statusCode).toBe(201);
    expect(tooLong.statusCode).toBe(400);
    expect(mockCreateRecord).toHaveBeenCalledTimes(1);
  });
});
