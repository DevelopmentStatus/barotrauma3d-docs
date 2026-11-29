import { loadReferences, readGlb, referenceGlb, saveFile, xml, xmlHeader } from "./model-tools.mjs";

const field = (id) => document.getElementById(id);
const form = field("builder");
const catalog = loadReferences();
const rigScript = () => fetch(new URL("./BuildRig.py", import.meta.url)).then((response) => {
  if (!response.ok) throw new Error("The Blender script could not load.");
  return response.text();
});
// Matches SHEET_SENTINEL in site/build_rig_blends.py: the placeholder sheet_index saved in *_HeadSlot.blend.
const sheetSentinel = [0x7B3D5EC1, 0x6E7D1D2A];
const cosmeticTypes = new Set(["Hair", "Beard", "FaceAttachment"]);
const wearableTypes = new Set(["Outfit", "Headgear"]);
let data = null;

function safeId(value, label) {
  const id = value.trim().toLowerCase();
  if (!/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/.test(id) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(id)) {
    throw new Error(`Enter a valid ${label} identifier.`);
  }
  return id;
}

function target() {
  const type = field("target").value;
  const rigOption = field("rig-select").value;
  const sex = type === "Beard" ? "Male" : rigOption;
  const prefix = "Barotrauma3D/Models/Characters";
  const creature = type === "creature";
  const cosmetic = cosmeticTypes.has(type);
  const rig = creature ? null : data?.humans[sex];
  if (creature) {
    const species = safeId(field("species").value, "species");
    return { type, label: species, path: `${prefix}/Creatures/${species}/${species}.glb`, species,
      rig: Object.hasOwn(data?.creatures ?? {}, species) ? data.creatures[species] : null };
  }
  if (wearableTypes.has(type)) {
    const item = safeId(field("wearable").value, "worn item");
    const folder = type === "Outfit" ? "Outfits" : "Headgear";
    return { type, label: `${item} ${sex} ${type}`, path: `${prefix}/${folder}/${type}_${item}_${sex}.glb`, rig, sex };
  }
  if (cosmetic) {
    const text = field("slot").value.trim();
    if (!/^\d{1,4}\s*,\s*\d{1,4}$/.test(text)) throw new Error("Enter a sprite-sheet slot as X,Y, for example 0,0.");
    const slot = text.split(",").map(Number);
    return { type, label: `${sex} ${type} ${slot.join("-")}`, path: `${prefix}/${type}_${sex}/${slot.join("_")}.glb`, rig, sex, slot };
  }
  return { type, label: `${sex} human body`, path: `${prefix}/Human_${sex}.glb`, rig, sex };
}

function templates(settings) {
  if (!settings.rig) throw new Error("This species has no catalog rig. Use its own rigged GLB or choose a vanilla reference.");
  const headOnly = cosmeticTypes.has(settings.type) || settings.type === "Headgear";
  const bones = settings.rig.bones.map((bone) => {
    const show = !headOnly || bone.name === "Head";
    const guide = { ...bone };
    if (!show) delete guide.bounds;
    if (settings.slot && show) guide.extras = { ...guide.extras, sheet_index: settings.slot };
    return guide;
  });
  const boxes = bones.filter((bone) => bone.bounds).map((bone) => ({ name: bone.name, bounds: bone.bounds }));
  if (!boxes.length) throw new Error("There are no usable bounds for this character reference.");
  for (const bone of bones.filter((entry) => entry.bounds)) {
    const head = bone.head;
    const size = .0075;
    boxes.push({ name: bone.name + " pivot", bounds: [...head.map((n) => n - size), ...head.map((n) => n + size)], marker: true });
  }
  return { rig: JSON.stringify({ target: settings.path, source: settings.rig.source, bones }, null, 2),
    glb: referenceGlb(boxes, { metres: true, source: settings.rig.source }) };
}

