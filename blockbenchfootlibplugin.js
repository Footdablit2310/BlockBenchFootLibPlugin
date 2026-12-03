/*
 * FootLib Blockbench Exporter.
 * Copyright (c) Footdablit2310
 * License: MIT
 */
(function () {
  'use strict';
  const ID = 'blockbenchfootlibplugin';
  const DEFAULTS = { namespace: 'examplemod', blockName: 'example_block' };
  const safe = v => String(v || '').trim().toLowerCase().replace(/[^a-z0-9_./-]+/g, '_').replace(/^\/+|\/+$/g, '') || 'unnamed';
  const allGroups = () => typeof Group !== 'undefined' && Group.all ? Group.all : [];
  const allMeshes = () => typeof Mesh !== 'undefined' && Array.isArray(Mesh.all) ? Mesh.all : (typeof Outliner !== 'undefined' && Outliner.elements ? Outliner.elements.filter(e => e && e.type === 'mesh') : []);
  const settings = () => ({
    namespace: safe(Project && Project.footlib_namespace || DEFAULTS.namespace),
    blockName: safe(Project && Project.footlib_block_name || DEFAULTS.blockName),
  });

  function installProjectProperties() {
    if (typeof ModelProject === 'undefined' || typeof Property === 'undefined') return;
    if (!ModelProject.properties || !ModelProject.properties.footlib_namespace) {
      new Property(ModelProject, 'string', 'footlib_namespace', { default: DEFAULTS.namespace, label: 'FootLib Namespace' });
      new Property(ModelProject, 'string', 'footlib_block_name', { default: DEFAULTS.blockName, label: 'FootLib Block Name' });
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

  function nativeAnimations() {
    if (typeof Animator !== 'undefined' && Array.isArray(Animator.animations)) return Animator.animations;
    if (typeof Animation !== 'undefined' && Array.isArray(Animation.all)) return Animation.all;
    return [];
  }

  function animatorGroup(animator) {
    if (!animator) return null;
    if (typeof animator.getGroup === 'function') return animator.getGroup();
    return allGroups().find(group => group.uuid === animator.uuid) || null;
  }

  function animatorKeyframes(animator) {
    if (Array.isArray(animator && animator.keyframes)) return animator.keyframes;
    return [
      ...(Array.isArray(animator && animator.rotations) ? animator.rotations : []),
      ...(Array.isArray(animator && animator.position) ? animator.position : []),
      ...(Array.isArray(animator && animator.scale) ? animator.scale : [])
    ];
  }

  function groupIndices() {
    const animated = new Set();
    for (const animation of nativeAnimations()) {
      for (const animator of Object.values(animation.animators || {})) {
        const group = animatorGroup(animator);
        if (!group) continue;
        if (animatorKeyframes(animator).some(keyframe => ['rotation', 'position'].includes(keyframe.channel))) animated.add(group.uuid);
      }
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
    const exportScale = typeof Settings !== 'undefined' && Number(Settings.get('model_export_scale')) > 0
      ? Number(Settings.get('model_export_scale')) : 16;

    function vectorFrom(keyframe) {
      const point = keyframe && Array.isArray(keyframe.data_points) ? keyframe.data_points[0] : null;
      if (!point) return [0, 0, 0];
      const values = [point.x, point.y, point.z].map(Number);
      if (!values.every(Number.isFinite)) throw new Error('FootLib export cannot convert expression-based or non-numeric animation keyframes.');
      return values;
    }

    function interpolationOf(keyframe) {
      const interpolation = String(keyframe.interpolation || 'linear')
        .trim()
        .toLowerCase()
        .replace(/[- ]/g, '_');

      if (interpolation === 'linear') return 'linear';
      if (interpolation === 'catmullrom' || interpolation === 'catmull_rom') return 'catmull_rom';

      throw new Error(
        'FootLib cannot export the "' + interpolation + '" Blockbench interpolation. ' +
        'Supported interpolation modes are Linear and Catmull-Rom.'
      );
    }

    for (const animation of nativeAnimations()) {
      const animationData = {
        endstate: animation.loop === 'hold' ? 'holdframe' : animation.loop === 'loop' ? 'loopandreverse' : 'reset'
      };
      for (const animator of Object.values(animation.animators || {})) {
        const group = animatorGroup(animator);
        const keyframes = animatorKeyframes(animator);
        if (keyframes.some(keyframe => keyframe.channel === 'scale')) {
          throw new Error('FootLib does not support scale animation. Remove scale keyframes from group "' + (group && (group.name || group.uuid) || animator.uuid) + '" before exporting.');
        }
        if (!group || !indices.has(group.uuid)) continue;
        const groupIndex = indices.get(group.uuid);
        const pivotSource = Array.isArray(group.origin) ? group.origin : [8, 8, 8];
        const pivot = pivotSource.map(value => Number(value) / exportScale);
        const byTime = new Map();

        for (const keyframe of keyframes) {
          const channel = keyframe.channel;
          if (channel !== 'rotation' && channel !== 'position') continue;
          const time = Math.max(0, Number(keyframe.time) || 0);
          const interpolation = interpolationOf(keyframe);
          const frame = byTime.get(time) || {
            rotate: [0, 0, 0],
            translate: [0, 0, 0],
            interpolation
          };

          if (frame.interpolation !== interpolation) {
            throw new Error(
              'Group "' + (group.name || group.uuid) + '" has rotation and position keyframes at ' +
              time + ' seconds with different interpolation modes. FootLib requires both channels ' +
              'at the same timestamp to use the same interpolation.'
            );
          }

          const vector = vectorFrom(keyframe);
          if (channel === 'rotation') frame.rotate = vector;
          if (channel === 'position') frame.translate = vector.map(value => value / exportScale);
          byTime.set(time, frame);
        }

        for (const [time, frame] of byTime) {
          const key = String(time);
          if (!animationData[key]) animationData[key] = [];
          animationData[key].push({
            multiIndexOp: {
              indices: [groupIndex],
              pivot,
              rotate: frame.rotate,
              translate: frame.translate,
              easing: 'linear',
              interpolation: frame.interpolation
            }
          });
        }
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
    try {
      zip.file('assets/' + project.namespace + '/animation/' + project.blockName + '.json', buildAnimationExport(project));
    } catch (error) {
      Blockbench.showMessageBox({ title: 'Unsupported FootLib animation', message: String(error && error.message || error) });
      return;
    }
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

  let footlibFormat;

  function isFootLibProject() {
    return !!(Project && footlibFormat && Project.format === footlibFormat);
  }

  function registerFootLibFormat() {
    if (typeof ModelFormat === 'undefined') return;
    footlibFormat = new ModelFormat('footlib_model', {
      name: 'FootLib Model',
      description: 'Blockbench format for creating FootLib OBJ/MTL models and native group-based animations.',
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
      edit_mode: true,
      paint_mode: true,
      centered_grid: false,
      animation_mode: true,
      bone_rig: true,
      onSetup(project) {
        if (!project.footlib_namespace) project.footlib_namespace = DEFAULTS.namespace;
        if (!project.footlib_block_name) project.footlib_block_name = DEFAULTS.blockName;
      }
    });
  }

  Plugin.register(ID, {
    title: 'FootLib Exporter',
    author: 'Footdablit2310',
    description: 'OBJ, MTL, textures, and native Blockbench group animations converted to FootLib JSON.',
    icon: 'icon-cube',
    version: '0.1.0',
    min_version: '5.1.0',
    variant: 'both',
    repository: 'https://github.com/Footdablit2310/BlockBenchFootLibPlugin',
    tags: ['Minecraft: Java Edition', 'Format', 'Exporter'],
    onload() {
      installProjectProperties();
      registerFootLibFormat();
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
      if (footlibFormat && typeof footlibFormat.delete === 'function') footlibFormat.delete();
      footlibFormat = null;
      if (BarItems.footlib_project_settings) BarItems.footlib_project_settings.delete();
      if (BarItems.footlib_auto_export) BarItems.footlib_auto_export.delete();
    }
  });
})();
