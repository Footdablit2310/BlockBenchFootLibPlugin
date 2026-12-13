# FootLib Blockbench Exporter

A standalone Blockbench plugin that adds a native **FootLib Model** project format for creating OBJ/MTL models and hierarchical group animations for [FootLib](https://github.com/Footdablit2310/FootLib). It has no GeckoLib dependency.

## Compatibility

- Blockbench 5.1.0+
- Developed against Blockbench 5.2.4
- JavaScript plugin; no build step is required to load it in Blockbench

## Install

1. Download `blockbenchfootlibplugin.js`.
2. In Blockbench, open **Plugins** and choose **Load Plugin** (or drag the JavaScript file into Blockbench).
3. Reload plugins with `Ctrl+J` after editing the plugin locally.

## Features

- Dedicated **FootLib Model** project format.
- Standard Blockbench `.bbmodel` project saving.
- Native Blockbench animation editor and timeline.
- Project-level namespace, block-name, and additional model JSON argument settings.
- Generated NeoForge OBJ model JSON always sets `flip_v: true`; additional JSON object properties can be configured in FootLib Project Settings.
- Every Blockbench group exports as a named animation anchor.
- Nested groups preserve their parent relationship, even when a group has no animation track of its own.
- Every anchor owns its direct OBJ animation part indices; multiple material variants can reference the same part index.
- MTL material names use `parent_groupname_groupname_anim_index`; root groups omit the parent prefix (for example, `housing_anim_-1`). When one group uses multiple textures, additional texture variants receive a `_texture_<id>` suffix to keep MTL material names unique.
- OBJ/MTL export for standard Blockbench Cube and Mesh elements.
- PNG texture export with collision-safe filenames.
- One-click ZIP export containing a ready-to-copy `src/main/resources` tree, including the NeoForge OBJ model JSON, OBJ/MTL, textures, and animation JSON.

## Project settings

Open **File → Export → FootLib Project Settings** to configure the resource namespace, block name, and **Additional model JSON args**. The JSON args field accepts a JSON object whose properties are merged into the generated NeoForge OBJ model JSON. For example:

```json
{
  "render_type": "cutout",
  "custom_property": true
}
```

The exporter always writes its required OBJ loader fields and forces `flip_v: true`, even if the custom JSON object contains a different `flip_v` value.

## Animation hierarchy

The exporter uses readable group paths as anchor IDs. For example, a group named `warning_lights` nested inside `main_arm` becomes `main_arm/warning_lights`. Renaming or moving a group changes its exported anchor path; duplicate paths are rejected rather than silently producing unstable identifiers.

Every anchor contains:

- `parent`: parent anchor ID, or `null` for a root.
- `pivot`: Blockbench group origin converted to model units.
- `parts`: the OBJ animation part indices owned directly by the group. Groups without direct geometry have an empty list and can still act as parents.

A group animator writes a local animation track under its anchor ID. The runtime composes transforms as **parent world transform × child local transform**. A child therefore inherits its parent's motion while its own track remains independently evaluated. A child without a track still inherits the parent transform.

## Animation JSON

The exporter writes one deterministic JSON document with two top-level sections:

- `anchors`: the complete group hierarchy and geometry ownership.
- `animations`: named animations, duration, end state, and anchor tracks.

Each track is an ordered array of keyframes:

```json
{
  "anchors": {
    "main_arm": {
      "parent": null,
      "pivot": [0.5, 0.8, 0.5],
      "parts": [0]
    },
    "main_arm/warning_lights": {
      "parent": "main_arm",
      "pivot": [0.4, 5.0, 0.8],
      "parts": [1]
    }
  },
  "animations": {
    "zamykanie": {
      "duration": 3.0,
      "end_state": "hold",
      "tracks": {
        "main_arm": [
          {
            "time": 0.0,
            "rotation": [0, 0, 0],
            "translation": [0, 0, 0],
            "interpolation": "linear"
          },
          {
            "time": 3.0,
            "rotation": [0, 0, 90],
            "translation": [0, 0, 0],
            "easing": "linear",
            "interpolation": "catmull_rom"
          }
        ]
      }
    }
  }
}
```

Keyframe time is measured in seconds. Rotation is Euler XYZ in degrees. Translation and pivot are exported in model units. Supported interpolation modes are Linear and Catmull-Rom; unsupported modes and expression-based keyframes are rejected with an actionable error. The interpolation and easing values belong to the segment starting at that keyframe. The exporter currently writes explicit `linear` easing for every keyframe.

Blockbench loop modes map to `hold`, `reset`, and `loop_reverse`. `loop_reverse` is ping-pong playback, not a conventional repeating loop.

Scale keyframes are rejected because FootLib animation transforms do not support scale. Rotation and position channels at the same timestamp must use the same interpolation mode.

## Export layout

For namespace `examplemod` and block name `example_block`:

```text
src/main/resources/assets/
└── examplemod/
    ├── animation/
    │   └── example_block.json
    ├── models/
    │   └── block/
    │       ├── example_block.json
    │       ├── example_block.obj
    │       └── example_block.mtl
    └── textures/
        └── block/
            └── ...
```

The generated block model JSON uses NeoForge's `neoforge:obj` loader and references the exported OBJ. MTL `animPartIndex` values connect OBJ materials to anchor parts. Material names use the immediate parent group name, current group name, and animation index; root groups have no parent prefix. All material variants belonging to the same Blockbench group share that group's part index. Geometry outside a group remains unanimated with index `-1`.

## Known limitations

- Unsupported custom outliner element types are skipped.
- Concave custom mesh polygons are not triangulated.
- OBJ vertex normals are not emitted.
- Importing OBJ/MTL files back into Blockbench is not implemented.
- Automated tests use a mocked Blockbench runtime and do not replace in-editor or in-game testing.

## Development

Install development dependencies with `npm install`, then run:

```bash
npm run validate
```

This checks JavaScript syntax and runs the Node regression tests. It does not launch Blockbench or Minecraft.
