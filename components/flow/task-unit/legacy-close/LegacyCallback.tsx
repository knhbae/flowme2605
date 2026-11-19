import {AlphaAuthPanel} from '../../integrated-poc/AlphaAuthPanel';
import type {AlphaAuthConfig} from '../../../../lib/flow/integrated-poc/alpha-auth/config';

export function LegacyCallback({config}:{config:AlphaAuthConfig|null}){
  return <AlphaAuthPanel config={config} callback loginOnly/>;
}
