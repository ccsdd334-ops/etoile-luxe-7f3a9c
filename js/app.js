/**
 * L’Étoile · 星愿
 * A couture Christmas tree: deep pine velvet, champagne-gold dust, candle-light bokeh.
 * Hand gestures via MediaPipe HandLandmarker. Three.js renders only fine additive points and small gold lockets.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

const TAU = Math.PI * 2;
const GOLDEN = 2.399963229728653;
const DEG = Math.PI / 180;
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ————————————————————————————— Art direction constants ————————————————————————————— */

const TREE = {
    baseY: -4.95,
    height: 11.85,
    radius: 4.62,
    starY: 7.16,
    bottom: -6.05,
    top: 7.08,
};

// Phones get a slightly lighter dust cloud and a capped backing-store resolution; the look stays the same.
// ?touch=1 lets desktop previews stand in for a phone.
const TOUCH_DEVICE = new URLSearchParams(location.search).has('touch') || window.matchMedia('(pointer: coarse)').matches;
const FOLIAGE_COUNT = TOUCH_DEVICE ? 92000 : 128000;
const LIGHT_COUNT = TOUCH_DEVICE ? 286 : 390;
const GALAXY_RADIUS = 10.4;
const MOTE_COUNT = TOUCH_DEVICE ? 250 : 360;
const MAX_PHOTOS = 24;

const C = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const weighted = (items) => {
    let r = Math.random();
    for (const it of items) { r -= it[1]; if (r <= 0) return it[0]; }
    return items[items.length - 1][0];
};

// Warm metallics
const GOLD_DUST = [
    [C('#cf8a3f'), 0.24], // antique bronze gold
    [C('#ffc267'), 0.36], // rich champagne
    [C('#ffdc8e'), 0.24], // pale gold
    [C('#fff0c4'), 0.09], // candle ivory
    [C('#ffab8b'), 0.07], // rose gold fire
];
const EMERALD_DUST = [
    [C('#073d30'), 0.44], // deepest pine shadow
    [C('#0a5943'), 0.36], // pine velvet
    [C('#0f8767'), 0.20], // lit emerald needle
];
const GALAXY_GOLD = [
    [C('#d08c45'), 0.20], // antique amber
    [C('#ffc06e'), 0.34], // champagne
    [C('#ffe09e'), 0.22], // pale gold
    [C('#ff9f8c'), 0.16], // rose gold
    [C('#fff0d0'), 0.08], // ivory
];
const GALAXY_CORE = [
    [C('#fff4dc'), 0.50],
    [C('#ffe1a4'), 0.34],
    [C('#ffc27a'), 0.16],
];
const LIGHT_COLORS = [
    [C('#fff0cc'), 0.30], // candle white
    [C('#ffc46e'), 0.32], // warm champagne
    [C('#ff9e55'), 0.19], // amber fire
    [C('#ff9f8c'), 0.13], // rose gold
    [C('#ffe2a0'), 0.06],
];
const GALAXY_LIGHT_COLORS = [
    [C('#fff0cc'), 0.32],
    [C('#ffc978'), 0.32],
    [C('#ffab9b'), 0.21],
    [C('#ffe0a0'), 0.15],
];
const MOTE_COLORS = [
    [C('#fff0cf'), 0.40],
    [C('#ffdda0'), 0.32],
    [C('#edc17c'), 0.18],
    [C('#efb19a'), 0.07],
    [C('#8ed9b6'), 0.03],
];

/* ————————————————————————————— Small utilities ————————————————————————————— */

function mulberry32(seed) {
    return function () {
        let t = seed += 0x6d2b79f5;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
// deterministic beauty: same tree every performance
let random = mulberry32(0x0e70a1e5);
const rng = () => random();
const pick = (palette) => weighted(palette); // uses Math.random for palette only (even distribution of colors is fine)
let spareNormal = null;
function randn() {
    if (spareNormal !== null) { const s = spareNormal; spareNormal = null; return s; }
    let u = 0, v = 0;
    while (u === 0) u = rng();
    v = rng();
    const mag = Math.sqrt(-2.0 * Math.log(u));
    spareNormal = mag * Math.sin(TAU * v);
    return mag * Math.cos(TAU * v);
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

/* ————————————————————————————— DOM ————————————————————————————— */

const canvas = document.getElementById('scene');
const video = document.getElementById('webcam');
const statusEl = document.getElementById('status');
const statusText = document.getElementById('statusText');
const toggleBtn = document.getElementById('toggleMode');
const toggleLabel = document.getElementById('toggleLabel');
const addBtn = document.getElementById('addPhotos');
const fileInput = document.getElementById('fileInput');
const photoCountEl = document.getElementById('photoCount');
const focusView = document.getElementById('focusView');
const focusImg = document.getElementById('focusImg');
const toastEl = document.getElementById('toast');
const dropVeil = document.getElementById('dropVeil');
const gestureGate = document.getElementById('gestureGate');
const giftVeil = document.getElementById('giftVeil');
const giftBox = document.getElementById('giftBox');

// The curtain stays down until she taps the box. reveal remains 0, so the tree is still hidden inside the light.
let giftOpened = false;
let giftOpenedAt = 0;
function openGift() {
    if (giftOpened) return;
    giftOpened = true;
    giftOpenedAt = performance.now();
    giftVeil.classList.add('is-opening');
    giftVeil.setAttribute('aria-hidden', 'true');
    giftBox.disabled = true;
    giftBox.blur();
    // On a phone, this very tap is the user gesture: request the front camera right now, automatically.
    if (TOUCH_DEVICE && !gestureStarting && !gestureLoopRunning) startGestures();
    // the lid is airborne at ~150 ms; the first boughs ignite underneath it, then the veil lifts
    setTimeout(() => {
        giftVeil.classList.add('is-gone');
        document.body.classList.remove('gift-locked');
    }, 1450);
    setTimeout(() => { giftVeil.hidden = true; }, 2100);
}
giftBox.addEventListener('click', openGift);

function setStatus(text, state = '') {
    if (statusText.textContent === text && statusEl.dataset.state === state) return;
    statusText.textContent = text;
    if (state) statusEl.dataset.state = state; else delete statusEl.dataset.state;
}

let toastTimer = null;
function toast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 3600);
}

/* ————————————————————————————— Renderer & scene ————————————————————————————— */

const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
});
renderer.setClearColor(0x020906, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 140);
const BASE_DISTANCE = 31.5;
const TARGET = new THREE.Vector3(0, 0.42, 0);
camera.position.set(0, 0.82, BASE_DISTANCE);

const controls = new OrbitControls(camera, canvas);
controls.target.copy(TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.enablePan = false;
controls.rotateSpeed = 0.45;
controls.zoomSpeed = 0.6;
controls.minPolarAngle = 1.08;
controls.maxPolarAngle = 1.76;
controls.minDistance = 20;
controls.maxDistance = 38;
controls.update();

// World is tilted into a galaxy disk when the hand opens.
const world = new THREE.Group();
const tilt = new THREE.Group();
const spin = new THREE.Group();
world.add(tilt);
tilt.add(spin);
scene.add(world);

/* ————————————————————————————— Velvet backdrop (in-canvas for clean additive light) ————————————————————————————— */

const backdropMat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uAspect: { value: 1 }, uFloor: { value: 0.118 } },
    vertexShader: `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = vec4(position.xy, 1.0, 1.0);
        }
    `,
    fragmentShader: `
        uniform float uTime;
        uniform float uAspect;
        uniform float uFloor;
        varying vec2 vUv;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
            vec2 uv = vUv;
            vec3 top = vec3(0.019, 0.076, 0.059);
            vec3 mid = vec3(0.015, 0.064, 0.050);
            vec3 bot = vec3(0.006, 0.030, 0.021);
            vec3 col = mix(bot, mid, smoothstep(0.0, 0.42, uv.y));
            col = mix(col, top, smoothstep(0.42, 1.0, uv.y));

            // deep pine velvet halo
            vec2 p = vec2((uv.x - 0.5) * uAspect, uv.y - 0.54);
            float d = length(p * vec2(0.86, 1.15));
            col += vec3(0.010, 0.070, 0.052) * exp(-d * d * 4.4) * (0.82 + 0.06 * sin(uTime * 0.35));

            // candle warmth behind the boughs
            vec2 q = vec2((uv.x - 0.5) * uAspect / 0.30, (uv.y - 0.50) / 0.42);
            col += vec3(1.0, 0.67, 0.33) * exp(-dot(q, q) * 1.35) * 0.070;

            // pool of reflected candlelight on the floor
            float breathe = 0.9 + 0.1 * sin(uTime * 0.8);
            vec2 g = vec2((uv.x - 0.5) * uAspect / 0.235, (uv.y - uFloor) / 0.031);
            col += vec3(1.0, 0.66, 0.33) * exp(-dot(g, g)) * 0.125 * breathe;
            vec2 g2 = vec2((uv.x - 0.5) * uAspect / 0.075, (uv.y - (uFloor - 0.002)) / 0.012);
            col += vec3(1.0, 0.81, 0.54) * exp(-dot(g2, g2)) * 0.105 * breathe;

            // subtle dithering against banding
            col += (hash(gl_FragCoord.xy) - 0.5) * (1.3 / 255.0);
            gl_FragColor = vec4(max(col, 0.0), 1.0);
        }
    `,
});
const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), backdropMat);
backdrop.frustumCulled = false;
backdrop.renderOrder = -100;
scene.add(backdrop);

