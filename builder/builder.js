import { readGlb, saveFile, xml, xmlHeader } from "./model-tools.mjs";

const byId = (id) => document.getElementById(id);
const form = byId("builder");
const search = byId("search");
const results = byId("results");
const identifier = byId("identifier");
const kind = byId("kind");
const model = byId("model");
const textureFile = byId("texture-file");
const meshPicker = byId("node-select");
const status = byId("status");
const catalogStatus = byId("catalog-status");
const entriesBody = byId("entries");
let catalog = [];
let gameVersion = "1.15.33.2";
let glb = null;
let png = null;
let reading = false;

/** The mod's contents: one row per item model, prop model or texture. */
const entries = [];

const KIND_LABEL = { item: "Item model", prop: "Prop model", texture: "Texture" };
/** Lowest Barotrauma 3D version that reads each manifest version. */
const NEEDS = { 1: "0.1.3", 2: "0.1.4", 3: "0.1.5" };
const manifestPath = "Barotrauma3D/Barotrauma3D.xml";

// ---- Catalog search ---------------------------------------------------------------------------------------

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
  if (results.value) setIdentifier(results.value);
});

function setIdentifier(id) {
  identifier.value = id;
  identifier.dispatchEvent(new Event("input"));
}

identifier.addEventListener("input", () => {
  // Keep the texture's model key in step while it still follows the identifier.
  const key = byId("texture-model");
  if (!key.value || key.dataset.auto === "true") {
    key.value = identifier.value.trim() ? `Items/${identifier.value.trim()}` : "";
    key.dataset.auto = "true";
  }
});
byId("texture-model").addEventListener("input", (event) => { event.target.dataset.auto = "false"; });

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

// ---- Entry form -------------------------------------------------------------------------------------------

function propSettings() {
  const mount = byId("mount").value;
  const z = Number(byId("z-offset").value);
  const overlay = byId("overlay").checked;
  return { mount, z, overlay, advanced: mount !== "auto" || z !== 0 || overlay };
}

function updateOptions() {
  const type = kind.value;
  byId("prop-options").hidden = type !== "prop";
  byId("texture-options").hidden = type !== "texture";
  byId("model-field").hidden = type === "texture";
  byId("advanced-note").hidden = !propSettings().advanced;
  byId("node-picker").hidden = glb === null;
  byId("node-entry").hidden = glb !== null;
}

for (const id of ["kind", "mount", "z-offset", "overlay"]) {
  byId(id).addEventListener("input", updateOptions);
}

function showStatus(element, message, error = false) {
  element.textContent = message;
  element.toggleAttribute("data-error", error);
}

for (const button of document.querySelectorAll("[data-example]")) {
  button.disabled = false;
  button.addEventListener("click", () => {
    const { item, name, node, mount = "auto", z = "0", overlay } = button.dataset;
    if (!byId("mod-name").value.trim()) byId("mod-name").value = name;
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
    setIdentifier(item);
    updateOptions();
    const asset = model.files[0];
    byId("example-status").textContent = asset
      ? `Loaded ${item}. Your selected file (${asset.name}) is still attached. Press Add to list.`
      : `Loaded ${item}. Attach a GLB, or press Add to list to save it as a placeholder.`;
  });
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

model.addEventListener("change", async () => {
  const file = model.files[0];
  glb = null;
  reading = !!file;
  byId("add").disabled = reading;
  model.setCustomValidity("");
  showStatus(status, file ? "Reading GLB…" : "");
  try {
    if (file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const asset = readGlb(bytes);
      const hash = await sha256(bytes);
      if (model.files[0] !== file) return;
      glb = { ...asset, hash, fileName: file.name };
      const nodes = [...new Set(glb.meshNodes.map((node) => node.name).filter(Boolean))];
      meshPicker.replaceChildren(...nodes.map((name) => new Option(name, name)));
      const typed = byId("node-name").value.trim();
      if (nodes.includes(typed)) meshPicker.value = typed;
      showStatus(status, `${file.name} is ready. Press Add to list.`);
    }
  } catch (error) {
    if (model.files[0] !== file) return;
    model.setCustomValidity(error.message);
    showStatus(status, error.message, true);
  } finally {
    if (model.files[0] === file) {
      reading = false;
      byId("add").disabled = false;
      updateOptions();
    }
  }
});

textureFile.addEventListener("change", async () => {
  const file = textureFile.files[0];
  png = null;
  textureFile.setCustomValidity("");
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (textureFile.files[0] !== file) return;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 8 || signature.some((value, i) => bytes[i] !== value)) {
    textureFile.setCustomValidity("Choose a PNG image.");
    showStatus(status, "Choose a PNG image.", true);
    return;
  }
  png = { bytes, fileName: file.name };
  showStatus(status, `${file.name} is ready. Press Add to list.`);
});

