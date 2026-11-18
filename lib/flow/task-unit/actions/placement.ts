import type { TuPlace } from '../model/store-port';

/** Children inherit these fields from their parent when displayed. Only use this for a newly created row. */
export const inheritedPlacement={do_unit:'none' as const,do_date:null,do_time:null,folder_id:null};
export function newTaskPlace(place:TuPlace):TuPlace {
  return place.parent_id ? {...place,...inheritedPlacement} : place;
}
