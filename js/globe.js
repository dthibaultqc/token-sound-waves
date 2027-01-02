import * as THREE from "./vendor/three.module.min.js";

const CYAN = new THREE.Color("#78e6ff");
const CYAN_HI = new THREE.Color("#bef5ff");

const vertexShader = `
  varying vec2 vUv;
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;
  void main() {
    vUv = uv;
    vLocalPos = position;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const backFragmentShader = `
  uniform sampler2D uMap;
  uniform sampler2D uMapNext;
  uniform float uMix;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vLocalPos;

  void main() {
    vec3 tex = mix(texture2D(uMap, vUv).rgb, texture2D(uMapNext, vUv).rgb, uMix);
    float lum = dot(tex, vec3(0.299, 0.587, 0.114));
    vec3 lifted = pow(max(tex, vec3(0.0)), vec3(0.84)) * 1.12;
    vec3 cyan = vec3(0.47, 0.90, 1.0);
    vec3 col = mix(lifted * 0.7, lifted * 0.45 + cyan * (0.24 + lum * 0.30), 0.55);
    float scan = 0.93 + 0.07 * sin(vLocalPos.y * 150.0 + uTime * 2.0);
    col *= scan;
    float bottomGlow = smoothstep(0.05, -1.0, vLocalPos.y);
    col += cyan * bottomGlow * 0.24;
    float alpha = mix(0.12, 0.26, lum) * (0.85 + 0.15 * bottomGlow);
    gl_FragColor = vec4(col, alpha);
  }
`;

const frontFragmentShader = `
  uniform sampler2D uMap;
  uniform sampler2D uMapNext;
  uniform float uMix;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(vViewDir);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.5);
    float tightRim = pow(1.0 - ndotv, 5.2);

    vec3 tex = mix(texture2D(uMap, vUv).rgb, texture2D(uMapNext, vUv).rgb, uMix);
    float lum = dot(tex, vec3(0.299, 0.587, 0.114));
    vec3 boosted = pow(max(tex, vec3(0.0)), vec3(0.82)) * 1.22;
    // Dark armour and night scenes stay readable through the glass.
    float shadow = 1.0 - smoothstep(0.03, 0.54, lum);
    boosted += tex * shadow * 1.12;
    boosted += vec3(0.03, 0.05, 0.07) * shadow * smoothstep(0.02, 0.18, lum);

    vec3 cyan = vec3(0.47, 0.90, 1.0);
    vec3 cyanHi = vec3(0.76, 0.97, 1.0);
    float bottomLight = smoothstep(0.25, -1.0, vLocalPos.y);

    vec3 col = boosted;
    col += cyan * fresnel * 0.90;
    col += cyanHi * tightRim * 0.95;
    col += cyan * bottomLight * 0.28;

    vec3 L = normalize(vec3(-0.42, 0.68, 0.85));
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 40.0);
    col += cyanHi * spec * 0.24;

    float scan = 0.945 + 0.055 * sin(vLocalPos.y * 170.0 - uTime * 2.5);
    col *= scan;

    // Empty globe stays glassy; cover art stays dense enough to read.
    float art = smoothstep(0.03, 0.22, lum);
    float baseAlpha = mix(0.54, 0.88, art);
    float alpha = clamp(baseAlpha + fresnel * 0.32 + tightRim * 0.20 + bottomLight * 0.08, 0.0, 0.95);
    gl_FragColor = vec4(col, alpha);
  }