/* ————————————————————————————— Shaders ————————————————————————————— */

const POINT_VERTEX = `
    uniform float uTime;
    uniform float uBloom;
    uniform float uDpr;
    uniform float uScale;
    uniform float uReveal;
    uniform float uBrightness;
    uniform float uGalaxyScale;
    attribute vec3 aGalaxy;
    attribute vec3 aColor;
    attribute vec3 aColorG;
    attribute float aSize;
    attribute float aPhase;
    attribute float aTwinkle;
    attribute float aSpeed;
    attribute float aDelay;
    attribute float aBirth;
    varying vec3 vColor;
    varying float vIntensity;

    void main() {
        // unfold from the roots to the star
        float rv = smoothstep(aBirth * 1.22, aBirth * 1.22 + 0.92, uReveal);

        // every mote leaves on its own breath
        float local = clamp(uBloom * 1.52 - aDelay * 0.52, 0.0, 1.0);
        float e = local * local * (3.0 - 2.0 * local);

        vec3 tp = position;
        float hN = clamp((tp.y - (${TREE.baseY.toFixed(2)})) / ${TREE.height.toFixed(2)}, 0.0, 1.0);
        // barely-there respiration of the boughs
        float swell = sin(uTime * 0.78 - hN * 3.4 + aPhase * 0.08);
        tp.xz *= 1.0 + 0.011 * swell * (0.25 + hN * 0.75);
        tp.y += 0.008 * sin(uTime * 0.92 + aPhase * 0.6) * (0.3 + hN);

        vec3 gp = aGalaxy;
        gp.xz *= uGalaxyScale;
        float gr = length(gp.xz);
        gp *= 1.0 + 0.018 * sin(uTime * 0.52 + gr * 0.42 + aPhase * 0.12);

        vec3 pos = mix(tp, gp, e);
        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mv;

        float tw = 1.0 - aTwinkle * 0.38 + aTwinkle * 0.38 * sin(uTime * aSpeed + aPhase);
        float depth = clamp((-mv.z - 23.5) / 13.0, 0.0, 1.0);
        vColor = mix(aColor, aColorG, e);
        vIntensity = tw * uBrightness * mix(1.06, 0.62, depth) * mix(1.0, 1.10, e);

        float sz = aSize * mix(1.0, 1.07, e);
        gl_PointSize = max(1.0, sz * uDpr * uScale / -mv.z) * (0.82 + 0.18 * tw) * (0.22 + 0.78 * rv);
        vIntensity *= rv;
        if (rv < 0.002 || gl_PointSize < 0.2) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    }
`;

const POINT_FRAGMENT = `
    uniform float uHalo;
    uniform float uCore;
    uniform float uFalloff;
    varying vec3 vColor;
    varying float vIntensity;
    void main() {
        vec2 q = gl_PointCoord - 0.5;
        float d = length(q) * 2.0;
        if (d > 1.0) discard;
        float soft = pow(1.0 - d, uFalloff);
        float core = exp(-d * d * 15.0);
        float a = (soft * uHalo + core * uCore) * vIntensity;
        gl_FragColor = vec4(vColor, a);
    }
`;

function glowMaterial(brightness, halo = 0.48, core = 0.84, falloff = 2.35) {
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uBloom: { value: 0 },
            uDpr: { value: 1 },
            uScale: { value: 30.0 },
            uReveal: { value: 0 },
            uBrightness: { value: brightness },
            uGalaxyScale: { value: 1 },
            uHalo: { value: halo },
            uCore: { value: core },
            uFalloff: { value: falloff },
        },
        vertexShader: POINT_VERTEX,
        fragmentShader: POINT_FRAGMENT,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
}

const foliageMat = glowMaterial(0.82);
// candle pearls: brighter heart and a rounder, softer halo so they read as light, not dust
const lightsMat = glowMaterial(1.22, 0.62, 0.78, 2.05);

/* ————————————————————————————— Galaxy sampler ————————————————————————————— */

/**
 * Three-armed champagne spiral in the XZ plane. Returned in the same local coordinates as the tree.
 * @returns {[number, number, number, number]} x,y,z,radius
 */
function sampleGalaxy(spread = 1, maxR = 13.3, bias = 1.28) {
    const arm = Math.floor(rng() * 3);
    const q = Math.pow(rng(), bias);
    let r = 0.18 + q * maxR;
    r += randn() * 0.18 * (0.35 + r / maxR);
    r = Math.max(0.05, r);
    const sigma = (0.15 + 0.06 * (r / 13.0)) * spread;
    const theta = arm * (TAU / 3) + Math.pow(r, 0.62) * 0.92 + randn() * sigma;
    const x = Math.cos(theta) * r;
    const z = Math.sin(theta) * r;
    const bulge = r < 1.45 ? randn() * 0.13 * (1 - r / 1.45) : 0;
    const y = 0.3 + randn() * (0.045 + 0.027 * r) + bulge;
    return [x, y, z, r];
}
function galaxyColor(r) {
    if (r < 1.7) return pick(GALAXY_CORE);
    if (rng() < 0.075) return pick(EMERALD_DUST);
    return pick(GALAXY_GOLD);
}

/* ————————————————————————————— Attribute buffers ————————————————————————————— */

function alloc(count) {
    const vec = () => new Float32Array(count * 3);
    const scalar = () => new Float32Array(count);
    return {
        pos: vec(), pos2: vec(), pos3: vec(),
        col: vec(), col2: vec(), col3: vec(),
        size: scalar(), phase: scalar(), twinkle: scalar(), speed: scalar(), delay: scalar(), birth: scalar(),
    };
}
const setRGB = (arr, i, rgb) => { arr[i * 3] = rgb[0]; arr[i * 3 + 1] = rgb[1]; arr[i * 3 + 2] = rgb[2]; };

/* ————————————————————————————— 1 · Gilded fir dust ————————————————————————————— */

