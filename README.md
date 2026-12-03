# FootLib Blockbench Exporter

A standalone Blockbench plugin that adds a native **FootLib Model** project format for creating models and group-based animations for [FootLib](https://github.com/Footdablit2310/FootLib). It has no GeckoLib dependency and writes FootLib's own OBJ/MTL and animation JSON formats.

## Compatibility

- Blockbench 5.1.0+
- Developed against Blockbench 5.2.4
- JavaScript plugin; no build step is required to load it in Blockbench

## Install

1. Download `blockbenchfootlibplugin.js`.
2. In Blockbench, open **Plugins** and choose **Load Plugin** (or drag the JavaScript file into Blockbench).
3. Reload plugins with `Ctrl+J` after editing the plugin locally.

## Features

- A dedicated **FootLib Model** format shown in Blockbench's new-project format list and start screen.
- Standard Blockbench `.bbmodel` project saving, with FootLib-specific export through Auto Export.
- Uses Blockbench's native animation editor and timeline; native group animations are exported to FootLib JSON.
- Project-level namespace and block-name settings.
- Group-based animation indices. A nested group uses its own index when animated; otherwise, it inherits the nearest animated ancestor's index.
- OBJ/MTL export for standard Blockbench Cube and Mesh elements.
- MTL material variants split by animation index when one source texture is used by both animated and unanimated geometry.
- PNG texture export with collision-safe filenames.
- One-click ZIP export containing the model, materials, textures, and animation JSON.

## Animation support

- Create and edit animations in Blockbench's built-in Animate workspace. The FootLib format enables Blockbench animation mode and group/bone animators.
- Native group rotation and position keyframes are converted to FootLib `multiIndexOp` entries. Group pivots are read from each Blockbench group's origin.
- Loop modes map as `hold` → `holdframe`, `once` → `reset`, and `loop` → `loopandreverse` (ping-pong; this is the closest FootLib mode, not a normal repeating loop).
- FootLib does not support scale transforms, so scale keyframes cause an explicit export error rather than being silently ignored.
- Linear and Catmull-Rom interpolation are exported directly to FootLib. Other Blockbench interpolation modes and expression-based keyframes are rejected with an actionable error.

## Export layout

For namespace `examplemod` and block name `example_block`:

```text
assets/
└── examplemod/
    ├── animation/
    │   └── example_block.json
    ├── models/
    │   └── block/
    │       ├── example_block.obj
    │       └── example_block.mtl
    └── textures/
        └── block/
            └── ...
```

The MTL file carries the animation index. Animated parts receive non-negative indices; unanimated geometry uses `animPartIndex -1`. OBJ object/group labels are informational and are not used by FootLib to identify animated parts.

## Animation format

The exporter writes FootLib's animation JSON structure using `multiIndexOp` entries. Keyframe time is measured in seconds. Supported fields are:

- `pivot`
- `rotate` (Euler XYZ degrees)
- `translate`
- `easing` is emitted as `linear`.
- `interpolation` is emitted as `linear` or `catmull_rom`, matching the Blockbench keyframe interpolation.

Scale is intentionally not exported because FootLib's animation transform does not contain a scale field. Catmull-Rom keyframes are exported as `interpolation: "catmull_rom"`; other interpolation modes are rejected rather than approximated. When rotation and position keyframes share a timestamp for one group, they must use the same interpolation mode because FootLib stores one complete transform per keyframe.

## Known limitations

- Unsupported custom outliner element types are skipped.
- Concave custom mesh polygons are not triangulated by the plugin; verify that your target OBJ consumer accepts the exported polygon faces.
- OBJ vertex normals are not emitted.
- Importing OBJ/MTL files back into Blockbench is not implemented.
- The automated tests use a mocked Blockbench runtime. They do not replace testing in Blockbench 5.1.0/5.2.4 or loading the resulting assets in Minecraft with FootLib.

## Development

The repository includes Blockbench API typings for editor autocomplete. Install development dependencies with `npm install`, then run:

```bash
npm run validate
```

The validation command checks JavaScript syntax and runs the Node regression tests. It does not launch Blockbench or Minecraft.
