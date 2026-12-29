/**
 * The write pattern a polite live region needs: a region only
 * announces a *change*, so an identical repeat (two "Lamp off." in a
 * row) stays silent unless the text is cleared between the writes.
 * The element is the host's — main.ts mounts it visually hidden and
 * keeps it mounted so a message that arrives while it is empty is
 * still announced; tests pass a stub.
 */
export function mountAnnouncer(el: { textContent: string }):
    (text: string) => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (text: string): void => {
    el.textContent = "";
    clearTimeout(timer);
    timer = setTimeout(() => { el.textContent = text; }, 0);
  };
}