function buildFoliage() {
    random = mulberry32(0x0e70a1e5);
    const N = FOLIAGE_COUNT;
    const SPIRE_COUNT = 9000;
    const BRANCH_N = N - SPIRE_COUNT;
    const a = alloc(N);

    // ——— couture fir: fourteen stepped whorls of drooping, frost-tipped boughs ———
    const TIERS = 13;
    const RMAX = 4.55;
    const branches = [];
    let rawTotal = 0;

    for (let k = 0; k < TIERS; k++) {
        const t = k / (TIERS - 1);
        const y0 = lerp(-4.72, 6.62, t);
        const tierLen = RMAX * Math.pow(1 - 0.90 * t, 0.92);
        const countAround = Math.round(lerp(18, 10, Math.pow(t, 0.85)));
        const phase = k * 1.618 + 0.35;
        for (let j = 0; j < countAround; j++) {
            const weight = 0.44 + (tierLen / RMAX) * 0.66;
            rawTotal += weight;
            branches.push({
                t,
                y0: y0 + (rng() - 0.5) * 0.62,
                angle: phase + (j / countAround) * TAU + (rng() - 0.5) * (TAU / countAround) * 0.44,
                L: tierLen * (0.76 + 0.38 * rng()),
                droop: 0.17 + 0.22 * rng(),
                weight,
            });
        }
    }

    let idx = 0;
    let prevRounded = 0;
    let acc = 0;
    const lastBranch = branches.length - 1;
    for (let k = 0; k < branches.length && idx < BRANCH_N; k++) {
        const b = branches[k];
        acc += b.weight / rawTotal * BRANCH_N;
        const rounded = Math.round(acc);
        const count = k === lastBranch ? BRANCH_N - idx : rounded - prevRounded;
        prevRounded = rounded;
        const ca = Math.cos(b.angle), sa = Math.sin(b.angle);
        for (let j = 0; j < count && idx < BRANCH_N; j++, idx++) {
            // frost gathers toward the outer tips of each bough
            const s = Math.pow(rng(), 0.55);
            const rr = b.L * s;
            const tang = randn() * b.L * (0.017 + 0.090 * Math.pow(s, 1.15));
            const rad = randn() * b.L * (0.006 + 0.032 * Math.pow(s, 1.10));
            const vert = randn() * b.L * (0.014 + 0.066 * Math.pow(s, 1.05));
            const cy = b.y0 - b.droop * b.L * Math.pow(s, 1.52) + b.L * 0.04 * s * s * s + vert;

            const x = ca * (rr + rad) - sa * tang;
            const z = sa * (rr + rad) + ca * tang;
            const y = cy;
            a.pos[idx * 3] = x; a.pos[idx * 3 + 1] = y; a.pos[idx * 3 + 2] = z;

            // dark pine holds the shadows; champagne dust gilds every outer frond
            const gild = 0.16 + 0.84 * smoothstep(0.0, 0.62, s) + 0.06 * b.t;
            const golden = rng() < gild;
            let treeRGB = golden ? pick(GOLD_DUST) : pick(EMERALD_DUST);
            if (!golden) treeRGB = [treeRGB[0] * 0.72, treeRGB[1] * 0.80, treeRGB[2] * 0.86];

            const g = sampleGalaxy(golden ? 0.95 : 1.10, GALAXY_RADIUS, golden ? 1.22 : 1.42);
            a.pos2[idx * 3] = g[0]; a.pos2[idx * 3 + 1] = g[1]; a.pos2[idx * 3 + 2] = g[2];
            setRGB(a.col, idx, treeRGB);
            setRGB(a.col2, idx, galaxyColor(g[3]));

            const v = 0.78 + rng() * 0.34;
            a.col[idx * 3] *= v; a.col[idx * 3 + 1] *= v; a.col[idx * 3 + 2] *= v;

            if (golden) {
                a.size[idx] = 1.10 + Math.pow(rng(), 2.3) * 2.55;
                a.twinkle[idx] = 0.10 + rng() * 0.46;
            } else {
                a.size[idx] = 0.86 + Math.pow(rng(), 2.0) * 1.35;
                a.twinkle[idx] = 0.06 + rng() * 0.30;
            }
            a.phase[idx] = rng() * TAU;
            a.speed[idx] = 0.50 + rng() * 2.2;
            a.delay[idx] = rng();
            const h = clamp((y - TREE.bottom) / (TREE.top - TREE.bottom), 0, 1);
            a.birth[idx] = clamp(h * 0.58 + rng() * 0.44, 0, 1);
        }
    }

    // ——— gilded spire: seven tiny spiralling plumes that climb from the crown to the star ———
    for (let i = 0; idx < N; i++, idx++) {
        const u = Math.pow(rng(), 0.80);
        const envelope = 1.02 * Math.pow(1 - u, 1.08);
        const arm = Math.floor(rng() * 7);
        const theta = arm * (TAU / 7) + u * TAU * 1.38 + randn() * 0.14;
        const rr = envelope * (0.36 + 0.64 * Math.sqrt(rng())) * (0.9 + 0.15 * rng());
        const x = Math.cos(theta) * rr;
        const z = Math.sin(theta) * rr;
        const y = lerp(6.0, 7.06, u) + (rng() - 0.5) * 0.06;
        a.pos[idx * 3] = x; a.pos[idx * 3 + 1] = y; a.pos[idx * 3 + 2] = z;

        const golden = rng() < 0.92;
        let treeRGB = golden ? pick(GOLD_DUST) : pick(EMERALD_DUST);
        if (!golden) treeRGB = [treeRGB[0] * 0.75, treeRGB[1] * 0.8, treeRGB[2] * 0.82];
        const g = sampleGalaxy(golden ? 0.9 : 1.1, GALAXY_RADIUS, 1.24);
        a.pos2[idx * 3] = g[0]; a.pos2[idx * 3 + 1] = g[1]; a.pos2[idx * 3 + 2] = g[2];
        setRGB(a.col, idx, treeRGB);
        setRGB(a.col2, idx, galaxyColor(g[3]));
        const v = 0.80 + rng() * 0.32;
        a.col[idx * 3] *= v; a.col[idx * 3 + 1] *= v; a.col[idx * 3 + 2] *= v;
        a.size[idx] = 1.0 + Math.pow(rng(), 2.2) * 2.25;
        a.twinkle[idx] = 0.12 + rng() * 0.46;
        a.phase[idx] = rng() * TAU;
        a.speed[idx] = 0.55 + rng() * 2.2;
        a.delay[idx] = rng();
        const h = clamp((y - TREE.bottom) / (TREE.top - TREE.bottom), 0, 1);
        a.birth[idx] = clamp(h * 0.58 + rng() * 0.42, 0, 1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(a.pos, 3));
    geo.setAttribute('aGalaxy', new THREE.BufferAttribute(a.pos2, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(a.col, 3));
    geo.setAttribute('aColorG', new THREE.BufferAttribute(a.col2, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(a.size, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(a.phase, 1));
    geo.setAttribute('aTwinkle', new THREE.BufferAttribute(a.twinkle, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(a.speed, 1));
    geo.setAttribute('aDelay', new THREE.BufferAttribute(a.delay, 1));
    geo.setAttribute('aBirth', new THREE.BufferAttribute(a.birth, 1));
    const points = new THREE.Points(geo, foliageMat);
    points.frustumCulled = false;
    points.renderOrder = 1;
    return points;
}

/* ————————————————————————————— 2 · Candle garlands ————————————————————————————— */

function buildLights() {
    random = mulberry32(0xfa1e5eed);
    const N = LIGHT_COUNT;
    const a = alloc(N);
    const strands = 4;
    const per = Math.floor(N / strands);
    const turns = 3.05;
    let idx = 0;
    for (let j = 0; j < strands; j++) {
        const n = j === strands - 1 ? N - idx : per;
        for (let k = 0; k < n; k++, idx++) {
            // density follows the longer arc of the lower boughs
            const q = clamp((k + 0.5 + (rng() - 0.5) * 0.45) / n, 0.004, 0.998);
            const u = 1 - Math.sqrt(1 - q * 0.994);
            const theta = j * (TAU / strands) + 0.6 + u * TAU * turns + (rng() - 0.5) * 0.15;
            const rad = TREE.radius * Math.pow(1 - u, 1.035) * (0.885 + 0.09 * Math.sin(u * 15 + j)) + (rng() - 0.5) * 0.12;
            const y = TREE.baseY + u * TREE.height - 0.44 * Math.pow(1 - u, 1.8) + (rng() - 0.5) * 0.17;
            const x = Math.cos(theta) * rad;
            const z = Math.sin(theta) * rad;

            a.pos[idx * 3] = x; a.pos[idx * 3 + 1] = y; a.pos[idx * 3 + 2] = z;
            const g = sampleGalaxy(0.72, GALAXY_RADIUS * 1.02, 1.18);
            a.pos2[idx * 3] = g[0]; a.pos2[idx * 3 + 1] = g[1]; a.pos2[idx * 3 + 2] = g[2];

            setRGB(a.col, idx, pick(LIGHT_COLORS));
            setRGB(a.col2, idx, pick(GALAXY_LIGHT_COLORS));
            const big = rng();
            if (big > 0.84) a.size[idx] = 8.0 + Math.pow(rng(), 1.4) * 5.4;
            else if (big > 0.40) a.size[idx] = 4.8 + rng() * 3.0;
            else a.size[idx] = 2.9 + rng() * 1.8;
            a.phase[idx] = rng() * TAU;
            a.twinkle[idx] = 0.52 + rng() * 0.44;
            a.speed[idx] = 0.45 + rng() * 2.35;
            a.delay[idx] = rng();
            const h = clamp((y - TREE.bottom) / (TREE.top - TREE.bottom), 0, 1);
            a.birth[idx] = clamp(h * 0.58 + rng() * 0.36, 0, 1);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(a.pos, 3));
    geo.setAttribute('aGalaxy', new THREE.BufferAttribute(a.pos2, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(a.col, 3));
    geo.setAttribute('aColorG', new THREE.BufferAttribute(a.col2, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(a.size, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(a.phase, 1));
    geo.setAttribute('aTwinkle', new THREE.BufferAttribute(a.twinkle, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(a.speed, 1));
    geo.setAttribute('aDelay', new THREE.BufferAttribute(a.delay, 1));
    geo.setAttribute('aBirth', new THREE.BufferAttribute(a.birth, 1));
    const points = new THREE.Points(geo, lightsMat);
    points.frustumCulled = false;
    points.renderOrder = 2;
    return points;
}

/* ————————————————————————————— 3 · Floating candle-dust in the room ————————————————————————————— */

const motesMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uDpr: { value: 1 }, uScale: { value: 30.0 }, uReveal: { value: 0 }, uBrightness: { value: 0.68 } },
    vertexShader: `
        uniform float uTime, uDpr, uScale, uReveal, uBrightness;
        attribute vec3 aColor;
        attribute float aSize, aPhase, aTwinkle, aSpeed;
        varying vec3 vColor;
        varying float vIntensity;
        void main() {
            vec3 p = position;
            p.x += sin(uTime * 0.115 * aSpeed + aPhase) * 0.95;
            p.y += cos(uTime * 0.093 * aSpeed + aPhase * 1.71) * 0.62;
            p.z += sin(uTime * 0.071 * aSpeed + aPhase * 0.63) * 0.55;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            float ray = pow(0.5 + 0.5 * sin(uTime * aSpeed + aPhase), 2.4);
            float tw = (1.0 - aTwinkle) + aTwinkle * (0.25 + 0.75 * ray);
            vColor = aColor;
            vIntensity = tw * uBrightness * uReveal;
            gl_PointSize = aSize * uDpr * uScale / -mv.z * (0.78 + 0.22 * tw) * uReveal;
        }
    `,
    fragmentShader: `
        varying vec3 vColor;
        varying float vIntensity;
        void main() {
            vec2 q = gl_PointCoord - 0.5;
            float d = length(q) * 2.0;
            if (d > 1.0) discard;
            float soft = pow(1.0 - d, 1.9);
            float core = exp(-d * d * 8.0);
            float a = (soft * 0.34 + core * 0.45) * vIntensity;
            gl_FragColor = vec4(vColor, a);
        }
    `,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
});

function buildMotes() {
    random = mulberry32(0x5eedc0de);
    const pos = new Float32Array(MOTE_COUNT * 3);
    const col = new Float32Array(MOTE_COUNT * 3);
    const size = new Float32Array(MOTE_COUNT);
    const phase = new Float32Array(MOTE_COUNT);
    const tw = new Float32Array(MOTE_COUNT);
    const speed = new Float32Array(MOTE_COUNT);
    for (let i = 0; i < MOTE_COUNT; i++) {
        let x = randn() * 7.6, y = 0.4 + randn() * 3.9, z = (rng() - 0.5) * 14;
        x = clamp(x, -15.5, 15.5); y = clamp(y, -7.4, 7.8);
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
        setRGB(col, i, pick(MOTE_COLORS));
        const kind = rng();
        // mostly pin-prick dust, a few out-of-focus candle bokeh
        size[i] = kind > 0.9 ? 4.0 + Math.pow(rng(), 1.5) * 5.2 : 1.0 + Math.pow(rng(), 1.8) * 2.1;
        phase[i] = rng() * TAU;
        tw[i] = 0.34 + rng() * 0.58;
        speed[i] = 0.3 + rng() * 1.25;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    geo.setAttribute('aTwinkle', new THREE.BufferAttribute(tw, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
    const points = new THREE.Points(geo, motesMat);
    points.frustumCulled = false;
    points.renderOrder = 6;
    return points;
}

/* ————————————————————————————— 4 · The star: a cut-diamond sparkle, painted on canvas ————————————————————————————— */

function createStarTexture() {
    const S = 512;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const x = cv.getContext('2d');
    const cx = S / 2, cy = S / 2;
    x.clearRect(0, 0, S, S);
    x.globalCompositeOperation = 'lighter';

    // warm breath of light behind the stone
    let halo = x.createRadialGradient(cx, cy, 0, cx, cy, 252);
    halo.addColorStop(0, 'rgba(255,248,228,0.92)');
    halo.addColorStop(0.055, 'rgba(255,232,176,0.74)');
    halo.addColorStop(0.15, 'rgba(255,205,120,0.34)');
    halo.addColorStop(0.36, 'rgba(255,174,80,0.095)');
    halo.addColorStop(0.7, 'rgba(255,155,60,0.018)');
    halo.addColorStop(1, 'rgba(255,150,60,0)');
    x.fillStyle = halo;
    x.fillRect(0, 0, S, S);

    const ray = (angle, length, width, alpha) => {
        x.save();
        x.translate(cx, cy);
        x.rotate(angle);
        const g = x.createLinearGradient(0, 0, length, 0);
        g.addColorStop(0, `rgba(255,248,226,${alpha})`);
        g.addColorStop(0.18, `rgba(255,231,178,${alpha * 0.7})`);
        g.addColorStop(0.48, `rgba(255,207,132,${alpha * 0.25})`);
        g.addColorStop(1, 'rgba(255,190,100,0)');
        x.fillStyle = g;
        x.beginPath();
        x.moveTo(0, -width);
        x.quadraticCurveTo(length * 0.23, -width * 0.24, length, 0);
        x.quadraticCurveTo(length * 0.23, width * 0.24, 0, width);
        x.quadraticCurveTo(-width * 0.28, 0, 0, -width);
        x.closePath();
        x.fill();
        x.restore();
    };

    // long cardinal rays, like light through a brilliant-cut stone
    for (const a of [-Math.PI / 2, Math.PI / 2]) ray(a, 244, 5.3, 0.95);
    for (const a of [0, Math.PI]) ray(a, 182, 4.4, 0.86);
    // short diagonal fire
    for (const a of [Math.PI / 4, 3 * Math.PI / 4, -Math.PI / 4, -3 * Math.PI / 4]) ray(a, 96, 2.2, 0.5);
    // faint secondary rays for sparkle irregularity
    for (const a of [Math.PI / 12, Math.PI - Math.PI / 12, Math.PI * 0.75 + Math.PI / 12]) ray(a, 54, 1.35, 0.34);

    // incandescent heart
    let heart = x.createRadialGradient(cx, cy, 0, cx, cy, 50);
    heart.addColorStop(0, 'rgba(255,253,244,1)');
    heart.addColorStop(0.18, 'rgba(255,244,212,0.98)');
    heart.addColorStop(0.45, 'rgba(255,218,148,0.62)');
    heart.addColorStop(1, 'rgba(255,195,105,0)');
    x.fillStyle = heart;
    x.fillRect(0, 0, S, S);

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
}

const starMat = new THREE.SpriteMaterial({
    map: createStarTexture(),
    color: 0xffffff,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    opacity: 0,
});
const star = new THREE.Sprite(starMat);
star.position.set(0, TREE.starY, 0);
star.scale.set(3.55, 3.55, 1);
star.renderOrder = 4;
spin.add(star);

/* ————————————————————————————— Assemble layers ————————————————————————————— */

const foliage = buildFoliage();
spin.add(foliage);
const lights = buildLights();
spin.add(lights);
const motes = buildMotes();
scene.add(motes);

/* ————————————————————————————— 5 · Silk ribbons: garnet velvet + champagne satin ————————————————————————————— */

const ribbons = [];
function buildRibbon(style) {
    const { turns, dir, startT, endT, phase, width, segments, cols, radiusFactor, edgeHex, sheenHex, baseOpacity, flutter } = style;
    const edge = new THREE.Color(edgeHex);
    const sheen = new THREE.Color(sheenHex);
    const positions = new Float32Array((segments + 1) * cols * 3);
    const colors = new Float32Array((segments + 1) * cols * 3);
    const indices = [];
    const halfT = width / (2 * TREE.height);

    for (let r = 0; r <= segments; r++) {
        const u = r / segments;
        const centreT = lerp(startT, endT, u);
        const theta = phase + dir * turns * TAU * u;
        const cosT = Math.cos(theta), sinT = Math.sin(theta);
        // satin catches light in soft travelling folds along its length
        const fold = 0.58 + 0.42 * Math.pow(0.5 + 0.5 * Math.sin(u * TAU * turns * 1.45 + phase + dir * 0.7), 1.7);
        for (let c = 0; c < cols; c++) {
            const s = -1 + 2 * c / (cols - 1);
            const t = clamp(centreT + s * halfT, 0.012, 0.955);
            const radius = TREE.radius * Math.pow(1 - t, 1.02) * radiusFactor + 0.08;
            const ripple = Math.sin(u * TAU * turns * 1.25 + s * 1.8 + phase) * flutter * (1 - t * 0.35);
            const y = TREE.baseY + t * TREE.height + ripple;
            const idx = (r * cols + c) * 3;
            positions[idx] = Math.cos(theta) * radius;
            positions[idx + 1] = y;
            positions[idx + 2] = Math.sin(theta) * radius;

            // deep edges, luminous silk along the crown of the ribbon
            const ridge = Math.exp(-s * s * 2.25);
            const lit = clamp(ridge * fold, 0, 1);
            colors[idx] = lerp(edge.r, sheen.r, lit);
            colors[idx + 1] = lerp(edge.g, sheen.g, lit);
            colors[idx + 2] = lerp(edge.b, sheen.b, lit);
        }
    }
    for (let r = 0; r < segments; r++) {
        for (let c = 0; c < cols - 1; c++) {
            const a = r * cols + c, b = (r + 1) * cols + c, d = (r + 1) * cols + c + 1, e = r * cols + c + 1;
            indices.push(a, b, d, a, d, e);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0,
        depthTest: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 0;
    mesh.visible = false;
    spin.add(mesh);
    ribbons.push({ mesh, mat, segments, cols, baseOpacity });
}

// a wide garnet velvet ribbon with a soft rose sheen
const VELVET_RIBBON = { turns: 2.62, dir: 1, startT: 0.052, endT: 0.862, phase: -0.55, width: 0.39, segments: 640, cols: 9, radiusFactor: 0.948, edgeHex: '#26060f', sheenHex: '#a83a50', baseOpacity: 0.95, flutter: 0.055 };
// a finer champagne-gold satin criss-crossing the other way
const GOLD_RIBBON = { turns: 2.08, dir: -1, startT: 0.082, endT: 0.892, phase: 2.2, width: 0.23, segments: 600, cols: 7, radiusFactor: 0.975, edgeHex: '#8a521f', sheenHex: '#ffe2a0', baseOpacity: 0.96, flutter: 0.045 };
buildRibbon(VELVET_RIBBON);
buildRibbon(GOLD_RIBBON);

/* ————————————————————————————— 6 · Jewels on the ribbons: glossy baubles, pearls and tiny star charms ————————————————————————————— */

const ornaments = [];
const baubleTexCache = {};
const BAUBLE_PALETTES = {
    champagne: { hi: '#fff8e1', light: '#ffe6a6', base: '#e2ad62', mid: '#b77a3a', dark: '#6e3d18', glow: 'rgba(255,204,120,0.38)' },
    rose: { hi: '#fff1e6', light: '#ffcdb5', base: '#e79a86', mid: '#b5655a', dark: '#73372f', glow: 'rgba(255,170,150,0.32)' },
    pearl: { hi: '#ffffff', light: '#fff9ea', base: '#efdcb8', mid: '#bfa477', dark: '#806744', glow: 'rgba(255,238,205,0.32)' },
    garnet: { hi: '#ffd9c9', light: '#e06a74', base: '#a32b43', mid: '#741a34', dark: '#3d0a20', glow: 'rgba(230,70,95,0.28)' },
    emerald: { hi: '#e6fff2', light: '#7bd6aa', base: '#1f906a', mid: '#146149', dark: '#073a2c', glow: 'rgba(60,210,155,0.24)' },
};

function baubleTexture(kind) {
    if (baubleTexCache[kind]) return baubleTexCache[kind];
    const p = BAUBLE_PALETTES[kind];
    const S = 192;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const x = cv.getContext('2d');
    const c = S / 2, R = 68;
    x.clearRect(0, 0, S, S);
    // soft candle-lit bloom around the glass
    const glow = x.createRadialGradient(c, c, R * 0.65, c, c, S * 0.5);
    glow.addColorStop(0, p.glow);
    glow.addColorStop(0.56, p.glow.replace(/[\d.]+\)$/, '0.09)'));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = glow;
    x.fillRect(0, 0, S, S);
    // polished glass sphere: light falls from the upper left
    const sphere = x.createRadialGradient(c - R * 0.32, c - R * 0.38, R * 0.04, c, c, R * 1.04);
    sphere.addColorStop(0, p.hi);
    sphere.addColorStop(0.18, p.light);
    sphere.addColorStop(0.44, p.base);
    sphere.addColorStop(0.76, p.mid);
    sphere.addColorStop(1, p.dark);
    x.beginPath(); x.arc(c, c, R, 0, TAU); x.fillStyle = sphere; x.fill();
    // warm reflected light kissing the lower rim
    x.save();
    x.beginPath(); x.arc(c, c, R - 1.5, 0, TAU); x.clip();
    const rim = x.createRadialGradient(c + R * 0.22, c + R * 0.56, 0, c + R * 0.16, c + R * 0.48, R * 0.82);
    rim.addColorStop(0, 'rgba(255,238,206,0.32)');
    rim.addColorStop(0.5, 'rgba(255,210,150,0.07)');
    rim.addColorStop(1, 'rgba(255,210,150,0)');
    x.fillStyle = rim; x.fillRect(0, 0, S, S);
    x.restore();
    // crisp specular window + tiny satellite glint
    x.save();
    x.fillStyle = 'rgba(255,255,248,0.92)';
    x.beginPath(); x.ellipse(c - R * 0.33, c - R * 0.4, R * 0.17, R * 0.105, -0.62, 0, TAU); x.fill();
    x.fillStyle = 'rgba(255,255,248,0.62)';
    x.beginPath(); x.arc(c - R * 0.5, c - R * 0.13, R * 0.052, 0, TAU); x.fill();
    x.restore();
    x.lineWidth = 1.1; x.strokeStyle = 'rgba(255,244,220,0.28)';
    x.beginPath(); x.arc(c, c, R - 1.2, 0.15, 1.35); x.stroke();
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    baubleTexCache[kind] = tex;
    return tex;
}

function ribbonPoint(style, u, side = 0, lift = 0.06) {
    const t = clamp(lerp(style.startT, style.endT, u), 0.015, 0.95);
    const theta = style.phase + style.dir * style.turns * TAU * u + side * 0.038;
    const radius = TREE.radius * Math.pow(1 - t, 1.02) * style.radiusFactor + 0.08 + lift;
    return new THREE.Vector3(Math.cos(theta) * radius, TREE.baseY + t * TREE.height, Math.sin(theta) * radius);
}

function addBauble(style, u, kind, sizeWorld, lift, kindStars = false) {
    const mat = new THREE.SpriteMaterial({ map: baubleTexture(kind), transparent: true, depthTest: false, depthWrite: false, opacity: 0 });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(ribbonPoint(style, u, 0, lift));
    sprite.scale.set(0.001, 0.001, 1);
    sprite.renderOrder = 3;
    sprite.visible = false;
    spin.add(sprite);
    ornaments.push({ sprite, mat, kind: 'bauble', u, baseScale: sizeWorld, phase: rng() * TAU, speed: 0.6 + rng() * 1.1, alpha: 0.95 });
}

function buildOrnaments() {
    random = mulberry32(0x0a11ce77);
    const jewelKinds = [['champagne', 0.30], ['rose', 0.22], ['pearl', 0.20], ['garnet', 0.18], ['emerald', 0.10]];
    // larger cut-glass baubles hanging from the lower edge of the garnet velvet ribbon
    for (let i = 0; i < 23; i++) {
        const u = 0.065 + (i / 22) * 0.865 + (rng() - 0.5) * 0.012;
        const kind = pick(jewelKinds);
        const size = 0.35 + Math.pow(rng(), 1.65) * 0.27;
        addBauble(VELVET_RIBBON, clamp(u, 0.04, 0.94), kind, size, 0.075);
    }
    // seed pearls and tiny gold beads stitched along the champagne satin ribbon
    const pearlKinds = [['pearl', 0.46], ['champagne', 0.30], ['rose', 0.24]];
    for (let i = 0; i < 19; i++) {
        const u = 0.045 + (i / 18) * 0.91 + (rng() - 0.5) * 0.012;
        addBauble(GOLD_RIBBON, clamp(u, 0.04, 0.955), pick(pearlKinds), 0.225 + rng() * 0.115, 0.075);
    }
    // fine diamond-star charms floating between the boughs, each on its own twinkle clock
    const starTints = ['#fff2cf', '#ffe3a4', '#fff7e4', '#ffd9b0'];
    for (let i = 0; i < 26; i++) {
        const tt = 0.115 + Math.pow(rng(), 0.82) * 0.79;
        const theta = i * GOLDEN + rng() * 0.65;
        const rr = TREE.radius * Math.pow(1 - tt, 1.02) * (0.79 + rng() * 0.27);
        const mat = new THREE.SpriteMaterial({ map: starMat.map, color: new THREE.Color(starTints[Math.floor(rng() * starTints.length)]), transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
        const sprite = new THREE.Sprite(mat);
        sprite.position.set(Math.cos(theta) * rr, TREE.baseY + tt * TREE.height + (rng() - 0.5) * 0.35, Math.sin(theta) * rr);
        sprite.scale.set(0.001, 0.001, 1);
        sprite.renderOrder = 3;
        sprite.visible = false;
        spin.add(sprite);
        ornaments.push({ sprite, mat, kind: 'star', revealAt: 0.34 + tt * 1.28 + rng() * 0.12, baseScale: 0.22 + Math.pow(rng(), 1.8) * 0.34, phase: rng() * TAU, speed: 1.2 + rng() * 2.8, dir: rng() < 0.5 ? -1 : 1, alpha: 0.94 });
    }
}
buildOrnaments();

function updateOrnaments(revealNow, bloomEase, time) {
    const treeVisible = 1 - bloomEase;
    const ribbonProgress = smoothstep(0.06, 1.72, revealNow);
    for (const o of ornaments) {
        let a, sc, op;
        if (o.kind === 'bauble') {
            a = smoothstep(o.u - 0.012, o.u + 0.075, ribbonProgress);
            const pulse = 0.92 + 0.08 * Math.sin(time * o.speed + o.phase);
            sc = o.baseScale * (0.28 + 0.72 * easeOut(a)) * (0.97 + 0.03 * pulse);
            op = a * treeVisible * o.alpha * pulse;
        } else {
            a = smoothstep(o.revealAt - 0.05, o.revealAt + 0.18, revealNow);
            const tw = 0.42 + 0.58 * Math.pow(0.5 + 0.5 * Math.sin(time * o.speed + o.phase), 2.1);
            sc = o.baseScale * (0.52 + 0.48 * easeOut(a)) * (0.72 + 0.32 * tw);
            op = a * treeVisible * o.alpha * tw;
            o.mat.rotation = time * 0.075 * o.dir + o.phase * 0.2;
        }
        if (sc <= 0.001 || op <= 0.002) { o.sprite.visible = false; o.mat.opacity = 0; }
        else {
            o.sprite.visible = true;
            o.mat.opacity = op;
            o.sprite.scale.set(sc, sc, 1);
        }
    }
}

/* ————————————————————————————— Memory lockets (user photos, local only) ————————————————————————————— */

const photos = [];
let focusCursor = 0;
let focusActive = false;
let galaxyScale = 1;

function loadImg(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('image decode failed'));
        img.src = url;
    });
}

function makeMedallionTexture(img) {
    const S = 384;
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const x = cv.getContext('2d');
    const cx = S / 2, cy = S / 2;
    x.clearRect(0, 0, S, S);

    // soft candle halo around the gold ring
    x.save();
    x.globalCompositeOperation = 'lighter';
    const halo = x.createRadialGradient(cx, cy, S * 0.34, cx, cy, S * 0.5);
    halo.addColorStop(0, 'rgba(255,208,124,0.30)');
    halo.addColorStop(0.55, 'rgba(255,190,100,0.09)');
    halo.addColorStop(1, 'rgba(255,190,100,0)');
    x.fillStyle = halo;
    x.fillRect(0, 0, S, S);
    x.restore();

    // polished gold surround
    const R = S * 0.425;
    x.save();
    x.beginPath();
    x.arc(cx, cy, R, 0, TAU);
    const ring = x.createLinearGradient(0, S * 0.075, S * 0.925, S);
    ring.addColorStop(0, '#8c6832');
    ring.addColorStop(0.16, '#f8e4b0');
    ring.addColorStop(0.34, '#c59a55');
    ring.addColorStop(0.50, '#fff3cf');
    ring.addColorStop(0.68, '#b58745');
    ring.addColorStop(0.85, '#f3d492');
    ring.addColorStop(1, '#7d5a2a');
    x.fillStyle = ring;
    x.fill();
    x.lineWidth = S * 0.0075;
    x.strokeStyle = 'rgba(54,33,11,0.62)';
    x.stroke();
    x.beginPath();
    x.arc(cx, cy, R - S * 0.018, 0, TAU);
    x.lineWidth = 1.3;
    x.strokeStyle = 'rgba(255,244,212,0.4)';
    x.stroke();
    x.restore();

    // photograph, clipped to the round aperture
    const IR = S * 0.384;
    x.save();
    x.beginPath();
    x.arc(cx, cy, IR, 0, TAU);
    x.clip();
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const scale = Math.max((IR * 2) / iw, (IR * 2) / ih);
    const dw = iw * scale, dh = ih * scale;
    try { x.filter = 'saturate(0.9) sepia(0.055) contrast(1.03) brightness(1.04)'; } catch (_) { /* older canvas */ }
    x.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
    x.filter = 'none';
    const vg = x.createRadialGradient(cx, cy, IR * 0.6, cx, cy, IR);
    vg.addColorStop(0, 'rgba(24,12,2,0)');
    vg.addColorStop(1, 'rgba(20,10,2,0.34)');
    x.fillStyle = vg;
    x.fillRect(0, 0, S, S);
    x.restore();

    // inner bevel lines
    x.save();
    x.beginPath();
    x.arc(cx, cy, IR, 0, TAU);
    x.lineWidth = S * 0.011;
    x.strokeStyle = 'rgba(46,27,8,0.8)';
    x.stroke();
    x.beginPath();
    x.arc(cx, cy, IR - S * 0.012, 0, TAU);
    x.lineWidth = 1.25;
    x.strokeStyle = 'rgba(255,241,202,0.38)';
    x.stroke();
    x.restore();

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.needsUpdate = true;
    return tex;
}

function layoutPhotos() {
    const n = photos.length;
    for (let i = 0; i < n; i++) {
        const p = photos[i];
        // nestled inside the glowing boughs from lower skirt to near the crown;
        // the wider skirt holds more lockets, the narrow crown is kept airy so photos never crowd
        const u = n === 1 ? 0 : i / (n - 1);
        const t = n === 1 ? 0.36 : 0.14 + 0.64 * Math.pow(u, 1.28);
        const theta = i * GOLDEN + 0.85 + (i % 3) * 0.11;
        const rad = TREE.radius * Math.pow(1 - t, 1.02) * 0.845 + 0.05;
        p.treePos.set(Math.cos(theta) * rad, TREE.baseY + t * TREE.height - 0.18, Math.sin(theta) * rad);
        // as the tree unfurls from the box, lockets bloom one after another from the lower boughs upward
        const heightNorm = clamp((p.treePos.y - TREE.bottom) / (TREE.top - TREE.bottom), 0, 1);
        p.revealAt = 0.22 + heightNorm * 1.22;

        // in the galaxy they drift along the outer arms like little constellations
        const gr = 3.55 + ((i * 1.57) % 5.9);
        const ga = i * GOLDEN * 0.86 + 0.42;
        p.galaxyPos.set(Math.cos(ga) * gr * galaxyScale, 0.3 + Math.sin(i * 1.7) * 0.22, Math.sin(ga) * gr * galaxyScale);

        // on the tree the lockets are delicate little charms; they only open out large once they scatter into the galaxy
        p.baseScale = (n <= 3 ? 1.02 : n <= 6 ? 0.92 : n <= 10 ? 0.84 : n <= 16 ? 0.78 : 0.68) * p.sizeJitter * (TOUCH_DEVICE ? 1.18 : 1);
    }
}

function updatePhotoCounter() {
    if (!photos.length) {
        photoCountEl.hidden = true;
        return;
    }
    photoCountEl.hidden = false;
    photoCountEl.textContent = `${photos.length} 帧回忆`;
}

async function handleFiles(fileList) {
    const all = Array.from(fileList || []);
    const files = all.filter((f) => (f.type && f.type.startsWith('image/')) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name || ''));
    if (!files.length) { toast('只接收照片哦，请选择图片文件'); return; }
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) { toast(`树梢已挂满 ${MAX_PHOTOS} 帧回忆`); return; }
    const take = files.slice(0, room);
    addBtn.disabled = true;
    const results = await Promise.allSettled(take.map(async (file) => {
        const url = URL.createObjectURL(file);
        try {
            const img = await loadImg(url);
            return { img, url };
        } catch (err) {
            URL.revokeObjectURL(url);
            throw err;
        }
    }));
    let added = 0;
    for (const res of results) {
        if (res.status !== 'fulfilled') continue;
        hangPhoto(res.value.img, res.value.url, 0);
        added++;
    }
    addBtn.disabled = false;
    fileInput.value = '';
    if (!added) { toast('这些照片没能打开，换几张试试'); return; }
    layoutPhotos();
    updatePhotoCounter();
    theBloomBump = 1; // brief golden shimmer also handled by CSS? keep subtle via star pulse below
    const skipped = files.length - take.length;
    toast(skipped > 0 ? `已挂上 ${added} 帧回忆 · 树梢放不下另外 ${skipped} 张了` : `已挂上 ${added} 帧回忆 · 照片只留在你的电脑里`);
}
let theBloomBump = 0;

function hangPhoto(img, url, delay = 0) {
    const tex = makeMedallionTexture(img);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, opacity: 0 });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(0, -0.2, 0);
    sprite.scale.set(0.01, 0.01, 1);
    sprite.renderOrder = 5;
    spin.add(sprite);
    photos.push({ sprite, url, appear: 0, revealAt: 0, phase: rng() * TAU, treePos: new THREE.Vector3(), galaxyPos: new THREE.Vector3(), baseScale: 1, sizeJitter: 0.965 + rng() * 0.075 });
}

// Curated photographs baked alongside the page (assets/photos/manifest.json). They arrive with the gift.
async function loadBakedPhotos() {
    try {
        const res = await fetch('./assets/photos/manifest.json', { cache: 'no-store' });
        if (!res.ok) return;
        const list = await res.json();
        if (!Array.isArray(list)) return;
        const room = MAX_PHOTOS - photos.length;
        const loadList = list.slice(0, room);
        const settled = await Promise.allSettled(loadList.map(async (name) => {
            const url = './assets/photos/' + encodeURIComponent(name);
            const img = await loadImg(url);
            return { img, url };
        }));
        let added = 0;
        for (const r of settled) {
            if (r.status !== 'fulfilled') continue;
            hangPhoto(r.value.img, r.value.url, 0);
            added++;
        }
        if (added) { layoutPhotos(); updatePhotoCounter(); }
    } catch (err) {
        console.warn('[étoile] baked photographs unavailable', err);
    }
}

function updatePhotos(dt, time, bloomEase, revealNow) {
    for (const p of photos) {
        // wait until the growing boughs reach this locket's height; then it blooms out of the dust
        if (revealNow >= p.revealAt) p.appear = Math.min(1, p.appear + dt * (REDUCED ? 2.4 : 1.52));
        const raw = clamp(p.appear, 0, 1);
        const ap = easeOut(raw);
        const alpha = smoothstep(0, 0.58, raw);
        const bob = Math.sin(time * 0.72 + p.phase) * 0.075 * (1 - bloomEase);
        // a subtle outward breath as it first materialises
        p.sprite.position.lerpVectors(p.treePos, p.galaxyPos, bloomEase);
        p.sprite.position.y += bob + (1 - ap) * 0.12 * (1 - bloomEase);
        const pulse = 1 + Math.sin(time * 0.9 + p.phase) * 0.022 * (1 - bloomEase);
        const sc = p.baseScale * pulse * lerp(1, 1.68, bloomEase) * (0.06 + 0.94 * ap);
        p.sprite.scale.set(Math.max(sc, 0.001), Math.max(sc, 0.001), 1);
        p.sprite.material.opacity = alpha * lerp(1, 0.9, bloomEase);
        p.sprite.material.rotation = Math.sin(time * 0.24 + p.phase) * 0.045 * (1 - bloomEase) + (1 - ap) * 0.52;
    }
}

function enterFocus(photo = null) {
    if (!photos.length) return;
    if (focusActive) return;
    const p = photo || photos[focusCursor++ % photos.length];
    focusImg.src = p.url;
    focusView.classList.add('is-visible');
    focusView.setAttribute('aria-hidden', 'false');
    focusActive = true;
}
function leaveFocus() {
    if (!focusActive) return;
    focusView.classList.remove('is-visible');
    focusView.setAttribute('aria-hidden', 'true');
    focusActive = false;
}
// Mouse click or finger tap: a medallion opens on its own; tapping the dark veil closes it.
focusView.addEventListener('click', leaveFocus);
{
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let tapStart = null;
    canvas.addEventListener('pointerdown', (e) => {
        if (!e.isPrimary) return;
        tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    canvas.addEventListener('pointerup', (e) => {
        if (!e.isPrimary || !tapStart || !photos.length) return;
        const moved = Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y);
        const elapsedTap = performance.now() - tapStart.t;
        tapStart = null;
        if (moved > 9 || elapsedTap > 480) return; // it was a drag / orbit, not a tap
        pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
        pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hit = raycaster.intersectObjects(photos.map((p) => p.sprite), false)[0];
        if (hit) enterFocus(photos.find((p) => p.sprite === hit.object));
    });
    canvas.addEventListener('pointercancel', () => { tapStart = null; });
}

addBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => handleFiles(e.target.files));

// drag & drop anywhere on the page
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    document.body.classList.add('is-dropping');
});
window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', (e) => {
    if (dragDepth <= 0) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) document.body.classList.remove('is-dropping');
});
window.addEventListener('drop', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('is-dropping');
    handleFiles(e.dataTransfer.files);
});

