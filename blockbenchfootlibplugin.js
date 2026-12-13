/*
 * FootLib Blockbench Exporter.
 * Copyright (c) Footdablit2310
 * License: MIT
 */
(function () {
  'use strict';
  const ID = 'blockbenchfootlibplugin';
  const DEFAULTS = { namespace: 'examplemod', blockName: 'example_block', modelJsonArgs: '{}' };
  const safe = v => String(v || '').trim().toLowerCase().replace(/[^a-z0-9_./-]+/g, '_').replace(/^\/+|\/+$/g, '') || 'unnamed';
  const allGroups = () => typeof Group !== 'undefined' && Group.all ? Group.all : [];
  const allMeshes = () => typeof Mesh !== 'undefined' && Array.isArray(Mesh.all) ? Mesh.all : (typeof Outliner !== 'undefined' && Outliner.elements ? Outliner.elements.filter(e => e && e.type === 'mesh') : []);
  const settings = () => ({
    namespace: safe(Project && Project.footlib_namespace || DEFAULTS.namespace),
    blockName: safe(Project && Project.footlib_block_name || DEFAULTS.blockName),
    modelJsonArgs: Project && typeof Project.footlib_model_json_args === 'string'
      ? Project.footlib_model_json_args : DEFAULTS.modelJsonArgs,
  });

  function installProjectProperties() {
    if (typeof ModelProject === 'undefined' || typeof Property === 'undefined') return;
    if (!ModelProject.properties) ModelProject.properties = {};
    if (!ModelProject.properties.footlib_namespace) {
      new Property(ModelProject, 'string', 'footlib_namespace', { default: DEFAULTS.namespace, label: 'FootLib Namespace' });
    }
    if (!ModelProject.properties.footlib_block_name) {
      new Property(ModelProject, 'string', 'footlib_block_name', { default: DEFAULTS.blockName, label: 'FootLib Block Name' });
    }
    if (!ModelProject.properties.footlib_model_json_args) {
      new Property(ModelProject, 'string', 'footlib_model_json_args', { default: DEFAULTS.modelJsonArgs, label: 'FootLib Model JSON Args' });
    }
  }

  function projectSettingsDialog() {
    const current = settings();
    new Dialog({
      id: 'footlib_project_settings',
      title: 'FootLib Project Settings',
      form: {
        namespace: { label: 'Namespace', type: 'text', value: current.namespace },
        block_name: { label: 'Block name', type: 'text', value: current.blockName },
        model_json_args: {
          label: 'Additional model JSON args',
          type: 'textarea',
          value: current.modelJsonArgs,
          description: 'Enter a JSON object of additional NeoForge OBJ model properties. flip_v is always true.'
        }
      },
      onConfirm(form) {
        const namespace = safe(form.namespace);
        const blockName = safe(form.block_name);
        let modelJsonArgs;
        try {
          modelJsonArgs = JSON.parse(form.model_json_args || '{}');
          if (!modelJsonArgs || typeof modelJsonArgs !== 'object' || Array.isArray(modelJsonArgs)) {
            throw new Error('The model JSON args must be a JSON object.');
          }
        } catch (error) {
          Blockbench.showMessageBox({ title: 'Invalid model JSON args', message: String(error && error.message || error) });
          return;
        }
        if (!/^[a-z0-9_.-]+$/.test(namespace) || !/^[a-z0-9_./-]+$/.test(blockName)) {
          Blockbench.showMessageBox({ title: 'Invalid settings', message: 'Use lowercase resource-location characters. The block name may also contain slashes.' });
          return;
        }
        Project.footlib_namespace = namespace;
        Project.footlib_block_name = blockName;
        Project.footlib_model_json_args = JSON.stringify(modelJsonArgs, null, 2);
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
    const groups = allGroups();
    const groupSet = new Set(groups);
    const result = new Map();
    const ids = new Map();
    const uuidOwners = new Map();
    const visiting = new Set();

    for (const group of groups) {
      if (!group || !group.uuid) throw new Error('Every exported Blockbench group must have a UUID.');
      if (uuidOwners.has(group.uuid) && uuidOwners.get(group.uuid) !== group) {
        throw new Error('Multiple Blockbench groups use the same UUID "' + group.uuid + '".');
      }
      uuidOwners.set(group.uuid, group);
    }

    function resolve(group) {
      if (result.has(group.uuid)) return result.get(group.uuid);
      if (visiting.has(group)) throw new Error('Group hierarchy contains a cycle at "' + (group.name || group.uuid) + '".');
      visiting.add(group);

      const parent = group.parent && groupSet.has(group.parent) ? group.parent : null;
      if (group.parent && !parent && ((typeof Group !== 'undefined' && group.parent instanceof Group) || group.parent.type === 'group')) {
        throw new Error('Group "' + (group.name || group.uuid) + '" has a parent that is not present in Group.all.');
      }
      const parentAnchor = parent ? resolve(parent) : null;
      const segment = safe(group.name || 'group');
      const id = parentAnchor ? parentAnchor.id + '/' + segment : segment;
      if (ids.has(id) && ids.get(id) !== group.uuid) {
        throw new Error('Two Blockbench groups resolve to the same anchor ID "' + id + '". Rename one of the groups so anchor paths are unique.');
      }
      const anchor = {
        id,
        index: -1,
        parent: parentAnchor ? parentAnchor.id : null,
        group
      };
      ids.set(id, group.uuid);
      result.set(group.uuid, anchor);
      visiting.delete(group);
      return anchor;
    }

    for (const group of groups) resolve(group);

    const ordered = Array.from(result.entries()).sort((a, b) =>
      a[1].id < b[1].id ? -1 : a[1].id > b[1].id ? 1 : 0
    );
    const deterministic = new Map();
    ordered.forEach(([uuid, anchor], index) => {
      anchor.index = index;
      deterministic.set(uuid, anchor);
    });
    return deterministic;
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
    const group = owningGroup(element);
    const anchor = group && indices.get(group.uuid);
    return anchor ? anchor.index : -1;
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
        zip.file('src/main/resources/assets/' + project.namespace + '/textures/block/' + filename, data, { base64: true });
        exportedTextures.add(texture.uuid);
      }
    }

    function getMaterial(texture, animationIndex, group) {
      const textureId = texture && texture.uuid ? texture.uuid : 'untextured';
      const key = textureId + '|' + animationIndex;
      if (materials.has(key)) return materials.get(key);
      exportTexture(texture);
      const parentGroup = group && group.parent &&
        ((typeof Group !== 'undefined' && group.parent instanceof Group) || group.parent.type === 'group')
        ? group.parent : null;
      const parentName = parentGroup ? safe(parentGroup.name || 'group') + '_' : '';
      const groupName = group ? safe(group.name || 'group') : 'ungrouped';
      const baseName = parentName + groupName + '_anim_' + animationIndex;
      let name = baseName;
      const existingName = Array.from(materials.values()).find(material => material.name === name);
      if (existingName) {
        // Preserve distinct texture materials within one group without changing
        // the standard group-based name when there is no collision.
        const suffix = texture && texture.uuid
          ? String(texture.uuid).replace(/[^a-z0-9]/gi, '').slice(0, 6)
          : 'untextured';
        name = baseName + '_texture_' + (suffix || 'variant');
        if (Array.from(materials.values()).some(material => material.name === name)) {
          throw new Error('Material name collision for "' + name + '". Rename the conflicting texture or group.');
        }
      }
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
          const material = getMaterial(texture, animationIndex, group);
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
            // Match Cube.getGlobalVertexPositions(): remove the Blockbench preview
            // scene offset so exported mesh vertices use the same model space.
            if (typeof scene !== 'undefined' && scene.position) vector.sub(scene.position);
            point = [vector.x, vector.y, vector.z];
          }
          vertexLines.push('v ' + (point[0] / exportScale) + ' ' + (point[1] / exportScale) + ' ' + (point[2] / exportScale));
        }

        for (const face of Object.values(element.faces || {})) {
          if (!face || face.texture === null || !Array.isArray(face.vertices) || face.vertices.length < 3) continue;
          const texture = typeof face.getTexture === 'function' ? face.getTexture() : faceTexture(face);
          const material = getMaterial(texture, animationIndex, group);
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

    zip.file('src/main/resources/assets/' + project.namespace + '/models/block/' + project.blockName + '.obj', obj);
    zip.file('src/main/resources/assets/' + project.namespace + '/models/block/' + project.blockName + '.mtl', mtl);
    let additionalModelJsonArgs;
    try {
      additionalModelJsonArgs = JSON.parse(project.modelJsonArgs || '{}');
      if (!additionalModelJsonArgs || typeof additionalModelJsonArgs !== 'object' || Array.isArray(additionalModelJsonArgs)) {
        throw new Error('FootLib model JSON args must be a JSON object.');
      }
    } catch (error) {
      throw new Error('Invalid FootLib model JSON args: ' + String(error && error.message || error));
    }
    const requiredModelJsonKeys = new Set([
      'loader', 'model', 'automatic_culling', 'shade_quads', 'flip_v'
    ]);
    const modelJson = {
      loader: 'neoforge:obj',
      model: project.namespace + ':models/block/' + project.blockName + '.obj',
      automatic_culling: false,
      shade_quads: true,
      flip_v: true,
      ...Object.fromEntries(
        Object.entries(additionalModelJsonArgs).filter(([key]) => !requiredModelJsonKeys.has(key))
      )
    };
    zip.file(
      'src/main/resources/assets/' + project.namespace + '/models/block/' + project.blockName + '.json',
      JSON.stringify(modelJson, null, 2)
    );
  }

  function buildAnimationExport(project) {
    const indices = groupIndices();
    const exportScale = typeof Settings !== 'undefined' && Number(Settings.get('model_export_scale')) > 0
      ? Number(Settings.get('model_export_scale')) : 16;
    const exportedElements = modelElements();
    const anchors = {};

    for (const anchor of indices.values()) {
      const group = anchor.group;
      const pivotSource = Array.isArray(group.origin) ? group.origin : [8, 8, 8];
      const pivot = pivotSource.map(value => Number(value) / exportScale);
      if (pivot.length !== 3 || !pivot.every(Number.isFinite)) {
        throw new Error('Anchor "' + anchor.id + '" has an invalid Blockbench group origin.');
      }
      const ownsGeometry = exportedElements.some(element => owningGroup(element) === group);
      anchors[anchor.id] = {
        parent: anchor.parent,
        pivot,
        parts: ownsGeometry ? [anchor.index] : []
      };
    }

    const animations = {};

    function vectorFrom(keyframe) {
      const point = keyframe && Array.isArray(keyframe.data_points) ? keyframe.data_points[0] : null;
      if (!point) return [0, 0, 0];
      const values = [point.x, point.y, point.z].map(Number);
      if (!values.every(Number.isFinite)) {
        throw new Error('FootLib export cannot convert expression-based or non-numeric animation keyframes.');
      }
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

    const orderedAnimations = nativeAnimations().slice().sort((a, b) => {
      const left = safe(a.name || 'animation');
      const right = safe(b.name || 'animation');
      return left < right ? -1 : left > right ? 1 : 0;
    });
    const animationNames = new Set();

    for (const animation of orderedAnimations) {
      const animationName = safe(animation.name || 'animation');
      if (animationNames.has(animationName)) {
        throw new Error('Multiple Blockbench animations resolve to the same exported name "' + animationName + '".');
      }
      animationNames.add(animationName);
      const tracks = {};
      let latestKeyframeTime = 0;

      for (const animator of Object.values(animation.animators || {})) {
        const group = animatorGroup(animator);
        const keyframes = animatorKeyframes(animator);
        if (keyframes.some(keyframe => keyframe.channel === 'scale')) {
          throw new Error('FootLib does not support scale animation. Remove scale keyframes from group "' + (group && (group.name || group.uuid) || animator.uuid) + '" before exporting.');
        }
        if (!group || !indices.has(group.uuid)) continue;

        const anchor = indices.get(group.uuid);
        const byTime = new Map();

        for (const keyframe of keyframes) {
          const channel = keyframe.channel;
          if (channel !== 'rotation' && channel !== 'position') continue;
          const time = Number(keyframe.time);
          if (!Number.isFinite(time) || time < 0) {
            throw new Error('Animation "' + (animation.name || 'animation') + '" has an invalid keyframe time in group "' + anchor.id + '".');
          }
          latestKeyframeTime = Math.max(latestKeyframeTime, time);
          const interpolation = interpolationOf(keyframe);
          const frame = byTime.get(time) || {
            rotation: [0, 0, 0],
            translation: [0, 0, 0],
            interpolation
          };

          if (frame.interpolation !== interpolation) {
            throw new Error(
              'Group "' + anchor.id + '" has rotation and position keyframes at ' +
              time + ' seconds with different interpolation modes. Both channels at the same timestamp must use the same interpolation.'
            );
          }

          const vector = vectorFrom(keyframe);
          if (channel === 'rotation') frame.rotation = vector;
          if (channel === 'position') frame.translation = vector.map(value => value / exportScale);
          byTime.set(time, frame);
        }

        if (byTime.size) {
          tracks[anchor.id] = Array.from(byTime.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([time, frame]) => ({
              time,
              rotation: frame.rotation,
              translation: frame.translation,
              easing: 'linear',
              interpolation: frame.interpolation
            }));
        }
      }

      const nativeDuration = Number(animation.length);
      const duration = Number.isFinite(nativeDuration) && nativeDuration >= 0
        ? Math.max(nativeDuration, latestKeyframeTime)
        : latestKeyframeTime;
      const endState = animation.loop === 'hold'
        ? 'hold'
        : animation.loop === 'loop'
          ? 'loop_reverse'
          : 'reset';

      const orderedTracks = {};
      for (const anchorId of Object.keys(tracks).sort()) orderedTracks[anchorId] = tracks[anchorId];

      animations[animationName] = {
        duration,
        end_state: endState,
        tracks: orderedTracks
      };
    }

    if (Object.keys(animations).length === 0) return null;
    return JSON.stringify({ anchors, animations }, null, 2);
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
    let animationJson = null;
    try {
      buildModelExport(project, zip);
      animationJson = buildAnimationExport(project);
      if (animationJson !== null) {
        zip.file('src/main/resources/assets/' + project.namespace + '/animation/' + project.blockName + '.json', animationJson);
      }
    } catch (error) {
      Blockbench.showMessageBox({ title: 'Unsupported FootLib animation', message: String(error && error.message || error) });
      return;
    }
    zip.file('README-footlib-export.txt',
      'FootLib model export\n\n' +
      'Model JSON: src/main/resources/assets/' + project.namespace + '/models/block/' + project.blockName + '.json\n' +
      'OBJ: src/main/resources/assets/' + project.namespace + '/models/block/' + project.blockName + '.obj\n' +
      'MTL: src/main/resources/assets/' + project.namespace + '/models/block/' + project.blockName + '.mtl\n' +
      (animationJson !== null
        ? 'Animation: src/main/resources/assets/' + project.namespace + '/animation/' + project.blockName + '.json\n\n'
        : 'Animation: not generated (the project has no animations).\n\n') +
      'Each Blockbench group is exported as a named animation anchor. MTL animPartIndex values identify anchor parts.\n' +
      'Nested groups inherit parent transforms and retain independent local animation tracks.\n' +
      'Scale is not exported because FootLib animation transforms do not support scale.\n');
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
      description: 'Blockbench format for creating FootLib OBJ/MTL models and named, hierarchical group animations.',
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
    description: 'OBJ, MTL, textures, and native Blockbench group hierarchies exported as named FootLib animation anchors.',
    icon: 'icon-cube',
    version: '0.2.5',
    min_version: '5.0.0',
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
