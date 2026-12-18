# Fantasy comparator

A 3D tool for comparing sizes side by side. Add as many entities as you like, set each one's length, girth, shape and colour, arrange them, and measure them against a ruler grid. Scenes can be saved, loaded and shared as a link.

Everything runs in your browser. Nothing is uploaded anywhere.

---

## Quick start

1. Open the **Controls** panel (on the right on desktop; the bar at the bottom on a phone).
2. Pick an entity under **Entities → Selected**, or click its name label in the 3D view.
3. Change its sizes in **Edit: _name_ → Erect** and **Flaccid**.
4. Slide **Arousal** between 0 (flaccid) and 1 (erect) to see it change.
5. Press **Side view** in the bottom-right corner to line everything up against the length grid.
6. Press **🔗 Share link** in **Save / Load** to copy a link to your scene.

## Moving the camera

| Action | Mouse | Touch |
|---|---|---|
| Orbit | Left-drag | One-finger drag |
| Pan | Right-drag | Two-finger drag |
| Zoom | Scroll wheel | Pinch |

- **Side view** (bottom-right button): switches to the side orthographic view, with no perspective, so lengths line up exactly with the grid. The button is outlined in blue while this view is active.
- **Scene → Camera**: preset views (3/4, Front, Side, Side orthographic, Top).
- **Scene → Frame all**: fits every entity into view again.

## The size table

The table in the corner lists every entity with its current arousal, length and girth in centimetres and inches. The selected entity is shown in bold.

---

## Controls

**Going past a slider:** each slider covers a sensible range. To go beyond it, type a number into the box next to the slider, for example a length of 400 mm or a gap of 500 mm. Values that are fractions stay within their range: Arousal and Circumcised (0–1), Colour strength (0–1) and Foreskin % (0–100).

### Save / Load

| Control | What it does |
|---|---|
| 🔗 Share link | Copies a link to the online page with your whole scene built in. Opening the link loads the scene. |
| ⬇ Download JSON | Saves the scene as a `.json` file. |
| ⬆ Load JSON file | Loads a scene from a `.json` file. |
| ⧉ Copy save string | Copies the scene as a short text string (starts with `SC2:`). |
| String (paste here) | Paste a save string, or raw JSON, here to load it. |
| ↻ Load from string | Loads whatever is in the string field. |

Saves include every entity, the scene settings, the anime shader settings and the camera. Older strings (`SC1:`) and links still load.

### Scene

| Control | What it does |
|---|---|
| Layout | **Side by side** in a row, **Stacked** one above the other, or **Overlay** superimposed. In Overlay, every entity except the selected one is drawn as a see-through ghost. |
| Gap (mm) | Space between entities. |
| Constant gap (ignore droop) | Spaces entities by their erect size, so they don't move apart when they droop. |
| Physics (droop / angle) | Gravity droop when flaccid, and the erection angle and curves. Turn off to keep everything straight. |
| Animate arousal (all) | Smoothly cycles every entity between flaccid and erect. |
| Show labels | Shows or hides the name labels. Click a label to select that entity. |
| Overlay: ghosts on top | In Overlay layout, draws the ghosts through the solid entity so you can see the outlines. |
| Length grid | Shows a ruler grid along the length. |
| Grid units | Inches or centimetres. |
| Grid length bars | A coloured bar per entity on the grid, marking its length. |
| Camera / Frame all | See [Moving the camera](#moving-the-camera). |

### Anime shader

A cel-shaded, illustrated look instead of the realistic one. Turn it on with **Enable**.

| Control | What it does |
|---|---|
| Style | **Soft (painted)** for smooth anime shading, or **Cel (hard bands)** for flat colour steps. |
| Brightness | Overall brightness. |
| Shadow depth (soft) | How dark the shadow side gets. |
| Shadow tint (soft) | Colour mixed into the shadows. |
| Highlight / Highlight size | Strength and size of the shine. |
| Smooth bumps (soft) | Smooths small surface bumps out of the shading. |
| Texture softness | Blurs the skin texture for a more painted look. |
| Flatten baked shading | Removes the light and dark already painted into the texture. |
| Normal-map detail | How much skin, vein and glans detail shows. |
| Light bands (cel) | Number of colour steps in Cel style. |
| Outline (mm) | Ink outline thickness. 0 turns it off. |
| Rim / reflected light | Strength of the light edge on the shadow side. |
| Reflected-light width (soft) | Width of that light edge. |
| Saturation | Colour intensity. |

### Entities

| Control | What it does |
|---|---|
| ＋ Duplicate selected | Adds a copy of the selected entity. |
| ＋ Add default | Adds an entity with default settings. |
| － Remove selected | Deletes the selected entity. |
| ▲ Move up / ▼ Move down | Changes the selected entity's place in the order. |
| Selected | Chooses which entity the **Edit** folder changes. |

### Edit: _name_

Settings for the selected entity.

| Control | What it does |
|---|---|
| Name | The label shown in the view and the size table. |
| Arousal | 0 = flaccid, 1 = erect. Sizes blend between the Flaccid and Erect values. |
| X-ray ghost material | Draws this entity as a see-through ghost. |

**Erect** and **Flaccid** each have their own values:

| Control | What it does |
|---|---|
| Length (mm) | Length from base to tip. |
| Girth (mm) | Circumference of the shaft. |
| Glans width % / Glans length % | Size of the head relative to the shaft. |
| Foreskin % | How much of the head the foreskin covers. |
| Taper % | How much the shaft narrows toward the tip. |
| Testicle % | Testicle size in this state, as a percentage of **Testicle size (mm)** in Shape. For example, set Erect lower to show them drawing up and tightening. |

**Shape**

| Control | What it does |
|---|---|
| Erection angle ° | Angle when erect: up or down from horizontal. |
| Curve up/down ° | Upward or downward curve. |
| Curve left/right ° | Sideways curve. |
| Circumcised | Removes the foreskin. |
| Testicle size (mm) | Length of one testicle. The Erect and Flaccid **Testicle %** settings scale it for each state. |
| Testicle height | How high or low the testicles hang. |

**Skin**

| Control | What it does |
|---|---|
| Tone | **Light**, **Medium**, **Dark** or **Custom**. Choosing a preset sets the skin colour. |
| Skin colour | Any colour. Picking one switches Tone to Custom. |
| Auto glans colour | Works out a matching head colour from the skin colour. |
| Glans colour | Head colour, editable when Auto glans colour is off. |
| Colour strength | How strongly the chosen colours replace the texture's original colour. |
| Veins % | How visible the veins are. |

---

## On a phone

- The controls start folded into a **Controls** bar at the bottom. Tap it to open them; the 3D view shrinks to the space above so nothing is covered.
- Turned sideways, the controls move to a panel on the right.
- Pinch to zoom the 3D view. Page zoom is turned off so it doesn't get in the way.

## Tips

- To compare exact lengths, use **Stacked** layout with the **Side view** button.
- To compare shapes and thickness directly, use **Overlay** layout.
- A share link is about 150–250 characters. If a chat app breaks long links, send the JSON file instead.
