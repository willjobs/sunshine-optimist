import {
  getCustomDateParts,
  isUsingLiveDate,
  setCustomDateParts,
  setUseLiveDate,
} from "../state/app-state.js";
import { formatDateInputValue, parseDateInputValue } from "../utils/date-utils.js";

const RELOAD_DATE_KEY = "sunshine-optimist:update-date";
const UPDATE_CHECK_INTERVAL_MS = 15000;
const ACTIVATION_TIMEOUT_MS = 10000;

// One-shot handoff for app-triggered reloads; ordinary visits still start live.
export const preserveDateForUpdate = () => {
  try {
    sessionStorage.removeItem(RELOAD_DATE_KEY);
    if (!isUsingLiveDate() && getCustomDateParts()) {
      sessionStorage.setItem(RELOAD_DATE_KEY, formatDateInputValue(getCustomDateParts()));
    }
  } catch {
    // Private browsing/storage policies must not prevent an app update.
  }
};

export const restoreDateAfterUpdate = () => {
  try {
    const value = sessionStorage.getItem(RELOAD_DATE_KEY);
    sessionStorage.removeItem(RELOAD_DATE_KEY);
    const parts = parseDateInputValue(value || "");
    const date = parts ? new Date(Date.UTC(parts.year, parts.month - 1, parts.day)) : null;
    if (
      parts &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      parts.year >= 1900 &&
      parts.year <= 2100 &&
      date.getUTCFullYear() === parts.year &&
      date.getUTCMonth() + 1 === parts.month &&
      date.getUTCDate() === parts.day
    ) {
      setCustomDateParts(parts);
      setUseLiveDate(false);
    }
  } catch {
    // Continue with the default live date if storage is unavailable.
  }
};

export const initializeServiceWorker = ({ notice, status, button }) => {
  if (!("serviceWorker" in navigator)) return;
  const serviceWorker = navigator.serviceWorker;
  const pageVersion = document.querySelector('meta[name="app-version"]')?.content;
  serviceWorker.addEventListener("message", (event) => {
    if (event.data?.type === "READ_PAGE_VERSION" && pageVersion) {
      event.ports[0]?.postMessage(pageVersion);
    }
  });
  const register = async () => {
    let registration;
    let previousController = serviceWorker.controller;
    let canReload = false;
    let activationTimeout = null;
    let lastCheck = -Infinity;
    let checking = false;

    const showAvailableUpdate = () => {
      notice.hidden = !(canReload || (previousController && registration?.waiting));
    };

    const reload = () => {
      preserveDateForUpdate();
      window.location.reload();
    };

    serviceWorker.addEventListener("controllerchange", () => {
      const controller = serviceWorker.controller;
      if (previousController && controller && controller !== previousController) {
        if (activationTimeout !== null) {
          clearTimeout(activationTimeout);
          reload();
          return;
        }
        // A different tab applied the update. Keep this tab running until asked to reload.
        canReload = true;
        status.textContent = "An update is ready.";
      }
      previousController = controller;
      showAvailableUpdate();
    });

    try {
      registration = await serviceWorker.register("/sw.js", { updateViaCache: "none" });
    } catch (error) {
      console.warn("Service Worker registration failed:", error);
      return;
    }

    const watchInstallation = () => {
      registration.installing?.addEventListener("statechange", showAvailableUpdate);
    };
    registration.addEventListener("updatefound", watchInstallation);
    watchInstallation();
    showAvailableUpdate();

    const checkForUpdate = async ({ force = false } = {}) => {
      if (
        !navigator.onLine ||
        document.hidden ||
        checking ||
        registration.installing ||
        (!force && Date.now() - lastCheck < UPDATE_CHECK_INTERVAL_MS)
      ) {
        return;
      }
      checking = true;
      lastCheck = Date.now();
      try {
        await registration.update();
      } catch {
        // The connection can fail even when the browser reports being online.
      } finally {
        checking = false;
        showAvailableUpdate();
      }
    };

    document.addEventListener("visibilitychange", () => void checkForUpdate());
    window.addEventListener("focus", () => void checkForUpdate());
    window.addEventListener("online", () => void checkForUpdate({ force: true }));
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) void checkForUpdate();
    });
    void checkForUpdate();

    button.addEventListener("click", () => {
      const waiting = registration.waiting;
      if (waiting) {
        button.disabled = true;
        status.textContent = "Updating…";
        activationTimeout = window.setTimeout(() => {
          activationTimeout = null;
          button.disabled = false;
          status.textContent = "The update is taking longer than expected. Try again.";
        }, ACTIVATION_TIMEOUT_MS);
        waiting.postMessage({ type: "ACTIVATE_UPDATE" });
      } else if (canReload) {
        reload();
      }
    });
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
};
