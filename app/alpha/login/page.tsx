import {redirect} from 'next/navigation';
import {AlphaAuthPanel} from '@/components/flow/integrated-poc/AlphaAuthPanel';
import {readAlphaAuthConfig} from '@/lib/flow/integrated-poc/alpha-auth/config';

export const dynamic='force-dynamic';
export const metadata={title:'FlowMe 로그인',robots:{index:false,follow:false},referrer:'no-referrer' as const};
export default function LoginPage(){
  if(process.env.FLOWME_ALPHA_TU!=='enabled')redirect('/alpha');
  return <AlphaAuthPanel config={readAlphaAuthConfig(process.env)} loginOnly privacyContact={process.env.FLOWME_ALPHA_PRIVACY_CONTACT}/>;
}
