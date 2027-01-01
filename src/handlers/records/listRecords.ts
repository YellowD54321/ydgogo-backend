import { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';
import { authenticate } from '@/middleware/authMiddleware';
import { listRecords } from '@/services/recordService';
import { createErrorResponse, createSuccessResponse } from '@/utils';
import { capListLimit } from '@/utils/recordInput';

export const listRecordsHandler = async (
  event: APIGatewayProxyEvent,
  context: Context
): Promise<APIGatewayProxyResult> => {
  try {
    const user = await authenticate(event);
    if (!user) {
      return createErrorResponse(401, 'Unauthorized');
    }

    const requestedLimit = event.queryStringParameters?.['limit']
      ? parseInt(event.queryStringParameters['limit'], 10)
      : undefined;
    const cursor = event.queryStringParameters?.['cursor'] ?? undefined;

    if (requestedLimit !== undefined && (isNaN(requestedLimit) || requestedLimit < 1)) {
      return createErrorResponse(400, 'Invalid limit parameter');
    }

    // 一頁最多 MAX_LIST_LIMIT 筆，太大的 limit 降成上限而不是報錯
    const limit = requestedLimit === undefined ? undefined : capListLimit(requestedLimit);

    const result = await listRecords(user.userId, limit, cursor);

    return createSuccessResponse(200, result);
  } catch (error) {
    console.error('Error in listRecordsHandler:', error);

    if (error instanceof Error && error.message === 'Invalid cursor') {
      return createErrorResponse(400, 'Invalid cursor parameter');
    }

    return createErrorResponse(500, 'Internal server error');
  }
};