/* ————————————————————————————— Modes & status ————————————————————————————— */

let mode = 'TREE';
let hand = { detected: false, x: 0, y: 0 };
let handDrive = 0;

function modeVerb(next) {
    return next === 'GALAXY' ? '星光化作星河' : '星光聚成圣诞树';
}
function setMode(next, source = 'ui') {
    if (next !== 'TREE' && next !== 'GALAXY') return;
    const changed = next !== mode;
    mode = next;
    document.body.dataset.mode = mode;
    toggleBtn.dataset.mode = mode;
    toggleLabel.textContent = mode === 'GALAXY' ? '聚星成树' : '化作星尘';
    if (source === 'ui') setStatus(modeVerb(mode), 'live');
    if (changed) theBloomBump = Math.max(theBloomBump, 0.6);
}
function toggleMode(source = 'ui') { setMode(mode === 'TREE' ? 'GALAXY' : 'TREE', source); }
toggleBtn.addEventListener('click', () => toggleMode('ui'));
document.body.dataset.mode = mode;
toggleBtn.dataset.mode = mode;

window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target && e.target.tagName) || '';
    const inControl = tag === 'INPUT' || tag === 'BUTTON' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.code === 'Space') {
        if (inControl) return;
        e.preventDefault();
        toggleMode('ui');
    } else if (e.key === 'h' || e.key === 'H') {
        document.body.classList.toggle('ui-hidden');
    } else if (e.key === 't' || e.key === 'T') {
        setMode('TREE', 'ui');
    } else if (e.key === 's' || e.key === 'S' || e.key === 'g' || e.key === 'G') {
        setMode('GALAXY', 'ui');
    } else if (e.key === 'Escape') {
        if (document.body.classList.contains('ui-hidden')) document.body.classList.remove('ui-hidden');
    }
});