const badName = /[\s<>&"'\\/:*?|\u0000-\u001f]/u;

function checkIdentifier() {
  const id = identifier.value.trim();
  if (!id || badName.test(id)) throw new Error("Enter the exact item identifier, without spaces or path separators.");
  return id;
}

/** A model key as the renderer writes it: forward slashes, no .glb, Items/x/x folded to Items/x. */
function normalizeKey(value) {
  let parts = value.trim().replace(/\\/g, "/").replace(/\.glb$/i, "").split("/").filter(Boolean);
  if (parts.length >= 2 && parts.at(-1).toLowerCase() === parts.at(-2).toLowerCase()) parts = parts.slice(0, -1);
  return parts.join("/");
}

/** A material name as its PNG is named: no image extension, no characters a file name cannot hold. */
function materialFileName(value) {
  const name = value.trim().replace(/\.(png|jpe?g)$/i, "").replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_");
  return name || "_";
}

function readTint() {
  const text = byId("tint").value.trim();
  if (!text) return null;
  const values = text.split(",").map((part) => Number(part.trim()));
  if (values.length !== 3 || values.some((v) => !Number.isFinite(v) || v < 0 || v > 4)) {
    throw new Error("Enter the tint as three numbers between 0 and 4, such as 1,0.8,0.8.");
  }
  return values;
}

function entryFromForm() {
  const type = kind.value;
  if (type === "texture") {
    const key = normalizeKey(byId("texture-model").value);
    const parts = key.split("/");
    if (!key || parts.some((part) => part === "." || part === ".." || /[<>:"|?*\u0000-\u001f]/u.test(part))) {
      throw new Error("Enter the model key, such as Items/crowbar. Run b3d textures in a 3D round to list them.");
    }
    const material = byId("texture-material").value.trim();
    const tint = readTint();
    if (!png && !tint) throw new Error("Attach a PNG, enter a tint, or both.");
    return { type, key, material, png, tint, target: material ? `${key} · ${material}` : `${key} · every material` };
  }
  const id = checkIdentifier();
  if (type === "item") {
    if (glb) {
      const mesh = glb.meshNodes[0];
      const primitives = glb.data.meshes[mesh.mesh].primitives;
      const material = glb.data.materials?.[primitives[0].material];
      if (glb.meshNodes.length !== 1 || glb.data.skins?.length || primitives.length !== 1 ||
          (primitives[0].mode ?? 4) !== 4 || !material?.pbrMetallicRoughness?.baseColorTexture) {
        throw new Error("Held and dropped items need one unskinned mesh, one triangle primitive, and an embedded base-color texture.");
      }
    }
    return { type, id, glb, target: id };
  }
  const node = glb ? meshPicker.value : byId("node-name").value.trim();
  if (!node) throw new Error("Give the prop mesh an object name in Blender, then export it again.");
  const settings = propSettings();
  if (!Number.isFinite(settings.z)) throw new Error("Enter a finite Z offset in metres.");
  return { type, id, glb, node, ...settings, target: id };
}

/** The key that makes two entries the same slot: a later one replaces it. */
const slot = (entry) => entry.type === "texture"
  ? `texture|${entry.key.toLowerCase()}|${materialFileName(entry.material || "*").toLowerCase()}`
  : `${entry.type}|${entry.id.toLowerCase()}`;

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (reading) return;
  try {
    const entry = entryFromForm();
    if (entry.type === "prop") {
      const clash = entries.find((other) => other.type === "prop" && other.node === entry.node &&
        other.id.toLowerCase() !== entry.id.toLowerCase() && (!entry.glb || other.glb?.hash !== entry.glb.hash));
      if (clash) {
        throw new Error(`The mesh node ${entry.node} is already used by ${clash.id} from another GLB. Give each prop its own object name.`);
      }
    }
    const index = entries.findIndex((other) => slot(other) === slot(entry));
    if (index >= 0) entries[index] = entry;
    else entries.push(entry);
    render();
    showStatus(status, `${index >= 0 ? "Replaced" : "Added"} ${KIND_LABEL[entry.type].toLowerCase()} for ${entry.target}.` +
      (entry.type !== "texture" && !entry.glb ? " It has no GLB yet; the README says where to save it." : ""));
    resetFiles();
  } catch (error) {
    showStatus(status, error.message, true);
  }
});

function resetFiles() {
  model.value = "";
  textureFile.value = "";
  glb = null;
  png = null;
  meshPicker.replaceChildren();
  updateOptions();
}

// ---- Layout -----------------------------------------------------------------------------------------------

/**
 * Where each entry's file goes. Item models follow the renderer's convention; props are named after the item, and
 * a GLB attached to several props (same bytes) is saved once, under the first one's name.
 */
function layout() {
  const propFiles = new Map();
  return entries.map((entry) => {
    if (entry.type === "item") {
      return { entry, path: `Barotrauma3D/Models/Items/${entry.id}/${entry.id}.glb`, bytes: entry.glb?.bytes };
    }
    if (entry.type === "prop") {
      const share = entry.glb ? propFiles.get(entry.glb.hash) : undefined;
      const path = share ?? `Barotrauma3D/Models/Props/${entry.id}.glb`;
      if (entry.glb && !share) propFiles.set(entry.glb.hash, path);
      return { entry, path, bytes: entry.glb?.bytes, shared: !!share };
    }
    if (!entry.png) return { entry, path: null };
    const name = entry.material ? materialFileName(entry.material) : "texture";
    return { entry, path: `Barotrauma3D/Textures/${entry.key}/${name}.png`, bytes: entry.png.bytes };
  });
}

function render() {
  const rows = layout();
  entriesBody.replaceChildren(...rows.map(({ entry, path, bytes, shared }, index) => {
    const row = document.createElement("tr");
    const cell = (text, code = false) => {
      const td = document.createElement("td");
      if (code) {
        const c = document.createElement("code");
        c.textContent = text;
        td.append(c);
      } else td.textContent = text;
      row.append(td);
      return td;
    };
    cell(entry.target, true);
    const details = entry.type === "prop" ? ` · node ${entry.node}${entry.mount !== "auto" ? ` · ${entry.mount}` : ""}` :
      entry.type === "texture" && entry.tint ? ` · tint ${entry.tint.join(",")}` : "";
    cell(KIND_LABEL[entry.type] + details);
    const where = cell(path ?? "tint only (Barotrauma3D.xml)", !!path);
    if (path && !bytes) where.append(" (placeholder)");
    if (shared) where.append(" (shared)");
    const actions = document.createElement("td");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "builder-remove";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${entry.target}`);
    remove.addEventListener("click", () => {
      entries.splice(index, 1);
      render();
      showStatus(byId("download-status"), `Removed ${entry.target}.`);
    });
    actions.append(remove);
    row.append(actions);
    return row;
  }));
  byId("empty-list").hidden = entries.length > 0;
  byId("download").disabled = entries.length === 0;
  byId("clear").disabled = entries.length === 0;
}

byId("clear").addEventListener("click", () => {
  entries.length = 0;
  render();
  showStatus(byId("download-status"), "The list is empty.");
});

// ---- ZIP --------------------------------------------------------------------------------------------------

function attrs(values) {
  return Object.entries(values).map(([name, value]) => ` ${name}="${xml(String(value))}"`).join("");
}

function buildFiles(modName) {
  const { strToU8 } = window.fflate;
  const rows = layout();
  const files = {};
  const mappings = [];
  const placeholders = [];
  let version = 1;
  for (const { entry, path, bytes, shared } of rows) {
    if (entry.type === "item") {
      mappings.push(`  <Item${attrs({ identifier: entry.id, sprite: "false" })} />`);
    } else if (entry.type === "prop") {
      const placement = entry.advanced ? { mount: entry.mount, zoffset: entry.z, spritebehindoverlay: entry.overlay } : {};
      if (entry.advanced) version = Math.max(version, 2);
      mappings.push(`  <Prop${attrs({ item: entry.id, piece: entry.node, ...placement })} />`);
    } else {
      version = 3;
      // A PNG named after its material is found on its own; an image for every material, or a tint, needs an entry.
      if (!entry.material || entry.tint) {
        mappings.push(`  <Texture${attrs({
          model: entry.key,
          ...(entry.material ? { material: entry.material } : {}),
          ...(path ? { file: path } : {}),
          ...(entry.tint ? { tint: entry.tint.join(",") } : {}),
        })} />`);
      }
    }
    if (!path || shared) continue;
    if (bytes) files[path] = bytes;
    else {
      files[`${path}.txt`] = strToU8(`Save your GLB here as ${path.split("/").pop()}` +
        (entry.type === "prop" ? `, with the mesh object named ${entry.node}.\n` : ".\n"));
      placeholders.push(entry.type === "prop" ? `${path} (mesh object ${entry.node})` : path);
    }
  }

  const listed = rows.filter((row) => row.path && !row.shared).map((row) => row.path);
  if (mappings.length) {
    files[manifestPath] = strToU8(`${xmlHeader}\n<Barotrauma3D version="${version}">\n${mappings.join("\n")}\n</Barotrauma3D>\n`);
    listed.unshift(manifestPath);
  }
  files["filelist.xml"] = strToU8(`${xmlHeader}
<contentpackage name="${xml(modName)}" corepackage="false" gameversion="${gameVersion}" modversion="1.0.0">
  <Dependency identifier="barotrauma3d" names="Barotrauma 3D" ids="3847199015" isoptional="false" />
${listed.map((path) => `  <Other file="%ModDir%/${xml(path)}" />`).join("\n")}
</contentpackage>
`);

  const contents = rows.map(({ entry, path }) =>
    `- ${KIND_LABEL[entry.type]} for ${entry.target}: ${path ?? "tint only, in Barotrauma3D.xml"}` +
    (entry.type === "prop" ? ` (mesh object ${entry.node}, mount ${entry.mount}, Z offset ${entry.z} m)` : ""));
  const todo = placeholders.length
    ? `Before enabling this package, save these GLBs (each folder has a .txt note):\n${placeholders.map((p) => `- ${p}`).join("\n")}\nThe filelist already points to these paths.\n\n`
    : "";
  files["README.txt"] = strToU8(`${modName}
Requires Barotrauma 3D ${NEEDS[version]} or later.

Contents:
${contents.join("\n")}

${todo}Extract this folder into the game's LocalMods folder.
Enable both packages, enter a 3D round, then run b3d extensions in the F3
console to check your package, and b3d reload after editing a file.

Adding more by hand:
- Item models go in Barotrauma3D/Models/Items/<identifier>/<identifier>.glb.
  The renderer finds them by name; no mapping is needed.
- Prop models go anywhere under Barotrauma3D/Models/Props/. Map each mesh
  object to its item with a <Prop item="..." piece="..."/> line in
  Barotrauma3D/Barotrauma3D.xml, or name the object after the item.
- Textures go in Barotrauma3D/Textures/<model key>/<material>.png. Run
  b3d textures in a 3D round to list model keys and material names.
- Add an <Other file="%ModDir%/..."/> line to filelist.xml for every file.

For a modded item, also enable its parent mod and add that mod as a
dependency before publishing. Use Mods > Publish in Barotrauma to publish.
https://developmentstatus.github.io/barotrauma3d-docs/builder/#layout
`);
  return files;
}

byId("download").addEventListener("click", () => {
  const message = byId("download-status");
  try {
    if (!entries.length) throw new Error("Add at least one entry first.");
    const modName = byId("mod-name").value.trim() || "My 3D Models";
    const slug = modName.normalize("NFKD").replace(/[^a-z0-9 _-]/gi, "").trim().replace(/ +/g, "-");
    let folder = slug.slice(0, 80) || "Model-Mod";
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(folder)) folder += "-mod";
    const files = buildFiles(modName);
    const archive = window.fflate.zipSync(
      Object.fromEntries(Object.entries(files).map(([path, bytes]) => [`${folder}/${path}`, bytes])), { level: 0 });
    saveFile(`${folder}.zip`, archive, "application/zip");
    const missing = Object.keys(files).filter((path) => path.endsWith(".glb.txt")).length;
    showStatus(message, `ZIP created with ${entries.length} entr${entries.length === 1 ? "y" : "ies"}. Extract its folder into LocalMods.` +
      (missing ? ` ${missing === 1 ? "1 GLB is still a placeholder" : `${missing} GLBs are still placeholders`}; see the README.` : ""));
  } catch (error) {
    showStatus(message, error.message, true);
  }
});

updateOptions();
render();
