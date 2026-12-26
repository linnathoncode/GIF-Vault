/**
 * Offscreen conversion bridge.
 * Ensures the offscreen document exists and sends conversion requests for
 * video-to-GIF operations, translating runtime failures into import errors.
 */
import { OFFSCREEN } from "../../lib/settings.js";
import { safeLog } from "../../lib/log.js";
import { UI_MESSAGES } from "../../lib/messages.js";
import { MESSAGE_TYPES } from "../../lib/protocol.js";
import {
  RUNTIME_MESSAGE_SAFE_MAX_BYTES,
  encodeBytesForMessage,
  encodedMessageByteLength,
} from "../../lib/byte-transport.js";
import { mediaTooLargeMessage, resolveMaxDownloadBytes } from "./media-utils.js";

let offscreenPrewarmIssued = false;

async function ensureOffscreenDocument() {
  if (await chrome.offscreen.hasDocument()) {
    kickOffOffscreenPrewarm();
    return;
  }

  await chrome.offscreen.createDocument({
    url: OFFSCREEN.url,
    reasons: ["BLOBS"],
    justification: "Convert imported MP4 media into GIF in background",
  });
  kickOffOffscreenPrewarm();
}

function kickOffOffscreenPrewarm() {
  if (offscreenPrewarmIssued) {
    return;
  }
  offscreenPrewarmIssued = true;
  void chrome.runtime
    .sendMessage({
      type: MESSAGE_TYPES.offscreenPrewarm,
    })
    .catch(() => {
      // Offscreen document may still be spinning up; conversion path lazily
      // initializes FFmpeg again if prewarm did not complete yet.
    });
}

async function convertInOffscreen({
  url,
  requestId = "",
  filename,
  inputExtension = "",
  gifConversion = null,
  inputBytes = null,
  signal = null,
}) {
  await ensureOffscreenDocument();
  throwIfConversionAborted(signal);

  const hasInputBytes = isNonEmptyBinaryPayload(inputBytes);
  const canUseUrlFallback = isHttpUrl(url) && !isLocalPseudoUrl(url);
  const inputBytesLength = binaryPayloadByteLength(inputBytes);
  const exceedsMessageBudget =
    inputBytesLength > 0 &&
    encodedMessageByteLength(inputBytesLength) > RUNTIME_MESSAGE_SAFE_MAX_BYTES;

  // Bytes we already downloaded go over as base64 (cheap since the wire-format change).
  // The URL is only for payloads too big for a message: refetching it downloads the media
  // a second time, skips the size cap the background enforced, and may hit an expired URL.
  let includeInputBytes = hasInputBytes && !(exceedsMessageBudget && canUseUrlFallback);
  let encodedInput = null;
  const wireBytes = () => (encodedInput ??= encodeBytesForMessage(inputBytes));
  if (hasInputBytes && exceedsMessageBudget && canUseUrlFallback) {
    await safeLog("convert", "Skipping input bytes payload for offscreen conversion", {
      inputBytesLength,
      safeMaxBytes: RUNTIME_MESSAGE_SAFE_MAX_BYTES,
      reason: "fallback_to_url",
    });
  }

  let response;
  try {
    response = await chrome.runtime.sendMessage({
      type: MESSAGE_TYPES.offscreenConvertMp4,
      ...(includeInputBytes ? {} : { url }),
      requestId,
      filename,
      inputExtension,
      gifConversion,
      ...(includeInputBytes ? { inputBytes: wireBytes() } : {}),
    });
    throwIfConversionAborted(signal);
  } catch (error) {
    throwIfConversionAborted(signal);
    if (
      includeInputBytes &&
      canUseUrlFallback &&
      isMessageSizeExceededError(error)
    ) {
      await safeLog("convert", "Offscreen conversion message exceeded size; retrying with URL", {
        inputBytesLength,
        safeMaxBytes: RUNTIME_MESSAGE_SAFE_MAX_BYTES,
      });
      includeInputBytes = false;
      try {
        response = await chrome.runtime.sendMessage({
          type: MESSAGE_TYPES.offscreenConvertMp4,
          url,
          requestId,
          filename,
          inputExtension,
          gifConversion,
        });
        throwIfConversionAborted(signal);
      } catch (retryError) {
        throwIfConversionAborted(signal);
        if (isMessageSizeExceededError(retryError)) {
          throw new Error(
            mediaTooLargeMessage(
              Math.min(
                resolveMaxDownloadBytes(gifConversion),
                RUNTIME_MESSAGE_SAFE_MAX_BYTES,
              ),
            ),
          );
        }
        throw retryError;
      }
    } else if (isMessageSizeExceededError(error)) {
      throw new Error(
        mediaTooLargeMessage(
          Math.min(
            resolveMaxDownloadBytes(gifConversion),
            RUNTIME_MESSAGE_SAFE_MAX_BYTES,
          ),
        ),
      );
    } else {
      throw error;
    }
  }
  if (!response?.ok) {
    throwIfConversionAborted(signal);
    if (isTerminatedOffscreenResponse(response)) {
      throw new Error(UI_MESSAGES.import.importTerminatedError);
    }
    if (!includeInputBytes && hasInputBytes && !exceedsMessageBudget) {
      await safeLog("convert", "URL-based offscreen conversion failed; retrying with bytes", {
        inputBytesLength,
        error: response?.error || "unknown",
      });
      response = await chrome.runtime.sendMessage({
        type: MESSAGE_TYPES.offscreenConvertMp4,
        requestId,
        filename,
        inputExtension,
        gifConversion,
        inputBytes: wireBytes(),
      });
      throwIfConversionAborted(signal);
    }
  }
  if (!response?.ok) {
    throwIfConversionAborted(signal);
    await safeLog("convert", "Offscreen conversion failed", {
      error: response?.error || "unknown",
    });
    throw new Error(response?.error || UI_MESSAGES.import.offscreenConversionFailed);
  }

  return response.payload;
}

