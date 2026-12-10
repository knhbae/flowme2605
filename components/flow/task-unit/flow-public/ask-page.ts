import { askLive, askOfFlow } from '../../../../lib/flow/task-unit/flow/ask';
import { isV14Draft, type FlowPublic, type FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import type { TakeParams } from './route';

const seoulToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/**
 * 부탁 링크 on the page and its preview card (ASK-LINK 5절). One rule (next20 FIX, 12/11): the ask screen shows only when the
 * public answer carries ask (ask:{until}, DB 20261210130000); without it the page is always the ordinary Flow, whatever
 * the address says or how many steps it has (before that DB change an ask link also reads as an ordinary Flow). An ask is
 * 'live' while open and 'off' past its last day, with or without ?ask=1 (Codex 2차 FIX 1). ?ask=1 only matters when the
 * public read gives nothing (link off or missing): then 'off' ("끈 부탁이에요"), else the page's usual not-found.
 * Off shows nothing of the ask, not even its title.
 */
export type AskPageState = 'none' | 'live' | 'off';
export function askPageState(query: TakeParams, flow: FlowPublic | FlowPublicV14 | null, today = seoulToday()): AskPageState {
  if (!flow) return query.ask === '1' ? 'off' : 'none';
  if (!isV14Draft(flow) || !(flow as FlowPublicV14).ask || !askOfFlow(flow as FlowPublicV14)) return 'none';
  return askLive(flow as FlowPublicV14, today) ? 'live' : 'off';
}
