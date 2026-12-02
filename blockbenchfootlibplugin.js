/*
 * FootLib Blockbench Exporter - standalone; no GeckoLib dependency.
 * Copyright (c) Footdablit2310
 * License: MIT
 */
(function () {
  'use strict';
  const ID = 'blockbenchfootlibplugin';
  const DEFAULTS = { namespace: 'examplemod', blockName: 'example_block', animations: [] };
  const parse = (v, fallback) => { try { return JSON.parse(v || ''); } catch (_) { return fallback; } };
  const safe = v => String(v || '').trim().toLowerCase().replace(/[^a-z0-9_./-]+/g, '_').replace(/^\/+|\/+$/g, '') || 'unnamed';
  const allGroups = () => typeof Group !== 'undefined' && Group.all ? Group.all : [];
  const allMeshes = () => typeof Mesh !== 'undefined' && Array.isArray(Mesh.all) ? Mesh.all : (typeof Outliner !== 'undefined' && Outliner.elements ? Outliner.elements.filter(e => e && e.type === 'mesh') : []);
  const settings = () => ({
    namespace: safe(Project && Project.footlib_namespace || DEFAULTS.namespace),
    blockName: safe(Project && Project.footlib_block_name || DEFAULTS.blockName),
    animations: parse(Project && Project.footlib_animations_json, [])
  });

  function installProjectProperties() {
    if (typeof ModelProject === 'undefined' || typeof Property === 'undefined') return;
    if (!ModelProject.properties || !ModelProject.properties.footlib_namespace) {
      new Property(ModelProject, 'string', 'footlib_namespace', { default: DEFAULTS.namespace, label: 'FootLib Namespace' });
      new Property(ModelProject, 'string', 'footlib_block_name', { default: DEFAULTS.blockName, label: 'FootLib Block Name' });
      new Property(ModelProject, 'string', 'footlib_animations_json', { default: '[]', label: 'FootLib Animations' });
    }
  }

  function projectSettingsDialog() {
    const current = settings();
    new Dialog({
      id: 'footlib_project_settings',
      title: 'FootLib Project Settings',
      form: {
        namespace: { label: 'Namespace', type: 'text', value: current.namespace },
        block_name: { label: 'Block name', type: 'text', value: current.blockName }
      },
      onConfirm(form) {
        const namespace = safe(form.namespace);
        const blockName = safe(form.block_name);
        if (!/^[a-z0-9_.-]+$/.test(namespace) || !/^[a-z0-9_./-]+$/.test(blockName)) {
          Blockbench.showMessageBox({ title: 'Invalid settings', message: 'Use lowercase resource-location characters. The block name may also contain slashes.' });
          return;
        }
        Project.footlib_namespace = namespace;
        Project.footlib_block_name = blockName;
        Blockbench.showQuickMessage('FootLib project settings saved');
      }
    }).show();
  }

  function owningGroup(element) {
    let parent = element.parent;
    while (parent) {
      if ((typeof Group !== 'undefined' && parent instanceof Group) || parent.type === 'group') return parent;
      parent = parent.parent;
    }
    return null;
  }

  function groupIndices() {
    const animated = new Set();
    for (const animation of settings().animations) {
      for (const frame of animation.keyframes || []) for (const uuid of frame.groups || []) animated.add(uuid);
    }
    const result = new Map();
    let next = 0;
    for (const group of allGroups()) if (animated.has(group.uuid)) result.set(group.uuid, next++);
    return result;
  }

  function faceTexture(face) {
    if (face.texture === null || face.texture === undefined || face.texture === false) return null;
    return (Texture.all || []).find(t => t.uuid === face.texture) || null;
  }

  function textureFilename(texture) {
    let name = safe(texture && texture.name || 'missing_texture').split('/').pop();
    if (!name.toLowerCase().endsWith('.png')) name += '.png';
    return name;
  }

  function textureBase64(texture) {
    try {
      if (texture.canvas && texture.canvas.toDataURL) return texture.canvas.toDataURL('image/png').split(',')[1] || null;
      if (typeof texture.getDataURL === 'function') return texture.getDataURL().split(',')[1] || null;
    } catch (error) { console.warn('[FootLib] Texture export failed:', error); }
    return null;
  }

  function elementAnimationIndex(element, indices) {
    let parent = element;
    while (parent) {
      if (indices.has(parent.uuid)) return indices.get(parent.uuid);
      parent = parent.parent;
    }
    return -1;
  }

  function modelElements() {
    const cubes = typeof Cube !== 'undefined' && Array.isArray(Cube.all) ? Cube.all : [];
    const meshes = typeof Mesh !== 'undefined' && Array.isArray(Mesh.all) ? Mesh.all : allMeshes();
    return [...cubes, ...meshes].filter(element => element && element.export !== false && element.visibility !== false);
  }

  function uvDimensions(texture) {
    if (texture && typeof Project.getUVWidth === 'function' && typeof Project.getUVHeight === 'function') {
      return [Project.getUVWidth(texture) || texture.width || 16, Project.getUVHeight(texture) || texture.height || 16];
    }
    return [texture && texture.width || 16, texture && texture.height || 16];
  }

  function buildModelExport(project, zip) {
    const indices = groupIndices();
    const vertexLines = [];
    const uvLines = [];
    const faceLines = [];
    const materials = new Map();
    const textureNames = new Map();
    const usedTextureNames = new Set();
    const exportedTextures = new Set();
    let vertexOffset = 1;
    let uvOffset = 1;
    const exportScale = typeof Settings !== 'undefined' && Number(Settings.get('model_export_scale')) > 0
      ? Number(Settings.get('model_export_scale')) : 16;

    function exportTexture(texture) {
      if (!texture || exportedTextures.has(texture.uuid)) return;
      const base = textureFilename(texture);
      const stem = base.replace(/\.png$/i, '');
      let filename = base;
      if (usedTextureNames.has(filename)) {
        const suffix = String(texture.uuid || Math.random().toString(36).slice(2)).replace(/[^a-z0-9]/gi, '').slice(0, 8);
        filename = stem + '_' + (suffix || 'texture') + '.png';
      }
      usedTextureNames.add(filename);
      textureNames.set(texture.uuid, filename);
      const data = textureBase64(texture);
      if (data) {
        zip.file('assets/' + project.namespace + '/textures/block/' + filename, data, { base64: true });
        exportedTextures.add(texture.uuid);
      }
    }

    function getMaterial(texture, animationIndex) {
      const textureId = texture && texture.uuid ? texture.uuid : 'untextured';
      const key = textureId + '|' + animationIndex;
      if (materials.has(key)) return materials.get(key);
      exportTexture(texture);
      const base = safe(texture ? texture.name.replace(/\.[^.]+$/, '') : 'default_material').replace(/[/.]/g, '_');
      const suffix = texture && texture.uuid ? String(texture.uuid).replace(/[^a-z0-9]/gi, '').slice(0, 6) : 'none';
      const name = base + '_' + suffix + '__anim_' + animationIndex;
      const filename = texture && texture.uuid ? (textureNames.get(texture.uuid) || textureFilename(texture)) : null;
      const entry = {
        name,
        animationIndex,
        resource: filename ? project.namespace + ':block/' + filename.replace(/\.png$/i, '') : null
      };
      materials.set(key, entry);
      return entry;
    }

    function emitFace(material, vertexIndices, uvPairs) {
      if (vertexIndices.length < 3 || vertexIndices.length !== uvPairs.length) return;
      faceLines.push('usemtl ' + material.name);
      const refs = [];
      for (let i = 0; i < vertexIndices.length; i++) {
        const uv = uvPairs[i];
        uvLines.push('vt ' + uv[0] + ' ' + uv[1]);
        refs.push((vertexOffset + vertexIndices[i]) + '/' + uvOffset++);
      }
      faceLines.push('f ' + refs.join(' '));
    }

    for (const element of modelElements()) {
      const animationIndex = elementAnimationIndex(element, indices);
      const group = owningGroup(element);
      faceLines.push('o ' + safe(element.name || (element instanceof Cube ? 'cube' : 'mesh')));
      if (group) faceLines.push('g ' + safe(group.name || 'group').replace(/[/.]/g, '_'));

      if (typeof Cube !== 'undefined' && element instanceof Cube) {
        if (typeof element.getGlobalVertexPositions !== 'function') continue;
        if (element.mesh && typeof element.mesh.updateWorldMatrix === 'function') element.mesh.updateWorldMatrix(true, false);
        const positions = element.getGlobalVertexPositions();
        for (const position of positions) {
          vertexLines.push('v ' + (position[0] / exportScale) + ' ' + (position[1] / exportScale) + ' ' + (position[2] / exportScale));
        }

        for (const direction of Object.keys(element.faces || {})) {
          const face = element.faces[direction];
          if (!face || face.enabled === false || face.texture === null) continue;
          const texture = typeof face.getTexture === 'function' ? face.getTexture() : faceTexture(face);
          const material = getMaterial(texture, animationIndex);
          const dimensions = uvDimensions(texture);
          const rect = face.uv || [0, 0, dimensions[0], dimensions[1]];
          let faceUvs = [
            [rect[0] / dimensions[0], 1 - rect[1] / dimensions[1]],
            [rect[2] / dimensions[0], 1 - rect[1] / dimensions[1]],
            [rect[2] / dimensions[0], 1 - rect[3] / dimensions[1]],
            [rect[0] / dimensions[0], 1 - rect[3] / dimensions[1]]
          ];
          let rotation = ((Number(face.rotation) || 0) % 360 + 360) % 360;
          while (rotation >= 90) {
            faceUvs.unshift(faceUvs.pop());
            rotation -= 90;
          }
          const vertexOrder = typeof face.getVertexIndices === 'function'
            ? face.getVertexIndices()
            : ({
                north: [1, 4, 6, 3], east: [0, 1, 3, 2], south: [5, 0, 2, 7],
                west: [4, 5, 7, 6], up: [4, 1, 0, 5], down: [7, 2, 3, 6]
              })[direction];
          if (!vertexOrder || vertexOrder.length !== 4) continue;
          // Match Blockbench's native OBJ face winding and UV corner order.
          emitFace(material, vertexOrder.slice().reverse(), faceUvs.slice().reverse());
        }
        vertexOffset += positions.length;
        continue;
      }

      if (typeof Mesh !== 'undefined' && element instanceof Mesh) {
        const vertexKeys = Object.keys(element.vertices || {});
        const localIndices = new Map(vertexKeys.map((key, index) => [key, index]));
        if (element.mesh && typeof element.mesh.updateWorldMatrix === 'function') element.mesh.updateWorldMatrix(true, false);
        const matrix = element.mesh && element.mesh.matrixWorld;
        for (const key of vertexKeys) {
          const position = element.vertices[key];
          if (!Array.isArray(position) || position.length < 3) continue;
          let point = position.slice(0, 3);
          if (matrix && typeof THREE !== 'undefined') {
            const vector = new THREE.Vector3(point[0], point[1], point[2]).applyMatrix4(matrix);
            point = [vector.x, vector.y, vector.z];
          }
          vertexLines.push('v ' + (point[0] / exportScale) + ' ' + (point[1] / exportScale) + ' ' + (point[2] / exportScale));
        }

        for (const face of Object.values(element.faces || {})) {
          if (!face || face.texture === null || !Array.isArray(face.vertices) || face.vertices.length < 3) continue;
          const texture = typeof face.getTexture === 'function' ? face.getTexture() : faceTexture(face);
          const material = getMaterial(texture, animationIndex);
          const dimensions = uvDimensions(texture);
          const corners = typeof face.getSortedVertices === 'function' ? face.getSortedVertices() : face.vertices.slice();
          const vertexIds = [];
          const uvPairs = [];
          for (const key of corners) {
            const index = localIndices.get(String(key));
            if (!Number.isInteger(index)) continue;
            const uv = face.uv && face.uv[key] ? face.uv[key] : [0, 0];
            vertexIds.push(index);
            uvPairs.push([Number(uv[0]) / dimensions[0], 1 - Number(uv[1]) / dimensions[1]]);
          }
          emitFace(material, vertexIds, uvPairs);
        }
        vertexOffset += vertexKeys.length;
      }
    }

    const obj = [
      '# Generated by FootLib Blockbench Exporter',
      'mtllib ' + project.blockName + '.mtl',
      ...vertexLines,
      ...uvLines,
      ...faceLines,
      ''
    ].join('\n');

    const mtl = [
      '# Generated by FootLib Blockbench Exporter',
      ...Array.from(materials.values()).flatMap(material => [
        'newmtl ' + material.name,
        'Kd 1.000 1.000 1.000',
        'animPartIndex ' + material.animationIndex,
        ...(material.resource ? ['map_Kd ' + material.resource] : []),
        ''
      ])
    ].join('\n');

    zip.file('assets/' + project.namespace + '/models/block/' + project.blockName + '.obj', obj);
    zip.file('assets/' + project.namespace + '/models/block/' + project.blockName + '.mtl', mtl);
  }

  function buildAnimationExport(project) {
    const indices = groupIndices();
    const result = {};
    for (const animation of project.animations) {
      const animationData = { endstate: animation.endstate || 'holdframe' };
      const keyframes = (animation.keyframes || []).slice().sort((a, b) => Number(a.time) - Number(b.time));
      for (const frame of keyframes) {
        const selectedIndices = Array.from(new Set((frame.groups || []).map(uuid => indices.get(uuid)).filter(Number.isInteger)));
        if (!selectedIndices.length) continue;
        const time = String(Math.max(0, Number(frame.time) || 0));
        if (!animationData[time]) animationData[time] = [];
        animationData[time].push({ multiIndexOp: {
          indices: selectedIndices,
          pivot: frame.pivot || [0.5, 0.5, 0.5],
          rotate: frame.rotate || [0, 0, 0],
          translate: frame.translate || [0, 0, 0],
          easing: frame.easing || 'linear'
        }});
      }
      result[safe(animation.name || 'animation')] = animationData;
    }
    return JSON.stringify(result, null, 2);
  }

  async function autoExport() {
    if (!Project) {
      Blockbench.showMessageBox({ title: 'No project open', message: 'Open a Blockbench project first.' });
      return;
    }
    if (typeof JSZip === 'undefined') {
      Blockbench.showMessageBox({ title: 'ZIP support unavailable', message: 'This Blockbench build does not expose JSZip, which the automatic ZIP export requires.' });
      return;
    }
    const project = settings();
    const zip = new JSZip();
    buildModelExport(project, zip);
    zip.file('assets/' + project.namespace + '/animation/' + project.blockName + '.json', buildAnimationExport(project));
    zip.file('README-footlib-export.txt',
      'FootLib model export\n\n' +
      'OBJ: assets/' + project.namespace + '/models/block/' + project.blockName + '.obj\n' +
      'MTL: assets/' + project.namespace + '/models/block/' + project.blockName + '.mtl\n' +
      'Animation: assets/' + project.namespace + '/animation/' + project.blockName + '.json\n\n' +
      'Animation group indices are stored in MTL animPartIndex values. Unanimated materials use -1.\n' +
      'Scale is not exported because the current FootLib animation transform does not support scale.\n');
    try {
      const blob = await zip.generateAsync({ type: 'blob' });
      Blockbench.export({ type: 'ZIP Archive', extensions: ['zip'], savetype: 'zip', name: project.blockName + '_footlib_export', content: blob });
    } catch (error) {
      console.error('[FootLib] Export failed', error);
      Blockbench.showMessageBox({ title: 'FootLib export failed', message: String(error && error.message || error) });
    }
  }

  function addAnimation() {
    const list = settings().animations;
    list.push({
      name: 'animation_' + (list.length + 1),
      endstate: 'holdframe',
      keyframes: [{ time: 0, groups: [], pivot: [0.5, 0.5, 0.5], rotate: [0, 0, 0], translate: [0, 0, 0], easing: 'linear' }]
    });
    Project.footlib_animations_json = JSON.stringify(list);
    return list.length - 1;
  }

  function saveAnimations(list) {
    Project.footlib_animations_json = JSON.stringify(list);
  }

  let animationPanel;
  let footlibFormat;

  function isFootLibProject() {
    return !!(Project && footlibFormat && Project.format === footlibFormat);
  }

  function registerFootLibFormat() {
    if (typeof ModelFormat === 'undefined') return;
    footlibFormat = new ModelFormat('footlib_model', {
      name: 'FootLib Model',
      description: 'Blockbench format for creating FootLib OBJ/MTL models and group-based animations.',
      icon: 'icon-cube',
      category: 'minecraft',
      target: ['Minecraft: Java Edition'],
      show_in_new_list: true,
      show_on_start_screen: true,
      box_uv: true,
      optional_box_uv: true,
      meshes: true,
      rotate_cubes: true,
      uv_rotation: true,
      paint_mode: true,
      image_editor: true,
      centered_grid: false,
      animation_mode: false,
      bone_rig: false,
      onSetup(project) {
        if (!project.footlib_namespace) project.footlib_namespace = DEFAULTS.namespace;
        if (!project.footlib_block_name) project.footlib_block_name = DEFAULTS.blockName;
        if (!project.footlib_animations_json) project.footlib_animations_json = '[]';
      }
    });
  }

  function registerAnimationPanel() {
    if (typeof Panel === 'undefined') return;
    animationPanel = new Panel('footlib_animation_tab', {
      name: 'FootLib Animation',
      icon: 'movie',
      condition: isFootLibProject,
      component: {
        data() { return { selectedAnimation: 0, selectedFrame: 0, revision: 0, groups: [] }; },
        computed: {
          animations() { this.revision; return settings().animations; },
          currentAnimation() { return this.animations[this.selectedAnimation] || null; },
          currentFrame() { return this.currentAnimation && this.currentAnimation.keyframes[this.selectedFrame] || null; }
        },
        mounted() { this.refreshGroups(); },
        methods: {
          refreshGroups() { this.groups = allGroups().map(g => ({ uuid: g.uuid, name: g.name || 'Group' })); },
          save() { saveAnimations(this.animations); this.revision++; },
          createAnimation() { this.selectedAnimation = addAnimation(); this.selectedFrame = 0; this.refreshGroups(); this.revision++; },
          createFrame() {
            if (!this.currentAnimation) return;
            const last = this.currentAnimation.keyframes[this.currentAnimation.keyframes.length - 1] || {};
            this.currentAnimation.keyframes.push({
              time: Number(last.time || 0) + 1, groups: (last.groups || []).slice(),
              pivot: (last.pivot || [0.5, 0.5, 0.5]).slice(),
              rotate: [0, 0, 0], translate: [0, 0, 0], easing: 'linear'
            });
            this.selectedFrame = this.currentAnimation.keyframes.length - 1;
            this.save();
          },
          deleteFrame() {
            if (!this.currentAnimation || this.currentAnimation.keyframes.length <= 1) return;
            this.currentAnimation.keyframes.splice(this.selectedFrame, 1);
            this.selectedFrame = Math.max(0, this.selectedFrame - 1);
            this.save();
          },
          deleteAnimation() {
            if (!this.animations.length) return;
            this.animations.splice(this.selectedAnimation, 1);
            this.selectedAnimation = Math.max(0, this.selectedAnimation - 1);
            this.selectedFrame = 0;
            this.save();
          },
          toggleGroup(uuid, checked) {
            if (!this.currentFrame) return;
            const selected = new Set(this.currentFrame.groups || []);
            if (checked) selected.add(uuid); else selected.delete(uuid);
            this.currentFrame.groups = Array.from(selected);
            this.save();
          },
          vector(field, axis, value) {
            if (!this.currentFrame) return;
            this.currentFrame[field][axis] = Number(value) || 0;
            this.save();
          }
        },
        template: `
          <div style="padding:10px;overflow:auto;height:100%">
            <div style="display:flex;gap:6px;margin-bottom:10px">
              <select v-model.number="selectedAnimation" @change="selectedFrame=0;refreshGroups()" style="flex:1">
                <option v-for="(a,i) in animations" :key="i" :value="i">{{ a.name }}</option>
              </select>
              <button @click="createAnimation">+</button><button @click="deleteAnimation" :disabled="!currentAnimation">−</button>
            </div>
            <div v-if="currentAnimation">
              <label>Animation name</label><input v-model="currentAnimation.name" @change="save" style="width:100%">
              <label>End state</label>
              <select v-model="currentAnimation.endstate" @change="save" style="width:100%;margin-bottom:10px">
                <option value="holdframe">holdframe</option><option value="reset">reset</option><option value="loopandreverse">loopandreverse</option>
              </select>
              <div style="display:flex;gap:6px;margin-bottom:8px">
                <select v-model.number="selectedFrame" style="flex:1">
                  <option v-for="(f,i) in currentAnimation.keyframes" :key="i" :value="i">Key {{ i+1 }} — {{ f.time }}s</option>
                </select>
                <button @click="createFrame">+ Key</button><button @click="deleteFrame">−</button>
              </div>
              <div v-if="currentFrame">
                <label>Time (seconds)</label><input type="number" min="0" step="0.05" v-model.number="currentFrame.time" @change="save" style="width:100%">
                <strong style="display:block;margin-top:10px">Animated groups</strong>
                <div v-for="g in groups" :key="g.uuid">
                  <label><input type="checkbox" :checked="(currentFrame.groups||[]).includes(g.uuid)" @change="toggleGroup(g.uuid,$event.target.checked)"> {{ g.name }}</label>
                </div>
                <div v-for="field in ['pivot','rotate','translate']" :key="field" style="margin-top:10px">
                  <strong>{{ field }}</strong><div style="display:flex;gap:5px">
                    <input v-for="(v,i) in currentFrame[field]" :key="i" type="number" step="0.01" :value="v" @change="vector(field,i,$event.target.value)" style="width:33%">
                  </div>
                </div>
                <label style="display:block;margin-top:10px">Easing</label>
                <select v-model="currentFrame.easing" @change="save" style="width:100%">
                  <option v-for="e in ['linear','ease_in','ease_out','ease_in_out','ease_out_bounce','ease_in_bounce']" :value="e">{{ e }}</option>
                </select>
                <p style="opacity:.7;font-size:11px;margin-top:12px">Group indices are written to MTL animPartIndex. Scale is not exported; FootLib's current transform API has no scale field.</p>
              </div>
            </div>
            <p v-else>No animations yet. Press + to create one.</p>
          </div>`
      }
    });
  }

  Plugin.register(ID, {
    title: 'FootLib Exporter',
    author: 'Footdablit2310',
    description: 'OBJ, MTL, textures, and group-based FootLib animations.',
    icon: 'icon-cube',
    version: '0.1.0',
    min_version: '5.1.0',
    variant: 'both',
    onload() {
      installProjectProperties();
      registerFootLibFormat();
      registerAnimationPanel();
      new Action('footlib_project_settings', {
        name: 'FootLib Project Settings',
        description: 'Configure the resource namespace and block name.',
        icon: 'settings',
        click: projectSettingsDialog,
        condition: isFootLibProject
      });
      new Action('footlib_auto_export', {
        name: 'FootLib Auto Export',
        description: 'Export OBJ, MTL, textures, and animation JSON into one ZIP.',
        icon: 'archive',
        click: autoExport,
        condition: isFootLibProject
      });
      MenuBar.addAction('footlib_project_settings', 'file.export');
      MenuBar.addAction('footlib_auto_export', 'file.export');
    },
    onunload() {
      if (animationPanel && typeof animationPanel.delete === 'function') animationPanel.delete();
      if (footlibFormat && typeof footlibFormat.delete === 'function') footlibFormat.delete();
      footlibFormat = null;
      if (BarItems.footlib_project_settings) BarItems.footlib_project_settings.delete();
      if (BarItems.footlib_auto_export) BarItems.footlib_auto_export.delete();
    }
  });
})();