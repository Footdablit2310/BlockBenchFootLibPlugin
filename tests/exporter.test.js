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

function runExport({ cubes = [], meshes = [], groups = [], animations = [] } = {}) {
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

  const root = 'assets/testmod/';
  const obj = result.files[root + 'models/block/test_block.obj'].content;
  const mtl = result.files[root + 'models/block/test_block.mtl'].content;
  const animation = JSON.parse(result.files[root + 'animation/test_block.json'].content);

  assert.equal((obj.match(/^v /gm) || []).length, 16);
  assert.equal((obj.match(/^f /gm) || []).length, 2);
  assert.match(mtl, /animPartIndex 0/);
  assert.match(mtl, /animPartIndex -1/);
  assert.equal(Object.keys(result.files).filter(path => path.startsWith(root + 'textures/block/')).length, 1);
  assert.deepEqual(Array.from(animation.open['0'].length ? animation.open['0'][0].multiIndexOp.indices : []), [0]);
});

test('mesh UV coordinates are read by vertex key, not array offset', async () => {
  const group = new FakeGroup('mesh_group', 'mesh-group');
  const tex = texture('mesh-texture', 'mesh_texture');
  const mesh = makeMesh('triangle', group, tex);
  const result = await runExport({ meshes: [mesh], groups: [group] });
  const obj = result.files['assets/testmod/models/block/test_block.obj'].content;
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


test('nested animated groups use the nearest animated group index', async () => {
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

  const mtl = result.files['assets/testmod/models/block/test_block.mtl'].content;
  const obj = result.files['assets/testmod/models/block/test_block.obj'].content;
  const materialBlocks = mtl.split('newmtl ').slice(1);
  const indexByMaterial = new Map(materialBlocks.map(block => {
    const lines = block.trim().split(/\r?\n/);
    return [lines[0], Number(lines.find(line => line.startsWith('animPartIndex ')).split(' ')[1])];
  }));
  const uses = Array.from(obj.matchAll(/o (parent_cube|child_cube)[\s\S]*?usemtl ([^\s]+)/g));
  const exported = Object.fromEntries(uses.map(match => [match[1], indexByMaterial.get(match[2])]));

  assert.equal(exported.parent_cube, 0);
  assert.equal(exported.child_cube, 1);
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
  const json = JSON.parse(result.files['assets/testmod/animation/test_block.json'].content);
  const operation = json.move['0.5'][0].multiIndexOp;
  assert.deepEqual(Array.from(operation.indices), [0]);
  assert.deepEqual(Array.from(operation.rotate), [10, 20, 30]);
  assert.deepEqual(Array.from(operation.translate), [1, 0, -0.5]);
  assert.deepEqual(Array.from(operation.pivot), [0.5, 0.5, 0.5]);
  assert.equal(operation.interpolation, 'linear');
  assert.equal(json.move.endstate, 'reset');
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

  const json = JSON.parse(result.files['assets/testmod/animation/test_block.json'].content);
  assert.equal(json.curve_test['0'][0].multiIndexOp.interpolation, 'catmull_rom');
  assert.equal(json.curve_test['1'][0].multiIndexOp.interpolation, 'catmull_rom');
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
