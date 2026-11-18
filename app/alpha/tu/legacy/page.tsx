import {notFound,redirect} from 'next/navigation';
import {closeRequested} from '@/lib/flow/task-unit/legacy-close/gate';
export const dynamic='force-dynamic';
export default function LegacyPage(){
  if(!closeRequested(process.env))notFound();
  redirect('/alpha/tu?legacyRead=1');
}
