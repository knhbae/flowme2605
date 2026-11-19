/** Stable representation of the validated JSON wire value, including large migration ledgers. */
export function migrationText(value:unknown):string {
  return JSON.stringify(value,(_key,part)=>part && typeof part==='object' && !Array.isArray(part)
    ? Object.fromEntries(Object.keys(part).sort().map(key=>[key,part[key]])) : part);
}