async function rigBlend(settings) {
  const variant = cosmeticTypes.has(settings.type) ? "_HeadSlot" : settings.type === "Headgear" ? "_Head" : "";
  const path = settings.species ? `rigs/creatures/${settings.species}.blend` : `rigs/humans/${settings.sex}${variant}.blend`;
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error("The Blender rig file could not load.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!settings.slot) return bytes;
  const view = new DataView(bytes.buffer);
  for (let i = 0; i + 8 <= bytes.length; i++) {
    if (view.getUint32(i, true) === sheetSentinel[0] && view.getUint32(i + 4, true) === sheetSentinel[1]) {
      view.setInt32(i, settings.slot[0], true);
      view.setInt32(i + 4, settings.slot[1], true);
      return bytes;
    }
  }
  throw new Error("The Blender rig file has no sheet_index to set.");
}

function validate(asset, settings) {
  const skin = asset.data.skins?.[0];
  if (!skin?.joints?.length || skin.inverseBindMatrices === undefined) {
    throw new Error("Export a skinned GLB with an armature and inverse bind matrices.");
  }
  const joints = new Set(skin.joints.map((index) => asset.data.nodes[index]?.name));
  const limb = (node) => node.extras?.rig_limb || node.extras?.limb_type || node.extras?.limb;
  const vector = (value, size) => Array.isArray(value) && value.length >= size && value.slice(0, size).every(Number.isFinite);
  const positive = (value) => Number.isFinite(value) && value > 0;
  if (asset.meshNodes.some((node) => node.skin !== 0 || !joints.has(limb(node)) ||
      asset.data.meshes[node.mesh].primitives.some((p) => (p.mode ?? 4) !== 4 ||
        !["POSITION", "JOINTS_0", "WEIGHTS_0"].every((key) => p.attributes[key] !== undefined)))) {
    throw new Error("Every mesh needs triangle geometry, skin weights, and a limb name that matches its armature joint.");
  }
  if (settings.type === "creature") {
    if (asset.meshNodes.some((node) => {
      const extras = node.extras;
      const id = /^L(\d+)_/.exec(limb(node));
      return !id || Number(id[1]) !== extras.limb_id || !vector(extras.centre_m, 2) || !positive(extras.px_to_m);
    })) throw new Error("Creature meshes need L<id>_ joints and matching limb_id, centre_m, and px_to_m properties.");
    if (settings.rig) {
      const ids = new Set(settings.rig.bones.map((bone) => /^L(\d+)_/.exec(bone.name)?.[1]));
      if (asset.meshNodes.some((node) => !ids.has(String(node.extras.limb_id)))) {
        throw new Error("A mesh limb ID is not part of the selected vanilla creature's reference rig.");
      }
    }
    return;
  }
  if (!settings.rig) throw new Error("Load the human reference before validating a finished GLB.");
  const humanNames = new Set(settings.rig.bones.map((bone) => bone.name));
  if (asset.meshNodes.some((node) => !humanNames.has(limb(node)))) throw new Error("Use the named bones from the human rig.");
  if (settings.type === "body" && settings.rig.bones.some((bone) => !joints.has(bone.name) ||
      !asset.meshNodes.some((node) => limb(node) === bone.name && node.extras.limb_type === bone.name &&
        vector(node.extras.sprite_centre_px, 2) && vector(node.extras.pivot_px, 2) && positive(node.extras.px_to_m)))) {
    throw new Error("Human bodies need all 15 limb joints and meshes with limb_type, sprite_centre_px, pivot_px, and px_to_m.");
  }
  if (settings.slot && !asset.meshNodes.some((node) => limb(node) === "Head" &&
      node.extras.sheet_index?.[0] === settings.slot[0] && node.extras.sheet_index?.[1] === settings.slot[1])) {
    throw new Error("The cosmetic needs a Head mesh with the selected sheet_index.");
  }
}

function setChoices(element, choices) {
  element.replaceChildren(...choices.map(([value, label = value]) => new Option(label, value)));
}

function update() {
  const type = field("target").value;
  const sex = field("rig-select");
  if (type === "Beard") sex.value = "Male";
  sex.disabled = type === "Beard";
  field("rig-field").hidden = type === "creature";
  field("species-field").hidden = type !== "creature";
  field("wearable-field").hidden = !wearableTypes.has(type);
  field("slot-field").hidden = !cosmeticTypes.has(type);
  setChoices(field("slot-list"), (data?.slots[`${type}_${sex.value}`] ?? []).map((slot) => [slot]));
  let settings;
  try {
    settings = target();
    field("target-details").textContent = `${settings.path} · ${settings.rig?.source ?? "Supply your own rig"}`;
  } catch (error) {
    field("target-details").textContent = error.message;
  }
  field("char-bounds").disabled = !settings?.rig;
  field("char-rig").disabled = !settings?.rig;
}

function zip(name, files) {
  const { zipSync, strToU8 } = window.fflate;
  const encoded = Object.fromEntries(Object.entries(files).map(([path, content]) =>
    [path, typeof content === "string" ? strToU8(content) : path.endsWith(".blend") ? [content, { level: 6 }] : content]));
  saveFile(`${name}.zip`, zipSync(encoded, { level: 0 }), "application/zip");
}

function referenceReadme(settings) {
  return `Barotrauma 3D character reference

Target: ${settings.path}
Rig source: ${settings.rig.source}

Blender requirement: Blender 3.3 LTS or newer opens Rig.blend. Older
versions cannot read it. Any current release (4.2 LTS, 4.5 LTS, 5.x) works.
Download Blender free from https://www.blender.org/download/

Open Rig.blend for the editable armature and wireframe guide meshes.
Model over the guide meshes or edit them in place to retain their vertex
groups and custom properties. Import Reference.glb to measure the
untextured guide boxes and pivots.

To rebuild the rig in another .blend file, keep Rig.json next to
BuildRig.py. Open the script in Blender's Text Editor and run it.

Export only your meshes and armature in their rest pose. Choose binary GLB,
Y Up, Skinning, and Custom Properties. Embed your materials and textures.
Keep your models in metres and preserve the bone names and bind pivots.
Barotrauma animates the model from its live ragdoll limb poses.
`;
}

async function act(action, operation) {
  action.disabled = true;
  field("status").removeAttribute("data-error");
  try {
    await operation();
  } catch (error) {
    field("status").textContent = error.message;
    field("status").setAttribute("data-error", "");
  } finally {
    action.disabled = false;
    update();
  }
}

function filename(name) {
  const slug = name.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 80).replace(/^-+|-+$/g, "");
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(slug) ? slug + "-mod" : slug || "Character-Mod";
}

