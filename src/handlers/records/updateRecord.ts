import { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';
import { authenticate } from '@/middleware/authMiddleware';
import { updateRecord } from '@/services/recordService';
import { createErrorResponse, createSuccessResponse } from '@/utils';
import { checkRecordSize, isItemTooLargeError } from '@/utils/recordSize';
import { INVALID_TITLE_ERROR, RECORD_TOO_LARGE_ERROR } from '@/constants/db';
import { normalizeTitle } from '@/utils/recordInput';

export const updateRecordHandler = async (
  event: APIGatewayProxyEvent,
  context: Context
): Promise<APIGatewayProxyResult> => {
  try {
    const user = await authenticate(event);
    if (!user) {
      return createErrorResponse(401, 'Unauthorized');
    }

    const recordId = event.pathParameters?.['recordId'];
    if (!recordId) {
      return createErrorResponse(400, 'Missing recordId');
    }

    if (!event.body) {
      return createErrorResponse(400, 'Missing request body');
    }

    let body: { title?: unknown; gameTree?: Record<string, unknown> };
    try {
      body = JSON.parse(event.body);
    } catch {
      return createErrorResponse(400, 'Invalid JSON format');
    }

    const { gameTree } = body;

    // 存去掉前後空白的標題；全是空白或超過字數上限就擋下來
    const title = normalizeTitle(body.title);
    if (title === null) {
      return createErrorResponse(400, INVALID_TITLE_ERROR);
    }

    if (!gameTree || typeof gameTree !== 'object') {
      return createErrorResponse(400, 'Missing or invalid gameTree');
    }

    // DynamoDB 一筆上限 400 KB，太大的棋譜先擋下來，不要讓寫入失敗變成 500
    const size = checkRecordSize(title, gameTree);
    if (!size.ok) {
      return createErrorResponse(413, RECORD_TOO_LARGE_ERROR, {
        sizeBytes: size.sizeBytes,
        maxBytes: size.maxBytes,
      });
    }

    const record = await updateRecord(user.userId, recordId, title, gameTree);
    if (!record) {
      return createErrorResponse(404, 'Record not found');
    }

    return createSuccessResponse(200, record);
  } catch (error) {
    if (isItemTooLargeError(error)) {
      return createErrorResponse(413, RECORD_TOO_LARGE_ERROR);
    }
    console.error('Error in updateRecordHandler:', error);
    return createErrorResponse(500, 'Internal server error');
  }
};
