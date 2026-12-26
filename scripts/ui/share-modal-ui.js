/**
 * Share modal functionality
 */

import { setText, getText } from "../utils/dom-utils.js";
import {
  getShareSnapshot,
  setShareSnapshot,
  getModalSnapshot,
  setModalSnapshot,
  isSharePrivacyEnabled,
  getShareText,
  setShareText,
  setShareMode,
  getLastGeneratedCanvas,
  setLastGeneratedCanvas,
  getActiveLocation,
  getUpcomingMilestones,
  getMilestoneIndex,
  getOptimisticOptions,
} from "../state/app-state.js";
import {
  formatDuration,
  formatShareDateFromParts,
  formatShareMinutes,
  buildShareBar,
  formatSharePercent,
  formatMilestoneCountdown,
} from "../formatters/formatters.js";
import {
  CURRENT_LOCATION_LABEL,
  formatSelectedLocation,
  isCurrentLocationPlaceholder,
} from "../utils/location-utils.js";
import { getAdjustedMonth } from "../utils/date-utils.js";
import { fetchReverseGeocodeLocation } from "../services/reverse-geocode-service.js";
import { clampValue } from "../utils/utils.js";
import { generateStoryCanvas } from "./story-image-ui.js";

const DEFAULT_SHARE_TITLE = "Sunshine Optimist";
const MOBILE_SHARE_QUERY = "(max-width: 640px)";
let sharePreviewGeneration = 0;
let storyPreviewGeneration = 0;

/** @internal Reset share preview generations for testing */
export const _resetSharePreviewGenerations = () => {
  sharePreviewGeneration = 0;
  storyPreviewGeneration = 0;
};

const isMobileShareViewport = () => {
  if (typeof window === "undefined") {
    return false;
  }
  if (typeof window.matchMedia === "function") {
    return window.matchMedia(MOBILE_SHARE_QUERY).matches;
  }
  return window.innerWidth <= 640;
};

export const canUseWebShare = () => {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") {
    return false;
  }
  return isMobileShareViewport();
};

export const canShareStoryImage = () => {
  if (!canUseWebShare()) {
    return false;
  }
  if (typeof navigator.canShare !== "function") {
    return true;
  }
  if (typeof File !== "function") {
    return false;
  }
  try {
    const testFile = new File(["share"], "sunshine-optimist-story.png", { type: "image/png" });
    return navigator.canShare({ files: [testFile] });
  } catch {
    return false;
  }
};

/**
 * Get share progress mode based on month and hemisphere
 */
const getShareProgressMode = (month, hemisphere) => {
  if (!Number.isFinite(month)) {
    return "max";
  }
  const adjustedMonth = getAdjustedMonth(month, hemisphere);
  if (adjustedMonth >= 6 && adjustedMonth <= 8) {
    return "none";
  }
  if (adjustedMonth >= 9 && adjustedMonth <= 12) {
    return "shortest";
  }
  return "max";
};

/**
 * Calculate loss fraction for progress bar
 */
const getLossFraction = (snapshot) => {
  if (
    !Number.isFinite(snapshot?.todayDaylight) ||
    !Number.isFinite(snapshot?.longestDayMinutes) ||
    !Number.isFinite(snapshot?.shortestDayMinutes)
  ) {
    return null;
  }
  const totalLoss = snapshot.longestDayMinutes - snapshot.shortestDayMinutes;
  if (totalLoss <= 0) {
    return null;
  }
  return clampValue((snapshot.longestDayMinutes - snapshot.todayDaylight) / totalLoss, 0, 1);
};

/**
 * Build share progress line
 */
export const buildShareProgressLine = (snapshot) => {
  if (!snapshot || snapshot.polarState === "polar-day" || snapshot.polarState === "polar-night") {
    return "";
  }
  const isShortening = Number.isFinite(snapshot.daylightGainToday)
    ? snapshot.daylightGainToday < 0
    : false;
  const mode = isShortening
    ? getShareProgressMode(snapshot.dateParts?.month, snapshot.hemisphere)
    : "max";
  if (mode === "none") {
    return "";
  }
  if (mode === "shortest") {
    const fraction =
      snapshot.fractionOfLossCompleted !== null
        ? snapshot.fractionOfLossCompleted
        : getLossFraction(snapshot);
    if (!Number.isFinite(fraction)) {
      return "";
    }
    if (fraction < 0.75) return "";
    const percentText = `${Math.floor(clampValue(fraction, 0, 1) * 100)}%`;
    return `${buildShareBar(fraction)} ${percentText} of the annual daylight decrease is behind you`.trim();
  }
  if (!Number.isFinite(snapshot.longestDayMinutes)) {
    return "";
  }
  const fraction =
    Number.isFinite(snapshot.todayDaylight) && snapshot.longestDayMinutes > 0
      ? snapshot.todayDaylight / snapshot.longestDayMinutes
      : null;
  if (!Number.isFinite(fraction)) {
    return "";
  }
  const percentText = formatSharePercent(fraction);
  return `${buildShareBar(fraction)} ${percentText} of maximum daylight`.trim();
};

