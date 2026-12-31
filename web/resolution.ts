/** Call `onChange` when the device pixel ratio changes — including
 * changes that fire no resize event: a display's scale changing under
 * a window whose CSS size stays put (dragging between a Retina and a
 * non-Retina display), or a zoom that keeps the CSS size. The
 * resolution media query is re-armed for the new ratio after every
 * change, and the stale query's listener is removed so a later return
 * to an old ratio cannot notify twice. `matchMedia` and `dpr` are
 * injectable for tests. */
export function watchDevicePixelRatio(
  onChange: () => void,
  matchMedia: (query: string) => MediaQueryList = (q) => window.matchMedia(q),
  dpr: () => number = () => window.devicePixelRatio || 1,
): void {
  const ratio = (): number => dpr() || 1;
  let mql = matchMedia(`(resolution: ${ratio()}dppx)`);
  const onFlip = (): void => {
    mql.removeEventListener("change", onFlip);
    mql = matchMedia(`(resolution: ${ratio()}dppx)`);
    mql.addEventListener("change", onFlip);
    onChange();
  };
  mql.addEventListener("change", onFlip);
}
