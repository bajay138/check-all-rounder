import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { FeatureKey, ScoredRecord } from '../types/telemetry';

interface TelemetryScene3DProps {
  scored: ScoredRecord[];
  selectedChannel: FeatureKey;
  onSelectChannel: (ch: FeatureKey) => void;
  status: 'nominal' | 'warning' | 'critical';
}

const CHANNEL_META: Array<{
  key: FeatureKey;
  label: string;
  lat: number;
  lon: number;
  normalize: (r: ScoredRecord['record']) => number;
  baseColor: number;
}> = [
  {
    key: 'cpu_usage',
    label: 'CPU',
    lat: 37.7,
    lon: -122.4,
    normalize: (r) => Math.min(1, Math.max(0.08, r.cpu_usage / 100)),
    baseColor: 0xfbbf24,
  },
  {
    key: 'memory_usage',
    label: 'MEM',
    lat: 51.5,
    lon: -0.1,
    normalize: (r) => Math.min(1, Math.max(0.08, r.memory_usage / 100)),
    baseColor: 0xfde68a,
  },
  {
    key: 'latency_ms',
    label: 'LAT',
    lat: 35.6,
    lon: 139.7,
    normalize: (r) => Math.min(1, Math.max(0.08, r.latency_ms / 320)),
    baseColor: 0xf59e0b,
  },
  {
    key: 'temperature_c',
    label: 'TEMP',
    lat: 1.35,
    lon: 103.8,
    normalize: (r) => Math.min(1, Math.max(0.08, (r.temperature_c - 20) / 80)),
    baseColor: 0xfef08a,
  },
  {
    key: 'packet_loss',
    label: 'LOSS',
    lat: -23.5,
    lon: -46.6,
    normalize: (r) => Math.min(1, Math.max(0.08, r.packet_loss / 25)),
    baseColor: 0xfef3c7,
  },
  {
    key: 'throughput_rps',
    label: 'RPS',
    lat: 50.1,
    lon: 8.6,
    normalize: (r) => Math.min(1, Math.max(0.08, r.throughput_rps / 650)),
    baseColor: 0xfbbf24,
  },
];

// Wide centered hero camera so Earth and all elliptical binary rings frame gracefully
const DEFAULT_CAMERA = {
  pos: [0, 1.8, 8.8] as [number, number, number],
  target: [0, 0, 0] as [number, number, number],
};

// Pre-allocated scratch math helpers (zero GC inside animation loop)
const _mat4 = new THREE.Matrix4();
const _vec3 = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _vec3C = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);
const _colorGold = new THREE.Color(0xfbbf24);
const _colorChampagne = new THREE.Color(0xfde68a);
const _colorAmber = new THREE.Color(0xf59e0b);
const _colorBright = new THREE.Color(0xfef08a);
const _tmpColor = new THREE.Color();

