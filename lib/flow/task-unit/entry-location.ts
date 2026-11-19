import {parseProgramLocation} from '../integrated-poc/navigation';
import {hasAlphaAuthFragment} from '../integrated-poc/alpha-auth/config';

/** Fragments never reach the server. Only an actual old-app destination follows the old editor. */
export function legacyBookmarkTarget(hash:string,search:string){
  if(!hash)return null;
  if(hasAlphaAuthFragment(hash))return '/auth/callback';
  const place=parseProgramLocation(hash);
  if(hash!=='#flowme/space'&&place.view==='space'&&place.id===undefined)return null;
  return '/alpha/old'+search+hash;
}