`;

function createGlowTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(256, 256, 130, 256, 256, 256);
  g.addColorStop(0.0, "rgba(120, 230, 255, 0.22)");
  g.addColorStop(0.52, "rgba(120, 230, 255, 0.14)");
  g.addColorStop(0.75, "rgba(120, 230, 255, 0.05)");
  g.addColorStop(1.0, "rgba(120, 230, 255, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function mobileLayout() {
  return window.matchMedia("(max-width: 820px), (max-aspect-ratio: 3/4)").matches;
}

function webglAvailable() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

const api = {
  active: false,
  host: null,
  canvas: null,
  renderer: null,
  scene: null,
  camera: null,
  group: null,
  uniforms: null,
  textures: new Map(),
  loader: null,
  albumKey: "",
  albumRequest: 0,
  yaw: -Math.PI / 2,
  tilt: 0.08,
  dragging: false,
  dragged: false,
  lastX: 0,
  lastY: 0,
  spinAt: 0,
  raf: 0,
  prev: 0,
  paused: false,
  reduceMotion: false,
  fadeFrom: 0,
  fading: false,
  onActivate: null,
  onFallback: null,
  lost: false,
};

function textureUrl(album) {
  if (album && album.globe) return album.globe;
  const cover = (album && album.cover) || "";
  return cover.replace(/cover\.jpg$/i, "globe.webp");
}

function configureTexture(texture, renderer) {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.needsUpdate = true;
  return texture;
}

function loadTexture(url) {
  if (api.textures.has(url)) return api.textures.get(url);
  const pending = new Promise((resolve, reject) => {
    api.loader.load(url, (texture) => resolve(configureTexture(texture, api.renderer)), undefined, reject);
  });
  api.textures.set(url, pending);
  return pending;
}

function resize() {
  if (!api.renderer || !api.host) return;
  const rect = (api.canvas || api.host).getBoundingClientRect();
  const size = Math.max(128, Math.round(Math.min(rect.width, rect.height) || 280));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  api.renderer.setPixelRatio(dpr);
  api.renderer.setSize(size, size, false);
  api.camera.aspect = 1;
  api.camera.updateProjectionMatrix();
  renderOnce();
}

function renderOnce() {
  if (!api.renderer || api.lost) return;
  api.renderer.render(api.scene, api.camera);
}

function shouldRun() {
  return api.active && !api.paused && !api.lost && !document.hidden;
}

function tick(now) {
  api.raf = 0;
  if (!shouldRun()) return;
  if (!api.prev) api.prev = now;
  const dt = Math.min(0.05, (now - api.prev) / 1000);
  api.prev = now;
  if (api.fading) {
    const t = Math.min(1, (now - api.fadeFrom) / 420);
    api.uniforms.uMix.value = t;
    if (t >= 1) {
      api.uniforms.uMap.value = api.uniforms.uMapNext.value;
      api.uniforms.uMix.value = 0;
      api.fading = false;
    }
  }
  if (!api.dragging && !api.reduceMotion && now >= api.spinAt) {
    api.yaw += dt * 0.32;
  }
  api.group.rotation.y = api.yaw;
  api.group.rotation.x = api.tilt;
  api.uniforms.uTime.value = now / 1000;
  renderOnce();
  api.raf = requestAnimationFrame(tick);
}

function startLoop() {
  if (!shouldRun() || api.raf) return;
  api.prev = 0;
  api.raf = requestAnimationFrame(tick);
}

function stopLoop() {
  if (api.raf) cancelAnimationFrame(api.raf);
  api.raf = 0;
  api.prev = 0;
}

function bindPointer(canvas) {
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button != null && event.button !== 0) return;
    api.dragging = true;
    api.dragged = false;
    api.lastX = event.clientX;
    api.lastY = event.clientY;
    canvas.classList.add("is-dragging");
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!api.dragging) return;
    const dx = event.clientX - api.lastX;
    const dy = event.clientY - api.lastY;
    if (Math.abs(dx) + Math.abs(dy) > 3) api.dragged = true;
    api.yaw += dx * 0.008;
    api.tilt = Math.max(-0.42, Math.min(0.42, api.tilt - dy * 0.005));
    api.lastX = event.clientX;
    api.lastY = event.clientY;
    if (api.paused || api.reduceMotion) {
      api.group.rotation.y = api.yaw;
      api.group.rotation.x = api.tilt;
      renderOnce();
    }
  });
  const endDrag = (event) => {
    if (!api.dragging) return;
    api.dragging = false;
    canvas.classList.remove("is-dragging");
    api.spinAt = performance.now() + 700;
    if (!api.dragged && api.onActivate) api.onActivate();
    api.dragged = false;
    if (event && canvas.hasPointerCapture && canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
}

function fallback(reason) {
  if (!api.active && api.lost) return;
  api.lost = true;
  api.active = false;
  stopLoop();
  if (api.host) api.host.classList.remove("is-globe");
  if (api.canvas && api.canvas.parentNode) api.canvas.parentNode.removeChild(api.canvas);
  if (api.onFallback) api.onFallback(reason);
}

async function setAlbum(album, instant) {
  if (!api.active || !album) return;
  const url = textureUrl(album);
  if (!url) return;
  if (url === api.albumKey) {
    api.albumRequest += 1;
    return;
  }
  const request = ++api.albumRequest;
  const texture = await loadTexture(url);
  if (!api.active || request !== api.albumRequest) return;
  if (!api.albumKey || instant || api.reduceMotion) {
    api.uniforms.uMap.value = texture;
    api.uniforms.uMapNext.value = texture;
    api.uniforms.uMix.value = 0;
    api.fading = false;
  } else {
    api.uniforms.uMapNext.value = texture;
    api.uniforms.uMix.value = 0;
    api.fadeFrom = performance.now();
    api.fading = true;
  }
  api.albumKey = url;
  renderOnce();
  startLoop();
}

async function preload(albums) {
  if (!api.loader) return;
  await Promise.all((albums || []).map((album) => loadTexture(textureUrl(album)).catch(() => null)));
}

function setPaused(paused) {
  api.paused = Boolean(paused);
  if (api.paused) {
    stopLoop();
    renderOnce();
  } else {
    startLoop();
  }
}

async function start(host, options) {
  api.onActivate = options && options.onActivate;
  api.onFallback = options && options.onFallback;
  api.reduceMotion = Boolean(options && options.reduceMotion);
  if (!host || !webglAvailable()) return false;

  const canvas = document.createElement("canvas");
  canvas.className = "holo-globe";
  canvas.setAttribute("aria-label", (options && options.label) || "Globe holographique");
  host.appendChild(canvas);
  host.classList.add("is-globe");

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !mobileLayout(),
      alpha: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "low-power",
    });
  } catch {
    host.classList.remove("is-globe");
    canvas.remove();
    return false;
  }
  if (!renderer.getContext()) {
    host.classList.remove("is-globe");
    canvas.remove();
    return false;
  }

  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(0, 0.05, 4.55);
  camera.lookAt(0, 0, 0);

  const mobile = mobileLayout();
  const segments = mobile ? 48 : 80;
  const rings = mobile ? 32 : 56;
  const geometry = new THREE.SphereGeometry(1, segments, rings);
  const placeholder = new THREE.DataTexture(new Uint8Array([8, 12, 18, 255]), 1, 1);
  placeholder.needsUpdate = true;

  const uniforms = {
    uMap: { value: placeholder },
    uMapNext: { value: placeholder },
    uMix: { value: 0 },
    uTime: { value: 0 },
  };

  const group = new THREE.Group();
  const backMat = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader: backFragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
  });
  const frontMat = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader: frontFragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  const backMesh = new THREE.Mesh(geometry, backMat);
  const frontMesh = new THREE.Mesh(geometry, frontMat);
  backMesh.renderOrder = 1;
  frontMesh.renderOrder = 2;
  group.add(backMesh);
  group.add(frontMesh);
  group.rotation.y = api.yaw;
  group.rotation.x = api.tilt;
  scene.add(group);

  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: createGlowTexture(),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  glow.scale.set(2.7, 2.7, 1);
  glow.position.set(0, -0.02, -0.2);
  scene.add(glow);

  api.active = true;
  api.lost = false;
  api.host = host;
  api.canvas = canvas;
  api.renderer = renderer;
  api.scene = scene;
  api.camera = camera;
  api.group = group;
  api.uniforms = uniforms;
  api.loader = new THREE.TextureLoader();
  api.albumKey = "";

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    fallback("context");
  });

  bindPointer(canvas);
  resize();
  startLoop();
  void CYAN;
  void CYAN_HI;
  return true;
}

window.HoloGlobe = {
  start,
  setAlbum,
  preload,
  resize,
  setPaused,
  isActive: () => api.active,
  textureUrl,
};

window.dispatchEvent(new Event("hologlobe-ready"));
