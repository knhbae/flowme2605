import {isTuOpenResult} from '../model/wire';

type OwnerCall = (path: string, payload: object) => Promise<Response>;

// The old writer can collapse its trigger exception into "unavailable". The same
// token must prove both a completed migration and absence of this write receipt.
export async function confirmedMovedRejection(
  call: OwnerCall, requestId: string, checkGlobal=false,
): Promise<boolean> {
  try {
    let closed=false;
    if(checkGlobal){
      try{
        const status=await call('/rest/v1/rpc/flowme_tu_legacy_closed_v1',{});
        closed=status.ok&&(await status.json())===true;
      }catch{/* The existing account-specific proof is still available. */}
    }
    if(!closed){
      const opened = await call('/rest/v1/rpc/flowme_tu_open_v1', {});
      if (!opened.ok) return false;
      const state: unknown = await opened.json();
      if (!isTuOpenResult(state) || !state.ok || !state.value.exists || state.value.state !== 'moved') return false;
    }
    const lookup = await call('/rest/v1/rpc/flowme_alpha_lookup_v1', {request_id:requestId});
    if (!lookup.ok) return false;
    const receipt = await lookup.json();
    return receipt?.ok === true && receipt.value === null && Object.keys(receipt).length === 2;
  } catch {
    return false;
  }
}
