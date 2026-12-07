// r4 rule 3 + r5 rule 1 (날짜 미정 일정 보관): a folder holding date rules is not deleted until they are turned off; this offers
// it. Loaded only when a folder delete is refused that way (G-02: out of the first load, TaskActions removeFolder).
import { newBatchId, newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

type Hint = { text: string; label: string; run: () => void; dismiss?: () => void };
export function seriesFolderHint(store: TuStore, ids: readonly string[], setHint: (hint: Hint | null) => void, setError: (text: string) => void) {
  const rules = (store.getAnchorSeries?.() ?? []).filter(x => !x.deleted_at && ids.includes(x.id));
  if (!rules.length) return setError('폴더를 지우지 못했습니다.');
  const deleteBatch = newBatchId(), at = Date.now();
  setHint({ text: `이 폴더에 날짜 규칙 ${rules.length}개가 있어요`, label: '규칙 먼저 끄기', dismiss: () => {},
    run: () => {
      setHint(null);
      void store.commitOps(rules.map(x => ({ kind: 'series.delete', id: x.id, opId: newOpId(), at, base: x.seq, deleteBatch }) as TuOp))
        .catch(() => setError('저장하지 못했습니다. 다시 시도해 주세요.'));
    } });
}
