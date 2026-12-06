import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LoggerService } from '@nestjs/common';
import pino, { type Logger } from 'pino';
import pinoHttp from 'pino-http';

const REQUEST_ID = /^[A-Za-z0-9-]{1,64}$/;

/** Fields that must never reach logs, even if a future caller logs a raw request/headers object. */
const REDACT = [
  'req.headers', 'res.headers', 'headers', '*.headers', 'req.query', 'query', 'req.body', 'body',
  'cookie', 'cookies', 'authorization', 'password', 'token',
  '*.cookie', '*.authorization', '*.password', '*.token',
  '*["x-protarget-client-ip"]', '*["x-protarget-proxy-signature"]',
];

/** Masks URL credentials (scheme://user:pass@host) and DATABASE_URL-like assignments in free text. */
export function scrubSecrets(text: string): string {
  return text
    .replace(/\b([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^\s/?#@]*@/g, '$1***@')
    .replace(/\b((?:[A-Z][A-Z0-9_]*_)?(?:DATABASE|DIRECT|SHADOW|REDIS|MONGO(?:DB)?)_URL\s*[=:]\s*)["']?[^\s"',;]+["']?/gi, '$1***')
    .replace(/([?&](?:password|passwd|pwd|sslpassword)=)[^&\s]*/gi, '$1***');
}

/** JSON on stdout. Pretty-printing only in development, and only if the optional pino-pretty is installed. */
export function createLogger(nodeEnv: string | undefined = process.env.NODE_ENV): Logger {
  const options = {
    level: process.env.LOG_LEVEL ?? (nodeEnv === 'test' ? 'silent' : 'info'),
    base: undefined,
    redact: { paths: REDACT, censor: '[redacted]' },
    formatters: { level: (label: string) => ({ level: label }) },
    timestamp: pino.stdTimeFunctions.isoTime,
    messageKey: 'msg',
  };
  if (nodeEnv === 'development') {
    try {
      require.resolve('pino-pretty');
      return pino({ ...options, transport: { target: 'pino-pretty' } });
    } catch { /* fall through to JSON */ }
  }
  return pino(options);
}

export const logger: Logger = createLogger();

export function resolveRequestId(header: string | string[] | undefined): string {
  return typeof header === 'string' && REQUEST_ID.test(header) ? header : randomUUID();
}

/** Request logging: method, path (no query string), status, duration, user id. Nothing else from the request. */
export const requestLogging = pinoHttp({
  logger,
  genReqId: (req: IncomingMessage, res: ServerResponse) => {
    const id = resolveRequestId(req.headers['x-request-id']);
    res.setHeader('X-Request-Id', id);
    return id;
  },
  quietReqLogger: true,
  customLogLevel: (_req, res, error) => (error || res.statusCode >= 500 ? 'error' : 'info'),
  customSuccessMessage: () => 'request completed',
  customErrorMessage: () => 'request failed',
  serializers: {
    req: (req: IncomingMessage & { id?: string; originalUrl?: string }) => ({
      id: req.id, method: req.method, path: (req.originalUrl ?? req.url ?? '').split('?')[0],
    }),
    res: (res: ServerResponse) => ({ statusCode: res.statusCode }),
    err: (err: Error) => ({ type: err.constructor?.name || err.name }),
  },
  customProps: (req) => {
    const userId = (req as { principal?: { user?: { id?: unknown } } }).principal?.user?.id;
    return typeof userId === 'string' ? { userId } : {};
  },
});

/** Routes Nest framework warnings/errors to pino so they are no longer silent. Startup chatter (log/debug/verbose) is dropped. */
export class PinoNestLogger implements LoggerService {
  private readonly out = logger;
  write(level: 'warn' | 'error', message: unknown, params: unknown[]): void {
    const context = typeof params.at(-1) === 'string' ? params.at(-1) as string : undefined;
    const text = scrubSecrets(typeof message === 'string' ? message : message instanceof Error ? message.message : String(message));
    const stack = level === 'error' && message instanceof Error ? message.stack
      : level === 'error' && typeof params[0] === 'string' && params.length > 1 ? params[0] : undefined;
    this.out[level]({ ...(context ? { context } : {}), ...(stack ? { stack: scrubSecrets(stack) } : {}) }, text);
  }
  log(): void { /* framework startup chatter is intentionally not logged */ }
  warn(message: unknown, ...params: unknown[]): void { this.write('warn', message, params); }
  error(message: unknown, ...params: unknown[]): void { this.write('error', message, params); }
  debug(): void { /* dropped */ }
  verbose(): void { /* dropped */ }
}
