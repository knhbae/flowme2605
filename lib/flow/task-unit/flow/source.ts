import type {FlowSource} from './types';

export const SOURCE_KIND_LABEL:Record<FlowSource['kind'],string>={mine:'내가 만든 글',official:'공식 자료',permission:'허락받은 자료'};

/**
 * The source a version is saved and published with (Codex security review P2-2, 11/23). "내가 만든 글" has no name or
 * address field in the editor, so a name or address left over from another kind is dropped instead of going public
 * unseen. The other kinds keep exactly their name and address.
 */
export function cleanSource(source:FlowSource):FlowSource{
  return source.kind==='mine'?{kind:'mine',label:'',url:''}:{kind:source.kind,label:source.label,url:source.url};
}
