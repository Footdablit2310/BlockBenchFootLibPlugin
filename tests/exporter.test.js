const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'blockbenchfootlibplugin.js'), 'utf8');

function runExport({ cubes = [], meshes = [], groups = [], animations = [] } = {}) {
  const zipInstances = [];
  let pluginDefinition;
  let exportedArchive;

  class FakeGroup {
    constructor(name, uuid) { this.name = name; this.uuid = uuid; this.parent = null; }
  }
  class FakeCube {
    constructor(name, parent, face) {
      this.name = name; this.parent = parent; this.export = true; this.visibility = true;
      this.faces = { north: face };
    }
    getGlobalVertexPositions() {
      return [
        [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
        [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]
      ];
    }
  }
  class FakeMesh {
    constructor(name, parent, vertices, faces) {
      this.name = name; this.parent = parent; this.vertices = vertices; this.faces = faces;
      this.export = true; this.visibility = true; this.mesh = null;
    }
  }
  class FakeZip {
    constructor() { this.files = {}; zipInstances.push(this); }
    file(path, content, options) { this.files[path] = { content, options }; return this; }
    async generateAsync() { return this; }
  }
  class FakeAction {
    constructor(id, options) { this.id = id; Object.assign(this, options); context.BarItems[id] = this; }
    delete() {}
  }
  class FakePanel { constructor() {} delete() {} }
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
    Group: FakeGroup,
    Cube: FakeCube,
    Mesh: FakeMesh,
    Texture: { all: [] },
    Project: {
      footlib_namespace: 'testmod',
      footlib_block_name: 'test_block',
      footlib_animations_json: JSON.stringify(animations),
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
  const animatedGroup = new FakeGroupForTest('animated', 'group-animated');
  const staticGroup = new FakeGroupForTest('static', 'group-static');
  const tex = texture('texture-uuid');
  const cubes = [
    makeCube('animated_cube', animatedGroup, cubeFace(tex)),
    makeCube('static_cube', staticGroup, cubeFace(tex))
  ];
  const result = await runExport({
    cubes,
    groups: [animatedGroup, staticGroup],
    animations: [{
      name: 'open',
      endstate: 'holdframe',
      keyframes: [{
        time: 0, groups: ['group-animated'], pivot: [0.5, 0.5, 0.5],
        rotate: [0, 0, 0], translate: [0, 0, 0], easing: 'linear'
      }]
    }]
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
  const group = new FakeGroupForTest('mesh_group', 'mesh-group');
  const tex = texture('mesh-texture', 'mesh_texture');
  const mesh = makeMesh('triangle', group, tex);
  const result = await runExport({ meshes: [mesh], groups: [group] });
  const obj = result.files['assets/testmod/models/block/test_block.obj'].content;
  assert.match(obj, /vt 0\.125 0\.75/);
  assert.match(obj, /vt 0\.5 0\.25/);
  assert.match(obj, /vt 0\.875 0\.5/);
  assert.match(obj, /f 1\/1 2\/2 3\/3/);
});

function FakeGroupForTest(name, uuid) {
  this.name = name; this.uuid = uuid; this.parent = null;
}
function makeCube(name, parent, face) {
  return {
    __fakeCube: true, name, parent, export: true, visibility: true,
    faces: { north: face },
    getGlobalVertexPositions() {
      return [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
    }
  };
}
function makeMesh(name, parent, tex) {
  const vertices = { a: [0,0,0], b: [8,0,0], c: [8,8,0] };
  return {
    __fakeMesh: true, name, parent, vertices, export: true, visibility: true,
    faces: {
      face: {
        texture: tex.uuid,
        vertices: ['a','b','c'],
        uv: { a:[2,4], b:[8,12], c:[14,8] },
        getSortedVertices() { return ['a','b','c']; },
        getTexture() { return tex; }
      }
    },
    mesh: null
  };
}
