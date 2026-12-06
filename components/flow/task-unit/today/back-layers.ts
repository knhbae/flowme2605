import { useEffect, useRef, type RefObject } from 'react';

type Layer = { close: () => void; root?: Element | null };
const layers: Layer[] = [];
const onOpen = new Set<() => void>();
export function onLayerOpen(f: () => void) {
  onOpen.add(f);
  return () => { onOpen.delete(f); };
}

/** Sheets that share a history entry register in opening order, including inline pickers. */
export function openLayer(close: () => void, root?: Element | null) {
  const layer = { close, root };
  layers.push(layer);
  onOpen.forEach(f => f());
  return () => { const i = layers.indexOf(layer); if (i >= 0) layers.splice(i, 1); };
}

/** A history owner can consume its top sheet without closing a sheet behind its screen. */
export function closeTopLayer(owner?: Element) {
  const top = (owner ? layers.filter(layer => layer.root && owner.contains(layer.root)) : layers).at(-1);
  if (!top) return false;
  const fields = top.root?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-back-original]');
  if (fields && Array.from(fields).some(field => field.value !== field.dataset.backOriginal)
      && !window.confirm('아직 저장하지 않은 글을 버리고 닫을까요?')) return true;
  top.close();
  return true;
}

export function useBackLayer(box: RefObject<HTMLElement | null>, close: () => void, active = true) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => active ? openLayer(() => latest.current(), box.current) : undefined, [box, active]);
}
