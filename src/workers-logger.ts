import type { LoggerService } from '@nestjs/common';

/**
 * Nest logger for Cloudflare Workers. Nest's default logger writes to process.stdout, which does
 * not reach Workers logs; console.* does, and Workers observability captures it.
 */
export class WorkersLogger implements LoggerService {
  log(message: unknown, ...context: unknown[]): void {
    console.log(format('LOG', message, context));
  }

  error(message: unknown, ...context: unknown[]): void {
    console.error(format('ERROR', message, context));
  }

  warn(message: unknown, ...context: unknown[]): void {
    console.warn(format('WARN', message, context));
  }

  debug(message: unknown, ...context: unknown[]): void {
    console.debug(format('DEBUG', message, context));
  }

  verbose(message: unknown, ...context: unknown[]): void {
    console.debug(format('VERBOSE', message, context));
  }
}

function format(level: string, message: unknown, context: unknown[]): string {
  const scope = context.filter((c) => typeof c === 'string').at(-1);
  const text = typeof message === 'string' ? message : JSON.stringify(message);
  return scope ? `${level} [${scope}] ${text}` : `${level} ${text}`;
}
