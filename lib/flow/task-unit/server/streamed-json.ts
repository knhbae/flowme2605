/** Vercel holds a function's whole response up to 4.5 MB and fails a larger one (FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE);
 * a streamed body is exempt. A whole-account reply (backup, legacy archive, a sync page of long memos) can pass that
 * size, so it goes out as a stream of 64 KB parts. The bytes are exactly those of Response.json. */
const PART = 65_536;

export function streamedJson(value: unknown, init: {status?: number; headers?: Record<string, string>} = {}): Response {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) { controller.close(); return; }
      const end = Math.min(at + PART, bytes.length);
      controller.enqueue(bytes.subarray(at, end));
      at = end;
    },
  });
  return new Response(body, {status: init.status ?? 200, headers: {...init.headers, 'Content-Type': 'application/json'}});
}
