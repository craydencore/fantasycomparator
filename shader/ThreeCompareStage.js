/**
 * @file ThreeCompareStage.js
 * Scène WebGL2 partagée pour le comparateur 3D :
 * - Modèle A ("Vous") vs Modèle B (preset / comparé)
 * - 6 caméras prédéfinies (90° A, 45° A, Face, 45° B, 90° B, Dessus / Top)
 * - Layouts Côte à côte & Superposition X-Ray Fresnel
 * - Render-on-demand (0 % GPU au repos) & animations fluides d'état / changement de preset
 */

import * as THREE from '../../../vendor/three/build/three.module.js';
import { OrbitControls } from '../../../vendor/three/jsm/controls/OrbitControls.js';
import { GLTFLoader } from '../../../vendor/three/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from '../../../vendor/three/jsm/environments/RoomEnvironment.js';
import * as SkeletonUtils from '../../../vendor/three/jsm/utils/SkeletonUtils.js';
import { SKIN_TONES, computeSpinePointAndTangent, createActorMaterials } from './ThreeSkinShader.js?v=11.2.37';
import { createDimensionGrid3D, createActorDimensions3D } from './ThreeRulersAndProps.js?v=11.2.11';

const UP_Y = new THREE.Vector3(0, 1, 0);
const EDGE_GAP_MM = 56;
const STORAGE_TOOLBAR_GROUPS_KEY = 'size_c3d_toolbar_groups';

/**
 * Met à jour l'état visuel du bouton d'animation 3 niveaux (0 = Animer, 1 = >, 2 = >>, 3 = >>>).
 * @param {HTMLElement|null} btn
 * @param {number} speedLevel
 * @param {Function} [tFn]
 */
export function syncThrustAnimButton(btn, speedLevel, tFn = (s) => s) {
  if (!btn) return;
  const level = Math.max(0, Math.min(3, Number(speedLevel) || 0));
  const playing = level > 0;
  btn.classList.toggle('active', playing);
  btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
  btn.dataset.speedLevel = String(level);
  const arrowSvg = '<svg viewBox="0 0 10 12" width="10" height="12" fill="currentColor"><path d="M1.5 1.5l7 4.5-7 4.5z"/></svg>';
  const arrows = [1, 2, 3].map((i) => (
    `<span class="c3d-speed-arrow${i <= level ? ' is-lit' : ''}">${arrowSvg}</span>`
  )).join('');
  if (!btn.dataset.animLabel) {
    const existingLabel = btn.querySelector('span:not(.c3d-speed-arrows):not(.c3d-speed-arrow)')?.textContent?.trim();
    if (existingLabel) btn.dataset.animLabel = existingLabel;
  }
  const translated = tFn('Animer');
  const label = (translated && translated !== 'Animer')
    ? translated
    : (btn.dataset.animLabel || translated || 'Animer');
  const stopIcon = playing ? '<i class="fa fa-stop" aria-hidden="true"></i> ' : '';
  btn.innerHTML = `${stopIcon}<span class="c3d-speed-arrows" aria-hidden="true">${arrows}</span> <span>${label}</span>`;
}

/**
 * Initialise l'état repliable (et mémorisé) des groupes Outils / Caméra / Scène.
 * @param {HTMLElement|null} container
 */
export function initCollapsibleToolbarGroups(container) {
  if (!container || container.dataset.c3dGroupsBound === '1') return;
  container.dataset.c3dGroupsBound = '1';

  // Regroupe les 3 pilules sur une ligne fixe en haut pour que leurs options s'ouvrent dessous sans les déplacer
  const toolbar = container.querySelector('.c3d-toolbar-top');
  if (toolbar && !toolbar.querySelector('.c3d-hud-pills')) {
    const pillsRow = document.createElement('div');
    pillsRow.className = 'c3d-hud-pills';
    toolbar.querySelectorAll('[data-c3d-group-toggle]').forEach((toggle) => {
      pillsRow.appendChild(toggle);
    });
    toolbar.insertBefore(pillsRow, toolbar.firstChild);
  }

  const keys = ['tools', 'camera', 'scene'];
  const state = { tools: false, camera: false, scene: false };
  const storageKey = `${STORAGE_TOOLBAR_GROUPS_KEY}_v2`;
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const k of keys) {
          if (typeof parsed[k] === 'boolean') state[k] = parsed[k];
        }
      }
    }
  } catch (e) { }

  const applyGroup = (key, open) => {
    const group = container.querySelector(`[data-c3d-group="${key}"]`);
    const toggle = container.querySelector(`[data-c3d-group-toggle="${key}"]`);
    if (group) group.classList.toggle('is-collapsed', !open);
    if (toggle) {
      toggle.classList.toggle('active', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  };

  for (const k of keys) {
    applyGroup(k, state[k]);
  }

  container.querySelectorAll('[data-c3d-group-toggle]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = btn.dataset.c3dGroupToggle;
      if (!key) return;
      state[key] = !state[key];
      applyGroup(key, state[key]);
      try {
        localStorage.setItem(storageKey, JSON.stringify(state));
      } catch (e) { }
    });
  });
}

export class ThreeCompareStage {
  /**
   * @param {HTMLCanvasElement} canvasEl
   * @param {HTMLElement} wrapEl
   * @param {Object} options
   */
  constructor(canvasEl, wrapEl, options = {}) {
    this.canvas = canvasEl;
    this.stageWrap = wrapEl;
    this.modulePath = options.modulePath || '/modules/custom/size';
    this.t = typeof options.t === 'function' ? options.t : (s) => s;
    this.onStatsUpdate = typeof options.onStatsUpdate === 'function' ? options.onStatsUpdate : null;
    this.onReady = typeof options.onReady === 'function' ? options.onReady : null;
    this.onError = typeof options.onError === 'function' ? options.onError : null;
    this.onGpuState = typeof options.onGpuState === 'function' ? options.onGpuState : null;
    this.onCameraChange = typeof options.onCameraChange === 'function' ? options.onCameraChange : null;

    const initialPhysics = options.physics !== undefined ? Boolean(options.physics) : false;
    this.interactive = options.interactive !== false;
    this.showFullscreenBtn = options.showFullscreenBtn !== false;
    this.showGrid = options.showGrid !== false;
    const multiMode = Boolean(options.multiMode);
    const singleMode = !multiMode && Boolean(options.singleMode);
    const multiCount = multiMode ? Math.max(2, Number(options.multiCount) || 8) : (singleMode ? 1 : 2);
    this.actorKeys = multiMode
      ? Array.from({ length: multiCount }, (_, i) => String(i))
      : (singleMode ? ['A'] : ['A', 'B']);

    const initScene = options.sceneMode === 'vaginal' || options.sceneMode === 'anal' ? options.sceneMode : 'default';
    this.state = {
      singleMode,
      multiMode,
      multiCount,
      unit: options.unit === 'in' ? 'in' : 'cm',
      arousalA: 1.0,
      arousalB: 1.0,
      arousals: Object.fromEntries(this.actorKeys.map((k) => [k, 1.0])),
      syncArousal: true,
      physics: initialPhysics,
      physicsValue: initialPhysics ? 1.0 : 0.0,
      layout: 'side', // 'side' | 'ghost'
      sceneMode: initScene, // 'default' | 'vaginal' | 'anal'
      showRuler: Boolean(options.showRuler ?? false),
      showWoman: initScene !== 'default',
      multiWomanTargetIdx: 1,
      womanTransparency: Number(options.womanTransparency ?? 20),
      thrustAnim: false,
      thrustSpeed: 0,
      showPubicWall: Boolean(options.showPubicWall ?? true),
      showLabels: Boolean(options.showLabels ?? true),
      showDetails: Boolean(options.showDetails ?? false),
      activeCam: options.activeCam || 'threequarterA',
      active: true,
    };

    this.models = {};
    this.displaySnapshots = {};
    this.modelMorphAnims = {};
    this.arousalAnims = {};
    this.actorLabels = {};
    this.actorKeys.forEach((k, idx) => {
      let m = null;
      if (multiMode && Array.isArray(options.models)) {
        m = options.models[idx] || null;
      } else if (k === 'A') {
        m = options.leftModel || null;
      } else if (k === 'B') {
        m = options.rightModel || null;
      }
      this.models[k] = m ? m.clone() : null;
      this.displaySnapshots[k] = null;
      this.modelMorphAnims[k] = null;
      this.arousalAnims[k] = null;
      this.actorLabels[k] = (Array.isArray(options.labels) && options.labels[idx]) || m?.title || m?.name || '';
    });
    this.camAnim = null;
    this.physicsAnim = null;
    this._savedPhysicsBeforeWoman = initialPhysics;

    this.actors = {};
    this.hudItems = {};
    this.hudOverlay = null;
    this._lastHudContentKeys = {};
    this._projVec = new THREE.Vector3();
    this._totalSpanX = 0;
    this.meta = null;
    this.masksTex = null;
    this._womanTemplates = {};
    this._womanPromises = {};
    this.womanInstances = [];
    this._thrustStartTime = 0;
    this.isLoaded = false;
    this.isDestroyed = false;
    this.needsRender = true;
    this.rafRunning = false;
    this._rafId = null;

    this._initRenderer();
    this._initScene();
    this._initHudOverlay();
    if (this.interactive) {
      this._initStageActions();
    }
  }

  /**
   * Boutons flottants : plein écran + bascule orbite/déplacement (confort mobile à un doigt).
   */
  _initStageActions() {
    if (!this.stageWrap || this.stageActions) return;
    const bar = document.createElement('div');
    bar.className = 'c3d-stage-actions';

    const panBtn = document.createElement('button');
    panBtn.type = 'button';
    panBtn.className = 'c3d-stage-action c3d-pan-toggle';
    panBtn.textContent = '✥';
    const orbitTitle = this.t('Mode orbite (1 doigt : tourner)');
    const panTitle = this.t('Mode déplacement (1 doigt : déplacer la caméra)');
    const setPanTitle = (pan) => {
      const txt = pan ? panTitle : orbitTitle;
      panBtn.title = txt;
      panBtn.setAttribute('aria-label', txt);
      panBtn.setAttribute('aria-pressed', pan ? 'true' : 'false');
      panBtn.classList.toggle('active', pan);
    };
    setPanTitle(false);
    panBtn.addEventListener('click', () => {
      const pan = !panBtn.classList.contains('active');
      this.controls.touches.ONE = pan ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
      this.controls.mouseButtons.LEFT = pan ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
      setPanTitle(pan);
    });

    bar.appendChild(panBtn);

    if (this.showFullscreenBtn) {
      const fsBtn = document.createElement('button');
      fsBtn.type = 'button';
      fsBtn.className = 'c3d-stage-action c3d-fullscreen-btn';
      const target = this.stageWrap.closest('.c3d-stage-shell') || this.stageWrap;
      const isFs = () => document.fullscreenElement === target
        || document.webkitFullscreenElement === target
        || target.classList.contains('c3d-pseudo-fs');
      const refreshFs = () => {
        const on = isFs();
        fsBtn.textContent = on ? '✕' : '⛶';
        const txt = on ? this.t('Quitter le plein écran') : this.t('Plein écran');
        fsBtn.title = txt;
        fsBtn.setAttribute('aria-label', txt);
        document.documentElement.classList.toggle('c3d-has-pseudo-fs', target.classList.contains('c3d-pseudo-fs'));
        setTimeout(() => this._onResize(), 60);
      };
      refreshFs();
      fsBtn.addEventListener('click', async () => {
        try {
          if (isFs()) {
            if (target.classList.contains('c3d-pseudo-fs')) target.classList.remove('c3d-pseudo-fs');
            else if (document.exitFullscreen) await document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          } else if (target.requestFullscreen) {
            await target.requestFullscreen();
          } else if (target.webkitRequestFullscreen) {
            target.webkitRequestFullscreen();
          } else {
            target.classList.add('c3d-pseudo-fs'); // iPhone : plein écran CSS
          }
        } catch (e) {
          target.classList.add('c3d-pseudo-fs');
        }
        refreshFs();
      });
      this._fsHandler = refreshFs;
      document.addEventListener('fullscreenchange', refreshFs);
      document.addEventListener('webkitfullscreenchange', refreshFs);
      bar.appendChild(fsBtn);
    }

    this.stageWrap.appendChild(bar);
    this.stageActions = bar;
  }