for (const name of ["target", "rig-select", "species", "wearable", "slot"]) field(name).addEventListener("input", update);
field("char-bounds").addEventListener("click", (event) => act(event.currentTarget, () => {
  const settings = target();
  saveFile(`${filename(settings.label)}-reference.glb`, templates(settings).glb, "model/gltf-binary");
  field("status").textContent = "Character reference generated.";
}));
field("char-rig").addEventListener("click", (event) => act(event.currentTarget, async () => {
  const settings = target();
  const { rig, glb } = templates(settings);
  zip(`${filename(settings.label)}-Blender-Rig`, {
    "Rig.blend": await rigBlend(settings), "BuildRig.py": await rigScript(), "Rig.json": rig, "Reference.glb": glb,
    "README.txt": referenceReadme(settings),
  });
  field("status").textContent = "Blender rig template generated.";
}));
form.addEventListener("submit", (event) => {
  event.preventDefault();
  act(event.submitter || form.querySelector("[type=submit]"), async () => {
    const settings = target();
    const name = field("mod-name").value.trim() || settings.label + " 3D";
    const folder = filename(name);
    const model = field("character-glb").files[0];
    const manifestPath = "Barotrauma3D/Barotrauma3D.xml";
    const files = {};
    if (model) {
      const asset = readGlb(new Uint8Array(await model.arrayBuffer()));
      validate(asset, settings);
      files[settings.path] = asset.bytes;
    } else {
      files[settings.path + ".txt"] = `Put your rigged GLB here as ${settings.path.split("/").pop()}.\n`;
      if (settings.rig) {
        const { rig, glb } = templates(settings);
        files["Modeling/Rig.blend"] = await rigBlend(settings);
        files["Modeling/BuildRig.py"] = await rigScript();
        files["Modeling/Rig.json"] = rig;
        files["Modeling/Reference.glb"] = glb;
        files["Modeling/README.txt"] = referenceReadme(settings);
      }
    }
    if (settings.species) files[manifestPath] =
      `${xmlHeader}\n<Barotrauma3D version="1">\n  <Creature species="${xml(settings.species)}" model="${xml(settings.path)}" />\n</Barotrauma3D>\n`;
    const other = [...(settings.species ? [manifestPath] : []), settings.path];
    files["filelist.xml"] = `${xmlHeader}
<contentpackage name="${xml(name)}" corepackage="false" gameversion="${data?.gameVersion ?? "1.15.33.2"}" modversion="1.0.0">
  <Dependency identifier="barotrauma3d" names="Barotrauma 3D" ids="3847199015" isoptional="false" />
${other.map((path) => `  <Other file="%ModDir%/${xml(path)}" />`).join("\n")}
</contentpackage>
`;
    files["README.txt"] = `${name}
Requires Barotrauma 3D 0.1.3 or later.
Model path: ${settings.path}

${model ? "This package includes the selected GLB." : "Add your finished GLB at the model path above before enabling the mod."}
Extract this folder into LocalMods, enable it with Barotrauma 3D, and test
the selected body, worn item, cosmetic slot, or species in a 3D round.
Enable the character's or item's parent mod if it comes from another mod.

https://developmentstatus.github.io/barotrauma3d-docs/builder/characters.html#rig
`;
    zip(folder, Object.fromEntries(Object.entries(files).map(([path, contents]) => [`${folder}/${path}`, contents])));
    field("status").textContent = model ? "Companion ZIP generated." : "Template ZIP generated. Add your finished GLB before enabling it.";
  });
});

catalog.then((result) => {
  data = result;
  setChoices(field("species-list"), Object.keys(data.creatures).sort().map((name) => [name]));
  update();
}).catch((error) => { field("status").textContent = error.message; });
fetch("items.json").then((response) => response.ok ? response.json() : null).then((catalog) => {
  if (catalog) setChoices(field("wearable-names"), catalog.items);
}).catch(() => {});
update();
