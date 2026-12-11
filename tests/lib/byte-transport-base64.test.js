import { describe, expect, it } from "vitest";
import {
  decodeBytesFromMessage,
  encodeBytesForMessage,
  encodedMessageByteLength,
  bytesToBase64,
  base64ToBytes,
} from "../../src/lib/byte-transport.js";

const sample = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 131 + 7) & 255);

describe("base64 byte transport", () => {
  it("round-trips through JSON for many sizes", () => {
    for (const n of [0, 1, 2, 3, 4, 5, 255, 0x8000, 0x8001, 100_000]) {
      const bytes = sample(n);
      const wire = JSON.parse(JSON.stringify({ inputBytes: encodeBytesForMessage(bytes) }));
      const out = decodeBytesFromMessage(wire.inputBytes);
      expect(out).toEqual(bytes);
      expect(JSON.stringify(wire.inputBytes.base64).length - 2).toBe(encodedMessageByteLength(n));
    }
  });

  it("still accepts the legacy index-object form", () => {
    const legacy = JSON.parse(JSON.stringify(sample(10)));
    expect(decodeBytesFromMessage(legacy)).toEqual(sample(10));
  });

  it("rejects a length mismatch and junk", () => {
    expect(decodeBytesFromMessage({ base64: "AAAA", byteLength: 7 })).toBeNull();
    expect(decodeBytesFromMessage({ base64: 5 })).toBeNull();
    expect(decodeBytesFromMessage("nope")).toBeNull();
  });

  it("agrees with Buffer", () => {
    const bytes = sample(70_000);
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    expect(base64ToBytes(Buffer.from(bytes).toString("base64"))).toEqual(bytes);
  });
});
