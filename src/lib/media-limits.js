/**
 * Download/output size limit shared by the popup, the background importer and
 * the offscreen converter, plus the user-facing "too large" message.
 */
import { UI_MESSAGES } from "./messages.js";

function resolveMaxDownloadBytes(gifConversionConfig) {
  const mb = Number(gifConversionConfig?.maxDownloadSizeMb);
  if (!Number.isFinite(mb) || mb <= 0) {
    return 50 * 1024 * 1024;
  }
  return Math.round(mb * 1024 * 1024);
}

function mediaTooLargeMessage(maxBytes) {
  const maxMb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
  return UI_MESSAGES.import.mediaTooLarge(maxMb);
}

export { mediaTooLargeMessage, resolveMaxDownloadBytes };
