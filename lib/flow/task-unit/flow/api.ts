import type {AskDoneCount} from './ask-done';
import type {FlowDraft,FlowDraftV14,FlowPublic,PastChoice,TakeChoice} from './types';

export type OwnedFlow={id:string;folderId:string;seq:number;archived:boolean;published:FlowPublic|null;
  draft:(FlowDraft & {versionId:string;number:number;savedAt?:string})|null;
  /** Flow 링크로 보내기 1단계 (12/5): made by link.create, unlisted (검색 비노출). folderId is the folder or task it was sent
   *  from. Its 판 is fixed (no new draft on it: 'link-fixed'); turning it off (flow.withdraw) is for good, a new link is a
   *  new Flow with a new address. */
  link?:true;
  /** 부탁 링크: the link's last day (ext.ask.until, Seoul), for the 보낸 부탁 list; done: its [했어요] presses (the list read
   *  adds them while ASK_DONE_WRITE is on, flowme_tu_ask_done_mine_v1). */
  ask?:{until:string;done?:AskDoneCount}};
export type FlowItem={id:string;kind:'task'|'repeat';stepId:string;createdSeq:number;parentId?:string};
export type FlowImport={id:string;folderId:string;flowId:string;versionId:string;anchor:string|null;pausedAt:string|null;
  pushChoice:'one'|'all'|null;seq:number;undone:boolean;canRepeat:boolean;flow:FlowPublic;items:FlowItem[];
  /** Flow 보내기 F3: placed by the v1.4 rules (이정표 as tasks, linked dates); its dates move with the folder's own edits,
   *  never through import.anchor · import.resume · import.move. */
  v14?:true};
export type FlowOutcome={flowId?:string;versionId?:string;importId?:string;folderId?:string;affected?:number;kept?:number;clamped?:number};
export type FlowState=FlowOutcome & {epoch:number;cursor:number;flows:OwnedFlow[];imports:FlowImport[];folderNames:string[];dayCounts:Record<string,number>};
type FlowRef={flowId:string;base:number};
type ImportRef={importId:string;base:number};
type Take={choice:TakeChoice;folderName:string;today:string};
export type FlowWrite={epoch:number;requestId:string} & (
  {kind:'draft.create';folderId:string;draft:FlowDraft;flowId?:string;base?:number}
  |({kind:'draft.save';draft:FlowDraft}&FlowRef)
  |({kind:'flow.publish';confirmed:true}&FlowRef)
  |({kind:'flow.withdraw'|'draft.discard'}&FlowRef)
  /** Flow 링크로 보내기 1단계: a new unlisted Flow published at once from the send sheet's draft (sourceId: the folder or the
   *  task sent). */
  |{kind:'link.create';firstCut?:true;sourceId:string;draft:FlowDraft|FlowDraftV14;
    /** 부탁 링크 (ASK-LINK v1.1): a one-step link; the server keeps its last day in the version's ext (ext.ask.until). */
    ask?:true}
  /** 첫 판 2 (V5, LINK_SAME_ADDRESS): a live link's new 판 on the same address, its steps the same steps (same ids, same order). */
  |({kind:'link.update';draft:FlowDraft|FlowDraftV14}&FlowRef)
  |({kind:'import.create';firstCut?:true;flowId:string;versionId:string}&Take)
  |({kind:'import.again'}&ImportRef&Take)
  |({kind:'import.anchor'|'import.resume';anchor:string;today:string;all?:true;past?:Record<string,PastChoice>}&ImportRef)
  |({kind:'import.pause'|'import.undo'|'import.restore'|'import.resetPush'}&ImportRef)
  |({kind:'import.move';taskId:string;day:string;today:string;time?:string|null;push:'one'|'all';remember:boolean}&ImportRef));
export type FlowRequest={kind:'list'}|FlowWrite;
export type FlowReply={ok:true;value:FlowState}|{ok:false;reason:string};
