import { createResponse, getAllowedOrigin } from '@/utils';

describe('CORS origin', () => {
  const original = process.env['ALLOWED_ORIGIN'];

  afterEach(() => {
    if (original === undefined) {
      delete process.env['ALLOWED_ORIGIN'];
    } else {
      process.env['ALLOWED_ORIGIN'] = original;
    }
  });

  it('defaults to www.go-garret.com instead of allowing every origin', () => {
    delete process.env['ALLOWED_ORIGIN'];

    expect(getAllowedOrigin()).toBe('https://www.go-garret.com');
    expect(createResponse(200, {}).headers?.['Access-Control-Allow-Origin']).toBe(
      'https://www.go-garret.com'
    );
  });

  it('uses ALLOWED_ORIGIN when it is set (sam local)', () => {
    process.env['ALLOWED_ORIGIN'] = 'http://localhost:5173';

    expect(createResponse(400, { error: 'x' }).headers?.['Access-Control-Allow-Origin']).toBe(
      'http://localhost:5173'
    );
  });

  it('never returns a wildcard origin', () => {
    delete process.env['ALLOWED_ORIGIN'];

    expect(createResponse(500, null).headers?.['Access-Control-Allow-Origin']).not.toBe('*');
  });
});
