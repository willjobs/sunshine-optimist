// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scanCitiesForMilestones } from "../services/milestone-scanner-service.js";
vi.mock("../services/milestone-scanner-service.js", () => ({ scanCitiesForMilestones: vi.fn() }));
vi.mock("../services/geocoding-service.js", async (importOriginal) => ({
  ...(await importOriginal()),
  fetchDefaultLocationData: vi.fn(),
  searchCities: vi.fn(),
}));
vi.mock("../services/reverse-geocode-service.js", () => ({
  fetchReverseGeocodeLocation: vi.fn(),
}));
import {
  DEFAULT_LOCATION,
  fetchDefaultLocationData,
  searchCities,
} from "../services/geocoding-service.js";
import { fetchReverseGeocodeLocation } from "../services/reverse-geocode-service.js";
import {
  dismissLocationSearch,
  handleFindMilestoneCities,
  handleInput,
  handleSearchFocus,
  initLocationController,
  initializeLocation,
  selectResult,
  showRecentResults,
} from "./location-controller.js";
import {
  getSuggestionResults,
  getActiveLocation,
  isMilestoneScanLoading,
  setMilestoneScanResults,
  resetLocationSearchState,
  setFetchController,
  setRecentLocations,
  setSuggestionResults,
  setActiveLocation,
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
  setActiveLocation(null);
  window.localStorage.clear();
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  resetLocationSearchState();
  vi.useRealTimers();
});

describe("location search", () => {
  it("keeps visible suggestions when startup resolves and applies the default when the draft is dismissed", async () => {
    const dom = buildSearchDom();
    initLocationController(dom, {});
    const startup = Promise.withResolvers();
    const seattle = {
      ...DEFAULT_LOCATION,
      name: "Seattle",
      admin1: "Washington",
      timezone: "America/Los_Angeles",
    };
    vi.mocked(fetchDefaultLocationData).mockReturnValueOnce(startup.promise);
    vi.mocked(searchCities).mockResolvedValueOnce([seattle]);
    initializeLocation();

    dom.cityInput.value = "Seattle";
    handleInput();
    await vi.advanceTimersByTimeAsync(250);
    expect(getSuggestionResults()).toEqual([seattle]);
    startup.resolve(DEFAULT_LOCATION);
    await startup.promise;
    expect(dom.cityInput.value).toBe("Seattle");
    expect(getSuggestionResults()).toEqual([seattle]);

    dismissLocationSearch();
    expect(dom.cityInput.value).toBe("Boston, MA");
    expect(getActiveLocation()).toBe(DEFAULT_LOCATION);
  });

  it("allows initialization when the input received focus without an edit", async () => {
    const dom = buildSearchDom();
    initLocationController(dom, {});
    const startup = Promise.withResolvers();
    vi.mocked(fetchDefaultLocationData).mockReturnValueOnce(startup.promise);
    initializeLocation();
    handleSearchFocus();
    startup.resolve(DEFAULT_LOCATION);
    await startup.promise;
    expect(dom.cityInput.value).toBe("Boston, MA");
  });

  it("discards a stored GPS name lookup superseded by editing the selected city", async () => {
    const dom = buildSearchDom();
    initLocationController(dom, {});
    const lookup = Promise.withResolvers();
    vi.mocked(fetchReverseGeocodeLocation).mockReturnValueOnce(lookup.promise);
    const stored = {
      ...DEFAULT_LOCATION,
      name: "Current Location",
      admin1: "",
      country: "",
      country_code: "",
      isCurrent: true,
    };
    selectResult(stored, { persist: false });
    dom.cityInput.value = "Seattle";
    handleInput();
    lookup.resolve({ ...stored, name: "Boston" });
    await lookup.promise;
    expect(dom.cityInput.value).toBe("Seattle");
    dismissLocationSearch();
    expect(dom.cityInput.value).toBe("Current Location");
    expect(getActiveLocation()).toBe(stored);
  });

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
