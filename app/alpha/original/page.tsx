import {notFound} from 'next/navigation';
import {readAlphaAuthConfig} from '@/lib/flow/integrated-poc/alpha-auth/config';
import {AccountOriginal} from '@/components/flow/task-unit/legacy-close/AccountOriginal';

export const dynamic='force-dynamic';
export const metadata={title:'예전 글 · FlowMe',robots:{index:false,follow:false}};

export default function OriginalPage(){
  if(process.env.FLOWME_ALPHA_TU!=='enabled')notFound();
  return <AccountOriginal config={readAlphaAuthConfig(process.env)}/>;
}
