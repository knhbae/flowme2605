/** Use printable ASCII for generated keys, including a two-character device suffix. */
const LOW = 32;
const HIGH = 127;
const MAX = 200;

export function keyBetween(before: string | null, after: string | null, deviceSuffix: string): string | null {
  if (!/^[!-~]{2}$/.test(deviceSuffix)) throw new RangeError('deviceSuffix');
  if (before !== null && after !== null && before >= after) return null;
  const a = before ?? '';
  let prefix = '';
  let boundedAbove = after !== null;
  for (let i = 0; i < MAX - deviceSuffix.length; i++) {
    const lo = i < a.length ? a.charCodeAt(i) : LOW;
    if (boundedAbove && i >= after!.length) return null;
    const hi = boundedAbove ? after!.charCodeAt(i) : HIGH;
    if (lo === hi) {
      prefix += String.fromCharCode(lo);
      continue;
    }
    const middle = Math.floor((Math.max(LOW, lo) + Math.min(HIGH, hi)) / 2);
    if (lo < middle && middle < hi) {
      const key = prefix + String.fromCharCode(middle) + deviceSuffix;
      if ((before === null || before < key) && (after === null || key < after)) return key;
    }
    if (i < a.length) {
      prefix += a[i];
      if (lo < hi) boundedAbove = false;
    } else if (boundedAbove && hi > LOW && hi < HIGH) {
      // The space digit is valid after the lower neighbor has ended.
      const key = prefix + String.fromCharCode(LOW) + deviceSuffix;
      if (key.length <= MAX && (before === null || before < key) && key < after!) return key;
      return null;
    } else if (boundedAbove && hi === LOW) {
      // The lower neighbor ended and the upper digit leaves no midpoint.
      // Following the upper prefix may still provide space in its remaining digits.
      prefix += after![i];
    } else return null;
  }
  return null;
}
export function rekey(n: number): string[] {
  if (!Number.isSafeInteger(n) || n < 0 || n > 50_000) throw new RangeError('n');
  const width = 5;
  const space = 36 ** width;
  return Array.from({length: n}, (_, i) => Math.floor((i + 1) * space / (n + 1)).toString(36).padStart(width, '0'));
}
export function compareOrder(a: {sort_key: string; id: string}, b: {sort_key: string; id: string}): number {
  if (a.sort_key !== b.sort_key) return a.sort_key < b.sort_key ? -1 : 1;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}
