import { PinoNestLogger, logger, scrubSecrets } from './logger';

describe('scrubSecrets', () => {
  it('masks URL credentials', () => {
    const out = scrubSecrets("Can't reach postgresql://app:s3cr3t@db.internal:5432/protarget?schema=public");
    expect(out).not.toContain('s3cr3t');
    expect(out).not.toContain('app:');
    expect(out).toContain('postgresql://***@db.internal:5432/protarget');
  });

  it('masks DATABASE_URL-like assignments and password params', () => {
    expect(scrubSecrets('DATABASE_URL="postgres://u:p@h/db" failed')).toBe('DATABASE_URL=*** failed');
    expect(scrubSecrets('x?password=abc&y=1')).toBe('x?password=***&y=1');
  });

  it('leaves plain text and credential-less URLs alone', () => {
    expect(scrubSecrets('GET https://example.com/a?b=1 failed')).toBe('GET https://example.com/a?b=1 failed');
  });
});

describe('PinoNestLogger', () => {
  it('scrubs message and stack before logging', () => {
    const calls: unknown[][] = [];
    const spy = jest.spyOn(logger, 'error').mockImplementation(((...args: unknown[]) => { calls.push(args); }) as never);
    const err = new Error('connect postgresql://u:pw123@h:5432/db');
    err.stack = 'Error: postgresql://u:pw123@h:5432/db\n    at x (file.ts:1:1)';
    new PinoNestLogger().error(err);
    spy.mockRestore();
    expect(JSON.stringify(calls)).not.toContain('pw123');
  });
});
