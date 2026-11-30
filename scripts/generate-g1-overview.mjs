import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression } from "@gltf-transform/extensions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { BufferAttribute } from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import {
  mergeVertices,
  toCreasedNormals,
} from "three/examples/jsm/utils/BufferGeometryUtils.js";
import parts from "../src/viewer/g1OverviewAssets.json" with { type: "json" };

const root = new URL("../public/robots/g1/", import.meta.url);
const output = new URL("overview/", root);
const source = JSON.parse(
  await readFile(new URL("provenance.json", root), "utf8"),
);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
await Promise.all([
  MeshoptEncoder.ready,
  MeshoptSimplifier.ready,
  mkdir(output, { recursive: true }),
]);
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression])
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder });
const files = [];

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
  stl.computeBoundingBox();
  stl.deleteAttribute("normal");
  const indexed = mergeVertices(stl, 0.000001);
  const initial = Uint32Array.from(indexed.index.array);
  const [triangles, simplifierError] = MeshoptSimplifier.simplify(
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
  assert.ok(triangles.length < initial.length / 2, name);
  assert.ok(
    stl.boundingBox.min.distanceTo(preview.boundingBox.min) < 0.0015,
    name,
  );
  assert.ok(
    stl.boundingBox.max.distanceTo(preview.boundingBox.max) < 0.0015,
    name,
  );

  const indices = Uint32Array.from(preview.index.array);
  const [remap, count] = MeshoptEncoder.reorderMesh(indices, true, true);
  const g = new Document();
  const buffer = g.createBuffer();
  const primitive = g.createPrimitive().setIndices(
    g
      .createAccessor()
      .setType("SCALAR")
      .setBuffer(buffer)
      .setArray(count <= 65536 ? Uint16Array.from(indices) : indices),
  );
  for (const attribute of ["position", "normal"]) {
    const input = preview.getAttribute(attribute).array;
    const values = new Float32Array(count * 3);
    for (let old = 0; old < remap.length; old++)
      if (remap[old] !== 0xffffffff)
        values.set(input.subarray(old * 3, old * 3 + 3), remap[old] * 3);
    primitive.setAttribute(
      attribute.toUpperCase(),
      g.createAccessor().setType("VEC3").setBuffer(buffer).setArray(values),
    );
  }
  g.createScene().addChild(
    g.createNode(name).setMesh(g.createMesh().addPrimitive(primitive)),
  );
  g.createExtension(EXTMeshoptCompression).setRequired(true);
  const glb = await io.writeBinary(g);
  const file = `${name}.glb`;
  await writeFile(new URL(file, output), glb);
  files.push({
    file,
    sourceFile,
    sourceSha256,
    sha256: sha256(glb),
    triangles: triangles.length / 3,
    sourceTriangles: initial.length / 3,
    simplifierErrorMeters: simplifierError,
  });
  console.log(
    `${name}: ${initial.length / 3} → ${triangles.length / 3} triangles, ${glb.length} bytes`,
  );
}

await writeFile(
  new URL("provenance.json", output),
  JSON.stringify(
    {
      repository: source.repository,
      commit: source.commit,
      license: source.license,
      method:
        "Indexed, simplified preview meshes with creased normals and EXT_meshopt_compression; coordinates in source units.",
      files,
    },
    null,
    2,
  ) + "\n",
);
