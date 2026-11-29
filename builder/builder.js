"use strict";

const byId = (id) => document.getElementById(id);
const form = byId("builder");
const search = byId("search");
const results = byId("results");
const identifier = byId("identifier");
const kind = byId("kind");
const model = byId("model");
const meshPicker = byId("node-select");
const status = byId("status");
const catalogStatus = byId("catalog-status");
let catalog = [];
let gameVersion = "1.15.33.2";
let glb = null;
let reading = false;

function updateResults() {
  const terms = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = catalog.filter(([id, name]) =>
    terms.every((term) => `${name} ${id}`.toLowerCase().includes(term)));
  const previous = results.value;
  results.replaceChildren(new Option("Choose an item", ""));
  for (const [id, name] of matches) {
    results.add(new Option(name === id ? id : `${name} (${id})`, id));
  }
  if (matches.some(([id]) => id === previous)) results.value = previous;
  catalogStatus.textContent = `${matches.length} of ${catalog.length} vanilla items · Barotrauma ${gameVersion}`;
}

search.addEventListener("input", updateResults);
results.addEventListener("change", () => {
  if (results.value) identifier.value = results.value;
});

fetch("items.json")
  .then((response) => {
    if (!response.ok) throw new Error("Catalog unavailable.");
    return response.json();
  })
  .then((data) => {
    catalog = data.items;
    gameVersion = data.gameVersion;
    updateResults();
  })
  .catch(() => {
    search.disabled = true;
    results.disabled = true;
    catalogStatus.textContent = "The item catalog could not load. You can still enter an identifier.";
  });

function propSettings() {
  const mount = byId("mount").value;
  const z = Number(byId("z-offset").value);
  const overlay = byId("overlay").checked;
  return { mount, z, overlay, advanced: mount !== "auto" || z !== 0 || overlay };
}

function updateOptions() {
  byId("prop-options").hidden = kind.value !== "prop";
  byId("advanced-note").hidden = !propSettings().advanced;
  byId("node-picker").hidden = glb === null;
  byId("node-entry").hidden = glb !== null;
}

for (const id of ["kind", "mount", "z-offset", "overlay"]) {
  byId(id).addEventListener("input", updateOptions);
}

function showStatus(message, error = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", error);
}

for (const button of document.querySelectorAll("[data-example]")) {
  button.disabled = false;
  button.addEventListener("click", () => {
    const { item, name, node, mount = "auto", z = "0", overlay } = button.dataset;
    identifier.value = item;
    byId("mod-name").value = name;
    kind.value = node ? "prop" : "item";
    byId("node-name").value = node || "MyProp";
    byId("mount").value = mount;
    byId("z-offset").value = z;
    byId("overlay").checked = overlay !== undefined;
    if (!search.disabled) {
      search.value = item;
      updateResults();
      if (catalog.some(([id]) => id === item)) results.value = item;
    }
    if (node && Array.from(meshPicker.options).some((option) => option.value === node)) meshPicker.value = node;
    updateOptions();
    const asset = model.files[0];
    byId("example-status").textContent = asset
      ? `Loaded ${name}. Your selected file (${asset.name}) is still attached.`
      : `Loaded ${name}. Attach a GLB or download the template.`;
  });
}

