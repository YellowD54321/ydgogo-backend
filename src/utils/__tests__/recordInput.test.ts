import { normalizeTitle, capListLimit } from '../recordInput';

describe('normalizeTitle', () => {
  it('trims spaces around the title', () => {
    expect(normalizeTitle('  My game  ')).toBe('My game');
  });

  it('rejects a title of only spaces', () => {
    expect(normalizeTitle('   ')).toBeNull();
    expect(normalizeTitle('\t\n ')).toBeNull();
  });

  it('rejects an empty or non-string title', () => {
    expect(normalizeTitle('')).toBeNull();
    expect(normalizeTitle(undefined)).toBeNull();
    expect(normalizeTitle(123)).toBeNull();
  });

  it('accepts 100 characters and rejects 101', () => {
    expect(normalizeTitle('a'.repeat(100))).toBe('a'.repeat(100));
    expect(normalizeTitle('a'.repeat(101))).toBeNull();
  });

  it('checks the length after trimming', () => {
    expect(normalizeTitle(`  ${'a'.repeat(100)}  `)).toBe('a'.repeat(100));
  });

  it('counts each Chinese character or emoji as one character', () => {
    expect(normalizeTitle('棋'.repeat(100))).toBe('棋'.repeat(100));
    expect(normalizeTitle('😀'.repeat(100))).toBe('😀'.repeat(100));
    expect(normalizeTitle('😀'.repeat(101))).toBeNull();
  });
});

describe('capListLimit', () => {
  it('keeps limits up to 100', () => {
    expect(capListLimit(1)).toBe(1);
    expect(capListLimit(100)).toBe(100);
  });

  it('reduces larger limits to 100', () => {
    expect(capListLimit(101)).toBe(100);
    expect(capListLimit(100000)).toBe(100);
  });
});