/**
 * Resolve location label for sharing
 */
const resolveShareLocationLabel = async (location, languageCode) => {
  if (isSharePrivacyEnabled()) {
    return "My Location";
  }
  if (!location) {
    return "Your location";
  }
  if (!isCurrentLocationPlaceholder(location)) {
    return formatSelectedLocation(location);
  }
  if (location.reverseGeocodeFailed) {
    return CURRENT_LOCATION_LABEL;
  }
  let resolved = null;
  try {
    resolved = await fetchReverseGeocodeLocation(location, languageCode);
  } catch (error) {
    console.warn("Share location lookup timed out:", error);
  }
  return resolved ? formatSelectedLocation(resolved) : CURRENT_LOCATION_LABEL;
};

/**
 * Build milestone line for share text
 */
const buildShareMilestoneLine = (headline, isCustomDate) => {
  const upcoming = getUpcomingMilestones();
  if (!upcoming.length) {
    return "📈 Upcoming milestone to be announced";
  }
  const index = getMilestoneIndex();
  const selected = upcoming[index] || upcoming[0];
  const active = selected?.informationalOnly
    ? upcoming.find((item) => !item.informationalOnly)
    : selected;
  if (!active) {
    return "📈 Upcoming milestone to be announced";
  }
  if (active.offsetDays > 35) return "";
  const countdown = formatMilestoneCountdown(active);
  const headlineMilestone = getOptimisticOptions().find((option) => option.headline === headline);
  if (
    !countdown ||
    countdown === headline ||
    (active.id && active.id === headlineMilestone?.milestoneId)
  ) {
    return "";
  }
  return `📈 ${countdown}${isCustomDate ? " (from the selected date)" : ""}`;
};

