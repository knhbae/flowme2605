import type {FlowSource} from './types';
import {LOOPA_CREATOR,channelUrl} from './loopa';

export const SOURCE_KIND_LABEL:Record<FlowSource['kind'],string>={mine:'내가 만든 글',official:'공식 자료',permission:'허락받은 자료'};

/** Exactly one of the three kind strings; any other value, string or not, is not a source kind (Codex r2). */
export function isSourceKind(kind:unknown):kind is FlowSource['kind']{
  return typeof kind==='string'&&Object.hasOwn(SOURCE_KIND_LABEL,kind);
}

/**
 * The source a version is saved and published with (Codex security review P2-2, 11/23). "내가 만든 글" has no name or
 * address field in the editor, so a name or address left over from another kind is dropped instead of going public
 * unseen. Only the two kinds that show a name and an address keep them; anything else is saved as "내가 만든 글" with
 * neither (r2: a non-string kind can never carry them through).
 */
export function cleanSource(source:FlowSource,channel:boolean=LOOPA_CREATOR):FlowSource{
  const kind:unknown=source.kind;
  if(kind==='official'||kind==='permission')return {kind,label:source.label,url:source.url};
  // 따라 하기 고리 A (a, LOOPA_CREATOR): the send sheet now has a 채널 field for "내가 만든 글", so its one https address is kept
  // (no name); the manager's confirm shows it through this same function. Switch off: dropped as before.
  return {kind:'mine',label:'',url:channel&&kind==='mine'&&typeof source.url==='string'?channelUrl(source.url)??'':''};
}