/* ————————————————————————————— Gesture reader ————————————————————————————— */

let landmarker = null;
let lastVideoTime = -1;
let gestureErrors = 0;
let candidate = 'NONE';
let candidateFrames = 0;
let stable = 'NONE';
let wasPresent = false;
let gestureStarting = false;
let gestureLoopRunning = false;
let cameraStream = null;

const GESTURE = { FIST: 1.5, OPEN: 1.72, PINCH: 0.35, MIN_HAND: 0.02 };

function setGateLabel(label) {
    const span = gestureGate.querySelector('span');
    if (span) span.textContent = label;
}

function showGestureRetry(label, message) {
    if (TOUCH_DEVICE) {
        document.body.classList.remove('touch-pending', 'camera-live');
        document.body.classList.add('gesture-failed');
        setGateLabel(label);
        gestureGate.hidden = false;
        gestureGate.disabled = false;
        delete gestureGate.dataset.busy;
    }
    setStatus(message, 'dim');
}

async function startGestures() {
    if (gestureStarting || gestureLoopRunning) return;
    gestureStarting = true;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        console.warn('[étoile] getUserMedia is unavailable in this browser');
        gestureStarting = false;
        showGestureRetry('请用系统浏览器打开', '当前浏览器不支持摄像头 · 请用 Safari 或 Chrome 打开');
        return;
    }

    // IMPORTANT: ask for the camera FIRST, synchronously inside the tap. Mobile Safari drops the
    // user-activation after a long await, so loading the AI model before this made the camera fail.
    setStatus('请允许使用摄像头', 'live');
    try {
        if (cameraStream) cameraStream.getTracks().forEach((t) => t.stop());
        try {
            cameraStream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: { facingMode: { ideal: 'user' }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
            });
        } catch (firstErr) {
            if (firstErr && (firstErr.name === 'OverconstrainedError' || firstErr.name === 'TypeError')) {
                cameraStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
            } else {
                throw firstErr;
            }
        }
        video.srcObject = cameraStream;
        video.muted = true;
        video.autoplay = true;
        video.setAttribute('muted', '');
        video.setAttribute('playsinline', '');
        video.setAttribute('webkit-playsinline', '');
        video.style.display = 'block';
        if (TOUCH_DEVICE) document.body.classList.add('camera-live');
        // do not await play here: attaching and playing straight away keeps iOS happy
        const playPromise = video.play();
        if (playPromise && playPromise.catch) playPromise.catch(() => {});
    } catch (err) {
        console.warn('[étoile] camera unavailable:', err && err.name, err && err.message);
        gestureStarting = false;
        const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
        showGestureRetry(denied ? '请在设置里允许摄像头后重试' : '摄像头没打开 · 点这里重试', denied ? '摄像头权限被拒绝 · 请在浏览器设置里允许后重试' : '未启用摄像头 · 轻触下方按钮也能聚散');
        return;
    }

    setStatus('正在加载手势模型…', 'live');
    try {
        if (!landmarker) {
            const vision = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
            let lastErr = null;
            // Some mobile WebViews fail to create a GPU delegate; fall back to CPU transparently.
            for (const delegate of ['GPU', 'CPU']) {
                try {
                    landmarker = await HandLandmarker.createFromOptions(vision, {
                        baseOptions: { modelAssetPath: './vendor/mediapipe/hand_landmarker.task', delegate },
                        runningMode: 'VIDEO',
                        numHands: 1,
                    });
                    lastErr = null;
                    break;
                } catch (delegateErr) {
                    lastErr = delegateErr;
                    console.warn(`[étoile] hand model ${delegate} delegate failed`, delegateErr);
                }
            }
            if (lastErr || !landmarker) throw lastErr || new Error('hand model unavailable');
        }
    } catch (err) {
        console.warn('[étoile] gesture model unavailable', err);
        try { if (cameraStream) cameraStream.getTracks().forEach((t) => t.stop()); } catch (_) { /* noop */ }
        cameraStream = null;
        video.srcObject = null;
        gestureStarting = false;
        showGestureRetry('模型没加载好 · 点这里重试', '手势模型加载失败 · 请重试或点下方按钮');
        return;
    }

    // wait for the first real video frame (with a timeout so a slow phone still proceeds)
    await new Promise((resolve) => {
        if (video.readyState >= 2 && video.videoWidth > 0) return resolve();
        let done = false;
        const finish = () => { if (done) return; done = true; resolve(); };
        video.addEventListener('loadeddata', finish, { once: true });
        video.addEventListener('playing', finish, { once: true });
        setTimeout(finish, 2500);
    });
    try { await video.play(); } catch (_) { /* muted + playsinline normally plays */ }
    cameraStream.getVideoTracks().forEach((track) => {
        track.addEventListener('ended', () => {
            document.body.classList.remove('camera-live');
            if (gestureLoopRunning) setStatus('摄像头被系统暂停 · 轻触重试', 'dim');
        });
    });
    gestureStarting = false;
    setStatus('伸出手，让星光回应你', 'live');
    if (!gestureLoopRunning) {
        gestureLoopRunning = true;
        predictWebcam();
    }
}

