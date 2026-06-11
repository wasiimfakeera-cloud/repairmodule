import { pino } from 'pino';
import { config } from './config.js';

export const logger = pino({
  level: config.logLevel,
  transport: config.nodeEnv === 'development' ? { target: 'pino-pretty', options: { colorize: true } } : undefined,
  redact: {
    // CLAUDE.md rule 10 — no PII in logs
    paths: ['req.body.customer', 'req.body.msisdn', '*.password', '*.passwordHash'],
    censor: '[masked]',
  },
});
