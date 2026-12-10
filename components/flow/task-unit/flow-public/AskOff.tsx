import s from './ask-receive.module.css';

export { askPageState, type AskPageState } from './ask-page';

/** 부탁 링크 off, missing or past its last day (ask-page.ts askPageState 'off'): nothing of the ask, not even its title. */
export function AskOffPage() {
  return (
    <main className={s.offPage} data-ask-off-page="">
      <p className={s.offBrand}>FlowMe</p>
      <h1 className={s.offTitle}>끈 부탁이에요</h1>
      <p className={s.offText}>보낸 사람이 링크를 껐거나 기간이 지났어요. 부탁한 사람에게 다시 물어봐 주세요.</p>
    </main>
  );
}
