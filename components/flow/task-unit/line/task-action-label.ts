// The blank writer has no task yet. A saved line may also have an empty title.
export function taskActionLabel(title: string | undefined, action: string): string {
  return title === undefined ? action : '「' + (title.trim() || '제목 없음') + '」 ' + action;
}
