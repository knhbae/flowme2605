export class CannotReachServer extends Error {}
/** A non-retryable HTTP response without a TU receipt. Keep the assigned batch intact. */
export class SaveRefused extends CannotReachServer {}

/** Bounds one request on the client. The server allows 30 s per upstream call, so an open could otherwise keep
 * the loading screen for a minute. A late reply counts as an unreachable server; the caller's own cancel does not. */
export async function withDeadline<T>(start:(signal:AbortSignal)=>Promise<T>,scope:AbortSignal,timeoutMs:number):Promise<T> {
  const controller = new AbortController(), stop = () => controller.abort();
  if(scope.aborted)stop(); else scope.addEventListener('abort', stop, {once:true});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new CannotReachServer('deadline')); }, timeoutMs);
  });
  const work = start(controller.signal);
  work.catch(() => { /* The deadline already answered. */ });
  try { return await Promise.race([work, late]); }
  catch (error) {
    if (controller.signal.aborted && !scope.aborted && !(error instanceof CannotReachServer)) throw new CannotReachServer('deadline', {cause:error});
    throw error;
  } finally { clearTimeout(timer); scope.removeEventListener('abort', stop); }
}
