import { isTuRequest, type TuRequest } from '../model/wire';

const MAX_REQUEST_BYTES = 1_000_000;

/** Limit the bytes actually consumed, including requests that have no Content-Length. */
export async function readTuRequest(request: Request): Promise<TuRequest | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REQUEST_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
    const body: unknown = JSON.parse(raw, (key, value: unknown) => {
      if (/[\uD800-\uDFFF]/u.test(key) || (typeof value === 'string' && /[\uD800-\uDFFF]/u.test(value))) {
        throw Error('Invalid Unicode');
      }
      return value;
    });
    return isTuRequest(body) ? body : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
