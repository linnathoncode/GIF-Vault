// Floor for a JSON message carrying 8/30 MB: just stringify+parse a ready-made string of the
// encoded size (no encode/decode). Whatever the codec adds on top is the remaining headroom.
for (const mb of [8, 30]) {
  const s = "A".repeat(Math.ceil((mb * 1048576) / 3) * 4);
  const t0 = performance.now();
  const back = JSON.parse(JSON.stringify({ inputBytes: { base64: s } }));
  if (back.inputBytes.base64.length !== s.length) throw new Error("bad");
  console.log(`floor ${String(mb).padStart(3)} MB  ${(performance.now() - t0).toFixed(0).padStart(5)} ms (JSON copy only)`);
}