function predictWebcam() {
    requestAnimationFrame(predictWebcam);
    if (!landmarker || video.readyState < 2 || video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;
    try {
        const result = landmarker.detectForVideo(video, performance.now());
        readHand(result);
        gestureErrors = 0;
    } catch (err) {
        if (++gestureErrors === 30) {
            console.warn('[étoile] gesture stream degraded', err);
            setStatus('手势有些累了 · 轻触下方按钮也能聚散', 'dim');
        }
    }
}

function readHand(result) {
    const lm = result && result.landmarks && result.landmarks[0];
    if (!lm) {
        if (wasPresent) {
            wasPresent = false;
            candidate = 'NONE'; candidateFrames = 0; stable = 'NONE';
            hand.detected = false;
            leaveFocus();
            setStatus('伸出手，让星光回应你', 'live');
        }
        hand.detected = false;
        return;
    }
    const wrist = lm[0], mcp = lm[9];
    const size = Math.hypot(mcp.x - wrist.x, mcp.y - wrist.y);
    if (size < GESTURE.MIN_HAND) { hand.detected = false; return; }
    if (!wasPresent) { wasPresent = true; }
    hand.detected = true;
    hand.x = -(mcp.x - 0.5) * 2;
    hand.y = (mcp.y - 0.5) * 2;

    const tips = [lm[8], lm[12], lm[16], lm[20]];
    const avg = tips.reduce((sum, t) => sum + Math.hypot(t.x - wrist.x, t.y - wrist.y), 0) / tips.length;
    const extension = avg / size;
    const pinch = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y) / size;

    let g = 'NONE';
    if (extension < GESTURE.FIST) g = 'FIST';
    else if (pinch < GESTURE.PINCH) g = 'PINCH';
    else if (extension > GESTURE.OPEN) g = 'OPEN';

    if (g === candidate) candidateFrames++;
    else { candidate = g; candidateFrames = 1; }
    if (candidateFrames < 4) return;
    const previous = stable;
    stable = candidate;

    if (stable === 'FIST') {
        leaveFocus();
        setMode('TREE', 'gesture');
        setStatus('握拳 · 星光聚成树', 'live');
    } else if (stable === 'OPEN') {
        leaveFocus();
        setMode('GALAXY', 'gesture');
        setStatus('张开手掌 · 星光化作星河', 'live');
    } else if (stable === 'PINCH') {
        if (previous !== 'PINCH') {
            if (photos.length) {
                enterFocus();
                setStatus('轻轻捏合 · 拾起一帧回忆', 'live');
            } else {
                setStatus('先放入一张照片，再轻轻捏合', 'live');
            }
        }
    } else if (stable === 'NONE') {
        if (focusActive) leaveFocus();
        setStatus(mode === 'GALAXY' ? '摊开掌心，左右移动可牵引星河' : '伸出手，让星光回应你', 'live');
    }
}

