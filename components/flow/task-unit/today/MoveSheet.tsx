import { DateSheet } from '../line/DateSheet';
import styles from './TuToday.module.css';
export function MoveSheet({value, choose, close}: {value: string | null; choose: (day: string | null) => void; close: () => void}) {
  return <div className={styles.overlay} onClick={close}><section className={styles.sheet} role="dialog" aria-label="옮길 날짜"
    onClick={event => event.stopPropagation()}><h2>옮길 날짜</h2>
    <DateSheet value={value} choose={choose} tomorrowFirst />
    <button type="button" onClick={close}>닫기</button>
  </section></div>;
}
