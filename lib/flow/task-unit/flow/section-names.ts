// The 묶음 names a v1.4 Flow's tasks take (flow/take-v14: own_values.section), read again by the folder screen for the repeats
// of that Flow (v14-view importedRepeatSections), so both give a 묶음 the same name.
import type { FlowSectionDef } from './types';

/** The 묶음 names as keys, each made unique ('짐', '짐 2'), by the draft's 묶음 key. */
export function sectionNames(draft: { sections?: readonly FlowSectionDef[] }): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<string>();
  for (const sec of draft.sections ?? []) {
    const base = sec.label.trim().slice(0, 100) || '묶음';
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base.slice(0, 95)} ${n}`;
    used.add(name);
    out.set(sec.key, name);
  }
  return out;
}
