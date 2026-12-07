// 붙여 넣기 규칙 (다음 묶음 A③·G④, 12/8): the notice after pasted lines went in ('이사 준비에 3개를 넣었어요 · 되돌리기') and its
// 되돌리기. The question for more than 10 lines (PasteAsk) loads apart from this, on its first use.
import { pasteDone, pasteUndoOps, type PasteDone } from '../../../../lib/flow/task-unit/actions/paste-lines';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack } from '../today/preview-context';

/** Waits for the line's own save (its edit just ended), at most 2 s. */
function settled(store: TuStore) {
  const flush = (store as Partial<{ flush(): Promise<void> }>).flush;
  return Promise.race([flush ? flush.call(store).catch(() => {}) : undefined, new Promise(done => setTimeout(done, 2000))]);
}

/**
 * 되돌리기 of a paste: the tasks it made go to 휴지통 as one batch, the line's title goes back. A task another device changed
 * since the paste stays (12/8 Codex QA P1-7): '되돌렸어요' · 'N개는 그사이 바뀌어서 남겼어요'.
 */
export async function undoPaste(store: TuStore, done: PasteDone) {
  const ids = [...done.made.map(task => task.id), ...(done.titled ? [done.titled.id] : [])];
  const at = typeof document === 'undefined' ? null : document.activeElement;
  if (typeof HTMLTextAreaElement !== 'undefined' && at instanceof HTMLTextAreaElement && ids.includes(at.dataset.tuTitle ?? '')) at.blur();
  await settled(store);
  const { ops, kept } = pasteUndoOps({ row: id => store.getTask(id), tasks: () => store.getTasks(), device: store.deviceId }, done);
  const left = kept ? kept + '개는 그사이 바뀌어서 남겼어요' : undefined;
  if (!ops.length) { if (left) snack({ text: left }); return; }
  try {
    await store.commitOps(ops);
    snack({ text: '되돌렸어요', ...(left ? { sub: left } : {}), track: ops.map(op => op.id) });
  } catch { snack({ text: '되돌리지 못했어요. 다시 해 주세요.' }); }
}

/** Where the lines went (A③ · G④): '하위 할 일 3개를 넣었어요', '이사 준비에 3개를 넣었어요', '할 일 3개를 넣었어요'. */
export function pasteWords(sub: boolean, folder: string | null): (n: number) => string {
  return n => (sub ? '하위 할 일 ' : folder ? folder + '에 ' : '할 일 ') + n + '개를 넣었어요';
}

/**
 * The notice after the lines went in: '이사 준비에 3개를 넣었어요 · 되돌리기' (`words`: where they went), waiting on 저장 믿음 for
 * the tasks it wrote. `before`: the line's text before the paste (that line keeps its own task). Called once the paste's
 * commit is saved (TuLineList), so each task's seq read here is the one it went in with.
 */
export function pasteNotice(store: TuStore, id: string, words: (n: number) => string) {
  return (ops: readonly TuOp[], before: string) => {
    const done = pasteDone(ops, id, before, task => store.getTask(task)?.seq ?? 0);
    const n = done.made.length + (done.titled ? 1 : 0);
    if (n < 2) return;
    snack({ text: words(n), action: { label: '되돌리기', run: () => { void undoPaste(store, done); } },
      track: [...(done.titled ? [done.titled.id] : []), ...done.made.map(task => task.id)] });
  };
}
