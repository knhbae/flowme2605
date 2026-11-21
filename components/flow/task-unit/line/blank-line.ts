/** A list's blank line keeps a task id that becomes a real task once typed. Give the list a new blank id when
 * that task is no longer being edited: it is either listed here now, or it was saved elsewhere (a folder or day
 * picked while typing). Keeping the old id would draw the moved task a second time as this list's blank line. */
export function blankNeedsNewId(blank:string,ids:readonly string[],active:string|null,saved:boolean):boolean{
  return active!==blank&&(saved||ids.includes(blank));
}
