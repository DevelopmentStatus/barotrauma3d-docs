export function saveFile(name, bytes, type) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export const xml = (value) => value.replace(/[&<>"']/g, (character) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[character]));
export const xmlHeader = '<?xml version="1.0" encoding="utf-8"?>';

export async function loadReferences() {
  const response = await fetch(new URL("./references.json", import.meta.url));
  if (!response.ok) throw new Error("The modeling reference catalog could not load.");
  return response.json();
}

export function readGlb(bytes) {
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 28 || header.getUint32(0, true) !== 0x46546c67 ||
      header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== bytes.length ||
      header.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error("Choose a binary glTF 2.0 (.glb) file.");
  }
  const jsonEnd = 20 + header.getUint32(12, true);
  if (jsonEnd + 8 > bytes.length || header.getUint32(jsonEnd + 4, true) !== 0x004e4942 ||
      jsonEnd + 8 + header.getUint32(jsonEnd, true) !== bytes.length) {
    throw new Error("Export a GLB with embedded geometry and textures.");
  }
  const data = JSON.parse(new TextDecoder().decode(bytes.subarray(20, jsonEnd)));
  if (data.buffers?.length !== 1 || data.buffers[0].uri ||
      data.images?.some((image) => image.uri || image.bufferView === undefined)) {
    throw new Error("Export the GLB with all geometry and textures embedded.");
  }
  const meshNodes = (data.nodes || []).filter((node) => data.meshes?.[node.mesh]?.primitives?.length);
  if (!meshNodes.length) throw new Error("The GLB contains no mesh nodes.");
  return { bytes, data, meshNodes };
}

export function referenceGlb(boxes, extras = {}) {
  const nodes = [], meshes = [], accessors = [], bufferViews = [];
  const indices = [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4,
                   2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5];
  const stride = 8 * 3 * 4 + indices.length * 2;
  const binary = new DataView(new ArrayBuffer(stride * boxes.length));
  for (const [i, { name, bounds, marker }] of boxes.entries()) {
    const values = new Float32Array(bounds);
    const offset = i * stride;
    for (let corner = 0; corner < 8; corner++) {
      for (let axis = 0; axis < 3; axis++) {
        binary.setFloat32(offset + (corner * 3 + axis) * 4, values[axis + ((corner >> axis) & 1) * 3], true);
      }
    }
    indices.forEach((value, j) => binary.setUint16(offset + 96 + j * 2, value, true));
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: 96, target: 34962 },
                     { buffer: 0, byteOffset: offset + 96, byteLength: indices.length * 2, target: 34963 });
    accessors.push({ bufferView: i * 2, componentType: 5126, count: 8, type: "VEC3",
                     min: Array.from(values.slice(0, 3)), max: Array.from(values.slice(3)) },
                   { bufferView: i * 2 + 1, componentType: 5123, count: indices.length, type: "SCALAR" });
    nodes.push({ name, mesh: i });
    meshes.push({ primitives: [{ attributes: { POSITION: i * 2 }, indices: i * 2 + 1, material: marker ? 1 : 0 }] });
  }
  const model = { asset: { version: "2.0", generator: "Barotrauma 3D modeling guide", extras },
    scene: 0, scenes: [{ nodes: nodes.map((_, index) => index) }], nodes, meshes, accessors, bufferViews,
    buffers: [{ byteLength: binary.byteLength }],
    materials: [{ name: "Bounds guide", alphaMode: "BLEND", doubleSided: true,
                  pbrMetallicRoughness: { baseColorFactor: [.18, .45, 1, .24], metallicFactor: 0 } },
                { name: "Pivot", pbrMetallicRoughness: { baseColorFactor: [1, .39, .08, 1], metallicFactor: 0 } }] };
  const json = new TextEncoder().encode(JSON.stringify(model));
  const jsonSize = Math.ceil(json.length / 4) * 4;
  const buffer = new ArrayBuffer(28 + jsonSize + binary.byteLength);
  const view = new DataView(buffer);
  for (const [offset, value] of [[0, 0x46546c67], [4, 2], [8, buffer.byteLength], [12, jsonSize], [16, 0x4e4f534a],
                                [20 + jsonSize, binary.byteLength], [24 + jsonSize, 0x004e4942]]) {
    view.setUint32(offset, value, true);
  }
  new Uint8Array(buffer, 20, jsonSize).fill(32);
  new Uint8Array(buffer, 20, json.length).set(json);
  new Uint8Array(buffer, 28 + jsonSize).set(new Uint8Array(binary.buffer));
  return new Uint8Array(buffer);
}
