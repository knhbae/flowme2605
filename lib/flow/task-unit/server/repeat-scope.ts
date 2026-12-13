import { createHmac } from 'node:crypto';
import { canonicalJson } from '../../integrated-poc/alpha-persistence/json';
import { isTuEntityId } from '../model/wire';
import { isTuDate } from '../compute/dates';
import { REPEAT_SCOPE_SCHEMA, REPEAT_SCOPE_UNDO_SCHEMA } from '../repeat/scope-client';

const token = (v: unknown) => typeof v === 'string' && /^[\w-]{1,120}$/.test(v);
const newRepeat = (v: unknown) => typeof v === 'string' && /^repeat-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const nat = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;

export function repeatScopeCommand(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const undo = input.schema === REPEAT_SCOPE_UNDO_SCHEMA;
  const keys = ['schema','epoch','deviceId','requestId','clientAt','cursor', ...(undo
    ? ['undoRequestId'] : ['repeatId','newRepeatId','baseSeq','occBaseSeq','day','newTime'])];
  if (Object.keys(input).some(k => !keys.includes(k)) || !nat(input.epoch) || !input.epoch ||
      !token(input.deviceId) || String(input.deviceId).length > 64 || !token(input.requestId) ||
      !nat(input.clientAt) || ('cursor' in input && !nat(input.cursor))) return null;
  if (undo ? !token(input.undoRequestId) :
      input.schema !== REPEAT_SCOPE_SCHEMA || !isTuEntityId(input.repeatId) || !newRepeat(input.newRepeatId) ||
      input.repeatId === input.newRepeatId || !nat(input.baseSeq) || !nat(input.occBaseSeq) ||
      typeof input.day !== 'string' || !isTuDate(input.day) ||
      !(input.newTime === null || (typeof input.newTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.newTime)))) return null;
  return {kind:'repeat-scope' as const, input, undo};
}

export function signedScopeRpc(owner: string, command: NonNullable<ReturnType<typeof repeatScopeCommand>>, key: string) {
  const request_text = canonicalJson(command.input);
  const proof = createHmac('sha256', Buffer.from(key, 'hex'))
    .update(owner + '\n' + command.input.schema + '\n' + request_text, 'utf8').digest('hex');
  const path = '/rest/v1/rpc/flowme_tu_repeat_split_scope' + (command.undo ? '_undo' : '') + '_v1';
  return { path, args:{request_text, proof} };
}
