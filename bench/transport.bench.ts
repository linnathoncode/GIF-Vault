// How long it takes to move N MB of video bytes background -> offscreen through a
// JSON-serialized chrome.runtime message. Run: node bench/transport.bench.mjs [old|new]
import * as transport from "../src/lib/byte-transport.js";

const mode = process.argv[2] || "both";
const sizes = [1, 8, 30];

function bytesOf(mb) {
  const b = new Uint8Array(mb * 1024 * 1024);
  let x = 12345;
  for (let i = 0; i < b.length; i++) { x = (x * 1103515245 + 12345) >>> 0; b[i] = x >>> 24; }
  return b;
}

function time(fn) {
  const t0 = performance.now();
  const out = fn();
  return [performance.now() - t0, out];
}

for (const mb of sizes) {
  const bytes = bytesOf(mb);
  if (mode !== "new") {
    // Old wire format: the Uint8Array is JSON-serialized as {"0":n,"1":n,...}.
    const [ms, len] = time(() => {
      const wire = JSON.stringify({ inputBytes: bytes });
      const msg = JSON.parse(wire);
      const ok = transport.isSerializedByteObject(msg.inputBytes); // offscreen validation
      const out = transport.deserializeSerializedByteObject(msg.inputBytes);
      if (!ok || out.length !== bytes.length) throw new Error("bad");
      return wire.length;
    });
    console.log(`old  ${String(mb).padStart(3)} MB  ${ms.toFixed(0).padStart(7)} ms  wire ${(len / 1048576).toFixed(1).padStart(6)} MB`);
  }
  if (mode !== "old" && transport.encodeBytesForMessage) {
    const [ms, len] = time(() => {
      const wire = JSON.stringify({ inputBytes: transport.encodeBytesForMessage(bytes) });
      const msg = JSON.parse(wire);
      const out = transport.decodeBytesFromMessage(msg.inputBytes);
      if (out.length !== bytes.length || out[12345] !== bytes[12345]) throw new Error("bad");
      return wire.length;
    });
    console.log(`new  ${String(mb).padStart(3)} MB  ${ms.toFixed(0).padStart(7)} ms  wire ${(len / 1048576).toFixed(1).padStart(6)} MB`);
  }
}