  static isWebGLSupported() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGL2RenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
    } catch (e) {
      return false;
    }
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const w = this.stageWrap.clientWidth || 560;
    const h = this.stageWrap.clientHeight || 440;
    this.renderer.setSize(w, h, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x101520);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.42;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(35, w / h, 5, 5000);
    this.camera.position.set(185, 88, 355);

    if (this.interactive) {
      this.controls = new OrbitControls(this.camera, this.canvas);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.08;
      this.controls.minDistance = 50;
      this.controls.maxDistance = this._getMaxZoomDistance();
      this.controls.minPolarAngle = 0.03;
      this.controls.maxPolarAngle = Math.PI * 0.97;
      this.controls.target.set(0, -12, 85);
      this.controls.screenSpacePanning = true;
      this.controls.panSpeed = 1.2;
      this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
      this.canvas.style.touchAction = 'none';
      this.controls.update();

      this.controls.addEventListener('change', () => this.invalidate());
      this.controls.addEventListener('start', () => {
        this.camAnim = null;
        this.invalidate();
      });
    } else {
      const targetVec = new THREE.Vector3(0, -12, 85);
      this.controls = {
        target: targetVec,
        enabled: false,
        update: () => {
          this.camera.lookAt(targetVec);
        },
        dispose: () => {},
      };
      this.canvas.style.touchAction = 'auto';
      this.controls.update();
    }

    this._resizeObserver = new ResizeObserver(() => this._onResize());
    this._resizeObserver.observe(this.stageWrap);

    if (this.state.multiMode && this.interactive) {
      this._bindMultiWomanPick();
    }
  }

  _bindMultiWomanPick() {
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const pickCandidateAt = (clientX, clientY) => {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return -1;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, this.camera);

      const candidates = [];
      for (let idx = 1; idx < this.actorKeys.length; idx++) {
        const actor = this.actors[this.actorKeys[idx]];
        if (actor?.skinnedMesh) candidates.push({ idx, mesh: actor.skinnedMesh });
      }
      if (candidates.length === 0) return -1;
      const hits = raycaster.intersectObjects(candidates.map((c) => c.mesh), false);
      if (hits.length === 0) return -1;
      const match = candidates.find((c) => c.mesh === hits[0].object);
      return match ? match.idx : -1;
    };

    this._onCanvasPointerDown = (e) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    this._onCanvasPointerMove = (e) => {
      if (this.isDestroyed) return;
      if (!this.state.multiMode || !this.state.showWoman) {
        if (this.canvas.style.cursor) this.canvas.style.cursor = '';
        this._setMultiHoverIdx(-1);
        return;
      }
      if (e.buttons !== 0) return;
      const hitIdx = pickCandidateAt(e.clientX, e.clientY);
      this.canvas.style.cursor = hitIdx >= 1 ? 'pointer' : '';
      this._setMultiHoverIdx(hitIdx);
    };

    this._onCanvasPointerLeave = () => {
      if (this.canvas) this.canvas.style.cursor = '';
      this._setMultiHoverIdx(-1);
    };

    this._onCanvasPointerUp = (e) => {
      if (!this.state.multiMode || !this.state.showWoman || this.isDestroyed) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const hitIdx = pickCandidateAt(e.clientX, e.clientY);
      if (hitIdx >= 1) {
        this.setMultiWomanTarget(hitIdx);
      }
    };

    this.canvas.addEventListener('pointerdown', this._onCanvasPointerDown);
    this.canvas.addEventListener('pointermove', this._onCanvasPointerMove);
    this.canvas.addEventListener('pointerleave', this._onCanvasPointerLeave);
    this.canvas.addEventListener('pointerup', this._onCanvasPointerUp);
  }

  _setMultiHoverIdx(idx) {
    const next = idx >= 1 ? idx : -1;
    if (this._multiHoverIdx === next) return;

    if (this._multiHoverIdx >= 1) {
      const prevActor = this.actors[this.actorKeys[this._multiHoverIdx]];
      if (prevActor?.skinMaterial?.emissive) {
        prevActor.skinMaterial.emissive.setHex(0x000000);
        prevActor.skinMaterial.emissiveIntensity = 0;
      }
      const prevHud = this.hudItems?.[this.actorKeys[this._multiHoverIdx]];
      prevHud?.el?.classList.remove('is-woman-hover');
    }

    this._multiHoverIdx = next;

    if (next >= 1) {
      const nextActor = this.actors[this.actorKeys[next]];
      if (nextActor?.skinMaterial?.emissive) {
        nextActor.skinMaterial.emissive.setHex(0xf59e0b);
        nextActor.skinMaterial.emissiveIntensity = 0.22;
      }
      const nextHud = this.hudItems?.[this.actorKeys[next]];
      nextHud?.el?.classList.add('is-woman-hover');
    }

    this.invalidate();
  }

  setMultiWomanTarget(idx) {
    if (!this.state.multiMode) return;
    const clamped = Math.max(1, Math.min(this.actorKeys.length - 1, Number(idx) || 1));
    if (this.state.multiWomanTargetIdx === clamped) return;
    this.state.multiWomanTargetIdx = clamped;
    this.updateAllActors();
    this.invalidate();
  }

  _onResize() {
    if (this.isDestroyed) return;
    const w = this.stageWrap.clientWidth;
    const h = this.stageWrap.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.invalidate();
  }

  _initScene() {
    const floorY = -340;

    const isMulti = this.state.multiMode;
    const keyLight = new THREE.DirectionalLight(0xfff4ea, 2.1);
    keyLight.position.set(160, 260, 220);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(isMulti ? 2048 : 1024, isMulti ? 2048 : 1024);
    keyLight.shadow.camera.near = 50;
    keyLight.shadow.camera.far = isMulti ? 1500 : 1100;
    keyLight.shadow.camera.left = isMulti ? -620 : -260;
    keyLight.shadow.camera.right = isMulti ? 620 : 260;
    keyLight.shadow.camera.top = isMulti ? 360 : 260;
    keyLight.shadow.camera.bottom = isMulti ? -440 : -380;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 2.5;
    this.keyLight = keyLight;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc8dcff, 0.85);
    fillLight.position.set(-210, 60, 140);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffdfc8, 1.0);
    rimLight.position.set(0, 130, -190);
    this.scene.add(rimLight);

    // Table de mesure Y = -340 mm (évite toute intersection même à 30,5 cm au repos)
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(isMulti ? 1800 : 820, isMulti ? 760 : 620),
      new THREE.MeshStandardMaterial({ color: 0x192130, roughness: 0.88, metalness: 0.08 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, floorY, 145);
    floor.receiveShadow = true;
    floor.visible = this.state.showPubicWall;
    this.floorMesh = floor;
    this.scene.add(floor);

    // Socle pubien reculé juste avant la bordure ouverte arrière du maillage (-6.75..-17.01 mm -> face avant à -6.4 mm)
    const wallTopY = 55;
    const wallHeight = wallTopY - floorY;
    this.pubicWall = new THREE.Mesh(
      new THREE.BoxGeometry(isMulti ? 1500 : 400, wallHeight, 18),
      new THREE.MeshStandardMaterial({
        color: 0x192130,
        roughness: 0.88,
        metalness: 0.08,
        transparent: true,
        opacity: 1.0,
      })
    );
    this.pubicWall.position.set(0, floorY + wallHeight * 0.5, -15.4);
    this.pubicWall.receiveShadow = true;
    this.scene.add(this.pubicWall);

    if (this.interactive || this.state.showRuler) {
      this.dimGridCtrl = createDimensionGrid3D(this.state.unit);
      this.rulerGroup = this.dimGridCtrl.group;
      this.scene.add(this.rulerGroup);
    }

    this._initThemeSync();
    this.applyThemeColors();
  }

  _initThemeSync() {
    this._themeHandler = () => {
      try {
        localStorage.setItem('size_c3d_bg_invert', '0');
      } catch (e) { }
      this.applyThemeColors();
    };
    window.addEventListener('sizeThemeChanged', this._themeHandler);

    const shell = this.stageWrap?.closest('.c3d-stage-shell');
    const bgBtn = shell ? shell.querySelector('[data-c3d-bg-mode]') : null;
    if (bgBtn && !bgBtn.dataset.boundBgMode) {
      bgBtn.dataset.boundBgMode = '1';
      bgBtn.addEventListener('click', () => {
        let inverted = false;
        try {
          inverted = localStorage.getItem('size_c3d_bg_invert') === '1';
          localStorage.setItem('size_c3d_bg_invert', inverted ? '0' : '1');
        } catch (e) { }
        this.applyThemeColors();
      });
    }
  }

  applyThemeColors() {
    if (this.isDestroyed || !this.scene) return;
    const isSiteDark = document.documentElement.getAttribute('data-theme') === 'dark';
    let inverted = false;
    try {
      inverted = localStorage.getItem('size_c3d_bg_invert') === '1';
    } catch (e) { }

    const useLight = inverted ? isSiteDark : !isSiteDark;
    this.scene.background = new THREE.Color(useLight ? 0xeae8e1 : 0x101520);
    if (this.floorMesh?.material?.color) {
      this.floorMesh.material.color.setHex(useLight ? 0xd5d1c7 : 0x192130);
    }
    if (this.pubicWall?.material?.color) {
      this.pubicWall.material.color.setHex(useLight ? 0xd5d1c7 : 0x192130);
    }

    const shell = this.stageWrap?.closest('.c3d-stage-shell');
    if (shell) {
      shell.classList.toggle('c3d-stage-light', useLight);
      const bgBtn = shell.querySelector('[data-c3d-bg-mode]');
      if (bgBtn) {
        bgBtn.classList.toggle('active', inverted);
        bgBtn.setAttribute('aria-pressed', inverted ? 'true' : 'false');
        const label = inverted
          ? this.t('Fond inversé par rapport au thème')
          : this.t('Fond identique au thème');
        bgBtn.title = label;
        bgBtn.setAttribute('aria-label', label);
      }
    }

    this.invalidate();
  }

  _attachPenisWeightAttribute(sourceScene) {
    sourceScene.traverse((node) => {
      if (!node.isSkinnedMesh) return;
      const geom = node.geometry;
      const posAttr = geom.attributes.position;
      const idxAttr = geom.attributes.skinIndex;
      const wAttr = geom.attributes.skinWeight;
      const bones = node.skeleton?.bones || [];
      const rootJointIdx = bones.findIndex((b) => b.name === 'penis_root');

      const arr = new Float32Array(posAttr.count);
      if (rootJointIdx >= 0 && idxAttr && wAttr) {
        for (let i = 0; i < posAttr.count; i++) {
          let w = 0;
          if (idxAttr.getX(i) === rootJointIdx) w += wAttr.getX(i);
          if (idxAttr.getY(i) === rootJointIdx) w += wAttr.getY(i);
          if (idxAttr.getZ(i) === rootJointIdx) w += wAttr.getZ(i);
          if (idxAttr.getW(i) === rootJointIdx) w += wAttr.getW(i);
          arr[i] = w;
        }
      } else {
        arr.fill(1.0);
      }
      geom.setAttribute('aPenisWeight', new THREE.BufferAttribute(arr, 1));
    });
  }

  async loadAssets() {
    if (this.isLoaded || this.isDestroyed) return;
    const base = `${this.modulePath}/assets/3d`;
    this._detailNormCache = new Map();
    const texLoader = new THREE.TextureLoader();
    this._getDetailNormalTex = (kind, styleIdx) => {
      const idx = THREE.MathUtils.clamp(Math.round(Number(styleIdx) || 1), 1, 3);
      const key = `${kind}_${idx}`;
      if (this._detailNormCache.has(key)) return this._detailNormCache.get(key);
      const url = `${base}/tex/${kind}_norm_${idx}.webp?v=11.3.0`;
      const tex = texLoader.load(url, () => this.invalidate());
      tex.flipY = false;
      tex.colorSpace = THREE.NoColorSpace;
      this._detailNormCache.set(key, tex);
      return tex;
    };

    try {
      const [metaResp, masksTex, gltf] = await Promise.all([
        fetch(`${base}/model-meta.json?v=11.3.1`).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status} model-meta.json`);
          return r.json();
        }),
        new Promise((resolve, reject) => {
          texLoader.load(
            `${base}/skin_masks.png?v=11.2.0`,
            (tex) => {
              tex.flipY = false;
              tex.colorSpace = THREE.NoColorSpace;
              resolve(tex);
            },
            undefined,
            reject
          );
        }),
        new Promise((resolve, reject) => {
          new GLTFLoader().load(`${base}/penis-lod0.glb?v=11.3.1`, resolve, undefined, reject);
        }),
      ]);

      if (this.isDestroyed) return;
      this.meta = metaResp;
      this.masksTex = masksTex;
      this._attachPenisWeightAttribute(gltf.scene);
      this.shaftContour = this._extractShaftContour(gltf.scene);

      this.actorKeys.forEach((k, idx) => {
        const ghostHex = idx === 0 ? '#38bdf8' : '#f59e0b';
        this.actors[k] = this._createActor(k, gltf.scene, new THREE.Color(ghostHex));
        this.scene.add(this.actors[k].root);
      });

      this.isLoaded = true;
      this.updateAllActors();
      this.setPresetCamera(this.state.activeCam, false);
      if (this.onReady) this.onReady();
      this.invalidate();
    } catch (err) {
      if (this.onError) this.onError(err);
    }
  }

  /**
   * Extrait le contour radial exact du fût au repos (48 points en mm) pour l'anneau de circonférence.
   * @param {THREE.Object3D} sourceScene
   * @returns {Array<{x: number, y: number}>|null}
   */
  _extractShaftContour(sourceScene) {
    let contour = null;
    sourceScene.traverse((node) => {
      if (contour || !node.isSkinnedMesh) return;
      const pos = node.geometry?.attributes?.position;
      if (!pos) return;
      const cy = -0.0049;
      const targetZ = 0.06225;
      const bins = 48;
      const maxR = new Float32Array(bins);
      for (let i = 0; i < pos.count; i++) {
        const z = pos.getZ(i);
        if (Math.abs(z - targetZ) > 0.008) continue;
        const x = pos.getX(i);
        const y = pos.getY(i) - cy;
        const r = Math.hypot(x, y);
        if (r < 0.005 || r > 0.045) continue;
        let angle = Math.atan2(y, x);
        if (angle < 0) angle += Math.PI * 2;
        const bin = Math.min(bins - 1, Math.floor((angle / (Math.PI * 2)) * bins));
        if (r > maxR[bin]) maxR[bin] = r;
      }
      // Interpolation des éventuels bins vides puis léger lissage circulaire
      for (let i = 0; i < bins; i++) {
        if (maxR[i] <= 0) {
          const prev = maxR[(i - 1 + bins) % bins];
          const next = maxR[(i + 1) % bins];
          maxR[i] = (prev > 0 && next > 0) ? 0.5 * (prev + next) : Math.max(prev, next, 0.019);
        }
      }
      contour = [];
      for (let i = 0; i < bins; i++) {
        const prev = maxR[(i - 1 + bins) % bins];
        const next = maxR[(i + 1) % bins];
        const rMm = (0.25 * prev + 0.5 * maxR[i] + 0.25 * next) * 1000;
        const a = ((i + 0.5) / bins) * Math.PI * 2;
        contour.push({
          x: Math.cos(a) * rMm,
          y: cy * 1000 + Math.sin(a) * rMm,
        });
      }
    });
    return contour;
  }

  _createActor(id, sourceScene, ghostColor) {
    const clone = SkeletonUtils.clone(sourceScene);
    const root = new THREE.Group();
    root.name = `Actor_${id}`;
    clone.scale.setScalar(1000);
    root.add(clone);

    let skinnedMesh = null;
    const bones = {};
    clone.traverse((node) => {
      if (node.isSkinnedMesh) {
        skinnedMesh = node;
        node.castShadow = true;
        node.receiveShadow = true;
        node.frustumCulled = false;
      }
      if (node.isBone) {
        bones[node.name] = node;
        bones[node.name.replace(/\./g, '')] = node;
      }
    });

    const getBone = (name) => bones[name] || bones[name.replace(/\./g, '')];
    for (const bName of ['DEF.balls.L', 'DEF.balls.R']) {
      const ballBone = getBone(bName);
      if (ballBone) {
        ballBone.userData.restPos = ballBone.position.clone();
      }
    }

    const glansCenterYMm = this.meta?.glansCenterYMm ?? -2.02;
    const mats = createActorMaterials(skinnedMesh.material, this.masksTex, ghostColor, glansCenterYMm);
    skinnedMesh.material = mats.skinMaterial;
    skinnedMesh.customDepthMaterial = mats.depthMaterial;

    const dimsCtrl = createActorDimensions3D(id === 'B' ? '#f59e0b' : '#38bdf8', this.shaftContour);
    root.add(dimsCtrl.group);

    return {
      id,
      root,
      clone,
      skinnedMesh,
      bones,
      skinMaterial: mats.skinMaterial,
      ghostMaterial: mats.ghostMaterial,
      depthMaterial: mats.depthMaterial,
      warpUniforms: mats.warpUniforms,
      uniforms: mats.skinUniforms,
      dimsCtrl,
      currentMetrics: { length: 152, girth: 128, diam: 40.7, volume: 196 },
    };
  }

  _modelToParams(model) {
    if (!model) {
      return {
        erectLength: 152,
        erectGirth: 122,
        flaccidLength: 92,
        flaccidGirth: 96,
        erectXhead: 100,
        erectYhead: 100,
        flaccidXhead: 90,
        flaccidYhead: 90,
        erectForeskinPct: 15,
        flaccidForeskinPct: 100,
        angleDeg: 0,
        curveLatDeg: 0,
        curveVertDeg: 0,
        ballsScale: 100,
        ballsHeight: 0,
        skinTone: 'w',
        veins: 65,
        circumcised: 0,
        veinsStyle: 1,
        erectTaper: 0,
        flaccidTaper: 0,
      };
    }
    const e = model.erect || {};
    const f = model.flaccid || {};
    const x = model.extras3d || {};
    return {
      erectLength: Number(e.length ?? 152),
      erectGirth: Number(e.girth ?? 128),
      flaccidLength: Number(f.length ?? 102),
      flaccidGirth: Number(f.girth ?? 101),
      erectXhead: Number(e.xhead ?? 100),
      erectYhead: Number(e.yhead ?? 100),
      flaccidXhead: Number(f.xhead ?? 90),
      flaccidYhead: Number(f.yhead ?? 90),
      erectForeskinPct: Number(e.foreskinPct ?? 15),
      flaccidForeskinPct: Number(f.foreskinPct ?? 100),
      angleDeg: Number(x.angleDeg ?? 0),
      curveLatDeg: Number(x.curveLatDeg ?? 0),
      curveVertDeg: Number(x.curveVertDeg ?? 0),
      ballsScale: Number(x.ballsScale ?? 100),
      ballsHeight: Number(x.ballsHeight ?? 0),
      skinTone: e.color || f.color || 'w',
      veins: Number(x.veins ?? 65),
      circumcised: Number(x.circumcised) ? 1 : 0,
      veinsStyle: Number(x.veinsStyle ?? 1),
      erectTaper: Number(x.erectTaper ?? x.taper ?? 0),
      flaccidTaper: Number(x.flaccidTaper ?? x.taper ?? 0),
    };
  }

  _lerpParamSnapshots(a, b, ease) {
    const L = (k) => a[k] + (b[k] - a[k]) * ease;
    return {
      erectLength: L('erectLength'),
      erectGirth: L('erectGirth'),
      flaccidLength: L('flaccidLength'),
      flaccidGirth: L('flaccidGirth'),
      erectXhead: L('erectXhead'),
      erectYhead: L('erectYhead'),
      flaccidXhead: L('flaccidXhead'),
      flaccidYhead: L('flaccidYhead'),
      erectForeskinPct: L('erectForeskinPct'),
      flaccidForeskinPct: L('flaccidForeskinPct'),
      angleDeg: L('angleDeg'),
      curveLatDeg: L('curveLatDeg'),
      curveVertDeg: L('curveVertDeg'),
      ballsScale: L('ballsScale'),
      ballsHeight: L('ballsHeight'),
      skinTone: ease < 0.5 ? a.skinTone : b.skinTone,
      veins: L('veins'),
      circumcised: L('circumcised'),
      veinsStyle: ease < 0.5 ? (a.veinsStyle ?? 1) : (b.veinsStyle ?? 1),
      erectTaper: L('erectTaper'),
      flaccidTaper: L('flaccidTaper'),
    };
  }

  setModels(leftModel, rightModel, opts = {}) {
    if (leftModel) {
      this.models.A = leftModel.clone();
      this.modelMorphAnims.A = null;
      this.displaySnapshots.A = this._modelToParams(this.models.A);
    }
    if (rightModel) {
      this.models.B = rightModel.clone();
      this.modelMorphAnims.B = null;
      this.displaySnapshots.B = this._modelToParams(this.models.B);
    }
    if (this.isLoaded) {
      this.updateAllActors();
      if (opts.refit) {
        this.setPresetCamera(this.state.activeCam, false);
      }
    }
  }

  morphActorTo(key, targetModel, opts = {}) {
    if (!targetModel) return;
    const fromSnap = this.displaySnapshots[key] || this._modelToParams(this.models[key]);
    this.models[key] = targetModel.clone();
    const toSnap = this._modelToParams(this.models[key]);

    if (!this.isLoaded || !this.state.active) {
      this.displaySnapshots[key] = toSnap;
      this.modelMorphAnims[key] = null;
      if (this.isLoaded) this.updateAllActors();
      if (opts.onComplete) opts.onComplete();
      return;
    }

    this.modelMorphAnims[key] = {
      startTime: performance.now(),
      duration: opts.duration || 550,
      from: fromSnap,
      to: toSnap,
      onComplete: opts.onComplete || null,
    };
    this.invalidate();
  }

  setActorLabel(key, label) {
    const k = String(key);
    this.actorLabels[k] = label || '';
    this._lastHudContentKeys[k] = '';
    this._updateHudOverlay();
  }

  setMultiModels(modelsArray, labelsArray = [], opts = {}) {
    if (!this.state.multiMode || !Array.isArray(modelsArray)) return;
    this.actorKeys.forEach((k, idx) => {
      const m = modelsArray[idx];
      if (m) {
        this.models[k] = m.clone();
        this.modelMorphAnims[k] = null;
        this.displaySnapshots[k] = this._modelToParams(this.models[k]);
      }
      const lbl = labelsArray[idx] || m?.title || m?.name || '';
      if (lbl) {
        this.actorLabels[k] = lbl;
        this._lastHudContentKeys[k] = '';
      }
    });
    if (this.isLoaded) {
      this.updateAllActors();
      if (opts.refit) {
        this.setPresetCamera(this.state.activeCam, false);
      }
    }
  }

  async _ensureWomanTemplate(mode) {
    if (mode !== 'vaginal' && mode !== 'anal') return null;
    if (this._womanTemplates[mode]) return this._womanTemplates[mode];
    if (this._womanPromises[mode]) return this._womanPromises[mode];
    const base = `${this.modulePath}/assets/3d`;
    this._womanPromises[mode] = new Promise((resolve, reject) => {
      new GLTFLoader().load(
        `${base}/woman-${mode}.glb?v=11.2.28`,
        (gltf) => {
          const tpl = gltf.scene;
          tpl.traverse((node) => {
            if (node.isMesh) {
              node.castShadow = true;
              node.receiveShadow = false;
            }
          });
          this._womanTemplates[mode] = tpl;
          resolve(tpl);
        },
        undefined,
        (err) => {
          this._womanPromises[mode] = null;
          reject(err);
        }
      );
    });
    return this._womanPromises[mode];
  }

  _clearWomanInstances() {
    this.womanInstances.forEach((entry) => {
      if (entry.root.parent) entry.root.parent.remove(entry.root);
      entry.root.traverse((n) => {
        if (n.isMesh && n.material) n.material.dispose?.();
      });
    });
    this.womanInstances = [];
  }

  _computeActorTipMm(actor) {
    const hp = actor?._hudParams;
    if (!hp) {
      return { x: 0, y: 0, z: 152, glansMm: 35, diamMm: 40, xheadFactor: 1.0, bUser: 1.0, volume: 196 };
    }
    const { position } = computeSpinePointAndTangent(
      hp.curLenM, hp.curLenM, hp.smoothT, hp.erectRad, hp.latCurveRad, hp.vertCurveRad, hp.phys, hp.flaccidArchM
    );
    return {
      x: position.x * 1000,
      y: position.y * 1000,
      z: position.z * 1000,
      glansMm: hp.glansMm ?? (hp.curLenM * 240),
      diamMm: hp.radiusMm * 2,
      xheadFactor: hp.xheadFactor ?? 1.0,
      bUser: hp.bUser ?? 1.0,
      volume: actor.currentMetrics?.volume ?? 196,
    };
  }

  _setupWomanMaterialShader(material, contourUniforms, openMorphIdx) {
    material.customProgramCacheKey = () => `woman_canal_fit_v4_${openMorphIdx}`;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, contourUniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uPenTipZ;
          uniform float uPenShaftRadius;
          uniform float uPenGlansRadius;
          uniform float uPenGlansLen;
          uniform float uPenRScale;
          uniform float uPelvisImpactZ;
          uniform float uTorsoImpactZ;
          uniform float uPelvisPitch;
          uniform float uIsAnal;
          float evalWomanOpenWeight(vec3 pos) {
            float enterRamp = smoothstep(-0.006, 0.008, uPenTipZ);
            if (enterRamp <= 0.0001) return 0.0;
            float zEval = max(0.0, pos.z);
            float glansStart = uPenTipZ - max(0.006, uPenGlansLen);
            float uG = clamp((zEval - glansStart) / max(0.006, uPenGlansLen), 0.0, 1.0);
            float rXY = length(pos.xy);
            float ny = (rXY > 0.0004) ? (pos.y / rXY) : 0.0;
            float rShaftDir = uPenShaftRadius * (1.035 - 0.075 * ny * ny - 0.018 * ny);
            float rShaftToCorona = mix(rShaftDir, uPenGlansRadius, smoothstep(0.0, 0.22, uG));
            float domeT = clamp((uG - 0.22) / 0.78, 0.0, 1.0);
            float dome = sqrt(max(0.0, 1.0 - domeT * domeT));
            float rDome = mix(0.0022, uPenGlansRadius, dome);
            float rProfile = mix(rShaftToCorona, rDome, step(0.22, uG));
            float rIn = mix(rShaftDir, rProfile, step(glansStart, zEval));
            float aheadFade = 1.0 - smoothstep(uPenTipZ - 0.002, uPenTipZ + 0.010, zEval);
            float rTarget = mix(0.0022, rIn, aheadFade);
            return clamp((rTarget - 0.0022) / 0.0228, 0.0, 1.50) * enterRamp;
          }
          `
        )
        .replace(
          '#include <morphnormal_vertex>',
          `#ifdef USE_MORPHNORMALS
            objectNormal *= morphTargetBaseInfluence;
            for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
              float wMorph = ( i == ${openMorphIdx} ) ? evalWomanOpenWeight( position ) : morphTargetInfluences[ i ];
              if ( wMorph != 0.0 ) objectNormal += getMorph( gl_VertexID, i, 1 ).xyz * wMorph;
            }
          #endif`
        )
        .replace(
          '#include <morphtarget_vertex>',
          `#ifdef USE_MORPHTARGETS
            transformed *= morphTargetBaseInfluence;
            for ( int i = 0; i < MORPHTARGETS_COUNT; i ++ ) {
              float wMorph = ( i == ${openMorphIdx} ) ? evalWomanOpenWeight( position ) : morphTargetInfluences[ i ];
              if ( wMorph != 0.0 ) transformed += getMorph( gl_VertexID, i, 0 ).xyz * wMorph;
            }
            float zEv = max(0.0, position.z);
            float gStart = uPenTipZ - max(0.006, uPenGlansLen);
            float uGl = clamp((zEv - gStart) / max(0.006, uPenGlansLen), 0.0, 1.0);
            float aFade = 1.0 - smoothstep(uPenTipZ - 0.002, uPenTipZ + 0.012, zEv);
            float cMask = smoothstep(0.002, 0.016, position.z) * smoothstep(0.004, 0.014, length(getMorph(gl_VertexID, ${openMorphIdx}, 0).xy));
            transformed.y += 0.00285 * uPenRScale * smoothstep(0.0, 0.42, uGl) * aFade * cMask;
            // Hip/thigh articulation: knees & shins stay anchored while pelvis & torso absorb the impact
            float legV = (uIsAnal > 0.5)
              ? smoothstep(-0.11, -0.26, position.y)
              : smoothstep(0.13, 0.28, position.y);
            float legAnchor = legV * smoothstep(0.07, 0.16, abs(position.x)) * (1.0 - smoothstep(0.22, 0.36, position.z));
            float hipBodyMask = mix(1.0, 0.16, legAnchor);
            float torsoBlend = smoothstep(0.08, 0.34, position.z);
            float impactZ = mix(uPelvisImpactZ, uTorsoImpactZ, torsoBlend) * hipBodyMask;
            float pitchMask = hipBodyMask * smoothstep(-0.04, 0.10, position.z);
            float relZ = position.z - 0.05;
            float relY = position.y;
            float pitchAng = uPelvisPitch * pitchMask;
            transformed.y += relZ * sin(pitchAng) * 0.65;
            transformed.z += impactZ - relY * sin(pitchAng);
          #endif`
        );
    };
    material.needsUpdate = true;
  }

  _syncWomanInstances(positions, halfWidths, now = performance.now()) {
    const mode = this.state.sceneMode;
    const tpl = (mode === 'vaginal' || mode === 'anal') ? this._womanTemplates[mode] : null;
    const show = Boolean(this.state.showWoman && tpl);

    if (!show) {
      this.womanInstances.forEach((entry) => {
        entry.root.visible = false;
        entry.root.rotation.x = 0;
      });
      this.actorKeys.forEach((k) => {
        if (this.actors[k]) this.actors[k].root.position.z = 0;
      });
      this.pubicWall.visible = this.state.showPubicWall;
      if (this.floorMesh) this.floorMesh.visible = this.state.showPubicWall;
      if (this.keyLight) {
        const isMulti = this.state.multiMode;
        this.keyLight.shadow.camera.left = isMulti ? -620 : -260;
        this.keyLight.shadow.camera.right = isMulti ? 620 : 260;
        this.keyLight.shadow.camera.updateProjectionMatrix();
      }
      return;
    }

    // Rebuild pool cleanly if switching between vaginal and anal
    if (this.womanInstances.length > 0 && this.womanInstances[0].mode !== mode) {
      this._clearWomanInstances();
    }

    this.pubicWall.visible = false;
    if (this.floorMesh) this.floorMesh.visible = false;
    const isGhost = !this.state.multiMode && !this.state.singleMode && this.state.layout === 'ghost';

    // Thrust cycle with 3 speed levels:
    // 1 (>): slower with marked pause when out | 2 (>>): standard | 3 (>>>): continuous back-and-forth, no pause
    const speedLevel = this.state.thrustAnim ? (this.state.thrustSpeed || 2) : 0;
    let stroke01 = 1.0;
    let velNorm = 0.0;
    let dtImpactSec = -1.0;
    if (speedLevel > 0) {
      const elapsedSec = Math.max(0.0, (now - this._thrustStartTime) * 0.001);
      if (speedLevel === 1) {
        const cyclePeriodSec = 1.45;
        const u = (elapsedSec / cyclePeriodSec) % 1.0;
        if (u < 0.28) {
          const p = u / 0.28;
          stroke01 = 1.0 - Math.pow(Math.sin(p * Math.PI * 0.5), 1.32);
          velNorm = -Math.sin(Math.PI * p);
        } else if (u < 0.64) {
          stroke01 = 0.0;
          velNorm = 0.0;
        } else if (u < 0.92) {
          const p = (u - 0.64) / 0.28;
          stroke01 = 0.16 * p + 0.84 * Math.pow(p, 1.48);
          velNorm = Math.sin(Math.PI * 0.5 * p);
        } else {
          stroke01 = 1.0;
          velNorm = 0.0;
        }
        if (elapsedSec >= 0.92 * cyclePeriodSec) {
          const uSinceImpact = u >= 0.92 ? (u - 0.92) : (u + 0.08);
          dtImpactSec = uSinceImpact * cyclePeriodSec;
        }
      } else if (speedLevel === 3) {
        const cyclePeriodSec = 0.62;
        const u = (elapsedSec / cyclePeriodSec) % 1.0;
        if (u < 0.50) {
          const p = u / 0.50;
          stroke01 = 0.5 * (1.0 + Math.cos(Math.PI * p));
          velNorm = -Math.sin(Math.PI * p);
        } else {
          const p = (u - 0.50) / 0.50;
          stroke01 = 0.5 * (1.0 - Math.cos(Math.PI * p));
          velNorm = Math.sin(Math.PI * p);
        }
        if (elapsedSec >= cyclePeriodSec) {
          dtImpactSec = u * cyclePeriodSec;
        }
      } else {
        const cyclePeriodSec = 0.86;
        const u = (elapsedSec / cyclePeriodSec) % 1.0;
        if (u < 0.44) {
          const p = u / 0.44;
          stroke01 = 1.0 - Math.pow(Math.sin(p * Math.PI * 0.5), 1.32);
          velNorm = -Math.sin(Math.PI * p);
        } else if (u < 0.88) {
          const p = (u - 0.44) / 0.44;
          stroke01 = 0.16 * p + 0.84 * Math.pow(p, 1.48);
          velNorm = Math.sin(Math.PI * 0.5 * p);
        } else {
          stroke01 = 1.0;
          velNorm = 0.0;
        }
        if (elapsedSec >= 0.88 * cyclePeriodSec) {
          const uSinceImpact = u >= 0.88 ? (u - 0.88) : (u + 0.12);
          dtImpactSec = uSinceImpact * cyclePeriodSec;
        }
      }
    }

    const mA = this.actors.A?.currentMetrics || { volume: 0, girth: 0, length: 0 };
    const mB = this.actors.B?.currentMetrics || { volume: 0, girth: 0, length: 0 };
    const longestKey = (isGhost && mB.length > mA.length) ? 'B' : 'A';

    const targetIdx = this.state.multiMode
      ? Math.max(1, Math.min(this.actorKeys.length - 1, this.state.multiWomanTargetIdx || 1))
      : -1;
    const actorSpecs = [];
    if (this.state.multiMode) {
      actorSpecs.push({ key: this.actorKeys[0], x: positions[0], xray: false });
      if (this.actorKeys[targetIdx]) {
        actorSpecs.push({ key: this.actorKeys[targetIdx], x: positions[targetIdx], xray: false });
      }
    } else if (this.state.singleMode || isGhost) {
      actorSpecs.push({ key: longestKey, x: 0, xray: isGhost });
    } else {
      actorSpecs.push({ key: 'A', x: positions[0], xray: false });
      actorSpecs.push({ key: 'B', x: positions[1], xray: false });
    }

    while (this.womanInstances.length > actorSpecs.length) {
      const rem = this.womanInstances.pop();
      if (rem.root.parent) rem.root.parent.remove(rem.root);
      rem.root.traverse((n) => {
        if (n.isMesh && n.material) n.material.dispose?.();
      });
    }

    const entryZBase = 76;
    const canalMaxDepthMm = mode === 'vaginal' ? 226 : 244;
    const bodyClearanceMm = mode === 'anal' ? 9.5 : 7.5;

    // Position all displayed penises individually by penetration & ball clearance (aligned at penetration in X-Ray too)
    const activeKeys = this.state.multiMode
      ? [this.actorKeys[0], this.actorKeys[targetIdx]].filter(Boolean)
      : this.actorKeys;
    if (this.state.multiMode) {
      this.actorKeys.forEach((k) => {
        if (!activeKeys.includes(k) && this.actors[k]) {
          this.actors[k].root.position.z = 0;
        }
      });
    }
    const tipMap = {};
    activeKeys.forEach((k) => {
      const actor = this.actors[k];
      if (!actor) return;
      const tip = this._computeActorTipMm(actor);
      tipMap[k] = tip;

      const ballFrontMm = 19.5 * (0.72 + 0.28 * (tip.bUser || 1.0));
      const minRootToEntryMm = ballFrontMm + bodyClearanceMm;
      const maxZ_balls = entryZBase - minRootToEntryMm;
      const maxZ_canal = entryZBase + canalMaxDepthMm - tip.z;
      let maxZ = Math.min(maxZ_balls, maxZ_canal);
      if (tip.z + maxZ < entryZBase + 10) {
        maxZ = Math.min(entryZBase - ballFrontMm - 3, entryZBase + 10 - tip.z);
      }

      const glansKeepInMm = Math.max(16, Math.min(tip.glansMm * 0.92, 42));
      const minZ_glansIn = entryZBase + glansKeepInMm - tip.z;
      const minZ = (maxZ - minZ_glansIn >= 18)
        ? minZ_glansIn
        : Math.min(maxZ - 16, entryZBase + 3 - tip.z);

      actor.root.position.z = this.state.thrustAnim
        ? THREE.MathUtils.lerp(minZ, maxZ, stroke01)
        : maxZ;
    });

    while (this.womanInstances.length < actorSpecs.length) {
      const clone = tpl.clone(true);
      clone.name = `Woman_${mode}_${this.womanInstances.length}`;
      clone.scale.setScalar(1000);
      const contourUniforms = {
        uPenTipZ: { value: 0.085 },
        uPenShaftRadius: { value: 0.020 },
        uPenGlansRadius: { value: 0.021 },
        uPenGlansLen: { value: 0.035 },
        uPenRScale: { value: 1.0 },
        uPelvisImpactZ: { value: 0.0 },
        uTorsoImpactZ: { value: 0.0 },
        uPelvisPitch: { value: 0.0 },
        uIsAnal: { value: mode === 'anal' ? 1.0 : 0.0 },
      };
      const openKey = mode === 'vaginal' ? 'vag_open' : 'anus_open';
      const meshes = [];
      clone.traverse((node) => {
        if (node.isMesh) {
          if (node.material) {
            node.material = node.material.clone();
            const openIdx = node.morphTargetDictionary?.[openKey] ?? 0;
            this._setupWomanMaterialShader(node.material, contourUniforms, openIdx);
          }
          meshes.push(node);
        }
      });
      this.scene.add(clone);
      this.womanInstances.push({ root: clone, mode, meshes, contourUniforms });
    }

    const baseAlpha = 1.0 - THREE.MathUtils.clamp(this.state.womanTransparency, 0, 85) / 100;

    this.womanInstances.forEach((entry, idx) => {
      const spec = actorSpecs[idx];
      if (!spec) {
        entry.root.visible = false;
        entry.root.rotation.x = 0;
        return;
      }
      entry.root.visible = true;
      const actor = this.actors[spec.key];
      const tip = tipMap[spec.key] || this._computeActorTipMm(actor);
      const zShift = actor ? actor.root.position.z : 0;

      // Envelope over both penises in X-Ray overlay so the single woman adjusts cleanly to the biggest dimensions
      let effDiamMm = tip.diamMm;
      let effTipZ = tip.z + zShift;
      let effGlansRadiusMm = (tip.diamMm * 0.5) * 1.04 * Math.max(0.82, tip.xheadFactor);
      let effGlansMm = tip.glansMm;
      if (spec.xray && tipMap.A && tipMap.B && this.actors.A && this.actors.B) {
        const zShiftA = this.actors.A.root.position.z;
        const zShiftB = this.actors.B.root.position.z;
        const tipZA = tipMap.A.z + zShiftA;
        const tipZB = tipMap.B.z + zShiftB;
        effDiamMm = Math.max(tipMap.A.diamMm, tipMap.B.diamMm);
        effTipZ = Math.max(tipZA, tipZB);
        const gRadA = (tipMap.A.diamMm * 0.5) * 1.04 * Math.max(0.82, tipMap.A.xheadFactor);
        const gRadB = (tipMap.B.diamMm * 0.5) * 1.04 * Math.max(0.82, tipMap.B.xheadFactor);
        effGlansRadiusMm = Math.max(gRadA, gRadB);
        effGlansMm = tipZB > tipZA ? tipMap.B.glansMm : tipMap.A.glansMm;
      }
      const rScale = (effDiamMm * Math.PI) / (this.meta?.restGirthMm || 113.01);

      // Hip-hinged pelvic & torso impact absorption (legs stay anchored, large penises drive stronger impact)
      const lenNorm = THREE.MathUtils.clamp((tip.z - 75) / 165, 0.0, 1.0);
      const volNorm = THREE.MathUtils.clamp((tip.volume - 60) / 350, 0.0, 1.0);
      const rawSize = 0.72 * lenNorm + 0.28 * volNorm;
      const sizeImpulse = 0.06 + 1.80 * Math.pow(rawSize, 1.75);
      let pelvisRecoilMm = 0.0;
      let torsoRecoilMm = 0.0;
      let pelvisPitch = 0.0;
      if (this.state.thrustAnim && dtImpactSec >= 0.0 && dtImpactSec <= 0.48) {
        const dtNorm = THREE.MathUtils.clamp(dtImpactSec / 0.48, 0.0, 1.0);
        const settleFade = THREE.MathUtils.smoothstep(1.0 - dtNorm, 0.0, 0.28);
        const recoilEnv = Math.sin(Math.PI * Math.pow(dtNorm, 0.55)) * Math.exp(-3.5 * dtNorm) * settleFade;
        pelvisRecoilMm = recoilEnv * 26.0 * sizeImpulse;
        pelvisPitch = -recoilEnv * 0.045 * sizeImpulse;

        const dtTorso = Math.max(0.0, dtImpactSec - 0.022);
        const dtTorsoNorm = THREE.MathUtils.clamp(dtTorso / 0.48, 0.0, 1.0);
        const torsoFade = THREE.MathUtils.smoothstep(1.0 - dtTorsoNorm, 0.0, 0.30);
        const torsoEnv = Math.sin(Math.PI * Math.pow(dtTorsoNorm, 0.62)) * Math.exp(-3.1 * dtTorsoNorm) * torsoFade;
        torsoRecoilMm = torsoEnv * 23.0 * sizeImpulse;
      }

      // Align orifice Y & X directly to shaft geometric centerline (-4.90 * rScale)
      let entryX = spec.x;
      let entryY = -4.90 * rScale;
      if (actor?._hudParams) {
        const hp = actor._hudParams;
        const sAtEntry = THREE.MathUtils.clamp((entryZBase - zShift) / 1000, 0, hp.curLenM);
        const pt = computeSpinePointAndTangent(
          sAtEntry, hp.curLenM, hp.smoothT, hp.erectRad, hp.latCurveRad, hp.vertCurveRad, hp.phys, hp.flaccidArchM
        ).position;
        entryX = spec.x + pt.x * 1000;
        entryY = pt.y * 1000 - 4.90 * rScale;
      }
      entry.root.position.set(entryX, entryY, entryZBase);
      entry.root.rotation.x = 0;

      // Update per-instance contour uniforms for exact canal & orifice fit around shaft and glans
      const penDepthMm = effTipZ - (entryZBase + pelvisRecoilMm);
      const shaftRadiusMm = effDiamMm * 0.5;
      entry.contourUniforms.uPenTipZ.value = penDepthMm / 1000;
      entry.contourUniforms.uPenShaftRadius.value = shaftRadiusMm / 1000;
      entry.contourUniforms.uPenGlansRadius.value = effGlansRadiusMm / 1000;
      entry.contourUniforms.uPenGlansLen.value = Math.max(8, effGlansMm) / 1000;
      entry.contourUniforms.uPenRScale.value = rScale;
      entry.contourUniforms.uPelvisImpactZ.value = pelvisRecoilMm / 1000;
      entry.contourUniforms.uTorsoImpactZ.value = torsoRecoilMm / 1000;
      entry.contourUniforms.uPelvisPitch.value = pelvisPitch;
      entry.contourUniforms.uIsAnal.value = mode === 'anal' ? 1.0 : 0.0;

      const enterRamp = THREE.MathUtils.smoothstep(penDepthMm, -6, 12);
      const pullWeight = (this.state.thrustAnim && velNorm < 0 && enterRamp > 0.15)
        ? THREE.MathUtils.clamp(-velNorm * enterRamp * 0.75, 0, 1.0)
        : 0.0;

      // Natural soft-tissue breast inertia: subtle start on small sizes, curved progression for medium, full on large
      let breastJiggleWeight = 0.0;
      const breastLin = THREE.MathUtils.smoothstep(rawSize, 0.14, 0.85);
      const breastScale = 0.015 + 0.985 * Math.pow(breastLin, 1.85);
      if (this.state.thrustAnim && enterRamp > 0.10 && breastScale > 0.01) {
        const modeMult = mode === 'anal' ? 1.18 : 1.00;
        const strokeInertia = velNorm * 0.16 * enterRamp * breastScale * modeMult;
        let impactWave = 0.0;
        if (dtImpactSec > 0.035 && dtImpactSec <= 0.815) {
          const dtBreast = dtImpactSec - 0.035;
          const shockAttack = THREE.MathUtils.smoothstep(dtBreast, 0.0, 0.025);
          const shockFade = THREE.MathUtils.smoothstep(0.78 - dtBreast, 0.0, 0.22);
          const shockWave = Math.sin(15.5 * dtBreast) * Math.exp(-2.65 * dtBreast) * shockAttack * shockFade;
          impactWave = shockWave * 2.15 * breastScale * modeMult;
        }
        breastJiggleWeight = THREE.MathUtils.clamp(strokeInertia + impactWave, -0.80, 1.45);
      }

      const alpha = spec.xray ? Math.min(baseAlpha, 0.45) : baseAlpha;
      const isTranslucent = alpha < 0.99;

      entry.meshes.forEach((node) => {
        if (node.material) {
          node.material.transparent = isTranslucent;
          node.material.opacity = alpha;
          node.material.depthWrite = true;
          node.castShadow = !isTranslucent;
          node.renderOrder = isTranslucent ? 4 : 0;
        }
        const dict = node.morphTargetDictionary;
        const inf = node.morphTargetInfluences;
        if (dict && inf) {
          const openKey = mode === 'vaginal' ? 'vag_open' : 'anus_open';
          const pullKey = mode === 'vaginal' ? 'vag_pull' : 'anus_pull';
          // Driven locally per vertex inside vertex shader via evalWomanOpenWeight(position)
          if (dict[openKey] !== undefined) inf[dict[openKey]] = 0.0;
          if (dict[pullKey] !== undefined) inf[dict[pullKey]] = pullWeight;
          if (dict.breast_jiggle !== undefined) inf[dict.breast_jiggle] = breastJiggleWeight;
        }
      });
    });

    if (this.keyLight) {
      const bound = Math.max(620, this._totalSpanX * 0.65 + 420);
      this.keyLight.shadow.camera.left = -bound;
      this.keyLight.shadow.camera.right = bound;
      this.keyLight.shadow.camera.updateProjectionMatrix();
    }
  }

  _computeSidePositions(keys) {
    const halfWidths = keys.map((k) => this.actors[k]?.currentMetrics?.halfW || 20);
    const targetIdx = this.state.multiMode
      ? Math.max(1, Math.min(keys.length - 1, this.state.multiWomanTargetIdx || 1))
      : -1;
    const rawX = [0];
    for (let i = 1; i < keys.length; i++) {
      let gap = EDGE_GAP_MM;
      if (this.state.showWoman) {
        if (this.state.multiMode) {
          const prevHasWoman = (i - 1 === 0) || (i - 1 === targetIdx);
          const curHasWoman = i === targetIdx;
          if (prevHasWoman && curHasWoman) {
            gap = 620;
          } else if (prevHasWoman || curHasWoman) {
            gap = 380;
          }
        } else {
          gap = 690;
        }
      }
      rawX[i] = rawX[i - 1] + halfWidths[i - 1] + gap + halfWidths[i];
    }
    const center = 0.5 * (rawX[0] + rawX[keys.length - 1]);
    return {
      positions: rawX.map((x) => x - center),
      halfWidths,
    };
  }

  updateAllActors() {
    if (!this.isLoaded || !this.meta) return;
    if (this.state.multiMode) {
      if (this.actorKeys.some((k) => !this.actors[k])) return;
      this.actorKeys.forEach((k) => {
        const p = this.displaySnapshots[k] || this._modelToParams(this.models[k]);
        this.displaySnapshots[k] = p;
        this._applyActorAnatomy(this.actors[k], p, this._getActorArousal(k));
      });

      const { positions, halfWidths } = this._computeSidePositions(this.actorKeys);
      this._totalSpanX = positions[positions.length - 1] - positions[0];

      this.actorKeys.forEach((k, idx) => {
        this.actors[k].root.position.set(positions[idx], 0, 0);
        this._setActorGhost(this.actors[k], false);
      });

      this._syncWomanInstances(positions, halfWidths);
      this._cachedWomanPositions = { positions, halfWidths };

      this._syncDimensionsVisuals(
        this.actorKeys.map((k, idx) => ({
          actor: this.actors[k],
          sideSign: idx === this.actorKeys.length - 1 && this.actorKeys.length > 1 ? 1 : -1,
          colorHex: idx === 0 ? '#38bdf8' : '#f59e0b',
        }))
      );

      if (this.onStatsUpdate) {
        this.onStatsUpdate(this.getCurrentMetrics());
      }
      this.invalidate();
      return;
    }

    if (!this.actors.A || (!this.state.singleMode && !this.actors.B)) return;

    const pA = this.displaySnapshots.A || this._modelToParams(this.models.A);
    this.displaySnapshots.A = pA;
    this._applyActorAnatomy(this.actors.A, pA, this.state.arousalA);
    const mA = this.actors.A.currentMetrics;

    if (this.state.singleMode) {
      this._totalSpanX = 0;
      this.actors.A.root.position.set(0, 0, 0);
      this._setActorGhost(this.actors.A, false);
      this._syncWomanInstances([0], [mA.halfW]);
      this._cachedWomanPositions = { positions: [0], halfWidths: [mA.halfW] };
      this._syncDimensionsVisuals([{ actor: this.actors.A, sideSign: -1, colorHex: '#38bdf8' }]);

      if (this.onStatsUpdate) {
        this.onStatsUpdate(this.getCurrentMetrics());
      }
      this.invalidate();
      return;
    }

    const pB = this.displaySnapshots.B || this._modelToParams(this.models.B);
    this.displaySnapshots.B = pB;

    this._applyActorAnatomy(this.actors.B, pB, this.state.arousalB);

    const mB = this.actors.B.currentMetrics;
    const isGhost = this.state.layout === 'ghost';

    let womanPositions = [0, 0];
    if (isGhost) {
      this._totalSpanX = 0;
      this.actors.A.root.position.set(0, 0, 0);
      this.actors.B.root.position.set(0, 0, 0);
      const aIsLarger = mA.volume >= mB.volume;
      this._setActorGhost(this.actors.A, aIsLarger);
      this._setActorGhost(this.actors.B, !aIsLarger);
    } else {
      const { positions } = this._computeSidePositions(['A', 'B']);
      womanPositions = positions;
      this._totalSpanX = positions[1] - positions[0];
      this.actors.A.root.position.set(positions[0], 0, 0);
      this.actors.B.root.position.set(positions[1], 0, 0);
      this._setActorGhost(this.actors.A, false);
      this._setActorGhost(this.actors.B, false);
    }

    this._syncWomanInstances(womanPositions, [mA.halfW, mB.halfW]);
    this._cachedWomanPositions = { positions: womanPositions, halfWidths: [mA.halfW, mB.halfW] };

    this._syncDimensionsVisuals([
      { actor: this.actors.A, sideSign: -1, colorHex: '#38bdf8' },
      { actor: this.actors.B, sideSign: 1, colorHex: '#f59e0b' },
    ]);

    if (this.onStatsUpdate) {
      this.onStatsUpdate(this.getCurrentMetrics());
    }
    this.invalidate();
  }

  /**
   * Synchronise la grille horizontale et les cotes de longueur/circonférence par acteur.
   * @param {Array<{actor: object, sideSign: number, colorHex: string}>} actorSpecs
   */
  _syncDimensionsVisuals(actorSpecs) {
    const show = Boolean(this.state.showRuler);
    if (this.rulerGroup) {
      this.rulerGroup.visible = show;
      this.rulerGroup.position.set(0, 0, 0);
    }

    if (!show) {
      actorSpecs.forEach(({ actor }) => {
        if (actor?.dimsCtrl) actor.dimsCtrl.group.visible = false;
      });
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let maxLenMm = 180;

    actorSpecs.forEach(({ actor, sideSign, colorHex }) => {
      if (!actor) return;
      const m = actor.currentMetrics;
      const hp = actor._hudParams;
      const ax = actor.root.position.x;
      minX = Math.min(minX, ax - m.halfW - 68);
      maxX = Math.max(maxX, ax + m.halfW + 68);
      maxLenMm = Math.max(maxLenMm, m.length);

      if (actor.dimsCtrl && hp) {
        actor.dimsCtrl.group.visible = true;
        const tipRes = computeSpinePointAndTangent(
          hp.curLenM, hp.curLenM, hp.smoothT, hp.erectRad, hp.latCurveRad, hp.vertCurveRad, hp.phys, hp.flaccidArchM
        );
        const sMid = Math.max(0.002, 0.5 * (hp.curLenM - hp.glansMm / 1000));
        const midRes = computeSpinePointAndTangent(
          sMid, hp.curLenM, hp.smoothT, hp.erectRad, hp.latCurveRad, hp.vertCurveRad, hp.phys, hp.flaccidArchM
        );
        actor.dimsCtrl.update({
          lengthMm: m.length,
          girthMm: m.girth,
          diamMm: m.diam,
          rScale: hp.rScale ?? 1,
          tipPosMm: tipRes.position.clone().multiplyScalar(1000),
          midPosMm: midRes.position.clone().multiplyScalar(1000),
          tangentMid: midRes.tangent,
          sideSign,
          unit: this.state.unit,
          colorHex,
        });
      }
    });

    if (this.dimGridCtrl && Number.isFinite(minX) && Number.isFinite(maxX)) {
      this.dimGridCtrl.update(this.state.unit, minX, maxX, maxLenMm);
    }
  }

  _setActorGhost(actor, isGhost) {
    actor.skinnedMesh.material = isGhost ? actor.ghostMaterial : actor.skinMaterial;
    actor.skinnedMesh.castShadow = !isGhost;
    actor.skinnedMesh.renderOrder = isGhost ? 2 : 0;
  }

  _applyActorAnatomy(actor, p, arousal) {
    const meta = this.meta;
    const t = arousal;

    const lengthMm = p.flaccidLength + (p.erectLength - p.flaccidLength) * t;
    const girthMm = p.flaccidGirth + (p.erectGirth - p.flaccidGirth) * t;
    const diamMm = girthMm / Math.PI;
    const xheadPerc = p.flaccidXhead + (p.erectXhead - p.flaccidXhead) * t;
    const yheadPerc = p.flaccidYhead + (p.erectYhead - p.flaccidYhead) * t;

    const rScale = girthMm / meta.restGirthMm;
    const xheadFactor = THREE.MathUtils.clamp(xheadPerc / 100, 0.70, 1.30);
    const yheadFactor = THREE.MathUtils.clamp(yheadPerc / 100, 0.70, 1.30);

    const restShaftEffM = (meta.restShaftLengthMm || 124.5) / 1000;
    const restGlansEffM = (meta.restGlansLengthMm || 38.45) / 1000;
    const curLenM = lengthMm / 1000;

    const minShaftM = 0.0065;
    const maxGlansM = Math.max(0.006, curLenM - minShaftM);
    const nominalGlansM = Math.min(restGlansEffM * Math.pow(rScale, 0.55), maxGlansM / 1.10);
    const actualGlansM = THREE.MathUtils.clamp(nominalGlansM * yheadFactor, Math.min(0.006, maxGlansM), maxGlansM);
    const actualShaftM = Math.max(minShaftM, curLenM - actualGlansM);
    const rootR = Math.min(0.022, Math.max(0.008, actualShaftM * 0.45));
    const glansAxScale = actualGlansM / restGlansEffM;
    const shaftAxScale = Math.max(0.005, (actualShaftM - 0.25 * rootR) / (restShaftEffM - 0.25 * rootR));

    const smoothT = t * t * (3 - 2 * t);
    const phys = this.state.physicsValue;
    const erectRad = THREE.MathUtils.degToRad(p.angleDeg);
    const latCurveRad = THREE.MathUtils.degToRad(p.curveLatDeg || 0);
    const vertCurveRad = THREE.MathUtils.degToRad(p.curveVertDeg || 0);

    const bUser = THREE.MathUtils.clamp((p.ballsScale || 100) / 100, 0.60, 2.00);
    const lenScale = THREE.MathUtils.clamp(curLenM / 0.090, 1.0, 1.15);
    const flaccidArchM = (0.056 + 0.018 * Math.max(0, bUser - 1.0) + 0.55 * Math.max(0, (diamMm * 0.5 - 15.0) / 1000)) * lenScale;

    const w = actor.warpUniforms;
    w.uRScale.value = rScale;
    w.uHeadX.value = xheadFactor;
    w.uShaftAx.value = shaftAxScale;
    w.uGlansAx.value = glansAxScale;
    w.uTotalLenM.value = curLenM;
    w.uSmoothArousal.value = smoothT;
    w.uErectRad.value = erectRad;
    w.uLatCurveRad.value = latCurveRad;
    w.uVertCurveRad.value = vertCurveRad;
    const taperPct = p.flaccidTaper + (p.erectTaper - p.flaccidTaper) * t;
    w.uPhysics.value = phys;
    w.uFlaccidArchM.value = flaccidArchM;
    w.uTaper.value = THREE.MathUtils.clamp((taperPct || 0) / 100, -0.45, 0.45);
    w.uRootR.value = rootR;

    // Testicules (taille sur les os + hauteur via Shape Keys balls_low / balls_high)
    const getBone = (name) => actor.bones[name] || actor.bones[name.replace(/\./g, '')];
    const ballScale = bUser * THREE.MathUtils.clamp(0.92 + 0.15 * (rScale - 1), 0.80, 1.18);
    const bh = THREE.MathUtils.clamp(Number(p.ballsHeight ?? 0), -150, 100);
    const bhUpOffsetM = bh > 0 ? (bh / 100) * 0.010 : 0;
    const ballOffsetY = phys * (-0.004 * (1 - smoothT) + 0.004 * smoothT) + bhUpOffsetM;
    const ballOffsetZ = 0.0;
    for (const bName of ['DEF.balls.L', 'DEF.balls.R']) {
      const b = getBone(bName);
      if (b && b.userData.restPos) {
        b.position.set(
          b.userData.restPos.x * (0.72 + 0.28 * bUser),
          b.userData.restPos.y * (0.85 + 0.15 * bUser) + ballOffsetY,
          b.userData.restPos.z + ballOffsetZ
        );
        b.scale.setScalar(ballScale);
      }
    }

    // Prépuce continu (0..100 % sur fs_20..fs_100) + état circoncis
    const circ01 = THREE.MathUtils.clamp(Number(p.circumcised ?? 0), 0, 1);
    const fPct = (p.flaccidForeskinPct + (p.erectForeskinPct - p.flaccidForeskinPct) * t) * (1 - circ01);
    const f01 = THREE.MathUtils.clamp(fPct / 100, 0, 1);
    const dict = actor.skinnedMesh.morphTargetDictionary;
    const inf = actor.skinnedMesh.morphTargetInfluences;
    if (dict && inf) {
      const fsKeys = ['fs_20', 'fs_40', 'fs_60', 'fs_80', 'fs_100'];
      const step = 1 / fsKeys.length;
      fsKeys.forEach((skName, idx) => {
        const targetIdx = dict[skName];
        if (targetIdx !== undefined) {
          inf[targetIdx] = THREE.MathUtils.clamp((f01 - idx * step) / step, 0, 1);
        }
      });
      const circIdx = dict['circumcised'];
      if (circIdx !== undefined) {
        inf[circIdx] = circ01;
      }
      const ssIdx = dict['shaft_skin'];
      if (ssIdx !== undefined) {
        const autoShaftSkin = THREE.MathUtils.clamp((shaftAxScale - 1.05) * 0.45, 0, 0.65) * smoothT;
        inf[ssIdx] = autoShaftSkin;
      }
      const bLowIdx = dict['balls_low'];
      if (bLowIdx !== undefined) {
        inf[bLowIdx] = bh < 0 ? THREE.MathUtils.clamp(-bh / 150, 0, 1) : 0;
      }
      const bHighIdx = dict['balls_high'];
      if (bHighIdx !== undefined) {
        inf[bHighIdx] = 0;
      }
    }

    // Peau, veines (3 styles) & détails du gland (fixes à 75 % sur style 1)
    const tone = SKIN_TONES[p.skinTone] || SKIN_TONES.w;
    actor.uniforms.uSkinColor.value.copy(tone.skin);
    actor.uniforms.uGlansColor.value.copy(tone.glans);
    actor.uniforms.uVeinColor.value.copy(tone.vein);
    actor.uniforms.uRecolorMix.value = tone.blendMode;
    actor.uniforms.uCircumcised.value = circ01;
    const vNorm = THREE.MathUtils.clamp((p.veins ?? 65) / 100, 0, 1);
    const vStateFactor = 0.35 + 0.65 * smoothT;
    actor.uniforms.uVeins.value = vNorm * vStateFactor;

    if (this._getDetailNormalTex) {
      actor.uniforms.uVeinNormalMap.value = this._getDetailNormalTex('veins', p.veinsStyle ?? 1);
      actor.uniforms.uGlansNormalMap.value = this._getDetailNormalTex('glans', 1);
    }
    actor.uniforms.uVeinNormStrength.value = (0.10 + 2.50 * vNorm + 3.40 * vNorm * vNorm) * (0.45 + 0.55 * smoothT);
    actor.uniforms.uGlansDetailStrength.value = 0.25 + 2.40 * 0.75;

    // Relief base normal map (pores/plis) identique à la prod
    const bumpStrength = 0.5 + 1.75 * vNorm;
    actor.skinMaterial.normalScale.set(bumpStrength, bumpStrength);
    actor.skinMaterial.clearcoat = (0.06 + 0.08 * smoothT) * (1.0 - 0.55 * circ01);
    actor.skinMaterial.sheen = 0.25;

    // Calcul du volume homogène avec PenisModel.js
    const separation = (girthMm / 314) * 90;
    const radiusCm = (girthMm / Math.PI) / 20;
    const areaCm2 = Math.PI * radiusCm * radiusCm;
    const headVol = areaCm2 * (separation / 10) * 0.63;
    const shaftVol = areaCm2 * (Math.max(5, lengthMm - separation) / 10);
    const volumeCm3 = Math.max(1, Math.round(headVol + shaftVol));

    const halfW = Math.max(diamMm * 0.5, 16 * (0.72 + 0.28 * bUser));
    actor._hudParams = {
      curLenM,
      glansMm: actualGlansM * 1000,
      smoothT,
      erectRad,
      latCurveRad,
      vertCurveRad,
      phys,
      flaccidArchM,
      radiusMm: diamMm * 0.5,
      rScale,
      xheadFactor,
      bUser,
      halfW,
    };

    actor.currentMetrics = {
      length: lengthMm,
      girth: girthMm,
      diam: diamMm,
      volume: volumeCm3,
      halfW,
    };
  }

  _getActorArousal(key) {
    if (this.state.arousals && this.state.arousals[key] !== undefined) {
      return this.state.arousals[key];
    }
    return key === 'B' ? this.state.arousalB : this.state.arousalA;
  }

  _setActorArousal(key, val01) {
    const clamped = THREE.MathUtils.clamp(val01, 0, 1);
    if (!this.state.arousals) this.state.arousals = {};
    this.state.arousals[key] = clamped;
    if (key === 'A') this.state.arousalA = clamped;
    if (key === 'B') this.state.arousalB = clamped;
  }

  getCurrentMetrics() {
    if (this.state.multiMode) {
      const actors = {};
      const arousals = {};
      this.actorKeys.forEach((k) => {
        actors[k] = this.actors[k]?.currentMetrics || { length: 150, girth: 120, diam: 38.2, volume: 172 };
        arousals[k] = this._getActorArousal(k);
      });
      return {
        actors,
        arousals,
        globalArousal: this._getActorArousal('0'),
      };
    }
    return {
      A: this.actors.A?.currentMetrics || { length: 152, girth: 128, diam: 40.7, volume: 196 },
      B: this.actors.B?.currentMetrics || { length: 159, girth: 132, diam: 42.0, volume: 217 },
      arousalA: this.state.arousalA,
      arousalB: this.state.arousalB,
    };
  }

  setArousal(key, val01) {
    const keys = this.state.multiMode
      ? this.actorKeys
      : (this.state.singleMode ? ['A'] : (this.state.syncArousal ? ['A', 'B'] : [key]));
    keys.forEach((k) => {
      this.arousalAnims[k] = null;
      this._setActorArousal(k, val01);
    });
    this.updateAllActors();
  }

  animateArousal(key, toVal01, opts = {}) {
    const now = performance.now();
    const keys = this.state.multiMode
      ? this.actorKeys
      : (this.state.singleMode ? ['A'] : (opts.both || this.state.syncArousal ? ['A', 'B'] : [key]));
    keys.forEach((k) => {
      const cur = this._getActorArousal(k);
      const target = toVal01 !== undefined ? toVal01 : (cur > 0.5 ? 0.0 : 1.0);
      this.arousalAnims[k] = {
        startTime: now,
        duration: opts.duration || 850,
        from: cur,
        to: target,
        onComplete: opts.onComplete || null,
      };
    });
    this.invalidate();
  }

  setSyncArousal(sync) {
    this.state.syncArousal = Boolean(sync);
    if (this.state.syncArousal) {
      this.setArousal('A', this.state.arousalA);
    }
  }

  setPhysics(flag, animate = true) {
    const enabled = this.state.showWoman ? false : Boolean(flag);
    this.state.physics = enabled;
    const targetVal = enabled ? 1.0 : 0.0;
    if (!animate || !this.isLoaded || !this.state.active) {
      this.physicsAnim = null;
      this.state.physicsValue = targetVal;
      this.updateAllActors();
      return;
    }
    this.physicsAnim = {
      startTime: performance.now(),
      duration: 380,
      from: this.state.physicsValue,
      to: targetVal,
    };
    this.invalidate();
  }

  setLayout(layout) {
    this.state.layout = layout === 'ghost' ? 'ghost' : 'side';
    this.updateAllActors();
    if (this.state.showWoman) {
      this.setPresetCamera(this.state.activeCam, true);
    }
  }

  setShowRuler(flag) {
    this.state.showRuler = Boolean(flag);
    this.updateAllActors();
  }

  _getMaxZoomDistance() {
    if (this.state.showWoman) return 3400;
    return this.state.multiMode ? 3200 : 1600;
  }

  _getClosestActorKey() {
    if (!this.isLoaded || !this.camera) return null;
    let bestKey = null;
    let bestDistSq = Infinity;
    const tmp = new THREE.Vector3();
    this.actorKeys.forEach((k) => {
      const actor = this.actors[k];
      if (!actor?.root) return;
      const len = actor.currentMetrics?.length || 150;
      tmp.copy(actor.root.position);
      tmp.z += len * 0.5;
      const dSq = tmp.distanceToSquared(this.camera.position);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestKey = k;
      }
    });
    return bestKey;
  }

  _shiftCameraByActorDelta(closestKey, oldPos) {
    if (!closestKey || !oldPos || !this.controls || !this.actors[closestKey]?.root) return;
    const delta = this.actors[closestKey].root.position.clone().sub(oldPos);
    if (delta.lengthSq() < 1e-6) return;
    this.camAnim = {
      startTime: performance.now(),
      duration: 380,
      fromPos: this.camera.position.clone(),
      toPos: this.camera.position.clone().add(delta),
      fromTarget: this.controls.target.clone(),
      toTarget: this.controls.target.clone().add(delta),
    };
    this.invalidate();
  }

  async setSceneMode(mode) {
    const nextMode = (mode === 'vaginal' || mode === 'anal') ? mode : 'default';
    const wasWoman = this.state.showWoman;
    const closestKey = this._getClosestActorKey();
    const oldClosestPos = closestKey ? this.actors[closestKey].root.position.clone() : null;
    this.state.sceneMode = nextMode;
    this.state.showWoman = nextMode !== 'default';
    if (this.controls) {
      this.controls.maxDistance = this._getMaxZoomDistance();
    }

    if (!wasWoman && this.state.showWoman) {
      this._savedPhysicsBeforeWoman = this.state.physics;
      this.physicsAnim = null;
      this.state.physics = false;
      this.state.physicsValue = 0.0;
    }

    if (!this.state.showWoman) {
      if (this.canvas) this.canvas.style.cursor = '';
      this._setMultiHoverIdx(-1);
      this.state.thrustAnim = false;
      this.state.thrustSpeed = 0;
      this._syncWomanInstances([], []);
      this.updateAllActors();
      if (wasWoman && this._savedPhysicsBeforeWoman) {
        this.setPhysics(true, true);
      }
      this._shiftCameraByActorDelta(closestKey, oldClosestPos);
      return;
    }

    try {
      await this._ensureWomanTemplate(nextMode);
    } catch (err) {
      console.error(`Woman (${nextMode}) GLB load error:`, err);
      this.state.sceneMode = 'default';
      this.state.showWoman = false;
      if (this.controls) {
        this.controls.maxDistance = this._getMaxZoomDistance();
      }
      if (!wasWoman && this._savedPhysicsBeforeWoman) {
        this.setPhysics(true, false);
      }
      return;
    }
    if (this.isDestroyed || this.state.sceneMode !== nextMode) return;

    this.updateAllActors();
    this._shiftCameraByActorDelta(closestKey, oldClosestPos);
  }

  setWomanTransparency(pct) {
    this.state.womanTransparency = THREE.MathUtils.clamp(Number(pct) || 0, 0, 85);
    if (this.state.showWoman && this._cachedWomanPositions) {
      this._syncWomanInstances(this._cachedWomanPositions.positions, this._cachedWomanPositions.halfWidths);
      this.invalidate();
    }
  }

  setThrustAnimation(levelOrFlag) {
    let level = 0;
    if (typeof levelOrFlag === 'number') {
      level = Math.max(0, Math.min(3, Math.round(levelOrFlag)));
    } else if (levelOrFlag) {
      level = 2;
    }
    if (!this.state.showWoman) level = 0;
    this.state.thrustSpeed = level;
    this.state.thrustAnim = level > 0;
    if (this.state.thrustAnim) {
      this._thrustStartTime = performance.now();
    } else if (this._cachedWomanPositions) {
      this._syncWomanInstances(this._cachedWomanPositions.positions, this._cachedWomanPositions.halfWidths);
    }
    this.invalidate();
    return level;
  }

  cycleThrustAnimation() {
    const cur = this.state.thrustAnim ? (this.state.thrustSpeed || 2) : 0;
    const next = cur >= 3 ? 0 : cur + 1;
    return this.setThrustAnimation(next);
  }

  syncAnimButton(btn, speedLevel) {
    syncThrustAnimButton(btn, speedLevel, this.t);
  }

  setShowPubicWall(flag) {
    if (this.state.showWoman) return;
    this.state.showPubicWall = Boolean(flag);
    this.updateAllActors();
  }

  setShowLabels(flag) {
    this.state.showLabels = Boolean(flag);
    this._updateHudOverlay();
  }

  setShowDetails(flag) {
    this.state.showDetails = Boolean(flag);
    if (this.state.showDetails && !this.state.showLabels) {
      this.state.showLabels = true;
    }
    this._updateHudOverlay();
  }

  setUnit(unit) {
    this.state.unit = unit === 'in' ? 'in' : 'cm';
    this.updateAllActors();
    this._updateHudOverlay();
  }

  setActive(active) {
    this.state.active = Boolean(active);
    if (this.state.active) {
      this._onResize();
      this.invalidate();
    }
  }

  setPresetCamera(presetName, animate = true) {
    if (presetName === 'pov') {
      presetName = 'top';
    }
    this.state.activeCam = presetName;

    const firstKey = this.actorKeys[0];
    const firstWoman = this.womanInstances[0]?.root;
    const penX = this.state.showWoman
      ? (firstWoman?.position?.x ?? (this.actors[firstKey]?.root?.position?.x ?? 0))
      : 0;
    const penY = this.state.showWoman
      ? (firstWoman?.position?.y ?? -5)
      : -8;
    const penZ = 82;

    let pos, target;
    if (this.state.showWoman) {
      const spanX = this._totalSpanX || 0;
      const distFactor = (!this.state.multiMode && !this.state.singleMode && this.state.layout !== 'ghost')
        ? Math.max(1.0, Math.min(1.45, (spanX + 540) / 720))
        : 1.0;
      const sideDist = 540 * distFactor;
      const tqX = 390 * distFactor;
      const tqY = 175 * distFactor;
      const frontZ = 820;
      const topHeight = 760 * distFactor;
      const topTargetZ = 165;
      const topOffsetZ = Math.max(14, topHeight * 0.035);

      switch (presetName) {
        case 'sideA':
          target = new THREE.Vector3(penX, penY, penZ);
          pos = new THREE.Vector3(penX - sideDist, penY + 18, penZ + 35);
          break;
        case 'threequarterA':
          target = new THREE.Vector3(penX, penY, penZ);
          pos = new THREE.Vector3(penX - tqX, penY + tqY, 540);
          break;
        case 'front':
          target = new THREE.Vector3(penX, penY, penZ);
          pos = new THREE.Vector3(penX, penY + 35, frontZ);
          break;
        case 'sideB':
          target = new THREE.Vector3(penX, penY, penZ);
          pos = new THREE.Vector3(penX + sideDist, penY + 18, penZ + 35);
          break;
        case 'top':
          target = new THREE.Vector3(penX, penY, topTargetZ);
          pos = new THREE.Vector3(penX, topHeight, topTargetZ - topOffsetZ);
          break;
        case 'bottom':
          target = new THREE.Vector3(penX, penY, penZ);
          pos = new THREE.Vector3(penX, -324, penZ - 58);
          break;
        case 'threequarterB':
        default:
          target = new THREE.Vector3(penX, penY, penZ);
          pos = new THREE.Vector3(penX + tqX, penY + tqY, 540);
          break;
      }
    } else if (this.state.multiMode) {
      let maxLen = 145;
      this.actorKeys.forEach((k) => {
        maxLen = Math.max(maxLen, this.actors[k]?.currentMetrics?.length || 145);
      });
      const spanX = this._totalSpanX || 650;
      const midZ = maxLen * 0.48;
      const distScale = Math.max(1.0, maxLen / 175);
      const multiDist = Math.max(380 * distScale, spanX * 1.18);
      const topTargetZ = midZ + 42;
      const topHeight = Math.max(360 * distScale, spanX * 1.05);
      const topOffsetZ = Math.max(14, topHeight * 0.035);

      switch (presetName) {
        case 'sideA':
          target = new THREE.Vector3(0, 22, midZ);
          pos = new THREE.Vector3(-(spanX * 0.5 + 360 * distScale), 26, midZ);
          break;
        case 'threequarterA':
          target = new THREE.Vector3(0, 30, midZ);
          pos = new THREE.Vector3(-multiDist * 0.58, multiDist * 0.34, midZ + multiDist * 0.82);
          break;
        case 'front':
          target = new THREE.Vector3(0, 30, midZ);
          pos = new THREE.Vector3(0, 36, midZ + Math.max(maxLen * 0.6 + 280, spanX * 1.22));
          break;
        case 'sideB':
          target = new THREE.Vector3(0, 22, midZ);
          pos = new THREE.Vector3(spanX * 0.5 + 360 * distScale, 26, midZ);
          break;
        case 'top':
          target = new THREE.Vector3(0, -8, topTargetZ);
          pos = new THREE.Vector3(0, topHeight, topTargetZ - topOffsetZ);
          break;
        case 'bottom':
          target = new THREE.Vector3(0, -8, midZ);
          pos = new THREE.Vector3(0, -324, midZ - 65);
          break;
        case 'threequarterB':
        default:
          target = new THREE.Vector3(0, 30, midZ);
          pos = new THREE.Vector3(multiDist * 0.58, multiDist * 0.34, midZ + multiDist * 0.82);
          break;
      }
    } else {
      const mA = this.actors.A?.currentMetrics || { length: 152 };
      const mB = this.actors.B?.currentMetrics || { length: 159 };
      const maxLen = this.state.singleMode ? Math.max(mA.length, 130) : Math.max(mA.length, mB.length, 130);
      const spanX = this._totalSpanX || 0;
      const midZ = maxLen * 0.48;
      const distScale = this.state.singleMode
        ? Math.max(0.95, maxLen / 178)
        : Math.max(1.06, maxLen / 170, spanX / 150);
      const targetY = 22;
      const topTargetZ = midZ + 34;
      const topHeight = Math.max(380 * distScale, spanX * 1.4);
      const topOffsetZ = Math.max(14, topHeight * 0.035);

      switch (presetName) {
        case 'sideA':
          target = new THREE.Vector3(0, targetY, midZ);
          pos = new THREE.Vector3(-340 * distScale, targetY + 12, midZ);
          break;
        case 'threequarterA':
          target = new THREE.Vector3(0, targetY, midZ);
          pos = new THREE.Vector3(-195 * distScale, targetY + 80 * distScale, maxLen + 175 * distScale);
          break;
        case 'front':
          target = new THREE.Vector3(0, targetY, midZ);
          pos = new THREE.Vector3(0, targetY + 10, maxLen + 265 * distScale);
          break;
        case 'sideB':
          target = new THREE.Vector3(0, targetY, midZ);
          pos = new THREE.Vector3(340 * distScale, targetY + 12, midZ);
          break;
        case 'top':
          target = new THREE.Vector3(0, -8, topTargetZ);
          pos = new THREE.Vector3(0, topHeight, topTargetZ - topOffsetZ);
          break;
        case 'bottom':
          target = new THREE.Vector3(0, -8, midZ);
          pos = new THREE.Vector3(0, -324, midZ - 45);
          break;
        case 'threequarterB':
        default:
          target = new THREE.Vector3(0, targetY, midZ);
          pos = new THREE.Vector3(195 * distScale, targetY + 80 * distScale, maxLen + 175 * distScale);
          break;
      }
    }

    if (!animate) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      this._updatePubicWallOpacity();
      this.invalidate();
      return;
    }

    this.camAnim = {
      startTime: performance.now(),
      duration: 450,
      fromPos: this.camera.position.clone(),
      toPos: pos,
      fromTarget: this.controls.target.clone(),
      toTarget: target,
    };
    this.invalidate();
  }

  _updatePubicWallOpacity() {
    if (!this.pubicWall) return false;
    const targetOpacity = this.camera.position.z < 15 ? 0.16 : 1.0;
    if (Math.abs(this.pubicWall.material.opacity - targetOpacity) > 0.01) {
      this.pubicWall.material.opacity = targetOpacity;
      return true;
    }
    return false;
  }

  invalidate() {
    if (this.isDestroyed || !this.state.active) return;
    this.needsRender = true;
    if (!this.rafRunning) {
      this.rafRunning = true;
      if (this.onGpuState) this.onGpuState(true);
      this._rafId = requestAnimationFrame((t) => this._tick(t));
    }
  }

  _tick(now) {
    if (this.isDestroyed || !this.state.active) {
      this.rafRunning = false;
      if (this.onGpuState) this.onGpuState(false);
      return;
    }

    let keepGoing = false;

    if (this.camAnim) {
      const p = Math.min(1, (now - this.camAnim.startTime) / this.camAnim.duration);
      const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      this.camera.position.lerpVectors(this.camAnim.fromPos, this.camAnim.toPos, ease);
      this.controls.target.lerpVectors(this.camAnim.fromTarget, this.camAnim.toTarget, ease);
      if (p < 1) keepGoing = true;
      else this.camAnim = null;
      this.needsRender = true;
    }

    let dirtyActors = false;
    if (this.physicsAnim) {
      const p = Math.min(1, (now - this.physicsAnim.startTime) / this.physicsAnim.duration);
      const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      this.state.physicsValue = THREE.MathUtils.lerp(this.physicsAnim.from, this.physicsAnim.to, ease);
      dirtyActors = true;
      if (p < 1) keepGoing = true;
      else this.physicsAnim = null;
      this.needsRender = true;
    }

    this.actorKeys.forEach((k) => {
      const mAnim = this.modelMorphAnims[k];
      if (mAnim) {
        const p = Math.min(1, (now - mAnim.startTime) / mAnim.duration);
        const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
        this.displaySnapshots[k] = this._lerpParamSnapshots(mAnim.from, mAnim.to, ease);
        dirtyActors = true;
        if (p < 1) {
          keepGoing = true;
        } else {
          const cb = mAnim.onComplete;
          this.modelMorphAnims[k] = null;
          if (cb) cb();
        }
      }

      const anim = this.arousalAnims[k];
      if (anim) {
        const p = Math.min(1, (now - anim.startTime) / anim.duration);
        const ease = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
        this._setActorArousal(k, THREE.MathUtils.lerp(anim.from, anim.to, ease));
        dirtyActors = true;
        if (p < 1) {
          keepGoing = true;
        } else {
          const cb = anim.onComplete;
          this.arousalAnims[k] = null;
          if (cb) cb();
        }
      }
    });

    if (dirtyActors) {
      this.updateAllActors();
      this.needsRender = true;
    }

    if (this.state.thrustAnim && this.state.showWoman && this._cachedWomanPositions) {
      this._syncWomanInstances(this._cachedWomanPositions.positions, this._cachedWomanPositions.halfWidths, now);
      keepGoing = true;
      this.needsRender = true;
    }

    const prevCamPos = this.camera.position.clone();
    const prevTarget = this.controls.target.clone();
    this.controls.update();
    if (
      prevCamPos.distanceToSquared(this.camera.position) > 1e-6 ||
      prevTarget.distanceToSquared(this.controls.target) > 1e-6
    ) {
      keepGoing = true;
      this.needsRender = true;
    }

    if (this._updatePubicWallOpacity()) {
      this.needsRender = true;
    }

    if (this.needsRender) {
      this.renderer.render(this.scene, this.camera);
      this._updateHudOverlay();
      this.needsRender = false;
    }

    if (keepGoing) {
      this._rafId = requestAnimationFrame((t) => this._tick(t));
    } else {
      this.rafRunning = false;
      if (this.onGpuState) this.onGpuState(false);
    }
  }

  _initHudOverlay() {
    if (!this.stageWrap || this.hudOverlay) return;
    const overlay = document.createElement('div');
    overlay.className = 'c3d-labels-overlay';
    if (this.state.multiMode) {
      overlay.classList.add('is-multi');
    }

    const svgNs = 'http://www.w3.org/2000/svg';
    const linesSvg = document.createElementNS(svgNs, 'svg');
    linesSvg.setAttribute('class', 'c3d-hud-lines');
    overlay.appendChild(linesSvg);
    this.hudLinesSvg = linesSvg;

    this.actorKeys.forEach((k, idx) => {
      const roleCls = idx === 0 ? 'is-primary' : 'is-secondary';
      const card = document.createElement('div');
      card.className = `c3d-actor-hud ${roleCls}`;
      card.dataset.actorKey = k;
      card.innerHTML = '<div class="c3d-actor-hud-name"></div><div class="c3d-actor-hud-details"></div>';
      if (this.state.multiMode && idx >= 1) {
        card.addEventListener('click', (e) => {
          if (!this.state.showWoman) return;
          e.stopPropagation();
          this.setMultiWomanTarget(idx);
        });
      }
      overlay.appendChild(card);

      const makeSvgEl = (tag, cls) => {
        const el = document.createElementNS(svgNs, tag);
        el.setAttribute('class', cls);
        if (tag === 'circle') el.setAttribute('r', '2.5');
        linesSvg.appendChild(el);
        return el;
      };

      const makeDimPill = () => {
        const p = document.createElement('div');
        p.className = `c3d-dim-pill ${roleCls}`;
        p.innerHTML = '<span class="c3d-dim-dot"></span><span class="c3d-dim-text"></span>';
        p.style.display = 'none';
        overlay.appendChild(p);
        return p;
      };

      this.hudItems[k] = {
        el: card,
        nameEl: card.querySelector('.c3d-actor-hud-name'),
        detailsEl: card.querySelector('.c3d-actor-hud-details'),
        lineEl: makeSvgEl('line', `c3d-hud-line ${roleCls}`),
        dotEl: makeSvgEl('circle', `c3d-hud-dot ${roleCls}`),
        lenPill: makeDimPill(),
        girthPill: makeDimPill(),
        lenLineEl: makeSvgEl('line', `c3d-hud-line ${roleCls}`),
        lenDotEl: makeSvgEl('circle', `c3d-hud-dot ${roleCls}`),
        girthLineEl: makeSvgEl('line', `c3d-hud-line ${roleCls}`),
        girthDotEl: makeSvgEl('circle', `c3d-hud-dot ${roleCls}`),
      };
    });

    this.stageWrap.appendChild(overlay);
    this.hudOverlay = overlay;
  }

  _getActorDisplayName(key, idx) {
    if (this.actorLabels[key]) return this.actorLabels[key];
    const m = this.models[key];
    if (m?.title) return m.title;
    if (m?.name) return m.name;
    if (this.state.multiMode) return idx === 0 ? this.t('Vous') : `#${idx}`;
    return idx === 0 ? this.t('Votre pénis') : this.t('Pénis à comparer');
  }

  _updateHudOverlay() {
    if (!this.hudOverlay || !this.isLoaded) return;
    const showCards = this.state.showLabels || this.state.showDetails;
    const showDims = Boolean(this.state.showRuler);
    const showAny = showCards || showDims;
    this.hudOverlay.style.display = showAny ? 'block' : 'none';
    const isMultiPick = Boolean(this.state.multiMode && this.state.showWoman);
    this.hudOverlay.classList.toggle('is-multi-woman-pick', isMultiPick);
    if (!showAny) return;

    const w = this.stageWrap.clientWidth;
    const h = this.stageWrap.clientHeight;
    if (!w || !h) return;

    const isIn = this.state.unit === 'in';
    const fmtLen = (mm) => (isIn ? `${(mm / 25.4).toFixed(1)}"` : `${(mm / 10).toFixed(1)} cm`);
    const fmtVol = (cm3) => (isIn ? `${(cm3 * 0.0610237).toFixed(1)} in³` : `${cm3} cm³`);
    const fmtDiff = (val, base) => {
      const pct = Math.round(((val - base) / Math.max(1, base)) * 100);
      if (pct === 0) return '<span class="hud-diff eq">=</span>';
      const sign = pct > 0 ? '+' : '';
      return `<span class="hud-diff ${pct > 0 ? 'pos' : 'neg'}">${sign}${pct}%</span>`;
    };

    const refKey = this.actorKeys[0];
    const refMetrics = this.actors[refKey]?.currentMetrics || { length: 150, girth: 120, volume: 172 };
    const showDiffs = !this.state.singleMode;

    // Mise à jour DOM uniquement si texte/options ont changé
    this.actorKeys.forEach((k, idx) => {
      const item = this.hudItems[k];
      const actor = this.actors[k];
      if (!item || !actor) return;

      const name = this._getActorDisplayName(k, idx);
      const m = actor.currentMetrics;
      const contentKey = `${this.state.showLabels ? 1 : 0}|${this.state.showDetails ? 1 : 0}|${this.state.unit}|${name}|${Math.round(m.length)}|${Math.round(m.girth)}|${m.volume}|${Math.round(refMetrics.length)}|${Math.round(refMetrics.girth)}|${refMetrics.volume}`;

      if (this._lastHudContentKeys[k] !== contentKey) {
        this._lastHudContentKeys[k] = contentKey;
        item.nameEl.style.display = this.state.showLabels ? '' : 'none';
        item.nameEl.textContent = name;

        if (this.state.showDetails) {
          const isRef = idx === 0;
          item.detailsEl.style.display = 'block';
          item.detailsEl.innerHTML = [
            `<div><span>${this.t('Long.')}</span> <b>${fmtLen(m.length)}</b>${showDiffs && !isRef ? fmtDiff(m.length, refMetrics.length) : ''}</div>`,
            `<div><span>${this.t('Circonf.')}</span> <b>${fmtLen(m.girth)}</b>${showDiffs && !isRef ? fmtDiff(m.girth, refMetrics.girth) : ''}</div>`,
            `<div><span>${this.t('Volume')}</span> <b>${fmtVol(m.volume)}</b>${showDiffs && !isRef ? fmtDiff(m.volume, refMetrics.volume) : ''}</div>`,
          ].join('');
        } else {
          item.detailsEl.style.display = 'none';
          item.detailsEl.innerHTML = '';
        }
      }
    });

    // Projection 3D -> 2D et boîte englobante écran des pénis pour éviter tout chevauchement
    this.camera.updateMatrixWorld();
    const proj = this._projVec;
    let globalMinY = h;
    let globalMaxY = 0;
    const entries = [];

    const maxCardW = this.state.multiMode
      ? Math.max(66, Math.floor((w - 16) / this.actorKeys.length) - 4)
      : Math.min(185, Math.floor((w - 24) / Math.max(1, this.actorKeys.length)) - 8);

    this.actorKeys.forEach((k, idx) => {
      const actor = this.actors[k];
      const item = this.hudItems[k];
      if (!actor || !item) return;

      item.el.style.maxWidth = `${maxCardW}px`;
      item.el.classList.toggle(
        'is-woman-target',
        Boolean(this.state.multiMode && this.state.showWoman && idx === this.state.multiWomanTargetIdx)
      );

      const rx = actor.root.position.x;
      const hp = actor._hudParams;
      let aMinY = h;
      let aMaxY = 0;
      let topPtX = w * 0.5;
      let botPtX = w * 0.5;

      const samplePt = (wx, wy, wz) => {
        proj.set(wx, wy, wz).project(this.camera);
        if (proj.z >= -1 && proj.z <= 1) {
          const sx = (proj.x * 0.5 + 0.5) * w;
          const sy = (-proj.y * 0.5 + 0.5) * h;
          if (sy < aMinY) {
            aMinY = sy;
            topPtX = sx;
          }
          if (sy > aMaxY) {
            aMaxY = sy;
            botPtX = sx;
          }
        }
      };

      if (hp) {
        const rMm = hp.radiusMm;
        samplePt(rx, 26, 0);
        samplePt(rx, -52 * hp.bUser, 0);
        for (let f = 0; f <= 4; f++) {
          const s = (hp.curLenM * f) / 4;
          const { position } = computeSpinePointAndTangent(
            s, hp.curLenM, hp.smoothT, hp.erectRad, hp.latCurveRad, hp.vertCurveRad, hp.phys, hp.flaccidArchM
          );
          const wx = rx + position.x * 1000;
          const wy = position.y * 1000;
          const wz = position.z * 1000;
          samplePt(wx, wy + rMm, wz);
          samplePt(wx, wy - rMm, wz);
        }
        if (this.state.showWoman && (!this.state.multiMode || idx === 0 || idx === this.state.multiWomanTargetIdx)) {
          samplePt(rx, 240, 520);
        }
      } else {
        samplePt(rx, 26, 0);
        samplePt(rx, -40, 100);
      }

      if (aMinY < globalMinY) globalMinY = aMinY;
      if (aMaxY > globalMaxY) globalMaxY = aMaxY;

      const anchorZ = hp ? Math.min(90, hp.curLenM * 350) : 40;
      proj.set(rx, 14, anchorZ).project(this.camera);
      const anchorX = (proj.x * 0.5 + 0.5) * w;

      entries.push({
        idx,
        item,
        el: item.el,
        anchorX,
        topPtX,
        botPtX,
        aMinY,
        aMaxY,
        cw: item.el.offsetWidth || 90,
        ch: item.el.offsetHeight || 28,
      });
    });

    if (entries.length === 0) return;

    const maxCardH = Math.max(...entries.map((e) => e.ch));
    const targetY = globalMinY - maxCardH - 16;

    // Ordre strict (0..N-1 ou inversé N-1..0) avec hystérésis pour éviter tout mélange
    const camRightX = this.camera.matrixWorld.elements[0];
    if (this._hudReversedOrder === undefined) {
      this._hudReversedOrder = camRightX < 0;
    } else if (!this._hudReversedOrder && camRightX < -0.08) {
      this._hudReversedOrder = true;
    } else if (this._hudReversedOrder && camRightX > 0.08) {
      this._hudReversedOrder = false;
    }
    const ordered = this._hudReversedOrder ? [...entries].reverse() : entries;

    // Espacement symétrique minimal : ne comprime jamais les pénis hors-champ quand on zoome
    const hGap = ordered.length > 4 ? 5 : 10;
    const n = ordered.length;
    const desired = ordered.map((e) => e.anchorX);

    const rightPass = [...desired];
    for (let i = 1; i < n; i++) {
      const minStep = (ordered[i - 1].cw + ordered[i].cw) * 0.5 + hGap;
      if (rightPass[i] < rightPass[i - 1] + minStep) {
        rightPass[i] = rightPass[i - 1] + minStep;
      }
    }

    const leftPass = [...desired];
    for (let i = n - 2; i >= 0; i--) {
      const minStep = (ordered[i].cw + ordered[i + 1].cw) * 0.5 + hGap;
      if (leftPass[i] > leftPass[i + 1] - minStep) {
        leftPass[i] = leftPass[i + 1] - minStep;
      }
    }

    ordered.forEach((e, i) => {
      e.centerX = 0.5 * (leftPass[i] + rightPass[i]);
    });

    const totalGroupW = ordered.reduce((acc, e) => acc + e.cw, 0) + Math.max(0, n - 1) * hGap;
    const minAnchor = Math.min(...desired);
    const maxAnchor = Math.max(...desired);
    const pad = 6;
    if (totalGroupW <= w - pad * 2 && minAnchor >= pad && maxAnchor <= w - pad) {
      const firstLeft = ordered[0].centerX - ordered[0].cw * 0.5;
      const lastRight = ordered[n - 1].centerX + ordered[n - 1].cw * 0.5;
      let shift = 0;
      if (firstLeft < pad) shift = pad - firstLeft;
      else if (lastRight > w - pad) shift = (w - pad) - lastRight;
      if (shift !== 0) {
        ordered.forEach((e) => {
          e.centerX += shift;
        });
      }
    }

    const placedRects = [];

    if (showCards && entries.length > 0) {
      ordered.forEach((e) => {
        e.el.style.display = '';
        const left = e.centerX - e.cw * 0.5;
        e.el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(targetY)}px, 0)`;
        placedRects.push({ left, top: targetY, right: left + e.cw, bottom: targetY + e.ch });

        const { lineEl, dotEl } = e.item;
        if (lineEl && dotEl) {
          const lineStartY = targetY + e.ch;
          const lineEndY = e.aMinY - 6;
          const inViewH = left + e.cw >= -20 && left <= w + 20;
          if (inViewH && lineEndY > lineStartY + 4 && lineStartY < h && lineEndY > 0) {
            lineEl.style.display = '';
            dotEl.style.display = '';
            lineEl.setAttribute('x1', String(Math.round(e.centerX)));
            lineEl.setAttribute('y1', String(Math.round(lineStartY)));
            lineEl.setAttribute('x2', String(Math.round(e.topPtX)));
            lineEl.setAttribute('y2', String(Math.round(lineEndY)));
            dotEl.setAttribute('cx', String(Math.round(e.topPtX)));
            dotEl.setAttribute('cy', String(Math.round(lineEndY)));
          } else {
            lineEl.style.display = 'none';
            dotEl.style.display = 'none';
          }
        }
      });
    } else {
      ordered.forEach((e) => {
        e.el.style.display = 'none';
        if (e.item.lineEl) e.item.lineEl.style.display = 'none';
        if (e.item.dotEl) e.item.dotEl.style.display = 'none';
      });
    }

    this._updateDimHudPills(showDims, w, h, proj, placedRects);
  }

  /**
   * Masque les pastilles chiffrées de cotes en overlay HTML (les valeurs sont déjà dans Détails).
   */
  _updateDimHudPills() {
    this.actorKeys.forEach((k) => {
      const item = this.hudItems[k];
      if (!item) return;
      item.lenPill.style.display = 'none';
      item.girthPill.style.display = 'none';
      item.lenLineEl.style.display = 'none';
      item.lenDotEl.style.display = 'none';
      item.girthLineEl.style.display = 'none';
      item.girthDotEl.style.display = 'none';
    });
  }

  destroy() {
    this.isDestroyed = true;
    if (this._onCanvasPointerDown) {
      this.canvas?.removeEventListener('pointerdown', this._onCanvasPointerDown);
    }
    if (this._onCanvasPointerMove) {
      this.canvas?.removeEventListener('pointermove', this._onCanvasPointerMove);
    }
    if (this._onCanvasPointerLeave) {
      this.canvas?.removeEventListener('pointerleave', this._onCanvasPointerLeave);
    }
    if (this._onCanvasPointerUp) {
      this.canvas?.removeEventListener('pointerup', this._onCanvasPointerUp);
    }
    if (this._rafId) cancelAnimationFrame(this._rafId);
    if (this._resizeObserver) this._resizeObserver.disconnect();
    if (this._themeHandler) {
      window.removeEventListener('sizeThemeChanged', this._themeHandler);
      this._themeHandler = null;
    }
    if (this._fsHandler) {
      document.removeEventListener('fullscreenchange', this._fsHandler);
      document.removeEventListener('webkitfullscreenchange', this._fsHandler);
    }
    if (this.controls) this.controls.dispose();
    if (this.masksTex) this.masksTex.dispose();
    if (this.hudOverlay && this.hudOverlay.parentNode) {
      this.hudOverlay.parentNode.removeChild(this.hudOverlay);
    }
    this.scene?.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => m?.dispose?.());
      }
    });
    if (this.renderer) this.renderer.dispose();
  }
}
