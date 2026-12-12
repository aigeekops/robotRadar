import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { packAttribute } from "./pack-showroom-attribute.mjs";
import {
  EXTMeshoptCompression,
  KHRMeshQuantization,
} from "@gltf-transform/extensions";
import {
  MeshoptDecoder,
  MeshoptEncoder,
  MeshoptSimplifier,
} from "meshoptimizer";
import { BufferAttribute } from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import {
  mergeVertices,
  toCreasedNormals,
} from "three/examples/jsm/utils/BufferGeometryUtils.js";

const root = new URL("../public/robots/g1/", import.meta.url);
const output = new URL("overview/", root);
const source = JSON.parse(
  await readFile(new URL("provenance.json", root), "utf8"),
);
const urdf = await readFile(new URL("robot.urdf", root), "utf8");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const parts = [...urdf.matchAll(/<visual\b[^>]*>([\s\S]*?)<\/visual>/g)].map(
  ([, visual]) => {
    const match =
      /<mesh\s+filename="\/robots\/g1\/meshes\/([a-z_0-9]+)\.STL"/.exec(visual);
    assert.ok(match, "Expected a pinned G1 visual mesh");
    return match[1];
  },
);
assert.ok(parts.length && new Set(parts).size === parts.length);

await Promise.all([
  MeshoptDecoder.ready,
  MeshoptEncoder.ready,
  MeshoptSimplifier.ready,
  mkdir(output, { recursive: true }),
]);
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({
    "meshopt.encoder": MeshoptEncoder,
    "meshopt.decoder": MeshoptDecoder,
  });
const g = new Document();
const scene = g.createScene();
const buffer = g.createBuffer();
const files = [];
const attributes = ["position", "normal"];

function simplify(stl, name) {
  stl.computeBoundingBox();
  stl.deleteAttribute("normal");
  const indexed = mergeVertices(stl, 0.000001);
  const initial = Uint32Array.from(indexed.index.array);
  const [triangles, error] = MeshoptSimplifier.simplify(
    initial,
    indexed.getAttribute("position").array,
    3,
    Math.floor((initial.length * 0.12) / 3) * 3,
    0.0007,
    ["ErrorAbsolute", "LockBorder"],
  );
  indexed.setIndex(new BufferAttribute(triangles, 1));
  const surface = indexed.toNonIndexed();
  // Work in millimetres for the creased-normal helper's position buckets.
  const normals = toCreasedNormals(
    surface.clone().scale(1000, 1000, 1000),
    Math.PI / 4,
  );
  surface.setAttribute("normal", normals.getAttribute("normal"));
  const preview = mergeVertices(surface, 0.000001);
  preview.computeBoundingBox();
  assert.ok(triangles.length > 0 && triangles.length <= initial.length, name);
  assert.ok(
    stl.boundingBox.min.distanceTo(preview.boundingBox.min) < 0.0015,
    name,
  );
  assert.ok(
    stl.boundingBox.max.distanceTo(preview.boundingBox.max) < 0.0015,
    name,
  );
  return { preview, error };
}

for (const name of parts) {
  const sourceFile = `meshes/${name}.STL`;
  const original = await readFile(new URL(sourceFile, root));
  const sourceSha256 = sha256(original);
  assert.equal(
    sourceSha256,
    source.files.find((file) => file.file === sourceFile)?.sha256,
  );
  const stl = new STLLoader().parse(
    original.buffer.slice(
      original.byteOffset,
      original.byteOffset + original.byteLength,
    ),
  );
  const sourceTriangles = stl.getAttribute("position").count / 3;
  const { preview, error } = simplify(stl, name);
  const indices = Uint32Array.from(preview.index.array);
  const [remap, count] = MeshoptEncoder.reorderMesh(indices, true, true);
  const primitive = g.createPrimitive().setIndices(
    g
      .createAccessor()
      .setType("SCALAR")
      .setBuffer(buffer)
      .setArray(count <= 65536 ? Uint16Array.from(indices) : indices),
  );
  for (const attribute of attributes) {
    const input = preview.getAttribute(attribute).array;
    const values = new Float32Array(count * 3);
    for (let old = 0; old < remap.length; old++)
      if (remap[old] !== 0xffffffff)
        values.set(input.subarray(old * 3, old * 3 + 3), remap[old] * 3);
    primitive.setAttribute(
      attribute.toUpperCase(),
      packAttribute(
        g.createAccessor().setType("VEC3").setBuffer(buffer),
        attribute.toUpperCase(),
        values,
      ),
    );
  }
  scene.addChild(
    g.createNode(name).setMesh(g.createMesh().addPrimitive(primitive)),
  );
  files.push({
    name,
    sourceFile,
    sourceSha256,
    triangles: indices.length / 3,
    sourceTriangles,
    simplifierErrorMeters: error,
  });
}

g.createExtension(KHRMeshQuantization).setRequired(true);
g.createExtension(EXTMeshoptCompression).setRequired(true);
const glb = await io.writeBinary(g);
const decoded = (await io.readBinary(glb)).getRoot().listScenes()[0];
const decodedNodes = new Map(
  decoded.listChildren().map((node) => [node.getName(), node]),
);
assert.equal(decodedNodes.size, parts.length);
for (const node of scene.listChildren()) {
  const expected = node.getMesh().listPrimitives()[0];
  const actual = decodedNodes.get(node.getName()).getMesh().listPrimitives()[0];
  const before = expected.getIndices().getArray();
  const after = actual.getIndices().getArray();
  assert.equal(after.length, before.length, node.getName());
  // Meshopt may rotate the three indices of a triangle without changing its winding.
  for (let i = 0; i < before.length; i += 3) {
    const [a, b, c] = after.subarray(i, i + 3);
    assert.ok(
      (a === before[i] && b === before[i + 1] && c === before[i + 2]) ||
        (a === before[i + 1] && b === before[i + 2] && c === before[i]) ||
        (a === before[i + 2] && b === before[i] && c === before[i + 1]),
      node.getName(),
    );
  }
  for (const attr of attributes) {
    const semantic = attr.toUpperCase();
    assert.deepEqual(
      actual.getAttribute(semantic).getArray(),
      expected.getAttribute(semantic).getArray(),
      node.getName(),
    );
  }
}

const file = "g1-showroom.glb";
await writeFile(new URL(file, output), glb);
await writeFile(
  new URL("provenance.json", output),
  JSON.stringify(
    {
      repository: source.repository,
      commit: source.commit,
      license: source.license,
      method:
        "Single Meshopt-compressed showroom GLB with a simplified named node per URDF visual mesh, in source coordinates.",
      quantization:
        "KHR_mesh_quantization, normalized positions (16-bit, max 0.016 mm per axis) and normals (8-bit).",
      file,
      sha256: sha256(glb),
      files,
    },
    null,
    2,
  ) + "\n",
);
console.log(`G1 showroom: ${files.length} meshes, ${glb.length} bytes`);
