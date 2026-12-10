import { askLive, askOfFlow } from '../../../../lib/flow/task-unit/flow/ask';
import { isV14Draft, type FlowPublic, type FlowPublicV14 } from '../../../../lib/flow/task-unit/flow/types';
import type { TakeParams } from './route';

const seoulToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/**
 * 부탁 링크 on the page and its preview card (ASK-LINK 5절): 'none' without the ask mark (?ask=1) or when the Flow is not an
 * ask; 'live' for an ask still open; 'off' when the link is off or missing (the public read gives nothing) or past its last
 * day. Off shows nothing of the ask, not even its title.
 */
export type AskPageState = 'none' | 'live' | 'off';
export function askPageState(query: TakeParams, flow: FlowPublic | FlowPublicV14 | null, today = seoulToday()): AskPageState {
  if (query.ask !== '1') return 'none';
  if (!flow) return 'off';
  if (!isV14Draft(flow) || !askOfFlow(flow as FlowPublicV14)) return 'none';
  return askLive(flow as FlowPublicV14, today) ? 'live' : 'off';
}
