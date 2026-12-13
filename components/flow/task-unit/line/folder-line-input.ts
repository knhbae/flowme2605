/** Each folder page owns its active title even while the menu button is taking focus. */
const writers = new WeakMap<Element, () => Promise<void>>();

export function registerFolderInput(page: Element, finish: () => Promise<void>) {
  writers.set(page, finish);
  return () => { if (writers.get(page) === finish) writers.delete(page); };
}

export function finishFolderInput(page: Element | null): Promise<void> {
  return page && writers.get(page)?.() || Promise.resolve();
}