/* ————————————————————————————— Resize ————————————————————————————— */

function fitDistance(aspect) {
    if (aspect < 0.82) return BASE_DISTANCE * (0.82 / Math.max(aspect, 0.42));
    return BASE_DISTANCE;
}
function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, TOUCH_DEVICE ? 1.6 : 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const dist = fitDistance(camera.aspect);
    const dir = camera.position.clone().sub(controls.target);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0.3, 1);
    dir.normalize();
    camera.position.copy(controls.target).addScaledVector(dir, dist);
    controls.minDistance = dist * 0.68;
    controls.maxDistance = dist * 1.32;
    camera.updateProjectionMatrix();
    // tall phones: let the tree float a touch lower so the greeting sits in clear velvet above it
    world.position.y = camera.aspect < 0.62 ? -0.85 : 0;
    const pxPerWorld = h / (2 * dist * Math.tan(15 * DEG));
    const floorPx = h / 2 + (TARGET.y - (TREE.bottom + world.position.y)) * pxPerWorld;
    backdropMat.uniforms.uFloor.value = clamp(1 - floorPx / h, 0.06, 0.4);
    backdropMat.uniforms.uAspect.value = w / h;
    foliageMat.uniforms.uDpr.value = dpr;
    lightsMat.uniforms.uDpr.value = dpr;
    motesMat.uniforms.uDpr.value = dpr;
    // keep the spiral arms inside narrow phone screens; big screens show it at full span
    const fitRadius = (camera.aspect * 0.90 * dist * Math.tan(15 * DEG)) / (GALAXY_RADIUS * 1.05);
    galaxyScale = clamp(fitRadius, 0.46, 1);
    foliageMat.uniforms.uGalaxyScale.value = galaxyScale;
    lightsMat.uniforms.uGalaxyScale.value = galaxyScale;
    if (photos.length) layoutPhotos();
}
window.addEventListener('resize', resize);
resize();

