const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'blockbenchfootlibplugin.js'), 'utf8');

class FakeGroup {
  constructor(name, uuid) { this.name = name; this.uuid = uuid; this.parent = null; this.origin = [8, 8, 8]; }
}

function nativeAnimation(name, groups, loop = 'hold') {
  const animators = {};
  for (const { group, keyframes } of groups) animators[group.uuid] = { uuid: group.uuid, getGroup: () => group, keyframes };
  return { name, loop, animators };
}
class FakeVector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  applyMatrix4(matrix) {
    const e = matrix.elements;
    const x = this.x, y = this.y, z = this.z;
    const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    this.x = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
    this.y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
    this.z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
    return this;
  }
  sub(vector) { this.x -= vector.x; this.y -= vector.y; this.z -= vector.z; return this; }
}

class FakeCube {
  constructor(name, parent, face) {
    this.name = name; this.parent = parent; this.export = true; this.visibility = true;
    this.faces = { north: face }; this.mesh = null;
  }
  getGlobalVertexPositions() {
    return [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  }
}
class FakeMesh {
  constructor(name, parent, vertices, faces) {
    this.name = name; this.parent = parent; this.vertices = vertices; this.faces = faces;
    this.export = true; this.visibility = true; this.mesh = null;
  }
}

function runExport({ cubes = [], meshes = [], groups = [], animations = [], modelJsonArgs = '{}', scenePosition = [0, 0, 0] } = {}) {
  const zipInstances = [];
  let pluginDefinition;
  let exportedArchive;

  class FakeZip {
    constructor() { this.files = {}; zipInstances.push(this); }
    file(path, content, options) { this.files[path] = { content, options }; return this; }
    async generateAsync() { return this; }
  }
  class FakeAction {
    constructor(id, options) { this.id = id; Object.assign(this, options); context.BarItems[id] = this; }
    delete() {}
  }
  class FakePanel { constructor(id, options) { this.id = id; this.options = options; } delete() {} }
  class FakeModelFormat {
    constructor(id, options) { this.id = id; Object.assign(this, options); context.registeredFormats.push(this); }
    delete() {}
  }
  class FakeProperty { constructor(target, type, id, options) { target.properties[id] = options; } }
  class FakeDialog { show() {} }

  const context = {
    console,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Number,
    String,
    Object,
    RegExp,
    Promise,
    Plugin: { register(id, definition) { pluginDefinition = definition; } },
    registeredFormats: [],
    ModelFormat: FakeModelFormat,
    Animator: { animations },
    Group: FakeGroup,
    Cube: FakeCube,
    Mesh: FakeMesh,
    Texture: { all: [] },
    Project: {
      footlib_namespace: 'testmod',
      footlib_block_name: 'test_block',
      footlib_model_json_args: modelJsonArgs,
      getUVWidth: () => 16,
      getUVHeight: () => 16
    },
    ModelProject: { properties: {} },
    Property: FakeProperty,
    Panel: FakePanel,
    Action: FakeAction,
    Dialog: FakeDialog,
    BarItems: {},
    MenuBar: { addAction() {} },
    Settings: { get: () => 16 },
    THREE: { Vector3: FakeVector3 },
    scene: { position: new FakeVector3(...scenePosition) },
    JSZip: FakeZip,
    Outliner: { elements: [] },
    Blockbench: {
      showMessageBox(message) { throw new Error(message.message || message.title); },
      showQuickMessage() {},
      export(options) { exportedArchive = options.content; }
    }
  };

  FakeGroup.all = groups;
  FakeCube.all = cubes;
  FakeMesh.all = meshes;
  context.window = context;
  vm.runInNewContext(source, context, { filename: 'blockbenchfootlibplugin.js' });
  pluginDefinition.onload();
  return context.BarItems.footlib_auto_export.click().then(() => ({
    formats: context.registeredFormats,
    files: exportedArchive.files,
    archiveOptions: exportedArchive,
    zipInstances
  }));
}

function texture(uuid, name = 'shared') {
  return {
    uuid, name, width: 16, height: 16,
    canvas: { toDataURL: () => 'data:image/png;base64,Zm9v' }
  };
}

function cubeFace(tex) {
  return {
    texture: tex.uuid,
    enabled: true,
    uv: [0, 0, 16, 16],
    rotation: 0,
    getTexture: () => tex,
    getVertexIndices: () => [1, 4, 6, 3]
  };
}

test('exports cubes, group animation indices, MTL variants, and textures', async () => {
  const animatedGroup = new FakeGroup('animated', 'group-animated');
  const staticGroup = new FakeGroup('static', 'group-static');
  const tex = texture('texture-uuid');
  const cubes = [
    makeCube('animated_cube', animatedGroup, cubeFace(tex)),
    makeCube('static_cube', staticGroup, cubeFace(tex))
  ];
  const result = await runExport({
    cubes,
    groups: [animatedGroup, staticGroup],
    animations: [nativeAnimation('open', [{
      group: animatedGroup,
      keyframes: [
        { time: 0, channel: 'rotation', data_points: [{ x: 0, y: 0, z: 0 }], interpolation: 'linear' },
        { time: 0, channel: 'position', data_points: [{ x: 0, y: 0, z: 0 }], interpolation: 'linear' }
      ]
    }], 'hold')]
  });

  const root = 'src/main/resources/assets/testmod/';
  const obj = result.files[root + 'models/block/test_block.obj'].content;
  const mtl = result.files[root + 'models/block/test_block.mtl'].content;
  const animation = JSON.parse(result.files[root + 'animation/test_block.json'].content);
  const modelJson = JSON.parse(result.files[root + 'models/block/test_block.json'].content);

  assert.equal(modelJson.loader, 'neoforge:obj');
  assert.equal(modelJson.model, 'testmod:models/block/test_block.obj');
  assert.equal(modelJson.automatic_culling, false);
  assert.equal(modelJson.shade_quads, true);
  assert.equal(modelJson.flip_v, true);
  assert.equal((obj.match(/^v /gm) || []).length, 16);
  assert.equal((obj.match(/^f /gm) || []).length, 2);
  assert.match(mtl, /newmtl animated_anim_0/);
  assert.match(mtl, /newmtl static_anim_1/);
  assert.match(mtl, /animPartIndex 0/);
  assert.match(mtl, /animPartIndex 1/);
  assert.equal(Object.keys(result.files).filter(path => path.startsWith(root + 'textures/block/')).length, 1);
  assert.deepEqual(animation.anchors.animated.parts, [0]);
  assert.deepEqual(animation.anchors.static.parts, [1]);
  assert.equal(animation.anchors.animated.parent, null);
  assert.equal(animation.animations.open.tracks.animated[0].time, 0);
});

test('merges custom model JSON args while keeping flip_v enabled', async () => {
  const result = await runExport({
    modelJsonArgs: JSON.stringify({
      flip_v: false,
      custom_property: true,
      display: { gui: { rotation: [0, 90, 0] } }
    })
  });
  const modelJson = JSON.parse(result.files['src/main/resources/assets/testmod/models/block/test_block.json'].content);

  assert.equal(modelJson.flip_v, true);
  assert.equal(modelJson.custom_property, true);
  assert.deepEqual(Object.keys(modelJson), [
    'loader', 'model', 'automatic_culling', 'shade_quads', 'flip_v',
    'custom_property', 'display'
  ]);
  assert.deepEqual(modelJson.display.gui.rotation, [0, 90, 0]);
  assert.equal(modelJson.loader, 'neoforge:obj');
});

test('rejects invalid model JSON args during export', async () => {
  await assert.rejects(
    runExport({ modelJsonArgs: '[]' }),
    /model JSON args must be a JSON object/
  );
});

test('mesh vertices exclude the Blockbench preview scene offset', async () => {
  const group = new FakeGroup('mesh_group', 'mesh-group');
  const tex = texture('mesh-transform-texture', 'mesh_texture');
  const mesh = makeMesh('offset_mesh', group, tex);
  mesh.vertices = { a: [4, 0, 0], b: [4, 8, 0], c: [4, 0, 8] };
  mesh.mesh = {
    matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
    updateWorldMatrix() {}
  };

  const result = await runExport({
    meshes: [mesh],
    groups: [group],
    scenePosition: [-4, 0, -8]
  });
  const obj = result.files['src/main/resources/assets/testmod/models/block/test_block.obj'].content;

  // [4, 0, 0] minus preview scene offset [-4, 0, -8] becomes [8, 0, 8].
  assert.match(obj, /^v 0\.5 0 0\.5$/m);
});

test('mesh UV coordinates are read by vertex key, not array offset', async () => {
  const group = new FakeGroup('mesh_group', 'mesh-group');
  const tex = texture('mesh-texture', 'mesh_texture');
  const mesh = makeMesh('triangle', group, tex);
  const result = await runExport({ meshes: [mesh], groups: [group] });
  const obj = result.files['src/main/resources/assets/testmod/models/block/test_block.obj'].content;
  assert.match(obj, /vt 0\.125 0\.75/);
  assert.match(obj, /vt 0\.5 0\.25/);
  assert.match(obj, /vt 0\.875 0\.5/);
  assert.match(obj, /f 1\/1 2\/2 3\/3/);
});

function makeCube(name, parent, face) {
  return new FakeCube(name, parent, face);
}
function makeMesh(name, parent, tex) {
  const vertices = { a: [0,0,0], b: [8,0,0], c: [8,8,0] };
  return new FakeMesh(name, parent, vertices, {
    face: {
      texture: tex.uuid,
      vertices: ['a','b','c'],
      uv: { a:[2,4], b:[8,12], c:[14,8] },
      getSortedVertices() { return ['a','b','c']; },
      getTexture() { return tex; }
    }
  });
}


test('nested groups receive independent anchor indices', async () => {
  const parent = new FakeGroup('parent', 'group-parent');
  const child = new FakeGroup('child', 'group-child');
  child.parent = parent;
  const tex = texture('nested-texture');
  const parentCube = makeCube('parent_cube', parent, cubeFace(tex));
  const childCube = makeCube('child_cube', child, cubeFace(tex));
  const result = await runExport({
    cubes: [parentCube, childCube],
    groups: [parent, child],
    animations: [nativeAnimation('nested', [
      { group: parent, keyframes: [{ time: 0, channel: 'rotation', data_points: [{ x: 0, y: 0, z: 0 }], interpolation: 'linear' }] },
      { group: child, keyframes: [{ time: 0, channel: 'rotation', data_points: [{ x: 0, y: 0, z: 0 }], interpolation: 'linear' }] }
    ])]
  });

  const animation = JSON.parse(result.files['src/main/resources/assets/testmod/animation/test_block.json'].content);
  const mtl = result.files['src/main/resources/assets/testmod/models/block/test_block.mtl'].content;

  assert.match(mtl, /newmtl parent_anim_0/);
  assert.match(mtl, /newmtl parent_child_anim_1/);
  assert.match(mtl, /animPartIndex 0/);
  assert.match(mtl, /animPartIndex 1/);
  assert.equal(animation.anchors.parent.parts[0], 0);
  assert.equal(animation.anchors['parent/child'].parent, 'parent');
  assert.equal(animation.anchors['parent/child'].parts[0], 1);
  assert.deepEqual(Object.keys(animation.animations.nested.tracks).sort(), ['parent', 'parent/child']);
});


test('registers a dedicated FootLib model format with cube, mesh, and paint support', async () => {
  const result = await runExport();
  const format = result.formats.find(entry => entry.id === 'footlib_model');
  assert.ok(format, 'FootLib Model format should be registered');
  assert.equal(format.name, 'FootLib Model');
  assert.equal(format.show_in_new_list, true);
  assert.equal(format.show_on_start_screen, true);
  assert.equal(format.meshes, true);
  assert.equal(format.box_uv, true);
  assert.equal(format.paint_mode, true);
  assert.equal(format.animation_mode, true);
  assert.equal(format.bone_rig, true);
});


test('exports native Blockbench rotation and position keyframes per group', async () => {
  const group = new FakeGroup('moving_part', 'moving-part');
  const result = await runExport({
    groups: [group],
    animations: [nativeAnimation('move', [{
      group,
      keyframes: [
        { time: 0.5, channel: 'rotation', data_points: [{ x: 10, y: 20, z: 30 }], interpolation: 'linear' },
        { time: 0.5, channel: 'position', data_points: [{ x: 16, y: 0, z: -8 }], interpolation: 'linear' }
      ]
    }], 'once')]
  });
  const json = JSON.parse(result.files['src/main/resources/assets/testmod/animation/test_block.json'].content);
  const track = json.animations.move.tracks.moving_part;
  assert.deepEqual(Array.from(track[0].rotation), [10, 20, 30]);
  assert.deepEqual(Array.from(track[0].translation), [1, 0, -0.5]);
  assert.equal(track[0].time, 0.5);
  assert.equal(track[0].interpolation, 'linear');
  assert.equal(track[0].easing, 'linear');
  assert.deepEqual(Array.from(json.anchors.moving_part.pivot), [0.5, 0.5, 0.5]);
  assert.equal(json.animations.move.end_state, 'reset');
});

test('rejects native scale keyframes instead of silently dropping unsupported transforms', async () => {
  const group = new FakeGroup('scaled_part', 'scaled-part');
  await assert.rejects(
    runExport({ groups: [group], animations: [nativeAnimation('scale_test', [{
      group, keyframes: [{ time: 0, channel: 'scale', data_points: [{ x: 2, y: 2, z: 2 }], interpolation: 'linear' }]
    }])] }),
    /FootLib does not support scale animation/
  );
});

test('exports Blockbench Catmull-Rom interpolation using FootLib spelling', async () => {
  const group = new FakeGroup('curved_part', 'curved-part');
  const result = await runExport({
    groups: [group],
    animations: [nativeAnimation('curve_test', [{
      group,
      keyframes: [
        { time: 0, channel: 'rotation', data_points: [{ x: 0, y: 0, z: 0 }], interpolation: 'catmullrom' },
        { time: 1, channel: 'rotation', data_points: [{ x: 0, y: 45, z: 0 }], interpolation: 'catmull_rom' }
      ]
    }])]
  });

  const json = JSON.parse(result.files['src/main/resources/assets/testmod/animation/test_block.json'].content);
  assert.equal(json.animations.curve_test.tracks.curved_part[0].interpolation, 'catmull_rom');
  assert.equal(json.animations.curve_test.tracks.curved_part[0].easing, 'linear');
  assert.equal(json.animations.curve_test.tracks.curved_part[1].interpolation, 'catmull_rom');
});

test('rejects Blockbench interpolation modes FootLib does not support', async () => {
  const group = new FakeGroup('unsupported_curve', 'unsupported-curve');
  await assert.rejects(
    runExport({ groups: [group], animations: [nativeAnimation('unsupported', [{
      group,
      keyframes: [{ time: 0, channel: 'rotation', data_points: [{ x: 0, y: 20, z: 0 }], interpolation: 'bezier' }]
    }])] }),
    /Supported interpolation modes are Linear and Catmull-Rom/
  );
});

test('rejects mismatched interpolation on rotation and position at the same timestamp', async () => {
  const group = new FakeGroup('mixed_curve', 'mixed-curve');
  await assert.rejects(
    runExport({ groups: [group], animations: [nativeAnimation('mixed', [{
      group,
      keyframes: [
        { time: 0, channel: 'rotation', data_points: [{ x: 0, y: 20, z: 0 }], interpolation: 'catmullrom' },
        { time: 0, channel: 'position', data_points: [{ x: 0, y: 0, z: 0 }], interpolation: 'linear' }
      ]
    }])] }),
    /different interpolation modes/
  );
});


test('exports child tracks independently and preserves unanimated intermediate anchors', async () => {
  const root = new FakeGroup('root', 'root-id');
  const middle = new FakeGroup('middle', 'middle-id');
  const child = new FakeGroup('child', 'child-id');
  middle.parent = root;
  child.parent = middle;
  const result = await runExport({
    groups: [root, middle, child],
    animations: [nativeAnimation('nested_motion', [
      { group: root, keyframes: [{ time: 0, channel: 'rotation', data_points: [{ x: 0, y: 0, z: 0 }], interpolation: 'linear' }] },
      { group: child, keyframes: [{ time: 0, channel: 'rotation', data_points: [{ x: 0, y: 0, z: 15 }], interpolation: 'linear' }] }
    ])]
  });
  const json = JSON.parse(result.files['src/main/resources/assets/testmod/animation/test_block.json'].content);

  assert.equal(json.anchors.root.parent, null);
  assert.equal(json.anchors['root/middle'].parent, 'root');
  assert.equal(json.anchors['root/middle/child'].parent, 'root/middle');
  assert.deepEqual(Object.keys(json.animations.nested_motion.tracks).sort(), ['root', 'root/middle/child']);
  assert.deepEqual(Array.from(json.animations.nested_motion.tracks['root/middle/child'][0].rotation), [0, 0, 15]);
});

test('rejects duplicate readable anchor paths', async () => {
  const first = new FakeGroup('same_name', 'first-id');
  const second = new FakeGroup('same_name', 'second-id');
  await assert.rejects(
    runExport({ groups: [first, second] }),
    /same anchor ID/
  );
});

test('rejects cyclic group hierarchies', async () => {
  const first = new FakeGroup('first', 'first-id');
  const second = new FakeGroup('second', 'second-id');
  first.parent = second;
  second.parent = first;
  await assert.rejects(
    runExport({ groups: [first, second] }),
    /contains a cycle/
  );
});


test('anchor part indices are stable regardless of Group.all ordering', async () => {
  const zebra = new FakeGroup('zebra', 'zebra-id');
  const alpha = new FakeGroup('alpha', 'alpha-id');
  const animations = [nativeAnimation('anchor_indices', [])];
  const first = await runExport({ groups: [zebra, alpha], animations });
  const second = await runExport({ groups: [alpha, zebra], animations });
  const firstJson = JSON.parse(first.files['src/main/resources/assets/testmod/animation/test_block.json'].content);
  const secondJson = JSON.parse(second.files['src/main/resources/assets/testmod/animation/test_block.json'].content);

  assert.deepEqual(firstJson.anchors, secondJson.anchors);
  assert.deepEqual(firstJson.anchors.alpha.parts, []);
  assert.deepEqual(firstJson.anchors.zebra.parts, []);
});


test('exports explicit linear easing for every keyframe', async () => {
  const group = new FakeGroup('eased_part', 'eased-part');
  const result = await runExport({
    groups: [group],
    animations: [nativeAnimation('easing_test', [{
      group,
      keyframes: [
        { time: 0, channel: 'rotation', data_points: [{ x: 0, y: 0, z: 0 }], interpolation: 'linear' },
        { time: 1, channel: 'rotation', data_points: [{ x: 0, y: 30, z: 0 }], interpolation: 'linear' }
      ]
    }])]
  });
  const json = JSON.parse(result.files['src/main/resources/assets/testmod/animation/test_block.json'].content);
  const frames = json.animations.easing_test.tracks.eased_part;

  assert.equal(frames.length, 2);
  assert.deepEqual(frames.map(frame => frame.easing), ['linear', 'linear']);
});
