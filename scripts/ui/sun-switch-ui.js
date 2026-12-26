/**
 * The sun card's Sunrise/Sunset switch. Each side is a button showing its time; tapping
 * the other side selects it, and tapping the selected side shows or hides seconds.
 */

import {
  getSunView,
  setSunView,
  isSunSecondsShown,
  setSunSecondsShown,
} from "../state/app-state.js";
import { loadSunViewPreference, saveSunViewPreference } from "../services/storage-service.js";
import { closeDeltaTooltips } from "./tooltip-ui.js";
import { setText } from "../utils/dom-utils.js";

const getSides = (dom) => [
  { side: "sunrise", button: dom.sunriseToggle, time: dom.sunriseTimeValue },
  { side: "sunset", button: dom.sunsetToggle, time: dom.sunsetTimeValue },
];

/** Reflect the selected side and seconds state in the DOM. Every element is optional. */
export const renderSunSwitch = (dom) => {
  const view = getSunView();
  if (dom.sunStat) dom.sunStat.dataset.view = view;

  for (const { side, button, time } of getSides(dom)) {
    const selected = side === view;
    const showSeconds = selected && isSunSecondsShown();
    // Times stay blank until the first calculation has provided them.
    if (time?.dataset.wholeMinutes !== undefined) {
      const { wholeMinutes, withSeconds } = time.dataset;
      setText(time, (showSeconds ? withSeconds : wholeMinutes) || "—");
      time.dataset.hasTime = String(Boolean(withSeconds));
    }
    if (!button) continue;
    button.setAttribute("aria-pressed", String(selected));
    button.dataset.seconds = String(showSeconds);
    if (time?.dataset.withSeconds === "") {
      // No event today (polar day or night), so there is nothing to offer.
      button.removeAttribute("title");
    } else if (!selected) {
      button.title = `Show ${side} details`;
    } else {
      button.title = "Show or hide seconds";
    }
  }
};

const handleSideClick = (dom, side, tooltipTargets) => {
  if (getSunView() !== side) {
    setSunView(side);
    setSunSecondsShown(false);
    saveSunViewPreference(side);
    closeDeltaTooltips(tooltipTargets);
  } else if (getSides(dom).find((item) => item.side === side)?.time?.dataset.withSeconds) {
    setSunSecondsShown(!isSunSecondsShown());
  }
  renderSunSwitch(dom);
};

/** Restore the remembered side and wire up both buttons. */
export const initializeSunSwitch = (dom, tooltipTargets = []) => {
  setSunView(loadSunViewPreference());
  setSunSecondsShown(false);
  for (const { side, button } of getSides(dom)) {
    button?.addEventListener("click", () => handleSideClick(dom, side, tooltipTargets));
  }
  renderSunSwitch(dom);
};
