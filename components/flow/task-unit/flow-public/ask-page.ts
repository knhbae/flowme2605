import { askLive, askOfFlow } from '../../../../lib/flow/task-unit/flow/ask';
import { isV14Draft, type FlowPublic, type FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import type { TakeParams } from './route';

const seoulToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/**
 * 부탁 링크 on the page and its preview card (ASK-LINK 5절). The answer's ask (ext.ask, DB 20261210130000 ask:{until}) alone
 * decides (Codex 2차 FIX 1): an ask Flow is 'live' while open and 'off' past its last day, with or without ?ask=1 in the
 * address, so dropping the mark never shows an ended ask. A Flow that is not an ask is 'none'. ?ask=1 only matters when the
 * public read gives nothing (link off or missing): then 'off' ("끈 부탁이에요"), else the page's usual not-found.
 * Off shows nothing of the ask, not even its title.
 */
export type AskPageState = 'none' | 'live' | 'off';
export function askPageState(query: TakeParams, flow: FlowPublic | FlowPublicV14 | null, today = seoulToday()): AskPageState {
  if (!flow) return query.ask === '1' ? 'off' : 'none';
  if (!isV14Draft(flow) || !askOfFlow(flow as FlowPublicV14)) return 'none';
  return askLive(flow as FlowPublicV14, today) ? 'live' : 'off';
}
