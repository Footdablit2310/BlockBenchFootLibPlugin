# FootLib Blockbench Exporter

A standalone Blockbench plugin for exporting models and group-based animations for [FootLib](https://github.com/Footdablit2310/FootLib).

**This exporter targets FootLib's own OBJ/MTL animation-index and JSON formats.**

## Compatibility

- Blockbench 5.1.0+
- Developed against Blockbench 5.2.4
- JavaScript plugin; no build step is required to load it in Blockbench

## Install for local testing

1. Download `blockbenchfootlibplugin.js`.
2. In Blockbench, open **Plugins** and use **Load Plugin** (or drag the JS file into Blockbench).
3. Reload plugins with `Ctrl+J` after editing the file.

## Current features

- Project-level namespace and block-name settings.
- A dedicated **FootLib Animation** panel.
- Named animations with `holdframe`, `reset`, and `loopandreverse` end states.
- Keyframes with time in seconds, group selection, pivot, Euler rotation, translation, and easing.
- Automatic assignment of integer animation indices to animated groups.
- OBJ and MTL generation for standard Blockbench Cube and Mesh elements, with `animPartIndex` written into each generated MTL material.
- MTL material variants are split by animation index when one source material is used by different groups.
- PNG texture export, including collision-safe filenames for textures that share a display name.
- One-click ZIP export.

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

The MTL file carries the animation index. Animated groups receive non-negative indices; unanimated geometry uses `animPartIndex -1`. The OBJ group labels are informational and are not used by FootLib to identify animated parts.

## Animation format

The exporter writes FootLib's animation JSON structure using `multiIndexOp` entries. Keyframe time is measured in seconds. Supported fields are:

- `pivot`
- `rotate` (Euler XYZ degrees)
- `translate`
- `easing`

Scale is deliberately not exposed or exported: the current FootLib animation transform does not contain a scale field.

## Current limitations

This is the initial implementation. Geometry export currently targets Blockbench Mesh elements; standard Cube-element conversion, advanced UV orientation validation, and round-trip import are not implemented yet. Verify exported geometry and UVs in your target Minecraft model pipeline before using it in a release build.

## Development

The repository includes Blockbench API typings for editor autocomplete:

```bash
npm install
npm run check
```

The check script performs a JavaScript syntax check. It does not launch Blockbench or validate the generated OBJ/MTL/animation files against a running Minecraft instance.