function latLonToVector3(latDeg: number, lonDeg: number, radius: number, out: THREE.Vector3) {
  const phi = THREE.MathUtils.degToRad(90 - latDeg);
  const theta = THREE.MathUtils.degToRad(lonDeg + 180);
  out.set(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
  return out;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createProceduralEarthTextures(): {
  colorMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 512;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = w;
  colorCanvas.height = h;
  const ctx = colorCanvas.getContext('2d')!;

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = w;
  emissiveCanvas.height = h;
  const eCtx = emissiveCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rCtx = roughCanvas.getContext('2d')!;

  // Deep obsidian ocean base
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, h);
  oceanGrad.addColorStop(0, '#0a0804');
  oceanGrad.addColorStop(0.5, '#030304');
  oceanGrad.addColorStop(1, '#0a0804');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, w, h);

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  // Smooth reflective dark ocean vs matte textured land
  rCtx.fillStyle = '#383838';
  rCtx.fillRect(0, 0, w, h);

  // Subtle gold lat/lon cartographic grid across ocean
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.14)';
  ctx.lineWidth = 1;
  eCtx.strokeStyle = 'rgba(217, 119, 6, 0.18)';
  eCtx.lineWidth = 1;
  for (let gx = 0; gx <= w; gx += w / 24) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
    eCtx.beginPath();
    eCtx.moveTo(gx, 0);
    eCtx.lineTo(gx, h);
    eCtx.stroke();
  }
  for (let gy = 0; gy <= h; gy += h / 12) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
    ctx.stroke();
    eCtx.beginPath();
    eCtx.moveTo(0, gy);
    eCtx.lineTo(w, gy);
    eCtx.stroke();
  }

  // World continent polygons (detailed silhouettes mapped to 1024x512)
  const continents: Array<Array<[number, number]>> = [
    // North America
    [
      [-168, 65], [-156, 71], [-136, 70], [-115, 70], [-95, 72], [-78, 65],
      [-64, 60], [-56, 51], [-66, 45], [-70, 42], [-76, 35], [-81, 25],
      [-84, 29], [-90, 29], [-97, 25], [-96, 19], [-88, 21], [-83, 10],
      [-86, 11], [-93, 14], [-105, 20], [-111, 28], [-118, 33], [-124, 42],
      [-125, 49], [-135, 56], [-146, 61], [-158, 56], [-166, 60],
    ],
    // Central America / Caribbean Islands hint
    [
      [-79, 22], [-74, 20], [-76, 19], [-81, 21],
    ],
    // South America
    [
      [-79, 10], [-72, 12], [-62, 10], [-50, 1], [-42, -3], [-35, -7],
      [-38, -14], [-40, -22], [-48, -26], [-54, -34], [-60, -39], [-66, -46],
      [-69, -55], [-74, -52], [-73, -38], [-71, -24], [-71, -17], [-81, -5],
      [-79, 2],
    ],
    // Europe
    [
      [-9, 37], [-9, 43], [-4, 48], [2, 51], [8, 54], [10, 57], [5, 61],
      [11, 66], [20, 70], [32, 69], [42, 66], [44, 56], [39, 47], [30, 46],
      [28, 41], [22, 38], [16, 40], [12, 44], [6, 43], [1, 41], [-5, 36],
    ],
    // UK
    [
      [-6, 50], [-5, 58], [-1, 58], [1, 52],
    ],
    // Africa
    [
      [-17, 15], [-16, 23], [-10, 32], [-5, 35], [10, 37], [12, 33],
      [20, 32], [32, 31], [38, 22], [43, 12], [51, 11], [47, 4], [41, -3],
      [40, -14], [35, -24], [28, -33], [18, -34], [14, -22], [12, -8],
      [9, 4], [2, 6], [-8, 5], [-14, 10],
    ],
    // Madagascar
    [
      [44, -25], [47, -14], [50, -14], [47, -25],
    ],
    // Asia
    [
      [35, 34], [42, 41], [44, 50], [52, 56], [60, 66], [78, 72], [105, 75],
      [130, 72], [156, 69], [174, 66], [162, 59], [156, 52], [142, 50],
      [138, 42], [128, 36], [122, 32], [120, 22], [110, 20], [108, 12],
      [103, 2], [99, 10], [95, 17], [88, 22], [80, 10], [76, 10], [72, 21],
      [66, 25], [58, 22], [52, 16], [46, 14], [42, 21], [36, 28],
    ],
    // Japan
    [
      [130, 31], [136, 35], [141, 41], [145, 44], [142, 38], [135, 33],
    ],
    // Indonesia / Maritime SE Asia
    [
      [96, 4], [105, -6], [115, -8], [109, -6], [102, 1],
    ],
    [
      [110, 1], [117, 6], [119, -2], [112, -3],
    ],
    // Australia
    [
      [114, -22], [123, -17], [132, -12], [141, -11], [148, -19], [153, -27],
      [150, -37], [141, -38], [133, -32], [123, -34], [115, -34], [113, -27],
    ],
    // New Zealand
    [
      [168, -46], [174, -40], [178, -37], [173, -44],
    ],
    // Greenland
    [
      [-52, 60], [-45, 68], [-42, 82], [-20, 81], [-19, 71], [-32, 65], [-44, 60],
    ],
  ];

  const lonToX = (lon: number) => ((lon + 180) / 360) * w;
  const latToY = (lat: number) => ((90 - lat) / 180) * h;

  const tracePoly = (context: CanvasRenderingContext2D, poly: Array<[number, number]>) => {
    context.beginPath();
    poly.forEach(([lon, lat], i) => {
      const x = lonToX(lon);
      const y = latToY(lat);
      if (i === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.closePath();
  };

  for (const poly of continents) {
    // Rich warm metallic gold landmass fill
    tracePoly(ctx, poly);
    ctx.fillStyle = '#3b290b';
    ctx.fill();
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 2.1;
    ctx.stroke();

    // Glowing illuminated gold continents on emissive map
    tracePoly(eCtx, poly);
    eCtx.fillStyle = '#7c5310';
    eCtx.fill();
    eCtx.save();
    eCtx.shadowColor = '#fbbf24';
    eCtx.shadowBlur = 10;
    eCtx.strokeStyle = '#fef08a';
    eCtx.lineWidth = 2.0;
    eCtx.stroke();
    eCtx.restore();

    tracePoly(rCtx, poly);
    rCtx.fillStyle = '#a8a8a8';
    rCtx.fill();
  }

  // Stippled illuminated golden city clusters inside continents
  const cityHubs: Array<[number, number, number]> = [
    [-122, 37, 10], [-118, 34, 9], [-87, 41, 10], [-74, 40, 14], [-80, 26, 7], [-99, 19, 8],
    [-46, -23, 9], [-58, -34, 8], [-70, -33, 6], [-77, -12, 6],
    [-0.1, 51.5, 13], [2.3, 48.8, 12], [8.6, 50.1, 11], [12.5, 41.9, 9], [37.6, 55.7, 11],
    [3.4, 6.5, 7], [31.2, 30.0, 9], [28.0, -26.2, 8], [36.8, -1.3, 6],
    [55.3, 25.2, 9], [72.8, 19.1, 11], [77.2, 28.6, 12], [80.2, 13.1, 9], [88.3, 22.6, 9],
    [103.8, 1.35, 9], [114.2, 22.3, 12], [121.5, 31.2, 13], [116.4, 39.9, 12], [139.7, 35.6, 13],
    [151.2, -33.8, 9], [144.9, -37.8, 7],
  ];

  const rand = seededRand(202612);
  cityHubs.forEach(([lon, lat, count]) => {
    const cx = lonToX(lon);
    const cy = latToY(lat);
    const glow = eCtx.createRadialGradient(cx, cy, 0, cx, cy, 18);
    glow.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
    glow.addColorStop(0.4, 'rgba(245, 158, 11, 0.42)');
    glow.addColorStop(1, 'rgba(245, 158, 11, 0)');
    eCtx.fillStyle = glow;
    eCtx.beginPath();
    eCtx.arc(cx, cy, 18, 0, Math.PI * 2);
    eCtx.fill();

    for (let i = 0; i < count; i++) {
      const dx = (rand() - 0.5) * 18;
      const dy = (rand() - 0.5) * 12;
      eCtx.fillStyle = rand() > 0.35 ? '#fef9c3' : '#fbbf24';
      eCtx.beginPath();
      eCtx.arc(cx + dx, cy + dy, 0.9 + rand() * 1.1, 0, Math.PI * 2);
      eCtx.fill();
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath();
      ctx.arc(cx + dx, cy + dy, 0.8 + rand() * 0.9, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // Bright probe anchor markers
  CHANNEL_META.forEach((m) => {
    const x = lonToX(m.lon);
    const y = latToY(m.lat);
    eCtx.beginPath();
    eCtx.arc(x, y, 5, 0, Math.PI * 2);
    eCtx.fillStyle = 'rgba(254, 240, 138, 0.55)';
    eCtx.fill();
    eCtx.beginPath();
    eCtx.arc(x, y, 2.2, 0, Math.PI * 2);
    eCtx.fillStyle = '#fffbeb';
    eCtx.fill();
  });

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  return { colorMap, emissiveMap, roughnessMap };
}

function createBinaryRingTexture(seed: number, dense: boolean, brightBoost: number): THREE.CanvasTexture {
  const w = 2048;
  const h = 96;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const rand = seededRand(seed);
  const stepX = dense ? 24 : 32;
  const count = Math.floor(w / stepX);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < count; i++) {
    // Rhythmic brightness modulation so data streams pulse organically along the ellipse
    const streamWave = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(i * 0.24 + seed), 1.6);
    const alpha = Math.min(1, (0.34 + rand() * 0.5 + streamWave * 0.35) * brightBoost);
    const digit = rand() > 0.5 ? '1' : '0';
    const x = i * stepX + stepX * 0.5;
    const y = h * 0.5 + (rand() - 0.5) * 4;
    const fontSize = dense ? 38 : 42;
    const isHero = streamWave > 0.84 && rand() > 0.35;

    ctx.font = `${isHero ? '700' : '600'} ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;

    // Soft outer golden bloom halo behind each digit
    ctx.save();
    ctx.shadowColor = isHero ? '#fde047' : '#f59e0b';
    ctx.shadowBlur = isHero ? 20 : 12;
    ctx.fillStyle = isHero
      ? `rgba(255, 251, 214, ${alpha.toFixed(3)})`
      : `rgba(253, 224, 71, ${(alpha * 0.92).toFixed(3)})`;
    ctx.fillText(digit, x, y);
    ctx.restore();

    // Razor-sharp inner bright core glyph
    ctx.fillStyle = isHero
      ? `rgba(255, 255, 240, ${Math.min(1, alpha + 0.1).toFixed(3)})`
      : `rgba(254, 240, 138, ${Math.min(1, alpha).toFixed(3)})`;
    ctx.fillText(digit, x, y);

    // Optional delicate leading dot spacer between occasional packets
    if (rand() > 0.82) {
      ctx.fillStyle = `rgba(251, 191, 36, ${(alpha * 0.55).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x + stepX * 0.5, h * 0.5, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Builds an open upright wavy ribbon along any 3D CatmullRomCurve3 so glowing
 * binary digits (0 and 1) flow smoothly from side to side like a golden snake
 * weaving in front of and behind Earth.
 */
function createSnakeRibbonGeometry(
  curve: THREE.CatmullRomCurve3,
  halfHeight: number,
  segments = 180
): THREE.BufferGeometry {
  const positions = new Float32Array((segments + 1) * 2 * 3);
  const uvs = new Float32Array((segments + 1) * 2 * 2);
  const indices: number[] = [];
  const pt = new THREE.Vector3();

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPointAt(t, pt);

    // Subtle organic wave taper at very far outer edges
    const vBase = i * 2;
    positions[vBase * 3] = pt.x;
    positions[vBase * 3 + 1] = pt.y + halfHeight;
    positions[vBase * 3 + 2] = pt.z;

    positions[(vBase + 1) * 3] = pt.x;
    positions[(vBase + 1) * 3 + 1] = pt.y - halfHeight;
    positions[(vBase + 1) * 3 + 2] = pt.z;

    uvs[vBase * 2] = t;
    uvs[vBase * 2 + 1] = 1;
    uvs[(vBase + 1) * 2] = t;
    uvs[(vBase + 1) * 2 + 1] = 0;

    if (i < segments) {
      const a = vBase;
      const b = vBase + 1;
      const c = vBase + 2;
      const d = vBase + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a wavy 3D snake path sweeping from the far left (-spanX) to far right (+spanX),
 * weaving both behind (-z) and in front of (+z) Earth without clipping inside the sphere.
 */
function buildSnakeCurve(opts: {
  spanX: number;
  baseY: number;
  ampY: number;
  freqY: number;
  phaseY: number;
  frontZ: number;
  backZ: number;
  phaseZ: number;
  reverse?: boolean;
}): THREE.CatmullRomCurve3 {
  const pts: THREE.Vector3[] = [];
  const count = 17;
  for (let i = 0; i < count; i++) {
    const rawT = i / (count - 1);
    const t = opts.reverse ? 1 - rawT : rawT;
    const x = -opts.spanX + rawT * opts.spanX * 2;
    const y = opts.baseY + Math.sin(rawT * Math.PI * 2 * opts.freqY + opts.phaseY) * opts.ampY;
    // Smooth cosine wave moving between frontZ and backZ around Earth
    const zBlend = 0.5 + 0.5 * Math.sin(rawT * Math.PI * 2 + opts.phaseZ);
    const z = opts.backZ + (opts.frontZ - opts.backZ) * zBlend;
    pts.push(new THREE.Vector3(opts.reverse ? -x : x, y, z));
    void t;
  }
  return new THREE.CatmullRomCurve3(pts, false, 'centripetal');
}

function createSoftGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(254, 240, 138, 0.42)');
  grad.addColorStop(0.28, 'rgba(251, 191, 36, 0.22)');
  grad.addColorStop(0.6, 'rgba(217, 119, 6, 0.06)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBinaryDigitTexture(glyph: '0' | '1'): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.font = '700 88px "IBM Plex Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Soft outer golden halo glow
  ctx.save();
  ctx.shadowColor = '#fbbf24';
  ctx.shadowBlur = 24;
  ctx.fillStyle = 'rgba(254, 240, 138, 0.96)';
  ctx.fillText(glyph, size / 2, size / 2 + 4);
  ctx.restore();

  // Crisp bright core
  ctx.fillStyle = '#fffbeb';
  ctx.fillText(glyph, size / 2, size / 2 + 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export default function TelemetryScene3D({
  scored,
  selectedChannel,
  onSelectChannel,
  status,
}: TelemetryScene3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const scoredRef = useRef<ScoredRecord[]>(scored);
  const selectedRef = useRef<FeatureKey>(selectedChannel);
  const onSelectRef = useRef(onSelectChannel);
  const replayIntroRef = useRef<(() => void) | null>(null);
  const [contextLost, setContextLost] = useState(false);

  scoredRef.current = scored;
  selectedRef.current = selectedChannel;
  onSelectRef.current = onSelectChannel;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const getWidth = () => container.clientWidth || 920;
    const getHeight = () => container.clientHeight || 225;
    const width = getWidth();
    const height = getHeight();

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 140);
    camera.position.set(...DEFAULT_CAMERA.pos);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setContextLost(true);
      return;
    }
    renderer.setClearColor(0x020203, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.domElement.className = 'block w-full h-full';
    renderer.setSize(width, height, false);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    let isContextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      isContextLost = true;
      setContextLost(true);
    };
    const onContextRestored = () => {
      isContextLost = false;
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Cinematic warm golden key + cool dark fill + dramatic gold rim light
    const hemiLight = new THREE.HemisphereLight(0xfde68a, 0x050508, 0.72);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 2.4);
    keyLight.position.set(6, 4.5, 6);
    keyLight.castShadow = !isSoftwareGl;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xfbbf24, 1.85);
    rimLight.position.set(-6.5, -2.5, -5.5);
    scene.add(rimLight);

    const topRimLight = new THREE.DirectionalLight(0xfef08a, 0.9);
    topRimLight.position.set(0, 6, -4);
    scene.add(topRimLight);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...DEFAULT_CAMERA.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enableZoom = false;
    controls.enablePan = false;
    const lockedDistance = camera.position.distanceTo(controls.target);
    controls.minDistance = lockedDistance;
    controls.maxDistance = lockedDistance;

    const disposables: Array<{ dispose: () => void }> = [envTarget];

    // Deep-space golden stardust field
    const STAR_COUNT = 420;
    const starRand = seededRand(99173);
    const starPos = new Float32Array(STAR_COUNT * 3);
    for (let i = 0; i < STAR_COUNT; i++) {
      const r = 12 + starRand() * 28;
      const theta = starRand() * Math.PI * 2;
      const phi = Math.acos(2 * starRand() - 1);
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xfde68a,
      size: 0.075,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);
    disposables.push(starGeo, starMat);

    // Subtle soft golden bloom corona behind Earth
    const coronaTex = createSoftGlowSpriteTexture();
    const coronaMat = new THREE.SpriteMaterial({
      map: coronaTex,
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coronaSprite = new THREE.Sprite(coronaMat);
    coronaSprite.scale.set(7.6, 7.6, 1);
    coronaSprite.renderOrder = -1;
    scene.add(coronaSprite);
    disposables.push(coronaTex, coronaMat);

    // Earth Assembly Group (Golden Illuminated Globe + Fresnel Aura + Arcs + Probes)
    const earthGroup = new THREE.Group();
    earthGroup.rotation.z = THREE.MathUtils.degToRad(14);
    scene.add(earthGroup);

    const { colorMap, emissiveMap, roughnessMap } = createProceduralEarthTextures();
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    colorMap.anisotropy = maxAniso;
    emissiveMap.anisotropy = maxAniso;
    disposables.push(colorMap, emissiveMap, roughnessMap);

    const EARTH_RADIUS = 1.68;
    const earthGeo = new THREE.SphereGeometry(EARTH_RADIUS, 64, 48);
    const earthMat = new THREE.MeshStandardMaterial({
      map: colorMap,
      emissive: new THREE.Color(0xfbbf24),
      emissiveMap,
      emissiveIntensity: 1.05,
      roughnessMap,
      metalness: 0.42,
      roughness: 0.58,
      transparent: true,
      opacity: 0,
      depthWrite: true,
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    earthMesh.renderOrder = 1;
    earthGroup.add(earthMesh);
    disposables.push(earthGeo, earthMat);

    // Subtle geodesic gold wireframe grid hugging the globe
    const wireGeo = new THREE.SphereGeometry(EARTH_RADIUS + 0.018, 32, 20);
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      wireframe: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const wireMesh = new THREE.Mesh(wireGeo, wireMat);
    earthGroup.add(wireMesh);
    disposables.push(wireGeo, wireMat);

    // Cinematic Fresnel atmospheric gold rim-glow shader (no multi-pass lag)
    const fresnelGeo = new THREE.SphereGeometry(EARTH_RADIUS + 0.16, 48, 36);
    const fresnelUniforms = {
      uColor: { value: new THREE.Color(0xfbbf24) },
      uIntensity: { value: 1.15 },
    };
    const fresnelMat = new THREE.ShaderMaterial({
      uniforms: fresnelUniforms,
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uIntensity;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          float rim = 1.0 - max(dot(vNormal, vViewDir), 0.0);
          float glow = pow(rim, 2.8) * uIntensity;
          gl_FragColor = vec4(uColor * glow, clamp(glow, 0.0, 0.85));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const fresnelMesh = new THREE.Mesh(fresnelGeo, fresnelMat);
    fresnelMesh.renderOrder = 2;
    earthGroup.add(fresnelMesh);
    disposables.push(fresnelGeo, fresnelMat);

    // Thin futuristic inter-continental telemetry arcs above Earth's surface
    const arcPairs: Array<[number, number]> = [
      [0, 1], // SF -> London
      [1, 5], // London -> Frankfurt
      [5, 2], // Frankfurt -> Tokyo
      [2, 3], // Tokyo -> Singapore
      [0, 4], // SF -> São Paulo
      [1, 4], // London -> São Paulo
    ];
    const arcMat = new THREE.LineBasicMaterial({
      color: 0xfde68a,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposables.push(arcMat);

    arcPairs.forEach(([aIdx, bIdx]) => {
      const aMeta = CHANNEL_META[aIdx];
      const bMeta = CHANNEL_META[bIdx];
      const start = latLonToVector3(aMeta.lat, aMeta.lon, EARTH_RADIUS + 0.02, new THREE.Vector3());
      const end = latLonToVector3(bMeta.lat, bMeta.lon, EARTH_RADIUS + 0.02, new THREE.Vector3());
      const mid = start.clone().add(end).multiplyScalar(0.5);
      const lift = start.distanceTo(end) * 0.28;
      mid.normalize().multiplyScalar(EARTH_RADIUS + 0.14 + lift);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(44));
      const line = new THREE.Line(geo, arcMat);
      earthGroup.add(line);
      disposables.push(geo);
    });

    // 6 Clickable Surface Telemetry Beacon Probes anchored onto Earth
    const clickableMeshes: THREE.Object3D[] = [];
    interface BeaconRig {
      key: FeatureKey;
      barMesh: THREE.Mesh;
      tipMesh: THREE.Mesh;
      mat: THREE.MeshPhysicalMaterial;
      currentVal: number;
      currentAlert: number;
    }
    const beacons: BeaconRig[] = [];

    const padGeo = new THREE.CylinderGeometry(0.065, 0.082, 0.026, 16);
    const padMat = new THREE.MeshStandardMaterial({
      color: 0x1a150b,
      metalness: 0.9,
      roughness: 0.25,
    });
    const barGeo = new THREE.CylinderGeometry(0.024, 0.032, 1.0, 12);
    barGeo.translate(0, 0.5, 0);
    const tipGeo = new THREE.SphereGeometry(0.056, 14, 14);
    const hitGeo = new THREE.SphereGeometry(0.28, 10, 10);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    disposables.push(padGeo, padMat, barGeo, tipGeo, hitGeo, hitMat);

    CHANNEL_META.forEach((meta) => {
      const probeGroup = new THREE.Group();
      latLonToVector3(meta.lat, meta.lon, EARTH_RADIUS, probeGroup.position);
      _vec3.copy(probeGroup.position).normalize();
      probeGroup.quaternion.setFromUnitVectors(_up, _vec3);
      earthGroup.add(probeGroup);

      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.y = 0.013;
      probeGroup.add(pad);

      const mat = new THREE.MeshPhysicalMaterial({
        color: meta.baseColor,
        emissive: meta.baseColor,
        emissiveIntensity: 0.85,
        metalness: 0.25,
        roughness: 0.18,
        clearcoat: 0.9,
      });
      const barMesh = new THREE.Mesh(barGeo, mat);
      barMesh.position.y = 0.026;
      probeGroup.add(barMesh);

      const tipMesh = new THREE.Mesh(tipGeo, mat);
      tipMesh.position.y = 0.42;
      probeGroup.add(tipMesh);

      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.position.y = 0.28;
      hitMesh.layers.set(1);
      hitMesh.userData.channelKey = meta.key;
      probeGroup.add(hitMesh);
      clickableMeshes.push(hitMesh);

      disposables.push(mat);
      beacons.push({
        key: meta.key,
        barMesh,
        tipMesh,
        mat,
        currentVal: 0.35,
        currentAlert: 0,
      });
    });

    // SIX FLOWING 3D BINARY "SNAKE" STREAMS ENTERING FROM LEFT & RIGHT SIDES
    interface BinarySnakeRig {
      group: THREE.Group;
      curve: THREE.CatmullRomCurve3;
      texture: THREE.CanvasTexture;
      ribbonMat: THREE.MeshBasicMaterial;
      guideMat: THREE.LineBasicMaterial;
      headSprite: THREE.Sprite;
      headMat: THREE.SpriteMaterial;
      scrollSpeed: number;
      headSpeed: number;
      headOffset: number;
      swayPhase: number;
      swayAmp: number;
      baseOpacity: number;
      baseColor: THREE.Color;
    }

    const snakeSpecs = [
      {
        baseY: 0.72,
        ampY: 0.78,
        freqY: 1.5,
        phaseY: 0.2,
        frontZ: 2.35,
        backZ: -2.25,
        phaseZ: 0.4,
        bandH: 0.2,
        scrollSpeed: -0.095,
        headSpeed: 0.14,
        headOffset: 0.1,
        reverse: false,
        seed: 1011,
        dense: true,
        bright: 1.0,
        opacity: 0.96,
        color: _colorChampagne.clone(),
        repeats: 4,
      },
      {
        baseY: -0.58,
        ampY: 0.85,
        freqY: 1.65,
        phaseY: 1.9,
        frontZ: 2.55,
        backZ: -2.4,
        phaseZ: Math.PI + 0.3,
        bandH: 0.21,
        scrollSpeed: -0.082,
        headSpeed: 0.12,
        headOffset: 0.45,
        reverse: true,
        seed: 2047,
        dense: true,
        bright: 0.96,
        opacity: 0.94,
        color: _colorBright.clone(),
        repeats: 4,
      },
      {
        baseY: 0.08,
        ampY: 1.05,
        freqY: 1.35,
        phaseY: 3.1,
        frontZ: 2.85,
        backZ: -2.65,
        phaseZ: 1.6,
        bandH: 0.19,
        scrollSpeed: -0.072,
        headSpeed: 0.105,
        headOffset: 0.72,
        reverse: false,
        seed: 3183,
        dense: false,
        bright: 0.92,
        opacity: 0.88,
        color: _colorGold.clone(),
        repeats: 3,
      },
      {
        baseY: 1.48,
        ampY: 0.52,
        freqY: 1.8,
        phaseY: 0.8,
        frontZ: 1.95,
        backZ: -2.55,
        phaseZ: 2.7,
        bandH: 0.17,
        scrollSpeed: -0.068,
        headSpeed: 0.13,
        headOffset: 0.28,
        reverse: true,
        seed: 4291,
        dense: true,
        bright: 0.86,
        opacity: 0.82,
        color: _colorGold.clone(),
        repeats: 4,
      },
      {
        baseY: -1.42,
        ampY: 0.55,
        freqY: 1.75,
        phaseY: 2.4,
        frontZ: 2.05,
        backZ: -2.45,
        phaseZ: -0.8,
        bandH: 0.17,
        scrollSpeed: -0.064,
        headSpeed: 0.11,
        headOffset: 0.62,
        reverse: false,
        seed: 5519,
        dense: false,
        bright: 0.8,
        opacity: 0.78,
        color: _colorAmber.clone(),
        repeats: 4,
      },
      {
        baseY: -0.08,
        ampY: 0.62,
        freqY: 2.1,
        phaseY: 4.5,
        frontZ: -1.9,
        backZ: -3.2,
        phaseZ: 0.9,
        bandH: 0.18,
        scrollSpeed: -0.055,
        headSpeed: 0.095,
        headOffset: 0.85,
        reverse: true,
        seed: 6607,
        dense: true,
        bright: 0.74,
        opacity: 0.68,
        color: _colorAmber.clone(),
        repeats: 4,
      },
    ];

    const binarySnakes: BinarySnakeRig[] = snakeSpecs.map((spec, idx) => {
      const group = new THREE.Group();
      scene.add(group);

      const curve = buildSnakeCurve({
        spanX: 11.2,
        baseY: spec.baseY,
        ampY: spec.ampY,
        freqY: spec.freqY,
        phaseY: spec.phaseY,
        frontZ: spec.frontZ,
        backZ: spec.backZ,
        phaseZ: spec.phaseZ,
        reverse: spec.reverse,
      });

      const texture = createBinaryRingTexture(spec.seed, spec.dense, spec.bright);
      texture.anisotropy = maxAniso;
      texture.repeat.set(spec.repeats, 1);

      const ribbonGeo = createSnakeRibbonGeometry(curve, spec.bandH, 180);
      const ribbonMat = new THREE.MeshBasicMaterial({
        map: texture,
        color: spec.color,
        transparent: true,
        opacity: spec.opacity,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      });
      const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
      ribbonMesh.renderOrder = 3;
      group.add(ribbonMesh);

      // Ultra-thin futuristic telemetry guide hairline tracing the snake wave
      const guideGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(160));
      const guideMat = new THREE.LineBasicMaterial({
        color: spec.color,
        transparent: true,
        opacity: 0.2,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const guideLine = new THREE.Line(guideGeo, guideMat);
      group.add(guideLine);

      // Glowing golden head pulse slithering along each binary snake
      const headMat = new THREE.SpriteMaterial({
        map: coronaTex,
        color: 0xfef08a,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const headSprite = new THREE.Sprite(headMat);
      headSprite.scale.set(0.75, 0.75, 1);
      headSprite.renderOrder = 4;
      group.add(headSprite);

      disposables.push(texture, ribbonGeo, ribbonMat, guideGeo, guideMat, headMat);
      return {
        group,
        curve,
        texture,
        ribbonMat,
        guideMat,
        headSprite,
        headMat,
        scrollSpeed: spec.scrollSpeed,
        headSpeed: spec.headSpeed,
        headOffset: spec.headOffset,
        swayPhase: idx * 1.15,
        swayAmp: 0.09 + (idx % 3) * 0.035,
        baseOpacity: spec.opacity,
        baseColor: spec.color,
      };
    });

    // Small floating golden data particles slithering along the serpentine binary snake paths
    const PARTICLE_COUNT = 84;
    const pRand = seededRand(7723);
    const pOffsets = new Float32Array(PARTICLE_COUNT);
    const pSpeeds = new Float32Array(PARTICLE_COUNT);
    const pHeights = new Float32Array(PARTICLE_COUNT);
    const pScales = new Float32Array(PARTICLE_COUNT);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      pOffsets[i] = pRand();
      pSpeeds[i] = 0.05 + pRand() * 0.065;
      pHeights[i] = (pRand() - 0.5) * 0.42;
      pScales[i] = 0.65 + pRand() * 0.85;
    }
    const particleGeo = new THREE.SphereGeometry(0.028, 8, 8);
    const particleMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const particleInstances = new THREE.InstancedMesh(particleGeo, particleMat, PARTICLE_COUNT);
    particleInstances.frustumCulled = false;
    particleInstances.renderOrder = 4;
    scene.add(particleInstances);
    disposables.push(particleGeo, particleMat);

    // Opening Assembly: 240 glowing binary digits (0 & 1) rush in from left & right
    // sides, spiral into a golden Fibonacci sphere, and forge the Earth globe.
    const HALF_DIGITS = 120;
    const TOTAL_DIGITS = HALF_DIGITS * 2;
    const INTRO_DURATION = 4.4;
    const RECREATE_INTERVAL = 20;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let introElapsed = prefersReduced ? INTRO_DURATION : 0;
    let cycleElapsed = 0;

    const aRand = seededRand(40499);
    const aStart = new Float32Array(TOTAL_DIGITS * 3);
    const aTarget = new Float32Array(TOTAL_DIGITS * 3);
    const aDelay = new Float32Array(TOTAL_DIGITS);
    const aSwirl = new Float32Array(TOTAL_DIGITS);
    const aBaseScale = new Float32Array(TOTAL_DIGITS);
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    for (let i = 0; i < TOTAL_DIGITS; i++) {
      // Uniform Fibonacci distribution across the globe surface
      const yNorm = 1 - (i / (TOTAL_DIGITS - 1)) * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
      const theta = goldenAngle * i;
      const r = EARTH_RADIUS + 0.05 + (aRand() - 0.5) * 0.06;
      aTarget[i * 3] = Math.cos(theta) * radiusAtY * r;
      aTarget[i * 3 + 1] = yNorm * r;
      aTarget[i * 3 + 2] = Math.sin(theta) * radiusAtY * r;

      // Spawn along incoming left & right side streams
      const side = i % 2 === 0 ? -1 : 1;
      aStart[i * 3] = side * (5.2 + aRand() * 6.0);
      aStart[i * 3 + 1] = (aRand() - 0.5) * 3.8;
      aStart[i * 3 + 2] = (aRand() - 0.5) * 4.4;

      aDelay[i] = aRand() * 0.34;
      aSwirl[i] = side * (0.85 + aRand() * 1.45);
      aBaseScale[i] = 0.72 + aRand() * 0.52;
    }

    const digitGeo = new THREE.PlaneGeometry(0.24, 0.24);
    const zeroTex = createBinaryDigitTexture('0');
    const oneTex = createBinaryDigitTexture('1');
    const zeroMat = new THREE.MeshBasicMaterial({
      map: zeroTex,
      color: 0xfef08a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const oneMat = new THREE.MeshBasicMaterial({
      map: oneTex,
      color: 0xfbbf24,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const zeroInstances = new THREE.InstancedMesh(digitGeo, zeroMat, HALF_DIGITS);
    const oneInstances = new THREE.InstancedMesh(digitGeo, oneMat, HALF_DIGITS);
    zeroInstances.frustumCulled = false;
    oneInstances.frustumCulled = false;
    zeroInstances.renderOrder = 5;
    oneInstances.renderOrder = 5;
    earthGroup.add(zeroInstances);
    earthGroup.add(oneInstances);
    disposables.push(digitGeo, zeroTex, oneTex, zeroMat, oneMat);

    // Scratch matrices for hiding instances cleanly once assembly completes
    const updateAssembly = (progress: number, elapsedSec: number) => {
      // Phase envelopes across normalized progress 0 -> 1
      const digitAlpha =
        progress >= 1
          ? 0
          : progress < 0.14
            ? progress / 0.14
            : progress < 0.68
              ? 1
              : Math.max(0, 1 - (progress - 0.68) / 0.32);

      const showDigits = digitAlpha > 0.005;
      zeroInstances.visible = showDigits;
      oneInstances.visible = showDigits;
      zeroMat.opacity = digitAlpha * 0.96;
      oneMat.opacity = digitAlpha * 0.94;

      if (showDigits) {
        // Compute camera orientation inside earthGroup local space so digits always face viewer
        earthGroup.getWorldQuaternion(_quat).invert().premultiply(camera.quaternion);
        for (let i = 0; i < TOTAL_DIGITS; i++) {
          const localT = Math.max(0, Math.min(1, (progress - aDelay[i]) / (0.58 - aDelay[i] * 0.45)));
          // Smooth ease-out-cubic arrival into the sphere
          const arrive = 1 - Math.pow(1 - localT, 3);
          const disperse = progress > 0.72 ? Math.pow((progress - 0.72) / 0.28, 2) : 0;

          const sx = aStart[i * 3];
          const sy = aStart[i * 3 + 1];
          const sz = aStart[i * 3 + 2];
          const tx = aTarget[i * 3];
          const ty = aTarget[i * 3 + 1];
          const tz = aTarget[i * 3 + 2];

          // Base lerp from side stream to Fibonacci globe target
          const bx = sx + (tx - sx) * arrive;
          const by = sy + (ty - sy) * arrive;
          const bz = sz + (tz - sz) * arrive;

          // Orbital swirl around Y axis while flying inward (vanishes as it locks onto globe)
          const spin = (1 - arrive) * aSwirl[i] * 2.2;
          const cosS = Math.cos(spin);
          const sinS = Math.sin(spin);
          const radialBoost = 1 + disperse * (0.45 + (i % 5) * 0.14);
          _vec3C.set(
            (bx * cosS - bz * sinS) * radialBoost,
            by * radialBoost + Math.sin(elapsedSec * 2 + i) * 0.025 * (1 - arrive),
            (bx * sinS + bz * cosS) * radialBoost
          );

          const scalePop =
            aBaseScale[i] *
            (0.45 + arrive * 0.72) *
            (1 - disperse * 0.65) *
            (0.92 + 0.14 * Math.sin(elapsedSec * 6 + i));
          _scale.setScalar(Math.max(0.001, scalePop));
          _mat4.compose(_vec3C, _quat, _scale);

          if (i < HALF_DIGITS) {
            zeroInstances.setMatrixAt(i, _mat4);
          } else {
            oneInstances.setMatrixAt(i - HALF_DIGITS, _mat4);
          }
        }
        zeroInstances.instanceMatrix.needsUpdate = true;
        oneInstances.instanceMatrix.needsUpdate = true;
      }

      // Earth body materializes inside the spinning binary shell
      const earthReveal = Math.max(0, Math.min(1, (progress - 0.36) / 0.44));
      const smoothEarth = earthReveal * earthReveal * (3 - 2 * earthReveal);
      earthMat.opacity = smoothEarth;
      const earthScale = 0.84 + smoothEarth * 0.16;
      earthMesh.scale.setScalar(earthScale);
      wireMesh.scale.setScalar(0.9 + Math.min(1, progress * 1.45) * 0.1);

      // Wireframe flares bright gold as the binary shell fuses, then settles subtly
      const wireBuild = Math.min(1, Math.max(0, (progress - 0.18) / 0.32));
      const wireFlash = progress < 0.72 ? wireBuild * 0.46 : 0.46 + (0.09 - 0.46) * ((progress - 0.72) / 0.28);
      wireMat.opacity = progress >= 1 ? 0.09 : Math.max(0, wireFlash);

      // Inter-continental arcs trace in right after Earth locks
      const arcReveal = Math.max(0, Math.min(1, (progress - 0.56) / 0.36));
      arcMat.opacity = arcReveal * 0.36;

      return { smoothEarth, snakeFade: Math.min(1, progress / 0.26) };
    };

    replayIntroRef.current = () => {
      introElapsed = 0;
      cycleElapsed = 0;
    };

    // Raycaster for clicking Earth surface probes
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let parallaxTargetX = 0;
    let parallaxTargetY = 0;
    let parallaxX = 0;
    let parallaxY = 0;

    const onWindowPointerMove = (e: PointerEvent) => {
      const w = window.innerWidth || 1440;
      const h = window.innerHeight || 900;
      parallaxTargetX = (e.clientX / w - 0.5) * 2;
      parallaxTargetY = (e.clientY / h - 0.5) * 2;
    };
    window.addEventListener('pointermove', onWindowPointerMove, { passive: true });

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableMeshes, false);
      if (hits.length > 0) {
        const key = hits[0].object.userData.channelKey as FeatureKey | undefined;
        if (key) onSelectRef.current(key);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onResize = () => {
      if (!container) return;
      const w = getWidth();
      const h = getHeight();
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    window.addEventListener('resize', onResize);
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    resizeObserver?.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || gl.isContextLost() || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && !gl.isContextLost() && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync && !gl.isContextLost()) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      if (isContextLost) {
        frameId = window.setTimeout(tick, 200);
        return;
      }
      const rawDt = clock.getDelta();
      const dt = Math.min(0.05, rawDt);
      const elapsed = clock.getElapsedTime();

      const stepDt = Math.min(0.12, rawDt || 0.016);
      if (!prefersReduced) {
        cycleElapsed += stepDt;
        if (cycleElapsed >= RECREATE_INTERVAL) {
          cycleElapsed = 0;
          introElapsed = 0;
        }
      }
      if (introElapsed < INTRO_DURATION) {
        introElapsed = Math.min(INTRO_DURATION, introElapsed + stepDt);
      }
      const introProgress = introElapsed / INTRO_DURATION;
      const { smoothEarth, snakeFade } = updateAssembly(introProgress, elapsed);

      const samples = scoredRef.current;
      const latest = samples[samples.length - 1];
      const latestScore = latest?.combined_score ?? 0.15;
      const rpsSpeed = latest ? Math.max(0.6, latest.record.throughput_rps / 440) : 1.0;

      controls.update();

      // Smooth cursor parallax
      parallaxX = THREE.MathUtils.damp(parallaxX, parallaxTargetX, 4.0, dt);
      parallaxY = THREE.MathUtils.damp(parallaxY, parallaxTargetY, 4.0, dt);

      // Rotate golden illuminated Earth slowly (faster heroic spin while binary digits forge it)
      const spinBoost = introProgress < 1 ? (1 - introProgress) * 1.1 : 0;
      earthGroup.rotation.y += dt * (0.14 + latestScore * 0.1 + spinBoost);
      earthGroup.rotation.x = parallaxY * 0.08;
      stars.rotation.y -= dt * 0.012;
      stars.position.x = -parallaxX * 1.1;
      stars.position.y = parallaxY * 0.7;

      // Subtle atmospheric golden glow response on anomaly + forge flare during assembly
      const isAnom = Boolean(latest?.combined_anomaly);
      const forgeFlare =
        introProgress < 1
          ? Math.sin(Math.min(1, Math.max(0, (introProgress - 0.3) / 0.55)) * Math.PI) * 0.85
          : 0;
      _tmpColor.copy(isAnom ? _colorAmber : _colorGold).lerp(_colorBright, isAnom ? 0.45 : 0.1 + forgeFlare * 0.35);
      fresnelUniforms.uColor.value.lerp(_tmpColor, 1 - Math.exp(-4 * dt));
      fresnelUniforms.uIntensity.value =
        (isAnom
          ? 1.55 + Math.sin(elapsed * 4.0) * 0.18
          : 1.15 + Math.sin(elapsed * 1.6) * 0.06) *
          Math.max(0.15, smoothEarth) +
        forgeFlare;
      coronaMat.opacity = (isAnom ? 0.92 : 0.74) * (0.18 + smoothEarth * 0.82) + forgeFlare * 0.18;
      const coronaSize = 4.2 + smoothEarth * 3.4 + forgeFlare * 0.9;
      coronaSprite.scale.set(coronaSize, coronaSize, 1);

      // Update Earth surface probes for the 6 channels (emerge right as globe solidifies)
      const probeReveal = Math.max(0, Math.min(1, (introProgress - 0.58) / 0.34));
      beacons.forEach((b, idx) => {
        const meta = CHANNEL_META[idx];
        const targetVal = latest ? meta.normalize(latest.record) : 0.35;
        const contrib = latest?.feature_contributions[b.key] ?? 0;
        const isTriggered = latest?.threshold_rules_triggered.some((r) => r.includes(b.key));
        const targetAlert =
          isTriggered || (latest?.combined_anomaly && contrib > 0.22)
            ? 1
            : latest?.combined_anomaly
              ? 0.45
              : 0;

        b.currentVal = THREE.MathUtils.damp(b.currentVal, targetVal, 6, dt);
        b.currentAlert = THREE.MathUtils.damp(b.currentAlert, targetAlert, 5, dt);

        const height = Math.max(0.01, (0.15 + b.currentVal * 0.56) * probeReveal);
        b.barMesh.visible = probeReveal > 0.02;
        b.tipMesh.visible = probeReveal > 0.02;
        b.barMesh.scale.y = height;
        b.tipMesh.position.y = 0.04 + height;
        const isSelected = selectedRef.current === b.key;
        b.tipMesh.scale.setScalar((isSelected ? 1.5 : 1.0) * probeReveal);

        _tmpColor.setHex(meta.baseColor);
        if (b.currentAlert > 0.5) _tmpColor.lerp(_colorBright, b.currentAlert);
        b.mat.color.copy(_tmpColor);
        b.mat.emissive.copy(_tmpColor);
        b.mat.emissiveIntensity = isSelected ? 1.35 : 0.75 + b.currentAlert * 0.55;
      });

      // Animate flowing serpentine binary snakes entering from left & right sides
      binarySnakes.forEach((snake) => {
        const snakeBoost = introProgress < 0.75 ? 1.85 : 1.0;
        snake.texture.offset.x += dt * snake.scrollSpeed * rpsSpeed * snakeBoost;
        snake.group.position.y = Math.sin(elapsed * 0.85 + snake.swayPhase) * snake.swayAmp;
        snake.group.rotation.z = Math.sin(elapsed * 0.45 + snake.swayPhase) * 0.025;

        // Slither bright golden head flare continuously along each snake wave
        const headT = (elapsed * snake.headSpeed * rpsSpeed + snake.headOffset) % 1;
        snake.curve.getPointAt(headT, _vec3);
        snake.headSprite.position.copy(_vec3);
        const headPulse = 0.72 + Math.sin(elapsed * 5 + snake.swayPhase) * 0.16;
        snake.headSprite.scale.setScalar((isAnom ? headPulse * 1.25 : headPulse) * (0.65 + snakeFade * 0.35));

        if (isAnom) {
          _tmpColor.copy(snake.baseColor).lerp(_colorBright, Math.min(0.85, latestScore));
          snake.ribbonMat.opacity = Math.min(1, snake.baseOpacity + 0.08) * snakeFade;
          snake.guideMat.opacity = 0.34 * snakeFade;
          snake.headMat.color.copy(_colorBright);
        } else {
          _tmpColor.copy(snake.baseColor);
          snake.ribbonMat.opacity = snake.baseOpacity * snakeFade;
          snake.guideMat.opacity = 0.2 * snakeFade;
          snake.headMat.color.copy(_colorChampagne);
        }
        snake.ribbonMat.color.lerp(_tmpColor, 1 - Math.exp(-4 * dt));
        snake.guideMat.color.lerp(_tmpColor, 1 - Math.exp(-4 * dt));
      });

      // Move floating golden data particles smoothly along the serpentine snake paths
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const snake = binarySnakes[i % binarySnakes.length];
        const t = (pOffsets[i] + elapsed * pSpeeds[i] * rpsSpeed) % 1;
        snake.curve.getPointAt(t, _vec3B);
        _vec3B.y += pHeights[i] + snake.group.position.y;
        _quat.identity();
        const twinkle = 0.8 + 0.3 * Math.sin(elapsed * 3.2 + i);
        _scale.setScalar(pScales[i] * twinkle * (isAnom && i % 5 === 0 ? 1.5 : 1.0));
        _mat4.compose(_vec3B, _quat, _scale);
        particleInstances.setMatrixAt(i, _mat4);
      }
      particleInstances.instanceMatrix.needsUpdate = true;

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      replayIntroRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      resizeObserver?.disconnect();
      window.removeEventListener('pointermove', onWindowPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const latest = scored[scored.length - 1];

  return (
    <div className="glass-panel relative w-full h-[210px] sm:h-[225px] lg:h-[240px] shrink-0 rounded-xl overflow-hidden bg-[#020203] border border-amber-300/25">
      {/* Isolated WebGL mount container */}
      <div ref={mountRef} className="w-full h-full overflow-hidden cursor-grab active:cursor-grabbing" />

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/90 text-sm text-amber-300">
          WebGL context suspended — restoring 3D Earth telemetry globe...
        </div>
      )}

      {/* Top-Left Compact 3D Spec Header */}
      <div className="pointer-events-none absolute top-3.5 left-4 flex flex-col gap-0.5">
        <div className="text-xs font-semibold text-amber-100 tracking-wide">
          3D Global Telemetry Orbit <span className="text-amber-200/75 font-normal">· Click probe to focus channel</span>
        </div>
        {latest && (
          <div className="text-[11px] font-mono tabular-nums text-stone-300">
            CPU <span className="text-amber-300">{latest.record.cpu_usage.toFixed(1)}%</span> · LAT{' '}
            <span className="text-amber-200">{latest.record.latency_ms.toFixed(0)}ms</span> · TEMP{' '}
            <span className="text-amber-100">{latest.record.temperature_c.toFixed(1)}°C</span> · IF{' '}
            <span className="text-amber-300">{latest.if_score.toFixed(2)}</span>
          </div>
        )}
      </div>

      {/* Top-Right Static Status Label */}
      <div className="pointer-events-none absolute top-3.5 right-4 text-xs font-mono tabular-nums font-medium">
        {status === 'nominal' && <span className="text-amber-200">● Nominal</span>}
        {status === 'warning' && <span className="text-amber-300">▲ Drifting</span>}
        {status === 'critical' && <span className="text-amber-400">✖ Critical</span>}
      </div>

      {/* Subtle Bottom-Right Replay Intro Trigger */}
      <button
        type="button"
        onClick={() => replayIntroRef.current?.()}
        title="Replay binary globe formation"
        className="absolute bottom-2.5 right-3.5 text-[10px] font-mono tracking-wide text-amber-200/60 hover:text-amber-100 transition-colors cursor-pointer"
      >
        ↺ Replay
      </button>
    </div>
  );
}
