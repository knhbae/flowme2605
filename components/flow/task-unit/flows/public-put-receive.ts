/**
 * 공개 Flow → 내 FlowMe, the app side (총괄 11/24). FlowProvider loads this only when the public page kept a put, so none of
 * it is in the first load. The put is claimed first (removed from the device), so a second tab or a remount never puts it
 * twice; then it goes in as 계획 만들기 puts a plan (planPutOps → commitOps), into a folder name not in use yet.
 */
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { planPutOps } from '../../../../lib/flow/task-unit/flow/plan-ops';
import { PUBLIC_PUT_KEY, freeFolderName, parsePublicPut } from '../../../../lib/flow/task-unit/flow/public-put';
import { normalizedFolderTitle } from '../../../../lib/flow/task-unit/model/folders';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

export type PublicPutResult = { count: number; folder: string; firstOpId: string } | { failed: string };
const AGAIN = '공개 페이지에서 다시 넣어 주세요.';

export async function receivePublicPut(store: Pick<TuStore, 'readOnly' | 'getFolders' | 'getTasks' | 'getRepeats' | 'commitOps'>,
  storage: Pick<Storage, 'getItem' | 'removeItem'>, now = Date.now(), today = localToday()): Promise<PublicPutResult | null> {
  let raw: string | null = null;
  try { raw = storage.getItem(PUBLIC_PUT_KEY); if (raw !== null) storage.removeItem(PUBLIC_PUT_KEY); } catch { return null; }
  const kept = parsePublicPut(raw, now);
  if (!kept) return null;
  try {
    const { publicPutText, publicPutRequest } = await import('../../../../lib/flow/task-unit/flow/public-put-request');
    const text = await publicPutText(kept);
    if (!text) return { failed: '넣을 Flow를 찾지 못했어요. ' + AGAIN };
    if (store.readOnly) return { failed: '지금은 읽기 전용이라 넣지 못했어요. ' + AGAIN };
    const taken = (name: string) => store.getFolders().some((f) => !f.deleted_at && !f.parent_id && normalizedFolderTitle(f.title) === normalizedFolderTitle(name));
    const folder = freeFolderName(kept.folderName, taken);
    const { ops, ...result } = planPutOps({ folders: store.getFolders(), tasks: store.getTasks(), repeats: store.getRepeats() }, publicPutRequest(kept, text, today, folder));
    await store.commitOps(ops);
    return { count: result.placed, folder, firstOpId: result.firstOpId };
  } catch {
    return { failed: '넣지 못했어요. ' + AGAIN };
  }
}
