function uuid(): string {
  const rng = globalThis.crypto;
  if (typeof rng.randomUUID === 'function') return rng.randomUUID();
  const bytes = rng.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
export const newTaskId = () => 'task-' + uuid();
export const newFolderId = () => 'folder-' + uuid();
export const newOpId = () => 'op-' + uuid();
export const newCmdId = () => 'cmd-' + uuid();
// The wire already treats cmdId as an opaque token. No new field on a task or operation.
export const I3_COMMAND_PREFIX = 'cmd-i3-';
export const newBatchId = () => 'batch-' + uuid();
export const newDeviceId = () => 'device-' + uuid();
export const newConflictId = () => 'conflict-' + uuid();
export const newRepeatId = () => 'repeat-' + uuid();
/** 시간 조각 (model/time-blocks.ts): the id names the block, so a move or resize keeps it. */
export const newTimeBlockId = () => 'block-' + uuid();
export const newMemoId = () => 'memo-' + uuid();
/** 날짜 미정 일정 보관 (model/anchor-series.ts). */
export const newSeriesId = () => 'series-' + uuid();
