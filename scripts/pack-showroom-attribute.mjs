import assert from "node:assert/strict";

// Each preview part is expressed in local metres within [-1, 1]. Normalized
// integers preserve that coordinate system, so swapping in full geometry
// needs no extra translation or scale on URDF links.
export function packAttribute(accessor, semantic, values) {
  const position = semantic === "POSITION";
  const units = position ? 32767 : 127;
  const packed = position
    ? new Int16Array(values.length)
    : new Int8Array(values.length);
  for (let i = 0; i < values.length; ++i) {
    assert.ok(
      Math.abs(values[i]) <= 1.000001,
      "Attribute outside normalized range",
    );
    packed[i] = Math.round(values[i] * units);
    assert.ok(Math.abs(packed[i] / units - values[i]) <= 0.5 / units);
  }
  return accessor.setArray(packed).setNormalized(true);
}
