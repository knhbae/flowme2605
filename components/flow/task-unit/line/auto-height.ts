const pending = new Set<HTMLTextAreaElement>();
let frame: number | undefined;

function measure() {
  frame = undefined;
  const fields = [...pending].filter(field => field.isConnected);
  pending.clear();
  for (const field of fields) field.style.height = 'auto';
  const heights = fields.map(field => field.scrollHeight);
  fields.forEach((field, index) => { field.style.height = heights[index] + 'px'; });
}

export function fitText(field: HTMLTextAreaElement) {
  if (globalThis.CSS?.supports('field-sizing', 'content')) return;
  pending.add(field);
  if (frame === undefined) frame = requestAnimationFrame(measure);
}

// Older keyboards and browsers also need to reflow long titles after rotation.
const observed = new WeakMap<HTMLTextAreaElement, number>();
let observer: ResizeObserver | undefined;
export function observeText(field: HTMLTextAreaElement) {
  if (globalThis.CSS?.supports('field-sizing', 'content')) return;
  fitText(field);
  if (typeof ResizeObserver === 'undefined') return;
  observer ??= new ResizeObserver(entries => {
    for (const {target, contentRect} of entries) {
      const area = target as HTMLTextAreaElement;
      if (observed.get(area) === contentRect.width) continue;
      observed.set(area, contentRect.width);
      fitText(area);
    }
  });
  observer.observe(field);
  return () => { observer?.unobserve(field); pending.delete(field); observed.delete(field); };
}
