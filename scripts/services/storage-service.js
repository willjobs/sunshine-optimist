/**
 * localStorage abstraction for persisting user preferences and data
 */

import { isValidLocation } from "../utils/location-utils.js";

const RECENT_STORAGE_KEY = "sunshine-optimist:recent-locations";
const ACTIVE_LOCATION_STORAGE_KEY = "sunshine-optimist:active-location";
const SHARE_PRIVACY_STORAGE_KEY = "sunshine-optimist:share-privacy";
const SUN_VIEW_STORAGE_KEY = "sunshine-optimist:sun-view";

const removeStoredValue = (key) => {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage may be unavailable; callers still receive a safe fallback.
  }
};

/**
 * Sanitize location object for storage (removes transient fields)
 */
const sanitizeStoredLocation = (location) => {
  if (!location || typeof location !== "object") {
    return location;
  }
  // eslint-disable-next-line no-unused-vars
  const { reverseGeocodeFailed, ...sanitized } = location;
  return sanitized;
};

// ============================================================================
// Recent Locations
// ============================================================================

export const loadRecentLocations = () => {
  try {
    const stored = localStorage.getItem(RECENT_STORAGE_KEY);
    const parsed = stored ? JSON.parse(stored) : [];
    if (!Array.isArray(parsed)) {
      removeStoredValue(RECENT_STORAGE_KEY);
      return [];
    }
    const valid = parsed.filter(isValidLocation);
    if (valid.length !== parsed.length) {
      saveRecentLocations(valid);
    }
    return valid;
  } catch (error) {
    console.warn("Unable to load recent locations:", error);
    removeStoredValue(RECENT_STORAGE_KEY);
    return [];
  }
};

export const saveRecentLocations = (items) => {
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(items));
  } catch (error) {
    console.warn("Unable to save recent locations:", error);
  }
};

// ============================================================================
// Active Location
// ============================================================================

export const loadStoredLocation = () => {
  try {
    const stored = localStorage.getItem(ACTIVE_LOCATION_STORAGE_KEY);
    const parsed = stored ? JSON.parse(stored) : null;
    if (!isValidLocation(parsed)) {
      if (stored) removeStoredValue(ACTIVE_LOCATION_STORAGE_KEY);
      return null;
    }
    // eslint-disable-next-line no-unused-vars
    const { reverseGeocodeFailed, ...sanitized } = parsed;
    return sanitized;
  } catch (error) {
    console.warn("Unable to load stored location:", error);
    removeStoredValue(ACTIVE_LOCATION_STORAGE_KEY);
    return null;
  }
};

export const saveStoredLocation = (location) => {
  try {
    localStorage.setItem(
      ACTIVE_LOCATION_STORAGE_KEY,
      JSON.stringify(sanitizeStoredLocation(location))
    );
  } catch (error) {
    console.warn("Unable to save stored location:", error);
  }
};

// ============================================================================
// Share Privacy Preference
// ============================================================================

export const loadSharePrivacyPreference = () => {
  try {
    return localStorage.getItem(SHARE_PRIVACY_STORAGE_KEY) === "true";
  } catch (error) {
    console.warn("Unable to load share privacy preference:", error);
    return false;
  }
};

export const saveSharePrivacyPreference = (value) => {
  try {
    localStorage.setItem(SHARE_PRIVACY_STORAGE_KEY, value ? "true" : "false");
  } catch (error) {
    console.warn("Unable to save share privacy preference:", error);
  }
};

// ============================================================================
// Sunrise/Sunset View Preference
// ============================================================================

export const loadSunViewPreference = () => {
  try {
    return localStorage.getItem(SUN_VIEW_STORAGE_KEY) === "sunrise" ? "sunrise" : "sunset";
  } catch (error) {
    console.warn("Unable to load sunrise/sunset preference:", error);
    return "sunset";
  }
};

export const saveSunViewPreference = (view) => {
  try {
    localStorage.setItem(SUN_VIEW_STORAGE_KEY, view === "sunrise" ? "sunrise" : "sunset");
  } catch (error) {
    console.warn("Unable to save sunrise/sunset preference:", error);
  }
};
