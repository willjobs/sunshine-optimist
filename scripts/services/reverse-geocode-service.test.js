// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fetchReverseGeocodeLocation } from "./reverse-geocode-service.js";
import { clearReverseGeocodeCache } from "../state/app-state.js";
import { RequestTimeoutError } from "./fetch-service.js";

beforeEach(() => {
  clearReverseGeocodeCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("reverse-geocode-service", () => {
  it("does not let an invalidated lookup overwrite a newer result", async () => {
    const old = Promise.withResolvers();
    const response = (name) => ({ ok: true, json: async () => ({ locality: name }) });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(response("New"))
    );
    const location = { latitude: 1, longitude: 2 };
    const pending = fetchReverseGeocodeLocation(location);
    clearReverseGeocodeCache();
    await fetchReverseGeocodeLocation(location);
    old.resolve(response("Old"));
    await pending;
    expect((await fetchReverseGeocodeLocation(location)).name).toBe("New");
  });

  it("keeps language and location metadata distinct at identical coordinates", async () => {
    vi.stubGlobal("fetch", async (url) => ({
      ok: true,
      json: async () => ({ locality: url.includes("localityLanguage=de") ? "München" : "Munich" }),
    }));
    const location = { latitude: 48, longitude: 11, timezone: "UTC" };
    await fetchReverseGeocodeLocation(location, "en");
    expect((await fetchReverseGeocodeLocation(location, "de")).name).toBe("München");
    const current = { ...location, timezone: "Europe/Berlin", isCurrent: true };
    expect(await fetchReverseGeocodeLocation(current, "en")).toMatchObject(current);
  });

  it("returns null for invalid coordinates", async () => {
    const result = await fetchReverseGeocodeLocation(null);
    expect(result).toBe(null);
  });

  it("caches reverse geocode responses", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        locality: "Test City",
        principalSubdivision: "Test State",
        countryName: "Testland",
        countryCode: "TL",
        latitude: 1,
        longitude: 2,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const location = { latitude: 1, longitude: 2, timezone: "UTC" };
    const first = await fetchReverseGeocodeLocation(location, "en");
    const second = await fetchReverseGeocodeLocation(location, "en");

    expect(first?.name).toBe("Test City");
    expect(second?.name).toBe("Test City");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("preserves current-location provenance when resolving its name", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ locality: "Seattle", latitude: 47.6062, longitude: -122.3321 }),
      })
    );

    const resolved = await fetchReverseGeocodeLocation({
      name: "Current Location",
      latitude: 47.6062,
      longitude: -122.3321,
      timezone: "America/Los_Angeles",
      isCurrent: true,
    });

    expect(resolved).toMatchObject({ name: "Seattle", isCurrent: true });
  });

  it("keeps concurrent requests isolated by coordinate key", async () => {
    let resolveFirstRequest;
    let resolveSecondRequest;

    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstRequest = () =>
              resolve({
                ok: true,
                json: async () => ({
                  locality: "Location One",
                  principalSubdivision: "State One",
                  countryName: "Country One",
                  countryCode: "C1",
                  latitude: 1,
                  longitude: 1,
                }),
              });
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecondRequest = () =>
              resolve({
                ok: true,
                json: async () => ({
                  locality: "Location Two",
                  principalSubdivision: "State Two",
                  countryName: "Country Two",
                  countryCode: "C2",
                  latitude: 2,
                  longitude: 2,
                }),
              });
          })
      );

    vi.stubGlobal("fetch", fetchMock);

    const locationOne = { latitude: 1, longitude: 1, timezone: "UTC" };
    const locationTwo = { latitude: 2, longitude: 2, timezone: "UTC" };

    const requestOne = fetchReverseGeocodeLocation(locationOne, "en");
    const requestTwo = fetchReverseGeocodeLocation(locationTwo, "en");

    resolveFirstRequest();
    const firstResult = await requestOne;

    const secondLocationWhilePending = fetchReverseGeocodeLocation(locationTwo, "en");

    resolveSecondRequest();
    const secondResult = await requestTwo;
    const secondResultRepeat = await secondLocationWhilePending;

    expect(firstResult?.name).toBe("Location One");
    expect(secondResult?.name).toBe("Location Two");
    expect(secondResultRepeat?.name).toBe("Location Two");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("preserves timeout errors so callers can recover deliberately", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new RequestTimeoutError()));

    await expect(
      fetchReverseGeocodeLocation({ latitude: 1, longitude: 2, timezone: "UTC" })
    ).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
