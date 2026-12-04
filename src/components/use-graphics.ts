import { useEffect, useSyncExternalStore } from "react";
import { GraphicsControl, type GraphicsState } from "@/lib/graphics";

let made: GraphicsControl | null = null;

/** The page's one graphics control (lib/graphics.ts), made from the device and the address on first ask. In the browser only. */
export function graphics(): GraphicsControl {
  if (made) return made;
  const params = new URLSearchParams(window.location.search);
  const { hardwareConcurrency, deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  made = new GraphicsControl({
    storage: () => window.localStorage,
    signals: {
      coarse: window.matchMedia("(pointer: coarse)").matches,
      shortSide: Math.min(window.screen.width, window.screen.height),
      cores: hardwareConcurrency ?? null,
      memoryGb: deviceMemory ?? null,
    },
    // The e2e sw lane draws the fixtures on software GL at a few frames a second (e2e/airport/graphics.spec.ts).
    held: params.has("fixture") || params.get("fps") === "hold",
  });
  return made;
}

const ON_SERVER: GraphicsState = { choice: "auto", tier: "high" };
const subscribe = (listener: () => void) => graphics().subscribe(listener);
const read = () => graphics().state;

/** The choice and the tier in force; the page's frames are fed to the control while it judges them. */
export function useGraphics(): GraphicsState {
  const state = useSyncExternalStore(subscribe, read, () => ON_SERVER);
  const watching = state.choice === "auto" && state.tier !== "low";
  useEffect(() => {
    if (!watching) return;
    const control = graphics();
    let frame = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      control.frame(now);
    };
    frame = requestAnimationFrame(tick);
    // Hidden, the page draws nothing: that time is a pause, not slow frames.
    const onVisibility = () => control.restart();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [watching]);
  return state;
}
