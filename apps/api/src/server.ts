import { buildApp } from './app.js';
import { config } from './config.js';
import { logger } from './logger.js';
import { loadKeys } from './auth/keys.js';
import { startOutboxWorker } from './workers/outbox.js';
import { startSlaScanner } from './workers/slaScanner.js';

loadKeys(); // generates dev RS256 keypair on first boot

const app = buildApp();
app.listen(config.port, () => {
  logger.info({ port: config.port, mode: config.integrationMode }, 'RMS API listening');
  if (config.workerInline) {
    startOutboxWorker();
    startSlaScanner();
  }
});
