import { redact } from './redact.js';

// One line per event: JSON in production, so a host can search it by field, and plain text in development.
// Never log a header, body, token or query string here.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 } as const;
type Level = Exclude<keyof typeof LEVELS, 'silent'>;
export type LogFields = Record<string, unknown>;

export const errorText = (err: unknown) => redact(err instanceof Error ? err.message : String(err));

/** `err` becomes its name and message, with the stack for errors only. Everything else is kept as it is. */
function prepare(level: Level, { err, ...fields }: LogFields): LogFields {
  if (err === undefined) return fields;
  const stack = level === 'error' && err instanceof Error && err.stack ? { stack: redact(err.stack) } : {};
  return { ...fields, error: errorText(err), ...(err instanceof Error ? { errorName: err.name } : {}), ...stack };
}

function write(level: Level, msg: string, fields: LogFields = {}) {
  const limit = LEVELS[process.env.LOG_LEVEL as keyof typeof LEVELS] ?? LEVELS.info;
  if (LEVELS[level] < limit) return;
  const data = prepare(level, fields);
  const out = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  if (process.env.NODE_ENV === 'production') {
    out(JSON.stringify({ time: new Date().toISOString(), level, msg, ...data }));
    return;
  }
  const { stack, ...rest } = data;
  const extra = Object.entries(rest).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`);
  out(`${level === 'info' ? '' : `${level.toUpperCase()} `}${msg}${extra.join('')}${stack ? `\n${stack}` : ''}`);
}

export const log = {
  debug: (msg: string, fields?: LogFields) => write('debug', msg, fields),
  info: (msg: string, fields?: LogFields) => write('info', msg, fields),
  warn: (msg: string, fields?: LogFields) => write('warn', msg, fields),
  error: (msg: string, fields?: LogFields) => write('error', msg, fields),
};
