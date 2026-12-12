// Regenerate with: npx tsx scripts/generate-go2-overview.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { DOMParser } from "@xmldom/xmldom";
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
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh } from "three";
import { ColladaLoader } from "three/examples/jsm/loaders/ColladaLoader.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { photographicMaterial } from "../src/viewer/realism.ts";

globalThis.DOMParser = DOMParser;
const root = new URL("../public/robots/go2/", import.meta.url);
const output = new URL("overview/", root);
const read = (file) => readFile(new URL(file, root));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const source = JSON.parse(await read("provenance.json"));
const urdf = new DOMParser().parseFromString(
  String(await read("robot.urdf")),
  "text/xml",
);
const paths = new Set(
  Array.from(urdf.getElementsByTagName("visual"), (visual) =>
    visual.getElementsByTagName("mesh")[0].getAttribute("filename"),
  ),
);
const doc = new Document();
const scene = doc.createScene();
const buffer = doc.createBuffer();
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({
    "meshopt.encoder": MeshoptEncoder,
    "meshopt.decoder": MeshoptDecoder,
  });
await Promise.all([
  MeshoptSimplifier.ready,
  MeshoptEncoder.ready,
  MeshoptDecoder.ready,
]);

function previewPrimitive(geometry, group, material) {
  const surface = new BufferGeometry();
  // The seven sources have solid colours and no maps. Preserve authored normals
  // and simplify each material island separately, including the small logo.
  for (const key of ["position", "normal"]) {
    const values = geometry.getAttribute(key).array;
    surface.setAttribute(
      key,
      new BufferAttribute(
        values.subarray(group.start * 3, (group.start + group.count) * 3),
        3,
      ),
    );
  }
  const indexed = mergeVertices(surface, 0.0000001);
  const pos = indexed.getAttribute("position").array;
  const normal = indexed.getAttribute("normal").array;
  const [indices, error] = MeshoptSimplifier.simplifyWithAttributes(
    Uint32Array.from(indexed.index.array),
    pos,
    3,
    normal,
    3,
    [0.002, 0.002, 0.002],
    null,
    Math.max(3, Math.floor((group.count * 0.12) / 3) * 3),
    0.0007,
    ["ErrorAbsolute", "LockBorder"],
  );
  assert.ok(indices.length > 0 && error <= 0.000701);
  const [remap, count] = MeshoptEncoder.reorderMesh(indices, true, true);
  const accessor = (type, array) =>
    doc.createAccessor().setBuffer(buffer).setType(type).setArray(array);
  const primitive = doc
    .createPrimitive()
    .setMaterial(material)
    .setIndices(
      accessor("SCALAR", count <= 65536 ? Uint16Array.from(indices) : indices),
    );
  for (const [key, values] of [
    ["POSITION", pos],
    ["NORMAL", normal],
  ]) {
    const compact = new Float32Array(count * 3);
    for (let i = 0; i < remap.length; i++) {
      if (remap[i] !== 0xffffffff)
        compact.set(values.subarray(i * 3, i * 3 + 3), remap[i] * 3);
    }
    primitive.setAttribute(
      key,
      packAttribute(
        doc.createAccessor().setBuffer(buffer).setType("VEC3"),
        key,
        compact,
      ),
    );
  }
  return { primitive, triangles: indices.length / 3, error };
}

const files = [];
for (const path of paths) {
  const [, name] = /^\/robots\/go2\/dae\/([a-z_]+)\.dae$/.exec(path);
  const sourceFile = `dae/${name}.dae`;
  const bytes = await read(sourceFile);
  assert.equal(
    sha256(bytes),
    source.files.find((entry) => entry.file === sourceFile)?.sha256,
  );
  const imported = new ColladaLoader().parse(String(bytes), "").scene;
  const [mesh] = imported.children;
  assert.ok(
    imported.children.length === 1 &&
      mesh instanceof Mesh &&
      !mesh.geometry.index,
  );
  assert.deepEqual(imported.scale.toArray(), [1, 1, 1]);
  const materials = [mesh.material].flat();
  const gltfMesh = doc.createMesh(name);
  let triangles = 0,
    error = 0;
  for (const [i, group] of mesh.geometry.groups.entries()) {
    assert.equal(group.materialIndex, i);
    const original = materials[i];
    assert.ok(!Object.values(original).some((value) => value?.isTexture));
    const finish = photographicMaterial(original);
    assert.ok(!finish.transparent && finish.opacity === 1);
    const material = doc
      .createMaterial(original.name)
      .setBaseColorFactor([...finish.color.toArray(), 1])
      .setEmissiveFactor(finish.emissive.toArray())
      .setMetallicFactor(finish.metalness)
      .setRoughnessFactor(finish.roughness)
      .setDoubleSided(finish.side === DoubleSide);
    const part = previewPrimitive(mesh.geometry, group, material);
    gltfMesh.addPrimitive(part.primitive);
    triangles += part.triangles;
    error = Math.max(error, part.error);
  }
  // URDFLoader resets the imported root's rotation. Keep the DAE child
  // transform, including mirrored-leg offsets, in the same local coordinates.
  scene.addChild(
    doc
      .createNode(name)
      .setMesh(gltfMesh)
      .setTranslation(mesh.position.toArray())
      .setRotation(mesh.quaternion.toArray())
      .setScale(mesh.scale.toArray()),
  );
  files.push({
    name,
    sourceFile,
    sourceSha256: sha256(bytes),
    triangles,
    sourceTriangles: mesh.geometry.getAttribute("position").count / 3,
    simplifierErrorMeters: error,
  });
}
doc.createExtension(KHRMeshQuantization).setRequired(true);
doc.createExtension(EXTMeshoptCompression).setRequired(true);
const glb = await io.writeBinary(doc);
const decoded = (await io.readBinary(glb)).getRoot().listScenes()[0];
assert.equal(decoded.listChildren().length, paths.size);
for (const [i, node] of decoded.listChildren().entries()) {
  const reference = scene.listChildren()[i];
  assert.equal(node.getName(), reference.getName());
  const primitives = node.getMesh().listPrimitives();
  assert.equal(primitives.length, reference.getMesh().listPrimitives().length);
  for (const [j, primitive] of primitives.entries()) {
    const expected = reference.getMesh().listPrimitives()[j];
    assert.equal(
      primitive.getIndices().getCount(),
      expected.getIndices().getCount(),
    );
    for (const key of ["POSITION", "NORMAL"])
      assert.deepEqual(
        primitive.getAttribute(key).getArray(),
        expected.getAttribute(key).getArray(),
      );
  }
}
const file = "go2-showroom.glb";
await mkdir(output, { recursive: true });
await writeFile(new URL(file, output), glb);
await writeFile(
  new URL("provenance.json", output),
  JSON.stringify(
    {
      repository: source.repository,
      commit: source.commit,
      license: source.license,
      method:
        "Meshopt showroom preview of seven DAE visuals. Each material group is simplified in source coordinates with authored normals.",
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
console.log(
  `Go2 showroom: ${files.length} source visuals, ${glb.length} bytes`,
);
