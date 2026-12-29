/* global OBJ */
import * as THREE from '/lib/three.webgpu.js';
import { attribute, dot, max, uniform, vec3, vec4 } from '/lib/three.tsl.js';

// Keep the OBJ layout, world units and preview lighting consistent across backends.
async function startViewer() {
  const NEAR_ZOOM_LEVEL_KM = 25;
  // Real-meter (1:1) OBJ -> world km: 1 m = 0.001 km, lifelike physical size.
  const FILE_UNIT_TO_KM = 0.001;

  const canvas = document.getElementById('canvas');
  // ?transparent=1: render on a transparent backbuffer so headless captures can
  // screenshot RGBA frames and composite their own backdrop (stars) in post.
  const isTransparent = new URLSearchParams(globalThis.location.search).has('transparent');

  if (isTransparent) {
    document.body.style.background = 'transparent';
    document.documentElement.style.background = 'transparent';
  }
  const requested = new URLSearchParams(location.search).get('renderer');
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: isTransparent, forceWebGL: requested === 'webgl2' });
  await renderer.init();
  const backend = renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2';
  if (requested && backend !== requested) {
    renderer.dispose();
    throw new Error('Requested renderer unavailable: ' + requested);
  }
  renderer.setClearColor(0, isTransparent ? 0 : 1);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.001, 1e6);
  const sun = uniform(new THREE.Vector3());
  const strength = uniform(1);
  const normal = attribute('normal', 'vec3');
  const diffuse = attribute('diffuse', 'vec3');
  const direct = max(dot(normal, sun), 0).mul(strength).mul(0.65);

  function previewMaterial(rgb) {
    const material = new THREE.NodeMaterial();
    material.side = THREE.DoubleSide;
    material.fragmentNode = vec4(rgb, 1);
    return material;
  }
  const shaded = previewMaterial(diffuse.mul(0.1).add(diffuse.mul(attribute('ambient', 'vec3')).add(attribute('specular', 'vec3')).mul(direct)));
  const normals = previewMaterial(normal.normalize().mul(0.5).add(0.5));
  const wire = previewMaterial(vec3(0.2, 0.9, 0.6));
  const axesMaterial = previewMaterial(attribute('axisColor', 'vec3'));
  axesMaterial.depthTest = false;
  axesMaterial.depthWrite = false;
  const axes = new THREE.LineSegments(new THREE.BufferGeometry(), axesMaterial);
  axes.renderOrder = 1;
  axes.frustumCulled = false;
  scene.add(axes);

  const state = {
    meshes: [],
    filtered: [],
    currentName: null,
    model: null,
    mode: 'keeptrack',
    showAxes: true,
    sunAz: 45,
    sunEl: 30,
    inSun: 1,
    loadToken: 0,
    cam: { yaw: 0.7, pitch: 0.4, dist: 1, panX: 0, panY: 0, defaultDist: 1 },
  };

  /**
   * Build GPU buffers exactly like the engine's OBJLoader.parseOBJ.
   */
  const buildModel = (meshName, mesh) => {
    const layout = new OBJ.Layout(
      OBJ.Layout.POSITION, OBJ.Layout.NORMAL, OBJ.Layout.AMBIENT, OBJ.Layout.DIFFUSE, OBJ.Layout.UV, OBJ.Layout.SPECULAR, OBJ.Layout.SPECULAR_EXPONENT,
    );
    const vertexData = mesh.makeBufferData(layout);
    const positionAttr = layout.attributeMap[OBJ.Layout.POSITION.key];
    // Same as the engine: view over the shared ArrayBuffer, scale in place
    const vertexArray = vertexData instanceof ArrayBuffer ? new Float32Array(vertexData) : vertexData;
    const floatsPerVertex = layout.stride / 4;
    const posOffset = positionAttr.offset / 4;

    for (let i = 0; i < vertexArray.length; i += floatsPerVertex) {
      vertexArray[i + posOffset + 0] *= FILE_UNIT_TO_KM;
      vertexArray[i + posOffset + 1] *= FILE_UNIT_TO_KM;
      vertexArray[i + posOffset + 2] *= FILE_UNIT_TO_KM;
    }

    const geometry = new THREE.BufferGeometry();
    const buffer = new THREE.InterleavedBuffer(vertexArray, floatsPerVertex);
    for (const name of ['position', 'normal', 'ambient', 'diffuse', 'specular']) {
      const field = layout.attributeMap[OBJ.Layout[name.toUpperCase()].key];
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, field.size, field.offset / 4));
    }

    const numItems = vertexData.numItems;

    // Raw indices in the engine's material order (also feeds the wireframe)
    const materialIndicesValues = Object.values(mesh.materialIndices);
    const rawIndices = materialIndicesValues.flatMap((mtlIdx) => mesh.indicesPerMaterial[mtlIdx]);
    const useUint32 = numItems > 65535;
    const indices = useUint32 ? new Uint32Array(rawIndices) : new Uint16Array(rawIndices);
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    const surface = new THREE.Mesh(geometry, shaded);
    const edges = new THREE.LineSegments(new THREE.WireframeGeometry(geometry), wire);
    scene.add(surface, edges);

    // Bounding box in file units, from the raw OBJ vertex list
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];

    for (let i = 0; i + 2 < mesh.vertices.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        const value = mesh.vertices[i + axis];

        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
      }
    }

    return {
      name: meshName,
      mesh,
      layout,
      surface,
      edges,
      indexCount: rawIndices.length,
      useUint32,
      edgeCount: edges.geometry.attributes.position.count,
      vertexCount: numItems,
      bboxMin: min,
      bboxMax: max,
    };
  };

  const disposeModel = (model) => {
    if (!model) {
      return;
    }
    scene.remove(model.surface, model.edges);
    model.surface.geometry.dispose();
    model.edges.geometry.dispose();
  };

  let axesLength = 1;

  const AXIS_DEFS = [
    { dir: [0, 1, 0], color: [0.25, 0.85, 0.35], label: '+Y zenith' },
    { dir: [0, -1, 0], color: [0.15, 0.45, 0.2], label: '-Y nadir' },
    { dir: [0, 0, -1], color: [0.95, 0.45, 0.3], label: '-Z velocity' },
    { dir: [0, 0, 1], color: [0.5, 0.25, 0.18], label: '+Z anti-velocity' },
    { dir: [1, 0, 0], color: [0.35, 0.55, 0.95], label: '+X cross-track' },
  ];

  const axisLabels = AXIS_DEFS.map((def) => {
    const el = document.createElement('div');

    el.className = 'axis-label';
    el.textContent = def.label;
    el.style.color = `rgb(${def.color.map((c) => Math.round(Math.min(1, c + 0.25) * 255)).join(',')})`;
    document.getElementById('main').appendChild(el);

    return el;
  });

  const rebuildAxes = (model) => {
    const extent = Math.max(
      model.bboxMax[0] - model.bboxMin[0],
      model.bboxMax[1] - model.bboxMin[1],
      model.bboxMax[2] - model.bboxMin[2],
    ) * FILE_UNIT_TO_KM;

    axesLength = Math.max(extent * 0.85, 0.02);
    const verts = [];

    for (const def of AXIS_DEFS) {
      verts.push(0, 0, 0, ...def.color, def.dir[0] * axesLength, def.dir[1] * axesLength, def.dir[2] * axesLength, ...def.color);
    }
    axes.geometry.dispose();
    axes.geometry = new THREE.BufferGeometry();
    const data = new THREE.InterleavedBuffer(new Float32Array(verts), 6);
    axes.geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0));
    axes.geometry.setAttribute('axisColor', new THREE.InterleavedBufferAttribute(data, 3, 3));
  };

  // ------------------------------------------------------------- shading ---
  const sunDirection = () => {
    const az = state.sunAz * Math.PI / 180;
    const el = state.sunEl * Math.PI / 180;

    return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
  };

  const updateCamera = () => {
    const { yaw, pitch, dist, panX, panY } = state.cam;
    const eye = [
      panX + dist * Math.cos(pitch) * Math.sin(yaw),
      panY + dist * Math.sin(pitch),
      dist * Math.cos(pitch) * Math.cos(yaw),
    ];

    camera.position.fromArray(eye);
    camera.lookAt(panX, panY, 0);
    camera.aspect = canvas.width / Math.max(1, canvas.height);
    camera.updateProjectionMatrix();
  };

  const drawAxes = () => {
    if (!state.showAxes || !state.model) {
      for (const el of axisLabels) {
        el.style.display = 'none';
      }

      return;
    }
    AXIS_DEFS.forEach((def, i) => {
      const clip = new THREE.Vector4(...def.dir.map((n) => n * axesLength * 1.08), 1)
        .applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix).toArray();
      const el = axisLabels[i];

      if (clip[3] <= 0) {
        el.style.display = 'none';

        return;
      }
      const x = (clip[0] / clip[3] * 0.5 + 0.5) * canvas.clientWidth;
      const y = (-clip[1] / clip[3] * 0.5 + 0.5) * canvas.clientHeight;

      el.style.display = 'block';
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
    });
  };

  const renderFrame = () => {
    const dpr = globalThis.devicePixelRatio || 1;
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);

    if (canvas.width !== w || canvas.height !== h) {
      renderer.setSize(w, h, false);
    }
    updateCamera();
    axes.visible = Boolean(state.showAxes && state.model);
    if (state.model) {
      const { surface, edges } = state.model;
      edges.visible = state.mode === 'wireframe';
      surface.visible = !edges.visible;
      surface.material = state.mode === 'normals' ? normals : shaded;
      sun.value.fromArray(sunDirection());
      strength.value = Math.min(1, state.inSun);
    }
    renderer.render(scene, camera);
    drawAxes();
  };

  const render = () => {
    renderFrame();
    requestAnimationFrame(render);
  };

  // Debug hook for automated testing (harmless in normal use)
  globalThis.__viewerDebug = { renderer, backend, state, renderFrame };

  // ------------------------------------------------------------------ UI ---
  const fmt = (n, digits = 2) => Number(n).toFixed(digits);

  const updateInfoPanel = (model) => {
    const dims = model.bboxMax.map((v, i) => v - model.bboxMin[i]);
    const table = document.querySelector('#info table');

    document.querySelector('#info .model-name').textContent = model.name;
    table.innerHTML = `
      <tr><th scope="row">file units</th><td>${dims.map((d) => fmt(d)).join(' x ')}</td></tr>
      <tr><th scope="row">real meters</th><td>${dims.map((d) => fmt(d, 1)).join(' x ')}</td></tr>
      <tr><th scope="row">world km</th><td>${dims.map((d) => fmt(d * FILE_UNIT_TO_KM, 3)).join(' x ')}</td></tr>
      <tr><th scope="row">vertices</th><td>${model.vertexCount}</td></tr>
      <tr><th scope="row">triangles</th><td>${model.indexCount / 3}</td></tr>
    `;
  };

  const updateMaterialsPanel = (model) => {
    const rows = document.getElementById('mat-rows');
    const materials = model.mesh.materialsByIndex ?? {};
    const entries = Object.values(materials);

    if (!entries.length) {
      rows.innerHTML = '<div class="warn">no MTL materials found</div>';

      return;
    }
    rows.innerHTML = entries.map((m) => {
      const kd = m.diffuse ?? [0.8, 0.8, 0.8];
      const ka = m.ambient ?? [1, 1, 1];
      const ks = m.specular ?? [0, 0, 0];
      const rgb = kd.map((c) => Math.round(Math.min(1, c) * 255)).join(',');
      const warnings = [];

      // Playbook rules of thumb: Ka is a diffuse GAIN (0.3-1.0), Ks adds flat gray (<= 0.2)
      if (Math.max(...ka) < 0.3) {
        warnings.push('Ka < 0.3: Ka is a diffuse gain in this engine; the lit side may render darker than intended');
      }
      if (Math.max(...ks) > 0.2) {
        warnings.push('Ks > 0.2: spec is flat additive gray; big Ks washes lit faces toward gray');
      }

      return `<div class="mat">
        <span class="swatch" style="background:rgb(${rgb})"></span>
        <span class="mat-name">${m.name}</span>
        <span class="mat-vals">Ka ${fmt(Math.max(...ka))} Kd ${fmt(Math.max(...kd))} Ks ${fmt(Math.max(...ks))}</span>
        ${warnings.length ? `<span class="warn" title="${warnings.join('\n')}">&#9888;</span>` : ''}
      </div>`;
    }).join('');
  };

  const updateCamPanel = () => {
    document.getElementById('cam-dist').textContent = `cam ${fmt(state.cam.dist, 2)} km`;
    document.getElementById('cam-warn').textContent =
      state.cam.dist >= NEAR_ZOOM_LEVEL_KM ? `beyond nearZoomLevel (${NEAR_ZOOM_LEVEL_KM} km): engine hides the mesh here` : '';
  };

  const showError = (msg) => {
    const el = document.getElementById('error');

    el.textContent = msg;
    el.style.display = msg ? 'block' : 'none';
  };

  const fitCamera = (model) => {
    const extent = Math.max(
      model.bboxMax[0] - model.bboxMin[0],
      model.bboxMax[1] - model.bboxMin[1],
      model.bboxMax[2] - model.bboxMin[2],
    ) * FILE_UNIT_TO_KM;
    const dist = Math.max(extent * 2.2, 0.02);

    state.cam.dist = dist;
    state.cam.defaultDist = dist;
    state.cam.yaw = 0.7;
    state.cam.pitch = 0.4;
    state.cam.panX = 0;
    state.cam.panY = 0;
    updateCamPanel();
  };

  const loadModel = async (name, keepCamera = false) => {
    const token = ++state.loadToken;

    showError('');
    try {
      const meshMap = await OBJ.downloadModels([{
        obj: `/meshes/${name}.obj`,
        mtl: `/meshes/${name}.mtl`,
      }]);

      if (token !== state.loadToken) {
        return; // superseded by a newer selection
      }
      if (!meshMap[name]) {
        throw new Error(`model "${name}" missing from parsed result`);
      }
      disposeModel(state.model);
      state.model = buildModel(name, meshMap[name]);
      state.currentName = name;
      rebuildAxes(state.model);
      if (!keepCamera) {
        fitCamera(state.model);
      }
      updateInfoPanel(state.model);
      updateMaterialsPanel(state.model);
      history.replaceState(null, '', `#${encodeURIComponent(name)}`);
      document.querySelectorAll('#mesh-list li').forEach((li) => {
        li.classList.toggle('active', li.dataset.name === name);
      });
    } catch (err) {
      if (token === state.loadToken) {
        showError(`Failed to load ${name}: ${err.message ?? err}`);
      }
    }
  };

  const renderList = () => {
    const filter = document.getElementById('filter').value.trim().toLowerCase();

    state.filtered = state.meshes.filter((m) => m.name.toLowerCase().includes(filter));
    const list = document.getElementById('mesh-list');

    list.innerHTML = state.filtered.map((m) => {
      const active = m.name === state.currentName ? ' class="active"' : '';

      return `<li${active} data-name="${m.name}" title="${(m.size / 1024).toFixed(1)} KB">${m.name}</li>`;
    }).join('');
  };

  const refreshList = async (autoSelect = false) => {
    const res = await fetch('/api/meshes');

    state.meshes = await res.json();
    renderList();
    if (autoSelect && state.meshes.length) {
      const fromHash = decodeURIComponent(location.hash.slice(1));
      const preferred = state.meshes.find((m) => m.name === fromHash)
        ?? state.meshes.find((m) => m.name === 'rb-cyl-kerolox')
        ?? state.meshes[0];

      void loadModel(preferred.name);
    }
  };

  // ---------------------------------------------------------- interaction ---
  document.getElementById('mesh-list').addEventListener('click', (evt) => {
    const li = evt.target.closest('li');

    if (li) {
      void loadModel(li.dataset.name);
    }
  });

  document.getElementById('filter').addEventListener('input', renderList);

  document.addEventListener('keydown', (evt) => {
    if (evt.key !== 'ArrowUp' && evt.key !== 'ArrowDown') {
      return;
    }
    if (document.activeElement?.tagName === 'INPUT' && document.activeElement.type === 'text') {
      return;
    }
    evt.preventDefault();
    if (!state.filtered.length) {
      return;
    }
    const idx = state.filtered.findIndex((m) => m.name === state.currentName);
    const next = evt.key === 'ArrowDown'
      ? (idx + 1) % state.filtered.length
      : (idx - 1 + state.filtered.length) % state.filtered.length;

    void loadModel(state.filtered[next].name);
    document.querySelector(`#mesh-list li[data-name="${state.filtered[next].name}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  let dragging = null;

  canvas.addEventListener('mousedown', (evt) => {
    dragging = { button: evt.button, x: evt.clientX, y: evt.clientY };
    evt.preventDefault();
  });
  canvas.addEventListener('contextmenu', (evt) => evt.preventDefault());
  globalThis.addEventListener('mousemove', (evt) => {
    if (!dragging) {
      return;
    }
    const dx = evt.clientX - dragging.x;
    const dy = evt.clientY - dragging.y;

    dragging.x = evt.clientX;
    dragging.y = evt.clientY;
    if (dragging.button === 0 && !evt.shiftKey) {
      state.cam.yaw -= dx * 0.008;
      state.cam.pitch = Math.min(1.55, Math.max(-1.55, state.cam.pitch + dy * 0.008));
    } else {
      const panScale = state.cam.dist * 0.0018;

      state.cam.panX -= dx * panScale * Math.cos(state.cam.yaw);
      state.cam.panY += dy * panScale;
    }
  });
  globalThis.addEventListener('mouseup', () => {
    dragging = null;
  });
  canvas.addEventListener('wheel', (evt) => {
    evt.preventDefault();
    state.cam.dist *= Math.exp(evt.deltaY * 0.0012);
    state.cam.dist = Math.min(100, Math.max(0.002, state.cam.dist));
    updateCamPanel();
  }, { passive: false });
  canvas.addEventListener('dblclick', () => {
    if (state.model) {
      fitCamera(state.model);
    }
  });

  document.getElementById('mode-seg').addEventListener('click', (evt) => {
    const btn = evt.target.closest('button');

    if (!btn) {
      return;
    }
    state.mode = btn.dataset.mode;
    document.querySelectorAll('#mode-seg button').forEach((b) => b.classList.toggle('active', b === btn));
  });

  document.getElementById('sun-seg').addEventListener('click', (evt) => {
    const btn = evt.target.closest('button');

    if (!btn) {
      return;
    }
    state.inSun = Number(btn.dataset.insun);
    document.querySelectorAll('#sun-seg button').forEach((b) => b.classList.toggle('active', b === btn));
  });

  document.getElementById('sun-az').addEventListener('input', (evt) => {
    state.sunAz = Number(evt.target.value);
    document.getElementById('sun-az-val').textContent = `${state.sunAz}°`;
  });
  document.getElementById('sun-el').addEventListener('input', (evt) => {
    state.sunEl = Number(evt.target.value);
    document.getElementById('sun-el-val').textContent = `${state.sunEl}°`;
  });
  document.getElementById('axes-toggle').addEventListener('change', (evt) => {
    state.showAxes = evt.target.checked;
  });

  /*
   * Graceful WebGL context-loss handling. Headless Chromium with GPU
   * compositing can synthetically lose the first composited context; a real
   * driver reset can too. The selected mesh survives via the URL hash.
   */
  canvas.addEventListener('webglcontextlost', (evt) => {
    evt.preventDefault();
    showError('WebGL context lost, waiting for restore... (reload if this persists)');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    location.reload();
  });

  renderer.onDeviceLost = () => showError('Graphics device lost. Reload to restore the viewer.');

  // -------------------------------------------------------- hot reload -----
  const sse = new EventSource('/api/watch');

  sse.onmessage = (evt) => {
    const { file } = JSON.parse(evt.data);
    const base = file.replace(/\.(?:obj|mtl)$/u, '');

    if (base === state.currentName) {
      void loadModel(state.currentName, true);
    }
    if (file.endsWith('.obj')) {
      refreshList().catch((err) => showError(`Failed to refresh meshes: ${err.message ?? err}`));
    }
  };

  // ---------------------------------------------------------------- boot ---
  refreshList(true).catch((err) => showError(`Failed to load mesh list: ${err.message ?? err}`));
  updateCamPanel();
  requestAnimationFrame(render);
}

startViewer().catch((error) => {
  const message = document.getElementById('error');
  message.textContent = error.message;
  message.style.display = 'block';
  console.error(error);
});
