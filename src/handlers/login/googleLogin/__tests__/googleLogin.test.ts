import { googleLoginHandler } from '../googleLogin';
import { APIGatewayProxyEvent, Context } from 'aws-lambda';
import {
  verifyGoogleIdToken,
  getUserByGoogleSub,
} from '../../../../services/googleService';
import { generateToken } from '../../../../services/jwtService';

jest.mock('@/services/googleService', () => ({
  verifyGoogleIdToken: jest.fn(),
  getUserByGoogleSub: jest.fn(),
}));

jest.mock('@/services/jwtService', () => ({
  generateToken: jest.fn(),
}));

const mockVerifyGoogleIdToken = verifyGoogleIdToken as jest.MockedFunction<
  typeof verifyGoogleIdToken
>;
const mockGetUserByGoogleSub = getUserByGoogleSub as jest.MockedFunction<
  typeof getUserByGoogleSub
>;
const mockGenerateToken = generateToken as jest.MockedFunction<
  typeof generateToken
>;

const TEST_CONSTANTS = {
  VALID_ID_TOKEN: 'valid-google-id-token',
  GOOGLE_SUB: 'google-sub-123',
  USER_ID: 'user-123',
  TEST_EMAIL: 'test@example.com',
  JWT_TOKEN: 'signed-jwt-token',
};

const createEvent = (body: string | null): APIGatewayProxyEvent =>
  ({
    httpMethod: 'POST',
    body,
    headers: {},
    multiValueHeaders: {},
    isBase64Encoded: false,
    path: '/login/google',
    pathParameters: null,
    queryStringParameters: null,
    requestContext: {} as any,
    resource: '',
    stageVariables: null,
  }) as APIGatewayProxyEvent;

const context = {} as Context;

describe('googleLoginHandler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns 200 with the user and a token for a registered user', async () => {
    mockVerifyGoogleIdToken.mockResolvedValue({
      sub: TEST_CONSTANTS.GOOGLE_SUB,
    } as any);
    mockGetUserByGoogleSub.mockResolvedValue({
      PK: `USER#${TEST_CONSTANTS.USER_ID}`,
      email: TEST_CONSTANTS.TEST_EMAIL,
    });
    mockGenerateToken.mockResolvedValue(TEST_CONSTANTS.JWT_TOKEN);

    const result = await googleLoginHandler(
      createEvent(JSON.stringify({ idToken: TEST_CONSTANTS.VALID_ID_TOKEN })),
      context,
    );

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual({
      message: 'Login successful',
      user: {
        userId: TEST_CONSTANTS.USER_ID,
        email: TEST_CONSTANTS.TEST_EMAIL,
      },
      token: TEST_CONSTANTS.JWT_TOKEN,
    });
    expect(mockVerifyGoogleIdToken).toHaveBeenCalledWith(
      TEST_CONSTANTS.VALID_ID_TOKEN,
    );
    expect(mockGetUserByGoogleSub).toHaveBeenCalledWith(
      TEST_CONSTANTS.GOOGLE_SUB,
    );
    expect(mockGenerateToken).toHaveBeenCalledWith({
      userId: TEST_CONSTANTS.USER_ID,
      email: TEST_CONSTANTS.TEST_EMAIL,
    });
  });

  it('returns 400 when the body is missing', async () => {
    const result = await googleLoginHandler(createEvent(null), context);

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({ error: 'Missing request body' });
    expect(mockVerifyGoogleIdToken).not.toHaveBeenCalled();
  });

  it('returns 400 when the body is not valid JSON', async () => {
    const result = await googleLoginHandler(createEvent('{not json'), context);

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({ error: 'Invalid JSON format' });
  });

  it('returns 400 when idToken is missing', async () => {
    const result = await googleLoginHandler(
      createEvent(JSON.stringify({})),
      context,
    );

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body)).toEqual({ error: 'Missing idToken' });
  });

  it('returns 404 when the user has not registered', async () => {
    mockVerifyGoogleIdToken.mockResolvedValue({
      sub: TEST_CONSTANTS.GOOGLE_SUB,
    } as any);
    mockGetUserByGoogleSub.mockResolvedValue(null);

    const result = await googleLoginHandler(
      createEvent(JSON.stringify({ idToken: TEST_CONSTANTS.VALID_ID_TOKEN })),
      context,
    );

    expect(result.statusCode).toBe(404);
    expect(JSON.parse(result.body)).toEqual({
      error: 'User not found. Please register first.',
    });
    expect(mockGenerateToken).not.toHaveBeenCalled();
  });

  it('returns 401 when Google rejects the token', async () => {
    mockVerifyGoogleIdToken.mockRejectedValue(
      new Error('Invalid Google ID token'),
    );

    const result = await googleLoginHandler(
      createEvent(JSON.stringify({ idToken: 'bad-token' })),
      context,
    );

    expect(result.statusCode).toBe(401);
    expect(JSON.parse(result.body)).toEqual({ error: 'Invalid Google token' });
  });

  it('returns 500 on other errors', async () => {
    mockVerifyGoogleIdToken.mockResolvedValue({
      sub: TEST_CONSTANTS.GOOGLE_SUB,
    } as any);
    mockGetUserByGoogleSub.mockRejectedValue(new Error('Database error'));

    const result = await googleLoginHandler(
      createEvent(JSON.stringify({ idToken: TEST_CONSTANTS.VALID_ID_TOKEN })),
      context,
    );

    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body)).toEqual({ error: 'Internal server error' });
  });
});
