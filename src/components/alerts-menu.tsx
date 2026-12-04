import { alertsMessage } from "@/lib/notify";
import { MENU_HEADING } from "./chrome";
import type { AlertsControl } from "./use-alerts";

const NAME: Record<AlertsControl["state"], string> = {
  on: "Alerts, on",
  off: "Alerts, off",
  blocked: "Alerts, blocked in this browser",
  unsupported: "Alerts, not supported in this browser",
};

/**
 * The alerts, in the menu: what they are and whether they are on, with the one button that turns them on or off
 * (and so the only place the browser is asked for permission). Where the browser blocks or lacks notifications, it
 * says so and offers nothing to press.
 */
export function AlertsMenu({ alerts }: { alerts: AlertsControl }) {
  const { state } = alerts;
  return (
    <div data-alerts={state} role="group" aria-label={NAME[state]} className="flex flex-col gap-1.5">
      <p aria-hidden className={MENU_HEADING}>
        Alerts
      </p>
      <p data-alerts-message aria-live="polite" className="text-sm leading-[1.45] text-ink-2">
        {alertsMessage(state)}
      </p>
      {(state === "on" || state === "off") && (
        <button type="button" onClick={alerts.toggle} className={`min-h-[44px] rounded-full px-4 text-[15px] font-semibold ${state === "on" ? "bg-well text-ink" : "bg-accent text-on-accent"}`}>
          {state === "on" ? "Turn off alerts" : "Turn on alerts"}
        </button>
      )}
    </div>
  );
}
