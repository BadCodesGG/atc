import { type FocusEvent, useEffect, useRef, useState } from "react";
import { useOverLayer } from "./use-layers";

/**
 * What a small popover over the page needs: open or not, closed by a press outside it, by focus
 * leaving it, and by Back and Escape (which hand the focus back to its button). The caller spreads `rootProps`
 * on the element holding both the button and the panel.
 */
export function usePopover() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  useOverLayer("menu", open, (replaced) => {
    setOpen(false);
    if (!replaced) buttonRef.current?.focus();
  });

  const rootProps = {
    ref: rootRef,
    onBlur: (e: FocusEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    },
  };

  return { open, setOpen, buttonRef, rootProps };
}
