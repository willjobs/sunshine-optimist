// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scanCitiesForMilestones } from "../services/milestone-scanner-service.js";
vi.mock("../services/milestone-scanner-service.js", () => ({ scanCitiesForMilestones: vi.fn() }));
import {
  handleFindMilestoneCities,
  handleInput,
  initLocationController,
  showRecentResults,
} from "./location-controller.js";
import {
  getSuggestionResults,
  isMilestoneScanLoading,
  setMilestoneScanResults,
  resetLocationSearchState,
  setFetchController,
  setRecentLocations,
  setSuggestionResults,
} from "../state/app-state.js";

const buildSearchDom = () => {
  const cityInput = document.createElement("input");
  const resultsPanel = document.createElement("div");
  const resultsList = document.createElement("div");
  const resultsMeta = document.createElement("div");
  const resultsActions = document.createElement("div");
  const clearButton = document.createElement("button");
  resultsPanel.classList.add("is-open");
  cityInput.setAttribute("aria-expanded", "true");
  resultsList.appendChild(document.createElement("div"));
  return { cityInput, resultsPanel, resultsList, resultsMeta, resultsActions, clearButton };
};

beforeEach(() => {
  vi.useFakeTimers();
  resetLocationSearchState();
});

afterEach(() => {
  resetLocationSearchState();
  vi.useRealTimers();
});

describe("location search", () => {
  it("keeps a replacement scan busy when the canceled scan finishes", async () => {
    const dom = buildSearchDom();
    initLocationController(dom, { languageCode: "en", fallbackTimeZone: "UTC" });
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    vi.mocked(scanCitiesForMilestones)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const oldScan = handleFindMilestoneCities();
    const newScan = handleFindMilestoneCities();
    first.resolve([]);
    await oldScan;
    expect(isMilestoneScanLoading()).toBe(true);
    second.resolve([]);
    await newScan;
    expect(isMilestoneScanLoading()).toBe(false);
    setMilestoneScanResults(null);
  });

  it("drops old suggestions as soon as a new query is entered", () => {
    const dom = buildSearchDom();
    initLocationController(dom, { languageCode: "en", fallbackTimeZone: "UTC" });
    setSuggestionResults([{ name: "Paris", latitude: 1, longitude: 2 }]);
    const pendingFetch = new AbortController();
    setFetchController(pendingFetch);

    dom.cityInput.value = "Seattle";
    handleInput();

    expect(pendingFetch.signal.aborted).toBe(true);
    expect(getSuggestionResults()).toEqual([]);
    expect(dom.cityInput.getAttribute("aria-expanded")).toBe("false");
    expect(dom.resultsList.children).toHaveLength(0);
  });

  it("shows the milestone search action without recent cities", () => {
    const dom = buildSearchDom();
    initLocationController(dom, { languageCode: "en", fallbackTimeZone: "UTC" });
    setRecentLocations([]);

    showRecentResults();

    expect(dom.resultsPanel.classList.contains("is-open")).toBe(true);
    expect(dom.resultsActions.textContent).toContain("Find cities with milestones");
    expect(dom.resultsMeta.textContent).toContain("No recent locations yet");
  });
});
