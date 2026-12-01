import type { TuOp } from '../model/ops';
import { legacyRecordNote, readRecordValues, recordKeys, recordLabel, recordValueText } from '../model/record-extra';
import { extraKeys, extraLabel, readExtraTexts } from '../model/task-extra';
import { linkExportLine, readLinks } from '../model/task-links';

function extraLines(own: unknown): string[] {
  const texts = readExtraTexts(own);
  const lines: string[] = [];
  for (const key of extraKeys()) {
    if (texts[key]) lines.push(`${extraLabel(key)}: ${texts[key]}`);
  }
  for (const link of readLinks(own)) lines.push(linkExportLine(link));
  return lines;
}

function recordLines(rec: unknown): string[] {
  const texts = readRecordValues(rec);
  const lines: string[] = [];
  for (const key of recordKeys()) {
    if (texts[key]) lines.push(`${recordLabel(key)}: ${recordValueText(key, texts[key])}`);
  }
  return lines;
}

/** The user's submitted text can differ from the version held by the server. */
export function submittedDetail(op:TuOp):string|undefined {
  const legacy=legacyRecordNote(op);
  if(legacy!==undefined)return legacy;
  switch(op.kind){
    case 'memo.put': return op.row.body;
    case 'memo.set': return op.value.body;
    case 'task.set':
      if (op.group === 'extra') {
        const lines = extraLines(op.value.own_values);
        return lines.length ? lines.join('\n') : undefined;
      }
      return undefined;
    case 'note.put': {
      const lines = recordLines(op.values);
      return lines.length ? lines.join('\n') : undefined;
    }
    case 'repeat.put':
    case 'repeat.split':
      return [op.row.title,op.row.memo,...(op.row.checklist??[]).map(item=>item.title),...extraLines(op.row.own_values)].filter(Boolean).join('\n');
    case 'occ.put':
      return [op.value.title_snapshot,op.value.memo,...extraLines(op.value.own_values)].filter(Boolean).join('\n') || undefined;
    case 'settings.set': return op.value.displayName;
    default: return undefined;
  }
}