/* ————————————————————————————— Animation ————————————————————————————— */

let elapsed = 0;
let reveal = 0;
let bloom = 0;
let previousNow = performance.now();

function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0.001, (now - previousNow) / 1000));
    previousNow = now;
    elapsed += dt * (REDUCED ? 0.35 : 1);
    if (giftOpened && (REDUCED || now - giftOpenedAt > 185)) {
        reveal = REDUCED ? 10 : Math.min(10, reveal + dt * 1.04);
    }

    const targetBloom = mode === 'GALAXY' ? 1 : 0;
    bloom = THREE.MathUtils.damp(bloom, targetBloom, 1.5, dt);
    if (Math.abs(bloom - targetBloom) < 0.0004) bloom = targetBloom;
    const bloomEase = bloom * bloom * (3 - 2 * bloom);

    theBloomBump = Math.max(0, theBloomBump - dt * 1.35);

    // shader clocks
    foliageMat.uniforms.uTime.value = elapsed;
    foliageMat.uniforms.uBloom.value = bloom;
    foliageMat.uniforms.uReveal.value = reveal;
    lightsMat.uniforms.uTime.value = elapsed;
    lightsMat.uniforms.uBloom.value = bloom;
    lightsMat.uniforms.uReveal.value = reveal;
    motesMat.uniforms.uTime.value = elapsed;
    motesMat.uniforms.uReveal.value = smoothstep(0.2, 1.7, reveal);
    backdropMat.uniforms.uTime.value = elapsed;

    // the silk ribbons unfurl upward from the roots as the gift opens, then dissolve into the galaxy
    const ribbonProgress = smoothstep(0.08, 1.78, reveal);
    const ribbonFade = smoothstep(0.02, 0.26, reveal) * (1 - bloomEase);
    for (const rb of ribbons) {
        const indexCount = Math.floor(rb.segments * ribbonProgress) * (rb.cols - 1) * 6;
        rb.mesh.geometry.setDrawRange(0, indexCount);
        rb.mat.opacity = rb.baseOpacity * ribbonFade;
        rb.mesh.visible = indexCount > 0 && ribbonFade > 0.002;
    }
    updateOrnaments(reveal, bloomEase, elapsed);

    // hand steers the turning of the boughs / galaxy
    handDrive = THREE.MathUtils.damp(handDrive, hand.detected ? hand.x : 0, 2.1, dt);
    const baseSpin = mode === 'GALAXY' ? 0.072 : 0.050;
    spin.rotation.y += dt * (baseSpin * (REDUCED ? 0.35 : 1) + handDrive * (mode === 'GALAXY' ? 0.92 : 0.50));

    // the tree lays itself down into a celestial rose when blooming
    const targetTilt = bloomEase * 0.60;
    tilt.rotation.x = THREE.MathUtils.damp(tilt.rotation.x, targetTilt, 1.65, dt);

    // star: crown jewel of the tree, heart of the galaxy
    const starIn = REDUCED ? 1 : smoothstep(1.05, 2.35, reveal);
    star.position.y = lerp(TREE.starY, 0.3, bloomEase);
    star.material.opacity = starIn * (0.86 + 0.14 * Math.sin(elapsed * 1.55));
    const bump = 1 + theBloomBump * 0.09;
    const sparkle = 1 + 0.032 * Math.sin(elapsed * 1.62) + 0.016 * Math.sin(elapsed * 2.87 + 1.1);
    const starScale = lerp(3.55, 4.35, bloomEase) * sparkle * bump;
    star.scale.set(starScale, starScale, 1);

    if (giftOpened) updatePhotos(dt, elapsed, bloomEase, reveal);

    controls.update();
    renderer.render(scene, camera);
}

requestAnimationFrame(frame);
loadBakedPhotos();

// On phones the camera is requested synchronously inside this tap (mobile Safari / Chrome permission rules).
// The listener stays attached so a denied / interrupted attempt can always be retried without reloading.
gestureGate.addEventListener('click', async () => {
    if (gestureGate.dataset.busy) return;
    gestureGate.dataset.busy = '1';
    gestureGate.disabled = true;
    document.body.classList.remove('touch-pending', 'gesture-failed');
    gestureGate.hidden = true;
    await startGestures();
    delete gestureGate.dataset.busy;
    gestureGate.disabled = false;
});
if (TOUCH_DEVICE) {
    // The first tap lands on the gift box. openGift() uses that same gesture to request the camera automatically.
    gestureGate.hidden = true;
} else {
    startGestures();
}

// preview hooks for ?debug=1 (used to check gestures without a camera)
if (new URLSearchParams(location.search).has('debug')) {
    window.__etoile = { setMode, toggleMode, enterFocus, leaveFocus, openGift, photos };
}

// allow the browser to release the WebGL context cleanly on hot reload
window.addEventListener('beforeunload', () => {
    try { if (video.srcObject) video.srcObject.getTracks().forEach((t) => t.stop()); } catch (_) { /* noop */ }
});
