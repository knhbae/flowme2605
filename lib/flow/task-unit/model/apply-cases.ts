/** Shared synthetic scenarios. The adapter only sends an ordinary authenticated apply request.
 * Each invocation uses fresh IDs; the caller owns cleanup of attempted task IDs, including on failure.
 */
import { addDays } from '../compute/dates';
import { newBatchId, newCmdId, newDeviceId, newOpId, newTaskId } from './ids';
import type { TuBatch, TuOp, TuOutcome, TuRejectReason, TuSetGroup } from './ops';
import type { TuConflict, TuDayRecord, TuGroupValues, TuTask } from './types';
import type { TuApplyResult, TuApplyValue } from './wire';

export type TuApplyCaseAdapter = {
  apply(batch: TuBatch): Promise<TuApplyResult>;
  epoch: number;
  cursor: number;
  now?: () => number;
  onTaskId?(id: string): void;
};
const DAY = '2099-04-19';
function expect(ok: unknown, field: string): asserts ok {
  if (!ok) throw new Error('TU scenario mismatch: ' + field);
}
class Scenario {
  readonly task = newTaskId();
  readonly a = newDeviceId();
  readonly b = newDeviceId();
  readonly tasks = new Map<string, TuTask>();
  readonly records = new Map<string, TuDayRecord>();
  conflicts: TuConflict[] = [];
  seq: number;
  constructor(readonly api: TuApplyCaseAdapter) { this.seq = api.cursor; }
  now() { return (this.api.now ?? Date.now)(); }
  today() { return new Date(this.now()).toISOString().slice(0,10); }
  put(id = this.task, day = DAY, parent_id: string | null = null): TuOp {
    this.api.onTaskId?.(id);
    return {kind:'task.put',id,opId:newOpId(),at:this.now(),row:{title:'합성 할 일',do_unit:'day',do_date:day,sort_key:'K1',parent_id}};
  }
  set<G extends TuSetGroup>(group: G, value: TuGroupValues[G], base: number, id = this.task, at = this.now()): TuOp {
    return {kind:'task.set', opId:newOpId(), id, group, value, at, base} as TuOp;
  }
  title(v: string, base: number, id = this.task) { return this.set('title', {title:v}, base, id); }
  del(base: number, id = this.task): TuOp { return {kind:'task.delete',opId:newOpId(),id,at:this.now(),base,deleteBatch:newCmdId()}; }
  move(day: string, base: number, today = this.today(), undoOf?: string): TuOp {
    return {kind:'task.move',opId:newOpId(),id:this.task,base,at:this.now(),today,to:{do_unit:'day',do_date:day,do_time:null},
      sort_key:'K2', ...(undoOf ? {undoOf} : {})};
  }
  resolved(id: string, choose: 'kept'|'other'): TuOp {
    return {kind:'conflict.resolve',opId:newOpId(),id,at:this.now(),choose,otherDevice:this.b};
  }
  row(id = this.task) { const row = this.tasks.get(id); expect(row, 'task row'); return row; }
  open() { return this.conflicts.filter(c => c.entity_id === this.task); }
  async batch(deviceId: string, commands: TuOp[][], outcomes: TuOutcome[], reason?: TuRejectReason): Promise<TuApplyValue> {
    const batch: TuBatch = {schema:'flowme-tu-batch/1',epoch:this.api.epoch,deviceId,batchId:newBatchId(),cursor:this.seq,
      commands:commands.map(ops => ({cmdId:newCmdId(),ops}))};
    const r = await this.api.apply(batch);
    expect(r.ok, 'apply envelope');
    const v = r.value;
    expect(v.results.length === outcomes.length, 'result count');
    const ops = commands.flat();
    v.results.forEach((result,i) => {
      expect(result.opId === ops[i].opId && result.result === outcomes[i], 'result #' + i + ' expected ' + outcomes[i]);
      if (result.result === 'rejected' && reason) expect(result.reason === reason,'rejection reason');
    });
    expect(v.changed, 'changed rows for scoped scenario');
    for (const row of v.changed.tasks) this.tasks.set(row.id,row);
    for (const record of v.changed.dayRecords) this.records.set(record.task_id + '|' + record.day,record);
    this.conflicts = v.conflicts;
    this.seq = v.seq;
    return v;
  }
  send(device: string, op: TuOp, result: TuOutcome = 'applied', reason?: TuRejectReason) {
    return this.batch(device, [[op]], [result], reason);
  }
  async seed(day = DAY) { await this.send(this.a,this.put(this.task,day)); return this.seq; }
  async collide() {
    const base = await this.seed();
    await this.send(this.a,this.title('기기 가',base));
    await this.send(this.b,this.title('기기 나',base),'conflict');
    expect(this.open().length === 1,'one conflict');
    return base;
  }
}
export type TuApplyCase = { id: string; run(api: TuApplyCaseAdapter): Promise<void> };
function scenario(id: string, steps: (s: Scenario) => Promise<void>): TuApplyCase {
  return { id, run: async api => steps(new Scenario(api)) };
}
export const TU_APPLY_CASES: readonly TuApplyCase[] = [
  scenario('U-06',async s => {
    const base = await s.seed();
    await s.send(s.a,s.title('첫 글',base)); await s.send(s.a,s.title('두 번째 글',base));
    expect(s.row().title === '두 번째 글' && !s.open().length,'same-device edits');
  }),
  scenario('U-07',async s => {
    await s.collide();
    const c = s.open()[0];
    expect(s.row().title === '기기 가' && 'title' in c.kept && c.kept.title === '기기 가','kept title');
    expect(c.other.length === 1 && c.other[0].d === s.b && 'title' in c.other[0].v && c.other[0].v.title === '기기 나','other title');
  }),
  scenario('U-08',async s => {
    await s.collide();
    const id = s.open()[0].id;
    for (const t of ['나 하나','나 둘','나 셋']) await s.send(s.b,s.title(t,s.seq),'conflict');
    const c = s.open()[0];
    expect(s.open().length === 1 && c.id === id && c.other.length === 1 && 'title' in c.other[0].v && c.other[0].v.title === '나 셋','last competing edit');
  }),
  scenario('U-09',async s => {
    const base = await s.collide();
    await s.send(s.a,s.title('남긴 글 수정',base));
    const c = s.open()[0];
    expect(s.row().title === '남긴 글 수정' && 'title' in c.kept && c.kept.title === s.row().title,'updated kept');
  }),
  scenario('U-10',async s => {
    const base = await s.seed();
    await s.send(s.a,s.title('제목 수정',base));
    await s.send(s.b,s.set('done',{status:'done',percent:100,done_on:s.today()},base));
    expect(s.row().title === '제목 수정' && s.row().status === 'done' && !s.open().length,'independent groups');
  }),
  scenario('U-11',async s => {
    const base = await s.seed();
    const now = s.now();
    const done = {status:'done' as const,percent:100,done_on:s.today()};
    const open = {status:'open' as const,percent:0,done_on:null};
    await s.send(s.a,s.set('done',done,base,s.task,now - 1000));
    await s.send(s.b,s.set('done',open,base,s.task,now - 2000),'kept-other');
    await s.send(s.b,s.set('done',open,base,s.task,now + 86_400_000));
    expect(s.row().status === 'open' && s.row().groups.done!.t < now + 86_400_000,'future stamp capped');
  }),
  scenario('U-12',async s => {
    const base = await s.seed();
    await s.send(s.a,s.title('지우기 전 수정',base)); await s.send(s.b,s.del(base),'kept-other');
    expect(s.row().deleted_at === null,'newer edit survives delete');
    const base2 = s.seq;
    await s.send(s.b,s.del(base2)); await s.send(s.a,s.title('지운 뒤 수정',base2),'revived');
    expect(s.row().deleted_at === null && s.row().title === '지운 뒤 수정','revived edit');
  }),
  scenario('U-13',async s => {
    const child = newTaskId();
    await s.seed(); await s.send(s.a,s.put(child,DAY,s.task)); await s.send(s.a,s.del(s.seq));
    await s.send(s.b,s.title('자식 수정',s.seq,child),'revived');
    expect(s.row().deleted_at === null && s.row(child).deleted_at === null && s.row(child).title === '자식 수정','ancestor revival');
  }),
  scenario('U-14',async s => {
    await s.seed();
    const op = s.title('같은 작업',s.seq);
    const first = await s.send(s.a,op); const again = await s.send(s.a,op);
    expect(first.seq === again.seq && !again.changed!.tasks.length && s.row().title === '같은 작업','receipt replay');
  }),
  scenario('U-15',async s => {
    await s.seed();
    const op = s.title('첫 내용',s.seq); await s.send(s.a,op);
    const seq = s.seq;
    await s.send(s.a,{...s.title('다른 내용',seq),opId:op.opId},'rejected','idempotency-conflict');
    expect(s.seq === seq && s.row().title === '첫 내용','receipt payload mismatch');
  }),
  scenario('U-16',async s => {
    const base = await s.seed();
    await s.batch(s.a, [[s.title('첫 명령',base)], [s.title('취소할 글',base),s.set('folder',{folder_id:'missing-' + newTaskId()},base)],
      [s.set('memo',{memo:'셋째 명령'},base)]], ['applied','rejected','rejected','applied'],'folder-missing');
    expect(s.row().title === '첫 명령' && s.row().memo === '셋째 명령' && s.row().seq === base + 2 && s.seq === base + 2,'atomic rollback sequence');
  }),
  scenario('U-17',async s => {
    const today = s.today(), tomorrow = addDays(today,1), later = addDays(today,2), past = addDays(today,-3);
    await s.seed(today);
    await s.send(s.a,s.move(tomorrow,s.seq));
    const first = s.records.get(s.task + '|' + today);
    expect(first?.moved_to === tomorrow && first.late_days === null && s.row().postpone_count === 1,'today move');
    await s.send(s.a,s.move(later,s.seq)); expect(!s.records.has(s.task+'|'+tomorrow) && s.row().postpone_count === 1,'future move');
    await s.send(s.a,s.move(past,s.seq)); await s.send(s.a,s.move(today,s.seq));
    expect(s.records.get(s.task + '|' + past)?.late_days === 3 && s.row().postpone_count === 2,'late move');
    await s.send(s.a,s.move(tomorrow,s.seq,tomorrow));
    await s.send(s.a,s.move(later,s.seq,later),'rejected','today');
  }),
  scenario('U-18',async s => {
    const today = s.today();
    await s.seed(today);
    const original = s.row();
    const op = s.move(addDays(today,1),s.seq);
    await s.send(s.a,op);
    await s.send(s.a,s.move(today,s.seq,today,op.opId));
    expect(s.row().do_date === original.do_date && s.row().sort_key === original.sort_key && s.row().postpone_count === original.postpone_count,'move undo');
    expect(s.records.get(s.task+'|'+today)?.deleted_at != null,'record removal propagated');
    await s.send(s.a,s.move(today,s.seq,today,op.opId),'rejected','undo-missing');
  }),
  scenario('U-19',async s => {
    const other = newTaskId();
    await s.seed(); await s.send(s.a,s.put(other));
    const parent = (id: string, pid: string) => s.set('parent',{parent_id:pid,sort_key:'K1'},s.seq,id);
    await s.send(s.a,parent(s.task,s.task),'rejected','parent-cycle');
    await s.send(s.a,parent(s.task,newTaskId()),'rejected','parent-missing');
    await s.send(s.a,parent(s.task,other)); await s.send(s.a,parent(other,s.task),'rejected','parent-cycle');
    expect(s.row().parent_id === other && s.row(other).parent_id === null,'acyclic parent chain');
  }),
  scenario('U-20',async s => {
    const base = await s.collide();
    const first = s.open()[0].id;
    await s.send(s.a,s.resolved(first,'kept')); await s.send(s.a,s.resolved(first,'other'),'noop');
    expect(!s.open().length && s.row().title === '기기 가','resolve kept');
    await s.send(s.b,s.title('고를 글',base),'conflict');
    const second = s.open()[0].id;
    await s.send(s.a,s.resolved(second,'other')); await s.send(s.a,s.resolved(second,'kept'),'noop');
    expect(!s.open().length && s.row().title === '고를 글','resolve other');
  }),
];
