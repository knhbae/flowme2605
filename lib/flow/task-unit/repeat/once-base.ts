// r6 원칙 2 (Codex r5 1, r6 확인): the '이번만' memo boxes in 자세히 (the round's and a sub-task's) keep the round version they
// showed when writing started in them. The record is per box and day, not per series: when another device splits the series
// meanwhile, the round moves to the new series, and the save still goes with the version seen then. The server then keeps the
// other device's newer text and this one is held (rejected:exists), never written over it. Nothing looks the version up again
// at save time.
import { seenSeq } from '../store/memory-store';

export type OnceBases = {
  /** Writing starts in a box that shows the server's text: keep the version of the round on screen. */
  see(box: string, day: string, occurrence: { seq: number } | null | undefined): void;
  /** The version kept for this box and day, or undefined when writing has not started in it. */
  base(box: string, day: string): number | undefined;
};

export function onceBaseBook(): OnceBases {
  const kept = new Map<string, number>();
  return {
    see: (box, day, occurrence) => { kept.set(box + '|' + day, seenSeq(occurrence)); },
    base: (box, day) => kept.get(box + '|' + day),
  };
}
