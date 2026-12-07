// The command a draft save sends (FlowProvider's 초안 저장). Apart from Author.tsx (the draft editor), which loads with the
// Flow sheet, so the provider on the first screen does not bring the editor with it (fix1 G-02).
import type {OwnedFlow} from '../../../../lib/flow/task-unit/flow/api';
import type {FlowDraft} from '../../../../lib/flow/task-unit/flow/types';
import type {FlowCommand} from './FlowContext';

export function authorCommand(folderId:string,draft:FlowDraft,owned?:Pick<OwnedFlow,'id'|'seq'|'draft'>):FlowCommand{
  if(owned?.draft)return {kind:'draft.save',flowId:owned.id,base:owned.seq,draft};
  return {kind:'draft.create',folderId,draft,...(owned?{flowId:owned.id,base:owned.seq}:{})};
}
