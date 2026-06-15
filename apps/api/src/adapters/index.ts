import { config } from '../config.js';
import { mockClm, mockDms, mockNotify, mockPos } from './mock.js';
import { liveNotify } from './liveNotify.js';
import type { ClmAdapter, DmsAdapter, NotifyAdapter, PosAdapter } from './types.js';

function mode(override: string | undefined): 'mock' | 'live' {
  const m = override || config.integrationMode;
  return m === 'live' ? 'live' : 'mock';
}

function notImplementedLive(name: string): never {
  throw new Error(`${name} live adapter not implemented yet — set INTEGRATION_MODE=mock`);
}

export function getPosAdapter(): PosAdapter {
  return mode(process.env.POS_MODE) === 'mock' ? mockPos : notImplementedLive('POS');
}
export function getClmAdapter(): ClmAdapter {
  return mode(process.env.CLM_MODE) === 'mock' ? mockClm : notImplementedLive('CLM');
}
export function getDmsAdapter(): DmsAdapter {
  return mode(process.env.DMS_MODE) === 'mock' ? mockDms : notImplementedLive('DMS');
}
export function getNotifyAdapter(): NotifyAdapter {
  // Live SMS gateway when enabled (email still mock); else fully mock.
  if (process.env.NOTIFY_MODE === 'live' || config.sms.live) return liveNotify;
  return mockNotify;
}
