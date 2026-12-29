import { type FocusEvent, type PointerEvent, useCallback, useEffect, useRef } from "react";

/**
 * One highlight for a row of links. It lies under the link that is pointed at or has keyboard
 * focus, and goes back to the current page's link afterwards. Coming from nothing it appears in
 * place; it slides only when it was already somewhere.
 *
 * Links carry `data-glide`. `home` is any value that changes when the current link does. The
 * highlight is written straight to the element, because it follows the pointer.
 */
export function useGlide<Row extends HTMLElement, Light extends HTMLElement>(home: unknown) {
  const row = useRef<Row>(null);
  const light = useRef<Light>(null);
  const on = useRef<Element | null>(null);

  const to = useCallback((el: Element | null | undefined, still = false) => {
    const l = light.current;
    if (!l) return;
    on.current = el ?? null;
    if (!(el instanceof HTMLElement)) {
      l.style.opacity = "0";
      return;
    }
    const fresh = still || l.style.opacity !== "1";
    l.style.transitionProperty = fresh ? "opacity" : "";
    l.style.width = `${el.offsetWidth}px`;
    l.style.height = `${el.offsetHeight}px`;
    l.style.transform = `translate(${el.offsetLeft}px, ${el.offsetTop}px)`;
    // Reading the size applies the jump before the next move is animated.
    if (fresh) void l.offsetWidth;
    l.style.opacity = "1";
  }, []);

  const rest = useCallback(() => to(row.current?.querySelector("[aria-current]")), [to]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `home` says that the current link changed
  useEffect(() => {
    rest();
    // The row changes size when the font arrives and when the bar does.
    const sizes = new ResizeObserver(() => to(on.current, true));
    if (row.current) sizes.observe(row.current);
    return () => sizes.disconnect();
  }, [home, rest, to]);

  const linkOf = (target: EventTarget) =>
    target instanceof Element ? target.closest("[data-glide]") : null;

  return {
    row,
    light,
    follow: {
      onPointerOver: (e: PointerEvent) => {
        if (e.pointerType === "touch") return;
        const link = linkOf(e.target);
        if (link) to(link);
        else rest();
      },
      onPointerLeave: rest,
      onFocus: (e: FocusEvent) => {
        if (e.target.matches(":focus-visible")) to(linkOf(e.target));
      },
      onBlur: rest,
    },
  };
}
