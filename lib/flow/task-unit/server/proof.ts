import { createHmac } from 'node:crypto';

export function signTuBatch(owner: string, batchText: string, keyHex: string): string {
  if (!/^[0-9a-f]{64}$/.test(keyHex)) throw new Error('Invalid signing configuration');
  return createHmac('sha256', Buffer.from(keyHex, 'hex'))
    .update(owner + '\nflowme-tu-batch/1\n' + batchText, 'utf8').digest('hex');
}
