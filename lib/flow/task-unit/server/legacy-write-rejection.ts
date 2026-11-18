type OwnerCall = (path: string, payload: object, signal?: AbortSignal) => Promise<Response>;

// If legacy SQL erased the trigger's SQLSTATE, require both a blocking guard
// and an absent receipt for this exact request under the original caller's token.
async function confirmedLegacyRejection(
  call: OwnerCall, requestId: string, migrationEnabled: boolean, checkGlobal: boolean,
): Promise<boolean> {
  try {
    const signal = AbortSignal.timeout(2500);
    let closed=false;
    if(checkGlobal){
      try{
        const status=await call('/rest/v1/rpc/flowme_tu_legacy_closed_v1',{},signal);
        closed=status.ok&&(await status.json())===true;
      }catch{/* The existing account-specific proof is still available. */}
    }
    if(!closed){
      const status = await call('/rest/v1/rpc/flowme_tu_migrate_read_v1', {action:'legacy-write-state'},signal);
      if (!status.ok) return false;
      const state = await status.json();
      if (state?.ok !== true || Object.keys(state).length !== 2
        || !(state.value === 'guard-unavailable' || migrationEnabled && state.value === 'moved')) return false;
    }
    const lookup = await call('/rest/v1/rpc/flowme_alpha_lookup_v1', {request_id:requestId},signal);
    if (!lookup.ok) return false;
    const receipt = await lookup.json();
    return receipt?.ok === true && receipt.value === null && Object.keys(receipt).length === 2;
  } catch {
    return false;
  }
}

export async function readLegacyWriteReply(
  response: Response, call: OwnerCall, requestId: string, env: Record<string,string|undefined>,
  readSuccess: (response:Response)=>Promise<unknown> = reply=>reply.json(),
): Promise<unknown> {
  if (response.status === 401 || response.status === 403) return {ok:false,reason:'unauthenticated'};
  const value = response.ok ? await readSuccess(response) : await response.json().catch(()=>null);
  if (value && typeof value === 'object' && !('ok' in value) && 'code' in value && value.code === 'TU005') return {ok:false,reason:'invalid'};
  const reason = value && typeof value === 'object' && 'ok' in value && value.ok === false
    && 'reason' in value && Object.keys(value).length === 2 ? value.reason : null;
  if (reason === 'TU005' || reason === 'legacy-guard-unavailable') return {ok:false,reason:'invalid'};
  const collapsed = reason === 'unavailable';
  if (response.ok && !collapsed) return value;
  const enabled = env.FLOWME_ALPHA_TU === 'enabled';
  // The trigger remains installed even if the TU screen is disabled. An explicit
  // unavailable reply from SQL can therefore need the permission check in either mode.
  const blocked = (enabled || response.ok && collapsed)
    && await confirmedLegacyRejection(call, requestId, enabled, enabled && env.FLOWME_ALPHA_TU_LEGACY_CLOSE === 'approved');
  return {ok:false,reason:blocked?'invalid':'unavailable'};
}