function throwIfConversionAborted(signal) {
  if (signal?.aborted) {
    throw new Error(UI_MESSAGES.import.importTerminatedError);
  }
}

function isTerminatedOffscreenResponse(response) {
  const error = String(response?.error || "");
  return (
    error === UI_MESSAGES.import.importTerminatedError ||
    error === "called FFmpeg.terminate()"
  );
}

async function cancelOffscreenConversion(requestId) {
  const id = String(requestId || "").trim();
  if (!id) {
    return false;
  }

  try {
    if (!(await chrome.offscreen.hasDocument())) {
      return false;
    }
    const response = await chrome.runtime.sendMessage({
      type: MESSAGE_TYPES.offscreenCancelConversion,
      requestId: id,
    });
    return Boolean(response?.cancelled);
  } catch (error) {
    await safeLog("convert", "Offscreen conversion cancel failed", {
      requestId: id,
      error: error?.message || "unknown",
    });
    return false;
  }
}

function isNonEmptyBinaryPayload(inputBytes) {
  if (inputBytes instanceof Uint8Array) {
    return inputBytes.byteLength > 0;
  }
  if (inputBytes instanceof ArrayBuffer) {
    return inputBytes.byteLength > 0;
  }
  if (ArrayBuffer.isView(inputBytes)) {
    return inputBytes.byteLength > 0;
  }
  return false;
}

function binaryPayloadByteLength(inputBytes) {
  if (inputBytes instanceof Uint8Array) {
    return inputBytes.byteLength;
  }
  if (inputBytes instanceof ArrayBuffer) {
    return inputBytes.byteLength;
  }
  if (ArrayBuffer.isView(inputBytes)) {
    return inputBytes.byteLength;
  }
  return 0;
}

function isHttpUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isLocalPseudoUrl(value) {
  return String(value || "").startsWith("https://local.file/");
}

function isMessageSizeExceededError(error) {
  const message = String(error?.message || "").toLowerCase();
  return (
    message.includes("message exceeded maximum allowed size") ||
    message.includes("64mib")
  );
}

export { cancelOffscreenConversion, convertInOffscreen };
