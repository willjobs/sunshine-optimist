// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initializeSunSwitch, renderSunSwitch } from "./sun-switch-ui.js";
import { getSunView, setSunView, setSunSecondsShown } from "../state/app-state.js";

const STORAGE_KEY = "sunshine-optimist:sun-view";

const makeTime = (wholeMinutes, withSeconds) => {
  const time = document.createElement("span");
  Object.assign(time.dataset, { wholeMinutes, withSeconds });
  return time;
};

const makeDom = () => ({
  sunStat: document.createElement("div"),
  sunriseToggle: document.createElement("button"),
  sunsetToggle: document.createElement("button"),
  sunriseTimeValue: makeTime("7:18 AM", "7:18:40 AM"),
  sunsetTimeValue: makeTime("4:34 PM", "4:34:43 PM"),
});

const times = (dom) => [dom.sunriseTimeValue.textContent, dom.sunsetTimeValue.textContent];

describe("sunrise/sunset switch", () => {
  beforeEach(() => {
    localStorage.clear();
    setSunView("sunset");
    setSunSecondsShown(false);
  });

  it("selects sunset by default and never disables a side", () => {
    const dom = makeDom();
    initializeSunSwitch(dom);
    expect(dom.sunStat.dataset.view).toBe("sunset");
    expect(dom.sunsetToggle.getAttribute("aria-pressed")).toBe("true");
    expect(dom.sunriseToggle.getAttribute("aria-pressed")).toBe("false");
    expect(dom.sunriseToggle.title).toBe("Show sunrise details");
    expect(dom.sunsetToggle.title).toBe("Show or hide seconds");
    expect([dom.sunriseToggle.disabled, dom.sunsetToggle.disabled]).toEqual([false, false]);
  });

  it("shows seconds only after a second tap, and clears them on switching", () => {
    const dom = makeDom();
    initializeSunSwitch(dom);
    dom.sunsetToggle.click();
    expect(times(dom)).toEqual(["7:18 AM", "4:34:43 PM"]);
    dom.sunriseToggle.click();
    expect(times(dom)).toEqual(["7:18 AM", "4:34 PM"]);
    dom.sunriseToggle.click();
    expect(times(dom)).toEqual(["7:18:40 AM", "4:34 PM"]);
    dom.sunsetToggle.click();
    expect(times(dom)).toEqual(["7:18 AM", "4:34 PM"]);
  });

  it("remembers the selected side and ignores unknown stored values", () => {
    const dom = makeDom();
    initializeSunSwitch(dom);
    dom.sunriseToggle.click();
    expect(localStorage.getItem(STORAGE_KEY)).toBe("sunrise");

    initializeSunSwitch(makeDom());
    expect(getSunView()).toBe("sunrise");
    localStorage.setItem(STORAGE_KEY, "noon");
    initializeSunSwitch(makeDom());
    expect(getSunView()).toBe("sunset");
  });

  it("still switches when storage is unavailable", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const blocked = () => {
      throw new Error("blocked");
    };
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    const dom = makeDom();
    initializeSunSwitch(dom);
    dom.sunriseToggle.click();
    expect(dom.sunStat.dataset.view).toBe("sunrise");
    getItem.mockRestore();
    setItem.mockRestore();
    warn.mockRestore();
  });

  it("shows a dash without a sun event, where a second tap does nothing", () => {
    const dom = { ...makeDom(), sunsetTimeValue: makeTime("", "") };
    initializeSunSwitch(dom);
    dom.sunsetToggle.click();
    expect(dom.sunsetTimeValue.textContent).toBe("—");
    expect(dom.sunsetToggle.dataset.seconds).toBe("false");
    expect(dom.sunsetToggle.hasAttribute("title")).toBe(false);
  });

  it("closes open tooltips when switching", () => {
    const tooltip = document.createElement("span");
    tooltip.classList.add("is-tooltip-open");
    const dom = makeDom();
    initializeSunSwitch(dom, [tooltip]);
    dom.sunriseToggle.click();
    expect(tooltip.classList.contains("is-tooltip-open")).toBe(false);
  });

  it("tolerates missing elements", () => {
    expect(() => renderSunSwitch({})).not.toThrow();
  });
});
