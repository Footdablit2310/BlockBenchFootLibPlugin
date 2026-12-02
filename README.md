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
- FootLib Animation panel and export actions are only shown for FootLib Model projects.
- Project-level namespace and block-name settings.
- Dedicated **FootLib Animation** panel.
- Named animations with `holdframe`, `reset`, and `loopandreverse` end states.
- Keyframes timed in seconds, with group selection, pivot, Euler rotation, translation, and easing.
- Group-based animation indices. A nested group uses its own index when animated; otherwise, it inherits the nearest animated ancestor's index.
- OBJ/MTL export for standard Blockbench Cube and Mesh elements.
- MTL material variants split by animation index when one source texture is used by both animated and unanimated geometry.
- PNG texture export with collision-safe filenames.
- One-click ZIP export containing the model, materials, textures, and animation JSON.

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
- `easing`

Scale is intentionally not exposed or exported because FootLib's current animation transform does not contain a scale field.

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
