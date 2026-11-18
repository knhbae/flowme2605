import { createHash } from 'node:crypto';
import { TU_REQUEST_MAX_BYTES } from '../model/limits';
import { isTuOp, isTuRequestEnvelope, type TuOp, type TuRequest } from '../model/wire';

type RejectedOp = {opId: string; kind: 'invalid'; id: 'invalid'; digest: string};
export type TuServerOp = TuOp | RejectedOp;

/** Limit the bytes actually consumed, including requests that have no Content-Length. */
export async function readTuJson(request:Request, limit=TU_REQUEST_MAX_BYTES):Promise<unknown>{
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
    return JSON.parse(raw);
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
export async function readTuRequest(request:Request):Promise<TuRequest<TuServerOp>|null> {
    const body=await readTuJson(request);
    if (!isTuRequestEnvelope(body)) return null;
    if (body.kind !== 'apply') return body;
    // SQL rejects this operation inside the command transaction. The receipt remains
    // replayable without giving jsonb a NUL, lone surrogate or malformed field.
    const commands = body.batch.commands.map(command => ({
      cmdId: command.cmdId,
      ops: command.ops.map((op): TuServerOp => isTuOp(op) ? op : {
        opId: op.opId, id: 'invalid', kind: 'invalid',
        digest: createHash('sha256').update(JSON.stringify(op)).digest('hex'),
      }),
    }));
    return {kind:'apply', batch:{...body.batch, commands}};
}
