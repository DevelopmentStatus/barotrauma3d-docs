import { loadReferences, referenceGlb, saveFile } from "./model-tools.mjs";

const id = (name) => document.getElementById(name);
const override = id("bounds-source");
const manual = id("manual-bounds");
const fields = Array.from(manual.querySelectorAll("input"));
let items = {};
let box;

function refresh() {
  const item = id("identifier").value.trim().toLowerCase();
  const kind = id("kind").value;
  const row = Object.hasOwn(items, item) ? items[item] : null;
  const stock = row?.[kind];
  const prop = kind === "prop";
  const depthGuide = Boolean(stock && prop && !row.piece);
  const useManual = !stock || override.checked;
  manual.hidden = !useManual;
  id("stock-depth").hidden = !depthGuide || useManual;
  const [w, h, d, x, y, z] = fields.map((field) => field.value === "" ? NaN : Number(field.value));
  const depth = Number(id("guide-depth").value);
  box = useManual ? [x, y, z, x + w, y + h, z + d] : [...stock];
  if (depthGuide && !useManual) box[5] = box[2] + depth;
  const valid = box.every(Number.isFinite) && box.slice(3).every((value, axis) => value > box[axis]);
  const label = useManual ? "Manual" : prop && row.piece ? "Stock model" : row.source;
  id("bounds-details").textContent = valid
    ? `${label} · ${box.slice(3).map((value, axis) => (value - box[axis]).toFixed(4)).join(" × ")} m (X × Y × Z). Origin is at (0, 0, 0). Minimum corner: (${box.slice(0, 3).map((value) => value.toFixed(4)).join(", ")}) m.`
    : "Enter positive dimensions and a minimum corner, or choose an item with catalog measurements.";
  id("bounds-note").textContent = prop
    ? row?.piece && !useManual
      ? `Reference for ${row.piece} at authoring scale. The renderer applies item scale, mount and Z offset in the room.`
      : "Sprite-derived props use 0.005 m per pixel. Author the depth to suit the prop."
    : "The Z value is the sprite extrusion guide. Your GLB geometry sets the final model depth. Welding tools and plasma cutters are drawn half-size when held.";
  id("download-bounds").disabled = !valid;
}

for (const field of [id("identifier"), id("kind"), override, id("guide-depth"), ...fields]) {
  field.addEventListener("input", refresh);
}
loadReferences().then((data) => { items = data.items; refresh(); })
  .catch(() => { id("bounds-catalog-error").hidden = false; });
refresh();
id("download-bounds").addEventListener("click", () => {
  const item = id("identifier").value.trim().replace(/[^a-zA-Z0-9_-]/g, "-") || "manual";
  const marker = Math.min(.015, ...box.slice(3).map((value, axis) => (value - box[axis]) / 8));
  const boxes = [{ name: "Model bounds", bounds: box },
                 { name: "Sprite pivot (origin)", bounds: [-marker, -marker, -marker, marker, marker, marker], marker: true }];
  saveFile(`${item}-${id("kind").value}-bounds.glb`, referenceGlb(boxes, { metres: true, bounds: box, pivot: [0, 0, 0] }), "model/gltf-binary");
});