function readGlb(bytes) {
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

model.addEventListener("change", async () => {
  const file = model.files[0];
  glb = null;
  reading = !!file;
  byId("download").disabled = reading;
  model.setCustomValidity("");
  showStatus(file ? "Reading GLB…" : "");
  try {
    if (file) {
      const asset = readGlb(new Uint8Array(await file.arrayBuffer()));
      if (model.files[0] !== file) return;
      glb = asset;
      const nodes = [...new Set(glb.meshNodes.map((node) => node.name).filter(Boolean))];
      meshPicker.replaceChildren(...nodes.map((name) => new Option(name, name)));
      showStatus(`${file.name} is ready to include.`);
    }
  } catch (error) {
    if (model.files[0] !== file) return;
    model.setCustomValidity(error.message);
    showStatus(error.message, true);
  } finally {
    if (model.files[0] === file) {
      reading = false;
      byId("download").disabled = false;
      updateOptions();
    }
  }
});

const xml = (value) => value.replace(/[&<>"']/g, (character) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[character]));
const manifestPath = "Barotrauma3D/Barotrauma3D.xml";
const xmlHeader = '<?xml version="1.0" encoding="utf-8"?>';

function buildFiles(id, modName) {
  const prop = kind.value === "prop";
  const { mount, z, overlay, advanced } = propSettings();
  const version = prop && advanced ? 2 : 1;
  const modelPath = prop ? "Barotrauma3D/Models/Props/Replacement.glb" : "Barotrauma3D/Models/Replacement.glb";
  const nodeName = prop ? (glb ? meshPicker.value : byId("node-name").value.trim()) : "";
  if (prop && !nodeName) throw new Error("Give the prop mesh an object name in Blender, then export it again.");
  if (prop && !Number.isFinite(z)) throw new Error("Enter a finite Z offset in metres.");
  if (!prop && glb) {
    const mesh = glb.meshNodes[0];
    const primitives = glb.data.meshes[mesh.mesh].primitives;
    const material = glb.data.materials?.[primitives[0].material];
    if (glb.meshNodes.length !== 1 || glb.data.skins?.length || primitives.length !== 1 ||
        (primitives[0].mode ?? 4) !== 4 || !material?.pbrMetallicRoughness?.baseColorTexture) {
      throw new Error("Held and dropped items need one unskinned mesh, one triangle primitive, and an embedded base-color texture.");
    }
  }

  const placement = version === 2
    ? ` mount="${mount}" zoffset="${z}" spritebehindoverlay="${overlay}"`
    : "";
  const mapping = prop
    ? `  <Prop item="${xml(id)}" piece="${xml(nodeName)}"${placement} />`
    : `  <Item identifier="${xml(id)}" model="${modelPath}" sprite="false" />`;
  const manifest = `${xmlHeader}\n<Barotrauma3D version="${version}">\n${mapping}\n</Barotrauma3D>\n`;
  const modelEntry = `  <Other file="%ModDir%/${modelPath}" />`;
  const filelist = `${xmlHeader}
<contentpackage name="${xml(modName)}" corepackage="false" gameversion="${gameVersion}" modversion="1.0.0">
  <Dependency identifier="barotrauma3d" names="Barotrauma 3D" ids="3847199015" isoptional="false" />
  <Other file="%ModDir%/${manifestPath}" />
${modelEntry}
</contentpackage>
`;
  const install = glb
    ? ""
    : `Template: save your exported GLB as ${modelPath} before enabling this package.\nThe filelist and model mapping already point to that path.\n`;
  const tuning = prop
    ? `Prop node: ${nodeName}\nMount: ${mount}\nZ offset: ${z} m (+Z moves toward the front wall, -Z toward the back wall)\nSprite behind foreground decor: ${overlay}\nThe renderer reads the mount and Z offset from Barotrauma3D.xml. For a\nwall prop, model the rear face at Blender Y=0, extending along -Y.\nFront-wall props turn to face the room, so a negative offset moves them\naway from the front wall. Edit the Prop mapping and run b3d reload to\ntest placement changes.`
    : "Export one unskinned mesh with one base-color texture. Barotrauma 3D fits it\nto the item sprite. Tune scale or offset on the Item entry if needed.";
  const readme = `${modName}
Target item: ${id}
Requires Barotrauma 3D 0.1.${version === 2 ? 4 : 3} or later.

${install}
Extract this folder into the game's LocalMods folder.
Enable both packages, enter a 3D round, then run b3d extensions in the F3
console to check your package. For a modded item, also enable its parent mod
and add that mod as a dependency before publishing.

${tuning}

Use Mods > Publish in Barotrauma to publish your own assets.
https://developmentstatus.github.io/barotrauma3d-docs/builder/#placement
`;

  const { strToU8 } = window.fflate;
  const files = {
    "filelist.xml": strToU8(filelist),
    [manifestPath]: strToU8(manifest),
    "README.txt": strToU8(readme),
  };
  if (glb) files[modelPath] = glb.bytes;
  else files[`${modelPath}.txt`] = strToU8(`Save your GLB here as ${modelPath.split("/").pop()}.\n`);
  return files;
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (reading) return;
  try {
    const id = identifier.value.trim();
    if (!id || /[\s<>&"'\\/\u0000-\u001f]/u.test(id)) {
      throw new Error("Enter the exact item identifier, without spaces or path separators.");
    }
    const modName = byId("mod-name").value.trim() || `${id} 3D`;
    const slug = modName.normalize("NFKD").replace(/[^a-z0-9 _-]/gi, "").trim().replace(/ +/g, "-");
    let folder = slug.slice(0, 80) || "Model-Mod";
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(folder)) folder += "-mod";
    const files = buildFiles(id, modName);
    const entries = Object.fromEntries(Object.entries(files).map(([path, bytes]) => [`${folder}/${path}`, bytes]));
    const archive = window.fflate.zipSync(entries, { level: 0 });
    const download = document.createElement("a");
    const url = URL.createObjectURL(new Blob([archive], { type: "application/zip" }));
    download.href = url;
    download.download = `${folder}.zip`;
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    showStatus(glb ? "ZIP created. Extract its folder into LocalMods." : "Template created. Add your GLB at the path in the README before enabling the mod.");
  } catch (error) {
    showStatus(error.message, true);
  }
});

updateOptions();
