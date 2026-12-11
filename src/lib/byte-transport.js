/**
 * Wire format shared by the background worker and the offscreen document.
 * chrome.runtime messages are JSON-serialized, so a raw Uint8Array arrives as a plain
 * object of index -> byte entries: about 13 bytes on the wire per byte of video, which
 * put anything over ~5 MB past the 64 MB message cap. Bytes now travel as
 * { base64 } (4/3 of the size, and an order of magnitude faster to encode and parse).
 * The index-object form is still accepted from older senders.
 * Also holds the runtime message size budget both sides stay under.
 */

const RUNTIME_MESSAGE_MAX_BYTES = 64 * 1024 * 1024;
const RUNTIME_MESSAGE_OVERHEAD_BYTES = 512 * 1024;
const RUNTIME_MESSAGE_SAFE_MAX_BYTES =
  RUNTIME_MESSAGE_MAX_BYTES - RUNTIME_MESSAGE_OVERHEAD_BYTES;

function parseSerializedByteObjectMeta(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value instanceof Blob
  ) {
    return null;
  }

  const hasExplicitLength = Object.prototype.hasOwnProperty.call(value, "length");
  const explicitLength = hasExplicitLength ? Number(value.length) : -1;
  if (hasExplicitLength && (!Number.isInteger(explicitLength) || explicitLength < 0)) {
    return null;
  }

  const allowedMetaKeys = new Set([
    "length",
    "byteLength",
    "byteOffset",
    "BYTES_PER_ELEMENT",
    "buffer",
  ]);
  let byteEntryCount = 0;
  let maxIndex = -1;
  for (const [key, byteValue] of Object.entries(value)) {
    if (allowedMetaKeys.has(key)) {
      continue;
    }
    if (!/^(0|[1-9]\d*)$/.test(key)) {
      return null;
    }
    const index = Number(key);
    if (!Number.isInteger(byteValue) || byteValue < 0 || byteValue > 255) {
      return null;
    }
    byteEntryCount += 1;
    maxIndex = Math.max(maxIndex, index);
  }

  if (hasExplicitLength) {
    if (explicitLength === 0) {
      return byteEntryCount === 0 ? { length: 0 } : null;
    }
    if (byteEntryCount !== explicitLength || maxIndex !== explicitLength - 1) {
      return null;
    }
    return { length: explicitLength };
  }

  if (byteEntryCount === 0) {
    return null;
  }
  const inferredLength = maxIndex + 1;
  if (byteEntryCount !== inferredLength) {
    return null;
  }
  return { length: inferredLength };
}

function deserializeSerializedByteObject(value) {
  const meta = parseSerializedByteObjectMeta(value);
  if (!meta) {
    return null;
  }

  const bytes = new Uint8Array(meta.length);
  for (let i = 0; i < meta.length; i += 1) {
    bytes[i] = Number(value[i] || 0);
  }
  return bytes;
}

const BASE64_CHUNK = 0x8000;

function bytesToBase64(bytes) {
  if (typeof bytes.toBase64 === "function") {
    return bytes.toBase64();
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  const parts = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + BASE64_CHUNK)));
  }
  return btoa(parts.join(""));
}

function base64ToBytes(base64) {
  if (typeof Uint8Array.fromBase64 === "function") {
    return Uint8Array.fromBase64(base64);
  }
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(base64, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Bytes as a JSON-safe message field. */
function encodeBytesForMessage(bytes) {
  const view =
    bytes instanceof Uint8Array
      ? bytes
      : bytes instanceof ArrayBuffer
        ? new Uint8Array(bytes)
        : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { base64: bytesToBase64(view), byteLength: view.byteLength };
}

function isBase64BytePayload(value) {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof value.base64 === "string" &&
    /^[A-Za-z0-9+/]*={0,2}$/.test(value.base64.slice(-4)) &&
    value.base64.length % 4 === 0
  );
}

/** Rebuilds bytes sent with encodeBytesForMessage (or the legacy index object); null if neither. */
function decodeBytesFromMessage(value) {
  if (isBase64BytePayload(value)) {
    try {
      const bytes = base64ToBytes(value.base64);
      if (value.byteLength !== undefined && bytes.byteLength !== Number(value.byteLength)) {
        return null;
      }
      return bytes;
    } catch {
      return null;
    }
  }
  return deserializeSerializedByteObject(value);
}

/** Wire size of encodeBytesForMessage for a payload of `byteLength` bytes. */
function encodedMessageByteLength(byteLength) {
  return Math.ceil(byteLength / 3) * 4;
}

function isSerializedByteObject(value) {
  return Boolean(parseSerializedByteObjectMeta(value));
}

export {
  RUNTIME_MESSAGE_SAFE_MAX_BYTES,
  base64ToBytes,
  bytesToBase64,
  decodeBytesFromMessage,
  encodeBytesForMessage,
  encodedMessageByteLength,
  isBase64BytePayload,
  deserializeSerializedByteObject,
  isSerializedByteObject,
  parseSerializedByteObjectMeta,
};