const formatShareHeadline = (headline, isCustomDate) =>
  isCustomDate
    ? headline
        .replace(/^Today['’]s\b/, "The day’s")
        .replace(/^Today\b/, "This date")
        .replace(/\btoday\b/gi, "on this date")
        .replace(/\byesterday\b/gi, "the day before")
        .replace(/^In two weeks,/, "Two weeks after this date,")
        .replace(/\b(a (?:week|month)|\d+ days?) ago\b/g, "$1 earlier")
    : headline;

const formatShareDaylight = (snapshot) => {
  if (snapshot?.polarState === "polar-day") {
    return "24 hours";
  }
  if (snapshot?.polarState === "polar-night") {
    return "0 hours";
  }
  return Number.isFinite(snapshot?.todayDaylight) ? formatDuration(snapshot.todayDaylight) : "—";
};

/**
 * Build share message text
 */
export const buildShareMessage = async (
  headline,
  lede,
  getActiveDateParts,
  languageCode,
  fallbackTimeZone
) => {
  const snapshot = getModalSnapshot() || getShareSnapshot();
  const timeZone = snapshot?.timeZone || fallbackTimeZone;
  const dateParts = snapshot?.dateParts || getActiveDateParts(timeZone);
  const isCustomDate = snapshot?.isCustomDate;
  const dateLabel = formatShareDateFromParts(dateParts, { includeYear: isCustomDate }) || "—";
  const headlineText = formatShareHeadline(
    snapshot?.headline || getText(headline) || "Sunshine Optimist",
    isCustomDate
  );
  const locationLabel = await resolveShareLocationLabel(
    snapshot?.location || getActiveLocation(),
    languageCode
  );
  const progressLine = buildShareProgressLine(snapshot);
  const daylightText = formatShareDaylight(snapshot);
  const milestoneLine = snapshot?.milestoneLine || "";

  const lines = [`☀️ ${locationLabel} — ${dateLabel}`, "", headlineText, ""];
  if (progressLine) {
    lines.push(progressLine, "");
  }
  lines.push(`☀️ ${daylightText} of daylight${isCustomDate ? "" : " today"}`);
  if (
    snapshot?.polarState !== "polar-day" &&
    snapshot?.polarState !== "polar-night" &&
    Number.isFinite(snapshot?.sunsetEarliestDelta)
  ) {
    lines.push(
      `🌅 Sunset ${formatShareMinutes(snapshot.sunsetEarliestDelta)} later than the earliest sunset`
    );
  }
  if (milestoneLine) {
    lines.push(milestoneLine);
  }
  lines.push("", "SunshineOptimist.com");
  return lines.join("\n");
};

/**
 * Capture share snapshot from current state
 */
export const captureShareSnapshot = (headline, lede) => {
  const baseSnapshot = getShareSnapshot() ? { ...getShareSnapshot() } : {};
  const headlineText = getText(headline);
  setModalSnapshot({
    ...baseSnapshot,
    headline: headlineText,
    lede: getText(lede),
    milestoneLine: buildShareMilestoneLine(headlineText, baseSnapshot.isCustomDate),
  });
};

/**
 * Update share snapshot with daylight data
 */
export const updateShareSnapshot = (data) => {
  setShareSnapshot(
    data ? { ...data, location: { ...data.location }, dateParts: { ...data.dateParts } } : null
  );
};

/**
 * Set share preview text
 */
export const setSharePreviewText = (sharePreview, text) => {
  setShareText(text || "");
  setText(sharePreview, getShareText());
};

/**
 * Refresh share preview
 */
export const refreshSharePreview = async (
  sharePreview,
  headline,
  lede,
  getActiveDateParts,
  languageCode,
  fallbackTimeZone
) => {
  if (!sharePreview) {
    return;
  }
  sharePreviewGeneration += 1;
  const thisGeneration = sharePreviewGeneration;
  setShareText("");
  setText(sharePreview, "Preparing your share...");
  try {
    const message = await buildShareMessage(
      headline,
      lede,
      getActiveDateParts,
      languageCode,
      fallbackTimeZone
    );
    if (thisGeneration !== sharePreviewGeneration) {
      return;
    }
    setSharePreviewText(sharePreview, message);
  } catch (error) {
    if (thisGeneration !== sharePreviewGeneration) {
      return;
    }
    console.warn("Share preview failed:", error);
    setText(sharePreview, "Unable to prepare share text.");
  }
};

/**
 * Open share modal
 */
export const openShareModal = (
  shareModal,
  sharePreview,
  headline,
  lede,
  getActiveDateParts,
  languageCode,
  fallbackTimeZone
) => {
  if (!shareModal || !getShareSnapshot()) {
    return;
  }
  invalidateStoryPreview();
  captureShareSnapshot(headline, lede);
  if (typeof shareModal.showModal === "function") {
    if (!shareModal.open) {
      shareModal.showModal();
    }
  } else {
    shareModal.setAttribute("open", "true");
  }
  refreshSharePreview(
    sharePreview,
    headline,
    lede,
    getActiveDateParts,
    languageCode,
    fallbackTimeZone
  );
};

/**
 * Close share modal
 */
export const closeShareModal = (shareModal) => {
  if (!shareModal) {
    return;
  }
  sharePreviewGeneration += 1;
  invalidateStoryPreview();
  setShareText("");
  setModalSnapshot(null);
  setShareMode("story");
  if (typeof shareModal.close === "function") {
    shareModal.close();
  } else {
    shareModal.removeAttribute("open");
  }
};

/**
 * Ensure share text is available
 */
export const ensureShareText = async (
  headline,
  lede,
  getActiveDateParts,
  languageCode,
  fallbackTimeZone
) => {
  const generation = sharePreviewGeneration;
  const privacy = isSharePrivacyEnabled();
  const currentText = getShareText();
  if (currentText) {
    return currentText;
  }
  const message = await buildShareMessage(
    headline,
    lede,
    getActiveDateParts,
    languageCode,
    fallbackTimeZone
  );
  if (generation !== sharePreviewGeneration || privacy !== isSharePrivacyEnabled()) return "";
  setShareText(message);
  return message;
};

/**
 * Copy share text to clipboard
 */
export const copyShareText = async (
  headline,
  lede,
  getActiveDateParts,
  languageCode,
  fallbackTimeZone
) => {
  const text = await ensureShareText(
    headline,
    lede,
    getActiveDateParts,
    languageCode,
    fallbackTimeZone
  );
  if (!text || !navigator.clipboard?.writeText) {
    return false;
  }
  await navigator.clipboard.writeText(text);
  return true;
};

const shareWithNavigator = async (shareData) => {
  if (!canUseWebShare()) {
    return false;
  }
  try {
    await navigator.share(shareData);
    return true;
  } catch (error) {
    if (error?.name === "AbortError") {
      return false;
    }
    throw error;
  }
};

const canvasToShareFile = (canvas, fileName) => {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Unable to create share image"));
          return;
        }
        resolve(new File([blob], fileName, { type: blob.type || "image/png" }));
      },
      "image/png",
      1
    );
  });
};

