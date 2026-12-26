import { checkRecordSize, isItemTooLargeError } from '../recordSize';
import { RECORD_CONFIG } from '@/constants/db';

describe('checkRecordSize', () => {
  it('accepts a small record', () => {
    const result = checkRecordSize('Game', { nodes: {} });

    expect(result.ok).toBe(true);
    expect(result.maxBytes).toBe(RECORD_CONFIG.MAX_CONTENT_BYTES);
    expect(result.sizeBytes).toBe(
      Buffer.byteLength(JSON.stringify({ title: 'Game', gameTree: { nodes: {} } }))
    );
  });

  it('rejects a record over the limit', () => {
    const result = checkRecordSize('Game', {
      padding: 'x'.repeat(RECORD_CONFIG.MAX_CONTENT_BYTES),
    });

    expect(result.ok).toBe(false);
    expect(result.sizeBytes).toBeGreaterThan(result.maxBytes);
  });

  it('counts multi-byte characters as UTF-8 bytes', () => {
    const result = checkRecordSize('圍棋', {});

    // 每個中文字 3 bytes
    expect(result.sizeBytes).toBe(
      JSON.stringify({ title: '', gameTree: {} }).length + 6
    );
  });
});

describe('isItemTooLargeError', () => {
  const makeError = (name: string, message: string) => {
    const error = new Error(message);
    error.name = name;
    return error;
  };

  it('matches DynamoDB item size errors on put and update', () => {
    expect(
      isItemTooLargeError(
        makeError('ValidationException', 'Item size has exceeded the maximum allowed size')
      )
    ).toBe(true);
    expect(
      isItemTooLargeError(
        makeError(
          'ValidationException',
          'Item size to update has exceeded the maximum allowed size'
        )
      )
    ).toBe(true);
  });

  it('ignores other errors', () => {
    expect(isItemTooLargeError(makeError('ValidationException', 'Invalid key'))).toBe(false);
    expect(isItemTooLargeError(makeError('Error', 'Item size has exceeded'))).toBe(false);
    expect(isItemTooLargeError('oops')).toBe(false);
  });
});