export const shareTextWithWebShare = async (
  headline,
  lede,
  getActiveDateParts,
  languageCode,
  fallbackTimeZone
) => {
  const text = await ensureShareText(
    headline,
    lede,
    getActiveDateParts,
    languageCode,
    fallbackTimeZone
  );
  if (!text) {
    return false;
  }
  return shareWithNavigator({ title: DEFAULT_SHARE_TITLE, text });
};

export const shareStoryWithWebShare = async (title = DEFAULT_SHARE_TITLE) => {
  if (!canShareStoryImage()) {
    return false;
  }
  const canvas = getLastGeneratedCanvas();
  if (!canvas) {
    return false;
  }
  const privacy = isSharePrivacyEnabled();
  const file = await canvasToShareFile(canvas, "sunshine-optimist-story.png");
  if (canvas !== getLastGeneratedCanvas() || privacy !== isSharePrivacyEnabled()) return false;
  const shareData = { title, files: [file] };
  if (typeof navigator.canShare === "function" && !navigator.canShare(shareData)) {
    return false;
  }
  return shareWithNavigator(shareData);
};

/**
 * Flash action button label temporarily
 */
export const flashActionLabel = (button, message, feedbackElement) => {
  if (!button) {
    return;
  }
  const hasFeedbackElement =
    feedbackElement &&
    (button.classList.contains("share-copy-button") ||
      button.classList.contains("share-download-button"));
  if (hasFeedbackElement) {
    if (message) {
      setText(feedbackElement, message);
    }
    feedbackElement.hidden = false;
    feedbackElement.classList.add("is-visible");
    button.classList.add("is-flash");
    setTimeout(() => {
      feedbackElement.classList.remove("is-visible");
      button.classList.remove("is-flash");
      setTimeout(() => {
        feedbackElement.hidden = true;
      }, 200);
    }, 1200);
    return;
  }
  const previousLabel = button.getAttribute("aria-label") || "";
  const previousTitle = button.getAttribute("title") || "";
  button.setAttribute("aria-label", message);
  button.setAttribute("title", message);
  button.classList.add("is-flash");
  setTimeout(() => {
    button.setAttribute("aria-label", previousLabel);
    button.setAttribute("title", previousTitle);
    button.classList.remove("is-flash");
  }, 1200);
};

/**
 * Refresh story preview image
 */
const setStoryActionsReady = (ready) => {
  document
    .querySelectorAll('#share-download-button, [data-share="web-story"]')
    .forEach((button) => {
      button.disabled = !ready;
    });
};

export const invalidateStoryPreview = (
  imgElement = document.getElementById("share-story-image")
) => {
  storyPreviewGeneration += 1;
  setLastGeneratedCanvas(null);
  if (imgElement) {
    imgElement.removeAttribute("src");
    imgElement.hidden = true;
  }
  setStoryActionsReady(false);
  const status = document.getElementById("share-story-status");
  if (status) {
    status.hidden = false;
    status.textContent = "Preparing your image…";
  }
};

export const refreshStoryPreview = async (imgElement, headline, _lede, languageCode) => {
  if (!imgElement) return;
  invalidateStoryPreview(imgElement);
  const thisGeneration = storyPreviewGeneration;
  const snapshot = getModalSnapshot() || getShareSnapshot();
  try {
    const locationLabel = await resolveShareLocationLabel(
      snapshot?.location || getActiveLocation(),
      languageCode
    );
    if (thisGeneration !== storyPreviewGeneration) return;
    const headlineText = formatShareHeadline(
      snapshot?.headline || getText(headline) || "Sunshine Optimist",
      snapshot?.isCustomDate
    );
    const dateLabel = snapshot?.isCustomDate
      ? formatShareDateFromParts(snapshot.dateParts, { includeYear: true })
      : "";
    const generatedCanvas = await generateStoryCanvas(headlineText, locationLabel, dateLabel);
    if (thisGeneration !== storyPreviewGeneration) return;
    const imageUrl = generatedCanvas.toDataURL("image/png");
    setLastGeneratedCanvas(generatedCanvas);
    imgElement.src = imageUrl;
    imgElement.hidden = false;
    setStoryActionsReady(true);
    const status = document.getElementById("share-story-status");
    if (status) status.hidden = true;
  } catch (error) {
    if (thisGeneration !== storyPreviewGeneration) return;
    console.warn("Story preview failed:", error);
    const status = document.getElementById("share-story-status");
    if (status) status.textContent = "Unable to prepare your image. Please try again.";
  }
};
