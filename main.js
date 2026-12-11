import * as THREE from "three";
import * as CANNON from "cannon-es";

// --- CENTRAL GAME CONFIGURATION ---
const GAME_CONFIG = {
  starDurationSec: 60,        // 1 minute per star
  levelDurationSec: 6 * 60,   // 6 minutes overall limit
  maxPoliceCars: 5,
  maxPoliceBikes: 2,
  worldLimit: 185,
  avenues: [-110, 0, 110],
  takedownMinKmh: 105,
  takedownBasePoints: 250,
  levelClearBonus: 2500
};

// Escalating pursuit roster per star level
function getRosterForStars(stars) {
  if (stars === 1) return { cars: 2, bikes: 0, heli: false };
  if (stars === 2) return { cars: 3, bikes: 0, heli: false };
  if (stars === 3) return { cars: 4, bikes: 1, heli: false };
  if (stars === 4) return { cars: 5, bikes: 2, heli: true };
  return { cars: 5, bikes: 2, heli: true };
}

const errBox = document.getElementById("errBox");
const speedEl = document.getElementById("speed");
const timeOfDayEl = document.getElementById("timeOfDay");
const stateEl = document.getElementById("state");
const wantedEl = document.getElementById("wanted");
const starTimerEl = document.getElementById("starTimer");
const levelTimerEl = document.getElementById("levelTimer");
const scoreEl = document.getElementById("score");
const takedownsEl = document.getElementById("takedowns");
const audioStatusEl = document.getElementById("audioStatus");
const nitroFillEl = document.getElementById("nitroFill");
const armorFillEl = document.getElementById("armorFill");
const radarCanvas = document.getElementById("radar");
const radarCtx = radarCanvas ? radarCanvas.getContext("2d") : null;

// Modal / Overlay elements
const modalOverlay = document.getElementById("modalOverlay");
const modalBadge = document.getElementById("modalBadge");
const modalTitle = document.getElementById("modalTitle");
const modalSubtitle = document.getElementById("modalSubtitle");
const summaryGrid = document.getElementById("summaryGrid");
const sumScoreEl = document.getElementById("sumScore");
const sumTakedownsEl = document.getElementById("sumTakedowns");
const sumStarsEl = document.getElementById("sumStars");
const sumTimeEl = document.getElementById("sumTime");
const modalActionBtn = document.getElementById("modalActionBtn");

function showErr(msg) {
  if (!errBox) return;
  errBox.style.display = "block";
  errBox.textContent = msg;
}
window.addEventListener("error", (e) => {
  showErr(`Runtime Error: ${e.message}\n${e.filename || ""}:${e.lineno || ""}`);
});
window.addEventListener("unhandledrejection", (e) => {
  showErr(`Promise Error: ${e.reason?.message || e.reason}`);
});

const toastEl = document.createElement("div");
toastEl.style.cssText = `
  position: fixed;
  top: 15%;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(14, 116, 144, 0.92);
  border: 1px solid #38bdf8;
  color: #f0f9ff;
  padding: 8px 18px;
  border-radius: 999px;
  font-size: 0.85rem;
  font-weight: 700;
  opacity: 0;
  transition: opacity 0.25s ease;
  pointer-events: none;
  z-index: 35;
  white-space: nowrap;
  max-width: 90vw;
  overflow: hidden;
  text-overflow: ellipsis;
`;
document.body.appendChild(toastEl);

let toastTimeout = null;
function showToast(text, isDanger = false) {
  toastEl.textContent = text;
  toastEl.style.background = isDanger ? "rgba(153, 27, 27, 0.92)" : "rgba(14, 116, 144, 0.92)";
  toastEl.style.borderColor = isDanger ? "#f87171" : "#38bdf8";
  toastEl.style.opacity = "1";
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toastEl.style.opacity = "0";
  }, 2100);
}

// --- 1. SCENE & DAY/SUNSET/NIGHT ATMOSPHERE ---
const scene = new THREE.Scene();
const fog = new THREE.FogExp2(0x3a1c3d, 0.0056);
scene.fog = fog;

const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 380);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
document.body.appendChild(renderer.domElement);

const hemiLight = new THREE.HemisphereLight(0xff9e6d, 0x1e1b4b, 0.9);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xff7b47, 2.2);
sunLight.position.set(-65, 36, -75);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 280;
Object.assign(sunLight.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120 });
scene.add(sunLight);

const skyOrbMat = new THREE.MeshBasicMaterial({ color: 0xff9d5c });
const skyOrb = new THREE.Mesh(new THREE.SphereGeometry(15, 24, 24), skyOrbMat);
skyOrb.position.set(-140, 34, -195);
scene.add(skyOrb);

const starGeo = new THREE.BufferGeometry();
const starCount = 450;
const starPos = new Float32Array(starCount * 3);
for (let i = 0; i < starCount; i++) {
  const angle = Math.random() * Math.PI * 2;
  const dist = 120 + Math.random() * 190;
  starPos[i * 3] = Math.cos(angle) * dist;
  starPos[i * 3 + 1] = 45 + Math.random() * 120;
  starPos[i * 3 + 2] = Math.sin(angle) * dist;
}
starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
const starMat = new THREE.PointsMaterial({ color: 0xe2e8f0, size: 1.1, transparent: true, opacity: 0.25 });
scene.add(new THREE.Points(starGeo, starMat));

const TIME_MODES = [
  {
    name: "Sunset",
    sky: new THREE.Color(0x281738),
    fog: new THREE.Color(0x3a1c3d),
    hemiSky: new THREE.Color(0xff9e6d),
    hemiGround: new THREE.Color(0x1e1b4b),
    hemiInt: 0.9,
    sunCol: new THREE.Color(0xff7b47),
    sunInt: 2.2,
    orbCol: new THREE.Color(0xff9d5c),
    orbY: 32,
    nightFactor: 0.45
  },
  {
    name: "Night",
    sky: new THREE.Color(0x070b19),
    fog: new THREE.Color(0x0b1124),
    hemiSky: new THREE.Color(0x38bdf8),
    hemiGround: new THREE.Color(0x090d16),
    hemiInt: 0.48,
    sunCol: new THREE.Color(0x60a5fa),
    sunInt: 0.65,
    orbCol: new THREE.Color(0xe2e8f0),
    orbY: 68,
    nightFactor: 1.0
  },
  {
    name: "Day",
    sky: new THREE.Color(0x38bdf8),
    fog: new THREE.Color(0x7dd3fc),
    hemiSky: new THREE.Color(0xe0f2fe),
    hemiGround: new THREE.Color(0x334155),
    hemiInt: 1.15,
    sunCol: new THREE.Color(0xfffbeb),
    sunInt: 2.6,
    orbCol: new THREE.Color(0xfef08a),
    orbY: 95,
    nightFactor: 0.0
  }
];

let timeModeIndex = 0;
let autoCycleSky = true;
let currentNightFactor = 0.45;

function cycleTimeOfDay() {
  autoCycleSky = false;
  timeModeIndex = (timeModeIndex + 1) % TIME_MODES.length;
  showToast(`Sky: ${TIME_MODES[timeModeIndex].name}`);
}

// --- 2. MULTI-BLOCK CITY, 3 OVERPASS BRIDGES & STREETLAMPS ---
const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -18, 0) });
world.broadphase = new CANNON.SAPBroadphase(world);
world.allowSleep = false;

const groundMat = new CANNON.Material("ground");
const carMat = new CANNON.Material("car");
world.addContactMaterial(
  new CANNON.ContactMaterial(carMat, groundMat, { friction: 0.0, restitution: 0.05 })
);

const groundBody = new CANNON.Body({ mass: 0, material: groundMat, shape: new CANNON.Plane() });
groundBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
world.addBody(groundBody);

const groundMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(460, 460),
  new THREE.MeshStandardMaterial({ color: 0x161620, roughness: 0.88, metalness: 0.08 })
);
groundMesh.rotation.x = -Math.PI / 2;
groundMesh.receiveShadow = true;
scene.add(groundMesh);

const roadMat = new THREE.MeshStandardMaterial({
  color: 0x242634,
  roughness: 0.75,
  polygonOffset: true,
  polygonOffsetFactor: -1
});
const stripeMat = new THREE.MeshBasicMaterial({
  color: 0xfbbf24,
  polygonOffset: true,
  polygonOffsetFactor: -2
});
const stripeNSGeo = new THREE.PlaneGeometry(0.28, 3.6);
stripeNSGeo.rotateX(-Math.PI / 2);
const stripeEWGeo = new THREE.PlaneGeometry(3.6, 0.28);
stripeEWGeo.rotateX(-Math.PI / 2);

const ROAD_LEN = 380;
const ROAD_W = 14;

for (const coord of GAME_CONFIG.avenues) {
  const ns = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W, ROAD_LEN), roadMat);
  ns.rotation.x = -Math.PI / 2;
  ns.position.set(coord, 0.01, 0);
  ns.receiveShadow = true;
  scene.add(ns);

  const ew = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_LEN, ROAD_W), roadMat);
  ew.rotation.x = -Math.PI / 2;
  ew.position.set(0, 0.012, coord);
  ew.receiveShadow = true;
  scene.add(ew);

  for (let t = -180; t <= 180; t += 8) {
    const nearIntersection = GAME_CONFIG.avenues.some((a) => Math.abs(t - a) < 8);
    if (nearIntersection) continue;
    const s1 = new THREE.Mesh(stripeNSGeo, stripeMat);
    s1.position.set(coord, 0.02, t);
    scene.add(s1);

    const s2 = new THREE.Mesh(stripeEWGeo, stripeMat);
    s2.position.set(t, 0.02, coord);
    scene.add(s2);
  }
}

function addBox(size, pos, euler, color, mass = 0) {
  const body = new CANNON.Body({
    mass,
    material: groundMat,
    shape: new CANNON.Box(new CANNON.Vec3(size[0] / 2, size[1] / 2, size[2] / 2))
  });
  body.position.set(pos[0], pos[1], pos[2]);
  if (euler) body.quaternion.setFromEuler(euler[0], euler[1], euler[2]);
  world.addBody(body);
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(size[0], size[1], size[2]),
    new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.12 })
  );
  mesh.position.copy(body.position);
  mesh.quaternion.copy(body.quaternion);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return { body, mesh };
}

// --- 3 ELEVATED HIGHWAY OVERPASS BRIDGES ---
const BRIDGES = [
  { axis: "x", x: 0, z: -110, archColor: 0xf97316 }, // North E-W Overpass (Orange)
  { axis: "x", x: 0, z: 110, archColor: 0x38bdf8 },  // South E-W Overpass (Cyan)
  { axis: "z", x: -110, z: 0, archColor: 0xf43f5e }  // West N-S Overpass (Crimson)
];

const BRIDGE_H = 6.2;
const BRIDGE_DECK_LEN = 54;
const BRIDGE_W = 14.5;
const RAMP_LEN = 36;
const RAMP_ANGLE = Math.atan2(BRIDGE_H, RAMP_LEN);

function buildOverpassBridge({ axis, x, z, archColor }) {
  const isEW = axis === "x";
  const archMat = new THREE.MeshStandardMaterial({ color: archColor, metalness: 0.6, roughness: 0.25 });
  const rampOffset = BRIDGE_DECK_LEN / 2 + RAMP_LEN / 2 - 0.4;

  if (isEW) {
    // Elevated deck
    addBox([BRIDGE_DECK_LEN, 0.7, BRIDGE_W], [x, BRIDGE_H - 0.35, z], null, 0x2b3040);
    for (let bx = -22; bx <= 22; bx += 7) {
      const bStripe = new THREE.Mesh(stripeEWGeo, stripeMat);
      bStripe.position.set(x + bx, BRIDGE_H + 0.02, z);
      scene.add(bStripe);
    }
    // Side guardrails
    addBox([BRIDGE_DECK_LEN, 0.9, 0.55], [x, BRIDGE_H + 0.45, z - BRIDGE_W / 2 + 0.28], null, 0x64748b);
    addBox([BRIDGE_DECK_LEN, 0.9, 0.55], [x, BRIDGE_H + 0.45, z + BRIDGE_W / 2 - 0.28], null, 0x64748b);
    // West & East ramps
    addBox([RAMP_LEN, 0.7, BRIDGE_W], [x - rampOffset, BRIDGE_H / 2 - 0.35, z], [0, 0, RAMP_ANGLE], 0x334155);
    addBox([RAMP_LEN, 0.7, BRIDGE_W], [x + rampOffset, BRIDGE_H / 2 - 0.35, z], [0, 0, -RAMP_ANGLE], 0x334155);
    // Support pillars
    for (const px of [-24, -11, 11, 24]) {
      for (const pzSide of [-5.8, 5.8]) {
        addBox([1.3, BRIDGE_H - 0.5, 1.3], [x + px, (BRIDGE_H - 0.5) / 2, z + pzSide], null, 0x475569);
      }
    }
    // Suspension arches
    for (const pzSide of [-BRIDGE_W / 2 + 0.3, BRIDGE_W / 2 - 0.3]) {
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(36, 0.55, 0.55), archMat);
      topBeam.position.set(x, BRIDGE_H + 4.4, z + pzSide);
      scene.add(topBeam);
      for (const ax of [-18, 18]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.65, 4.6, 0.65), archMat);
        leg.position.set(x + ax, BRIDGE_H + 2.2, z + pzSide);
        scene.add(leg);
      }
    }
  } else {
    // North-South Overpass Bridge
    addBox([BRIDGE_W, 0.7, BRIDGE_DECK_LEN], [x, BRIDGE_H - 0.35, z], null, 0x2b3040);
    for (let bz = -22; bz <= 22; bz += 7) {
      const bStripe = new THREE.Mesh(stripeNSGeo, stripeMat);
      bStripe.position.set(x, BRIDGE_H + 0.02, z + bz);
      scene.add(bStripe);
    }
    addBox([0.55, 0.9, BRIDGE_DECK_LEN], [x - BRIDGE_W / 2 + 0.28, BRIDGE_H + 0.45, z], null, 0x64748b);
    addBox([0.55, 0.9, BRIDGE_DECK_LEN], [x + BRIDGE_W / 2 - 0.28, BRIDGE_H + 0.45, z], null, 0x64748b);
    addBox([BRIDGE_W, 0.7, RAMP_LEN], [x, BRIDGE_H / 2 - 0.35, z - rampOffset], [-RAMP_ANGLE, 0, 0], 0x334155);
    addBox([BRIDGE_W, 0.7, RAMP_LEN], [x, BRIDGE_H / 2 - 0.35, z + rampOffset], [RAMP_ANGLE, 0, 0], 0x334155);
    for (const pz of [-24, -11, 11, 24]) {
      for (const pxSide of [-5.8, 5.8]) {
        addBox([1.3, BRIDGE_H - 0.5, 1.3], [x + pxSide, (BRIDGE_H - 0.5) / 2, z + pz], null, 0x475569);
      }
    }
    for (const pxSide of [-BRIDGE_W / 2 + 0.3, BRIDGE_W / 2 - 0.3]) {
      const topBeam = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 36), archMat);
      topBeam.position.set(x + pxSide, BRIDGE_H + 4.4, z);
      scene.add(topBeam);
      for (const az of [-18, 18]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.65, 4.6, 0.65), archMat);
        leg.position.set(x + pxSide, BRIDGE_H + 2.2, z + az);
        scene.add(leg);
      }
    }
  }
}

for (const br of BRIDGES) buildOverpassBridge(br);

// Stunt ramps in clear avenues
addBox([6.5, 0.36, 9.5], [0, 0.55, -55], [0.15, 0, 0], 0xf97316);
addBox([9.5, 0.36, 6.5], [60, 0.55, 0], [0, 0, 0.15], 0xf97316);
addBox([6.5, 0.36, 9.5], [110, 0.55, -55], [0.15, 0, 0], 0xf97316);

// Multi-block city towers + plaza trees
const blockCenters = [-155, -55, 55, 155];
const towerPalette = [0x27293d, 0x1e2235, 0x2d263b, 0x222638, 0x1d2033, 0x252438];
const windowMats = [];

blockCenters.forEach((bx, ix) => {
  blockCenters.forEach((bz, iz) => {
    const seed = (ix * 7 + iz * 13) % 6;
    const h = 16 + ((ix * 5 + iz * 9) % 24);
    const w = 18 + (seed % 3) * 4;
    const d = 18 + ((seed + 1) % 3) * 4;
    const col = towerPalette[seed];

    addBox([w, h, d], [bx, h / 2, bz], null, col);

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.14, 0.38, d + 0.14),
      new THREE.MeshBasicMaterial({ color: seed % 2 === 0 ? 0xfdba74 : 0x38bdf8 })
    );
    trim.position.set(bx, h - 1.2, bz);
    scene.add(trim);

    const wMat = new THREE.MeshBasicMaterial({
      color: seed % 2 === 0 ? 0xfef08a : 0xbae6fd,
      transparent: true,
      opacity: 0.45
    });
    windowMats.push(wMat);

    for (let wy = 4; wy < h - 3; wy += 4.2) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.9, d + 0.08), wMat);
      band.position.set(bx, wy, bz);
      scene.add(band);
    }

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.7 });
    for (const [ox, oz] of [[-w / 2 - 3.5, -d / 2 - 3.5], [w / 2 + 3.5, d / 2 + 3.5]]) {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 2.6, 7), trunkMat);
      trunk.position.set(bx + ox, 1.3, bz + oz);
      scene.add(trunk);

      const crown = new THREE.Mesh(new THREE.ConeGeometry(1.7, 3.6, 8), leafMat);
      crown.position.set(bx + ox, 3.8, bz + oz);
      crown.castShadow = true;
      scene.add(crown);
    }
  });
});

// Streetlamps (skip bridge ramp zones)
const lampPoleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });
const lampBulbMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
const lampPoolMat = new THREE.MeshBasicMaterial({
  color: 0xfde047,
  transparent: true,
  opacity: 0.14,
  depthWrite: false
});
const poleGeo = new THREE.CylinderGeometry(0.11, 0.14, 6.2, 8);
const bulbGeo = new THREE.SphereGeometry(0.3, 10, 10);
const poolGeo = new THREE.CircleGeometry(4.2, 16);
poolGeo.rotateX(-Math.PI / 2);

function isInsideBridgeZone(x, z) {
  return BRIDGES.some((br) =>
    br.axis === "x"
      ? Math.abs(z - br.z) < 12 && Math.abs(x - br.x) < 68
      : Math.abs(x - br.x) < 12 && Math.abs(z - br.z) < 68
  );
}

for (const coord of GAME_CONFIG.avenues) {
  for (let pos = -165; pos <= 165; pos += 36) {
    if (GAME_CONFIG.avenues.some((a) => Math.abs(pos - a) < 12)) continue;

    if (!isInsideBridgeZone(coord, pos)) {
      for (const side of [-8.2, 8.2]) {
        const pole = new THREE.Mesh(poleGeo, lampPoleMat);
        pole.position.set(coord + side, 3.1, pos);
        scene.add(pole);

        const bulb = new THREE.Mesh(bulbGeo, lampBulbMat);
        bulb.position.set(coord + side * 0.88, 6.2, pos);
        scene.add(bulb);

        const pool = new THREE.Mesh(poolGeo, lampPoolMat);
        pool.position.set(coord + side * 0.55, 0.03, pos);
        scene.add(pool);
      }
    }

    if (!isInsideBridgeZone(pos, coord)) {
      for (const side of [-8.2, 8.2]) {
        const pole = new THREE.Mesh(poleGeo, lampPoleMat);
        pole.position.set(pos, 3.1, coord + side);
        scene.add(pole);

        const bulb = new THREE.Mesh(bulbGeo, lampBulbMat);
        bulb.position.set(pos, 6.2, coord + side * 0.88);
        scene.add(bulb);

        const pool = new THREE.Mesh(poolGeo, lampPoolMat);
        pool.position.set(pos, 0.03, coord + side * 0.55);
        scene.add(pool);
      }
    }
  }
}

// --- 3. TRAFFIC LIGHTS ---
const CYCLE = 22;
function lightState(axis, t) {
  const c = t % CYCLE;
  const start = axis === "z" ? 0 : 11;
  const k = c - start;
  if (k >= 0 && k < 8) return "green";
  if (k >= 8 && k < 10) return "yellow";
  return "red";
}

const lampColors = { red: 0xff2a2a, yellow: 0xffc41f, green: 0x2dff7a };
const lights = [];
const poleSpecs = [
  [8.2, 8.2, 0, 1, "z"], [-8.2, -8.2, 0, -1, "z"],
  [-8.2, 8.2, -1, 0, "x"], [8.2, -8.2, 1, 0, "x"]
];
for (const [px, pz, fx, fz, axis] of poleSpecs) {
  addBox([0.3, 5, 0.3], [px, 2.5, pz], null, 0x2b2d3f);
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(fx ? 0.7 : 0.9, 2.3, fz ? 0.7 : 0.9),
    new THREE.MeshStandardMaterial({ color: 0x14151f, roughness: 0.6 })
  );
  head.position.set(px, 5.4, pz);
  head.castShadow = true;
  scene.add(head);
  const lamps = {};
  [["red", 6.15], ["yellow", 5.4], ["green", 4.65]].forEach(([name, y]) => {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.26, 14, 14),
      new THREE.MeshBasicMaterial({ color: 0x222222 })
    );
    m.position.set(px + fx * 0.38, y, pz + fz * 0.38);
    scene.add(m);
    lamps[name] = m;
  });
  lights.push({ axis, lamps });
}
function updateLights(t) {
  for (const L of lights) {
    const s = lightState(L.axis, t);
    for (const name of ["red", "yellow", "green"]) {
      L.lamps[name].material.color.setHex(name === s ? lampColors[name] : 0x222222);
    }
  }
}

// --- 4. PLAYER SPORTS COUPE ---
const carRadius = 0.75;
const carBody = new CANNON.Body({ mass: 1000, material: carMat, fixedRotation: true });
carBody.addShape(new CANNON.Sphere(carRadius));
carBody.addShape(new CANNON.Box(new CANNON.Vec3(1.04, 0.3, 2.25)), new CANNON.Vec3(0, 0.55, 0));
carBody.collisionFilterGroup = 2;
carBody.collisionFilterMask = 1 | 4;
world.addBody(carBody);

const carGroup = new THREE.Group();
scene.add(carGroup);
const chassisVisual = new THREE.Group();
carGroup.add(chassisVisual);

const bodyPaint = new THREE.MeshStandardMaterial({ color: 0xf97316, metalness: 0.55, roughness: 0.22 });
const carbonMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.75, roughness: 0.2 });

const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.48, 4.55), bodyPaint);
lowerBody.position.y = -0.12;
lowerBody.castShadow = true;
chassisVisual.add(lowerBody);

const hoodSlope = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.22, 1.65), bodyPaint);
hoodSlope.position.set(0, 0.14, -1.25);
hoodSlope.rotation.x = 0.08;
chassisVisual.add(hoodSlope);

const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.44, 1.95), carbonMat);
cabin.position.set(0, 0.36, 0.18);
cabin.castShadow = true;
chassisVisual.add(cabin);

const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.08, 0.34), carbonMat);
wingBlade.position.set(0, 0.46, 2.02);
chassisVisual.add(wingBlade);
for (const sx of [-0.68, 0.68]) {
  const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.32, 0.22), carbonMat);
  strut.position.set(sx, 0.28, 2.02);
  chassisVisual.add(strut);
}

const headLightMat = new THREE.MeshBasicMaterial({ color: 0xfffbeb });
for (const s of [-0.72, 0.72]) {
  const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.08), headLightMat);
  hl.position.set(s, -0.06, -2.29);
  chassisVisual.add(hl);
}

const headBeam = new THREE.SpotLight(0xfffbeb, 0, 52, Math.PI / 5, 0.45, 1.2);
headBeam.position.set(0, 0.25, -2.1);
const headBeamTarget = new THREE.Object3D();
headBeamTarget.position.set(0, -0.4, -16);
chassisVisual.add(headBeam);
chassisVisual.add(headBeamTarget);
headBeam.target = headBeamTarget;

const tailLightMat = new THREE.MeshBasicMaterial({ color: 0x7f1d1d });
const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.12, 0.08), tailLightMat);
tailBar.position.set(0, -0.02, 2.29);
chassisVisual.add(tailBar);

const flameMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 });
const flameGeo = new THREE.ConeGeometry(0.18, 1.15, 10);
flameGeo.rotateX(Math.PI / 2);
const nitroFlames = [];
for (const ex of [-0.52, 0.52]) {
  const f = new THREE.Mesh(flameGeo, flameMat);
  f.position.set(ex, -0.18, 2.75);
  f.visible = false;
  chassisVisual.add(f);
  nitroFlames.push(f);
}

const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 18);
wheelGeo.rotateZ(Math.PI / 2);
const wheelMat = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.85 });
const wheelPivots = [];
const wheelSpinners = [];
for (const [wx, wy, wz] of [[-1.08, -0.33, -1.45], [1.08, -0.33, -1.45], [-1.08, -0.33, 1.45], [1.08, -0.33, 1.45]]) {
  const pivot = new THREE.Group();
  pivot.position.set(wx, wy, wz);
  const spinner = new THREE.Mesh(wheelGeo, wheelMat);
  spinner.castShadow = true;
  pivot.add(spinner);
  carGroup.add(pivot);
  wheelPivots.push(pivot);
  wheelSpinners.push(spinner);
}

const skidMarks = [];
const skidPoolSize = 200;
const skidGeo = new THREE.PlaneGeometry(0.32, 0.85);
skidGeo.rotateX(-Math.PI / 2);
for (let i = 0; i < skidPoolSize; i++) {
  const m = new THREE.Mesh(
    skidGeo,
    new THREE.MeshBasicMaterial({ color: 0x050508, transparent: true, opacity: 0.42, depthWrite: false })
  );
  m.visible = false;
  scene.add(m);
  skidMarks.push(m);
}
let skidIdx = 0;
function dropSkidMark(p, yaw) {
  const m = skidMarks[skidIdx];
  skidIdx = (skidIdx + 1) % skidPoolSize;
  m.position.set(p.x, Math.max(0.025, p.y - 0.39), p.z);
  m.rotation.set(0, yaw, 0);
  m.visible = true;
}
function clearSkidMarks() {
  for (const m of skidMarks) m.visible = false;
  skidIdx = 0;
}

// --- 5. TRACER BULLETS & SPARK IMPACTS (LIVE SHOOTING) ---
const bullets = [];
const bulletPoolSize = 48;
const bulletGeo = new THREE.BoxGeometry(0.14, 0.14, 1.35);
const bulletMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });

for (let i = 0; i < bulletPoolSize; i++) {
  const mesh = new THREE.Mesh(bulletGeo, bulletMat);
  mesh.visible = false;
  scene.add(mesh);
  bullets.push({
    active: false,
    mesh,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    life: 0,
    damage: 2
  });
}

let bulletCursor = 0;
let bulletSoundFlag = false;

function spawnTracerShot(origin, targetPos, spread, speed, damage) {
  const b = bullets[bulletCursor];
  bulletCursor = (bulletCursor + 1) % bulletPoolSize;

  b.active = true;
  b.life = 1.4;
  b.damage = damage;
  b.pos.copy(origin);

  const dir = new THREE.Vector3(
    targetPos.x - origin.x + (Math.random() - 0.5) * spread,
    targetPos.y - origin.y + (Math.random() - 0.5) * (spread * 0.4),
    targetPos.z - origin.z + (Math.random() - 0.5) * spread
  ).normalize();

  b.vel.copy(dir).multiplyScalar(speed);
  b.mesh.position.copy(b.pos);
  b.mesh.lookAt(b.pos.clone().add(dir));
  b.mesh.visible = true;
  bulletSoundFlag = true;
}

function clearBullets() {
  for (const b of bullets) {
    b.active = false;
    b.mesh.visible = false;
  }
}

let hitFlashTimer = 0;
function updateBullets(dt) {
  if (hitFlashTimer > 0) {
    hitFlashTimer = Math.max(0, hitFlashTimer - dt);
    bodyPaint.emissive.setHex(hitFlashTimer > 0 ? 0x7f1d1d : 0x000000);
  }

  for (const b of bullets) {
    if (!b.active) continue;
    b.life -= dt;
    b.pos.addScaledVector(b.vel, dt);
    b.mesh.position.copy(b.pos);

    const dx = b.pos.x - carBody.position.x;
    const dy = b.pos.y - (carBody.position.y + 0.4);
    const dz = b.pos.z - carBody.position.z;

    if (Math.hypot(dx, dz) < 1.8 && Math.abs(dy) < 1.3) {
      b.active = false;
      b.mesh.visible = false;
      playerArmor = Math.max(0, playerArmor - b.damage);
      hitFlashTimer = 0.14;
      if (playerArmor <= 0 && gameMode === "playing") {
        gameMode = "busted";
        showModal("busted");
      }
      continue;
    }

    if (b.life <= 0 || b.pos.y < 0.05) {
      b.active = false;
      b.mesh.visible = false;
    }
  }
}

// --- 6. TRAFFIC CARS ---
const lanes = [
  { axis: "z", s: -1, off: 3.5, heading: 0 },
  { axis: "z", s: 1, off: -3.5, heading: Math.PI },
  { axis: "x", s: 1, off: 3.5, heading: -Math.PI / 2 },
  { axis: "x", s: -1, off: -3.5, heading: Math.PI / 2 }
];
const trafficColors = [0x38bdf8, 0xa78bfa, 0xf472b6, 0x34d399, 0xfacc15, 0xe5e7eb, 0xef4444, 0x60a5fa];
const traffic = [];
let colorIdx = 0;
for (const lane of lanes) {
  for (let j = 0; j < 2; j++) {
    const color = trafficColors[colorIdx++ % trafficColors.length];
    const g = new THREE.Group();
    const b = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 0.7, 4.2),
      new THREE.MeshStandardMaterial({ color, metalness: 0.4, roughness: 0.35 })
    );
    b.position.y = 0.2;
    b.castShadow = true;
    g.add(b);
    const c = new THREE.Mesh(
      new THREE.BoxGeometry(1.65, 0.5, 2.0),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.7, roughness: 0.2 })
    );
    c.position.set(0, 0.75, 0.1);
    g.add(c);
    const hl = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 0.06), new THREE.MeshBasicMaterial({ color: 0xfffbeb }));
    hl.position.set(0, 0.25, -2.12);
    g.add(hl);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 0.06), new THREE.MeshBasicMaterial({ color: 0xb91c1c }));
    tl.position.set(0, 0.25, 2.12);
    g.add(tl);
    g.rotation.y = lane.heading;
    scene.add(g);

    const body = new CANNON.Body({
      type: CANNON.Body.KINEMATIC,
      material: groundMat,
      shape: new CANNON.Box(new CANNON.Vec3(1.0, 0.55, 2.1))
    });
    body.quaternion.setFromEuler(0, lane.heading, 0);
    world.addBody(body);

    const p = -lane.s * (40 + j * 80);
    traffic.push({ ...lane, p, v: 0, cruise: 9 + Math.random() * 4, mesh: g, body });
  }
}

// --- 7. POLICE CRUISERS, PURSUIT BIKES & ATTACK HELICOPTER ---
let wantedStars = 1;
let peakStars = 1;
let starElapsed = 0;
let levelElapsed = 0;
let gameMode = "start"; // "start" | "playing" | "paused" | "cleared" | "busted"
let score = 0;
let takedowns = 0;
let nitro = 100;
let playerArmor = 100;
let spikePenaltyTimer = 0;

const spawnAngles = [0, 1.25, 2.5, 3.75, 5.0];

// 7A. Police Interceptors (Cars)
const policeCars = [];
for (let i = 0; i < GAME_CONFIG.maxPoliceCars; i++) {
  const g = new THREE.Group();

  const hull = new THREE.Mesh(
    new THREE.BoxGeometry(2.05, 0.56, 4.45),
    new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.55, roughness: 0.28 })
  );
  hull.position.y = 0.2;
  hull.castShadow = true;
  g.add(hull);

  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(2.09, 0.24, 1.85),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 })
  );
  stripe.position.y = 0.22;
  g.add(stripe);

  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(1.68, 0.44, 1.95),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.75, roughness: 0.18 })
  );
  roof.position.set(0, 0.66, 0.1);
  roof.castShadow = true;
  g.add(roof);

  const pushBar = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 0.34, 0.22),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.25 })
  );
  pushBar.position.set(0, 0.18, -2.28);
  g.add(pushBar);

  const redBeacon = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.18, 0.26),
    new THREE.MeshBasicMaterial({ color: 0xff1e1e })
  );
  redBeacon.position.set(-0.42, 0.96, 0.1);
  g.add(redBeacon);

  const blueBeacon = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.18, 0.26),
    new THREE.MeshBasicMaterial({ color: 0x2563eb })
  );
  blueBeacon.position.set(0.42, 0.96, 0.1);
  g.add(blueBeacon);

  const body = new CANNON.Body({
    mass: 1100,
    material: carMat,
    fixedRotation: true
  });
  body.addShape(new CANNON.Sphere(0.75));
  body.addShape(new CANNON.Box(new CANNON.Vec3(1.02, 0.3, 2.2)), new CANNON.Vec3(0, 0.55, 0));
  body.collisionFilterGroup = 4;
  body.collisionFilterMask = 1 | 2;
  world.addBody(body);

  g.visible = false;
  scene.add(g);

  policeCars.push({
    type: "Cruiser",
    index: i,
    active: false,
    disabledTimer: 0,
    takedownCooldown: 0,
    fireCooldown: 1.5 + i * 0.4,
    heading: 0,
    speed: 0,
    mesh: g,
    body,
    redBeacon,
    blueBeacon
  });
}

// 7B. High-Speed Police Pursuit Bikes (unlock at 3★+)
const policeBikes = [];
for (let i = 0; i < GAME_CONFIG.maxPoliceBikes; i++) {
  const g = new THREE.Group();

  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.52, 2.1),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.65, roughness: 0.25 })
  );
  frame.position.y = 0.22;
  frame.castShadow = true;
  g.add(frame);

  const fairing = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.42, 0.75),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 })
  );
  fairing.position.set(0, 0.42, -0.55);
  g.add(fairing);

  const rider = new THREE.Mesh(
    new THREE.BoxGeometry(0.48, 0.72, 0.55),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
  );
  rider.position.set(0, 0.76, 0.15);
  rider.rotation.x = 0.28;
  g.add(rider);

  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 12, 12),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.5, roughness: 0.2 })
  );
  helmet.position.set(0, 1.18, -0.05);
  g.add(helmet);

  const redBeacon = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.14, 0.18),
    new THREE.MeshBasicMaterial({ color: 0xff1e1e })
  );
  redBeacon.position.set(-0.2, 0.72, 0.85);
  g.add(redBeacon);

  const blueBeacon = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.14, 0.18),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  );
  blueBeacon.position.set(0.2, 0.72, 0.85);
  g.add(blueBeacon);

  const body = new CANNON.Body({
    mass: 420,
    material: carMat,
    fixedRotation: true
  });
  body.addShape(new CANNON.Sphere(0.65));
  body.collisionFilterGroup = 4;
  body.collisionFilterMask = 1 | 2;
  world.addBody(body);

  g.visible = false;
  scene.add(g);

  policeBikes.push({
    type: "Pursuit Bike",
    index: i,
    active: false,
    disabledTimer: 0,
    takedownCooldown: 0,
    fireCooldown: 1.0 + i * 0.5,
    heading: 0,
    speed: 0,
    mesh: g,
    body,
    redBeacon,
    blueBeacon
  });
}

// 7C. Police Attack Helicopter (unlocks at 4★+)
const heliGroup = new THREE.Group();
const heliBodyMesh = new THREE.Mesh(
  new THREE.BoxGeometry(2.3, 1.7, 5.4),
  new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.65, roughness: 0.28 })
);
heliBodyMesh.castShadow = true;
heliGroup.add(heliBodyMesh);

const heliCockpit = new THREE.Mesh(
  new THREE.BoxGeometry(2.1, 1.2, 1.8),
  new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.85, roughness: 0.15 })
);
heliCockpit.position.set(0, -0.1, -2.5);
heliGroup.add(heliCockpit);

const heliTail = new THREE.Mesh(
  new THREE.BoxGeometry(0.55, 0.65, 4.6),
  new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.6, roughness: 0.3 })
);
heliTail.position.set(0, 0.3, 4.6);
heliGroup.add(heliTail);

const mainRotor = new THREE.Mesh(
  new THREE.BoxGeometry(11.5, 0.1, 0.42),
  new THREE.MeshBasicMaterial({ color: 0xcbd5e1 })
);
mainRotor.position.set(0, 1.15, -0.3);
heliGroup.add(mainRotor);

const tailRotor = new THREE.Mesh(
  new THREE.BoxGeometry(0.12, 2.1, 0.26),
  new THREE.MeshBasicMaterial({ color: 0xcbd5e1 })
);
tailRotor.position.set(0.38, 0.35, 6.7);
heliGroup.add(tailRotor);

const heliRedBeacon = new THREE.Mesh(
  new THREE.SphereGeometry(0.24, 10, 10),
  new THREE.MeshBasicMaterial({ color: 0xff2a2a })
);
heliRedBeacon.position.set(-0.9, -0.85, -1.2);
heliGroup.add(heliRedBeacon);

const heliBlueBeacon = new THREE.Mesh(
  new THREE.SphereGeometry(0.24, 10, 10),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
);
heliBlueBeacon.position.set(0.9, -0.85, -1.2);
heliGroup.add(heliBlueBeacon);

// Translucent searchlight cone from helicopter
const searchConeGeo = new THREE.ConeGeometry(5.5, 24, 18, 1, true);
const searchConeMat = new THREE.MeshBasicMaterial({
  color: 0xfef08a,
  transparent: true,
  opacity: 0.13,
  side: THREE.DoubleSide,
  depthWrite: false
});
const searchCone = new THREE.Mesh(searchConeGeo, searchConeMat);
searchCone.position.set(0, -12.5, -1.5);
heliGroup.add(searchCone);

heliGroup.visible = false;
scene.add(heliGroup);

const helicopter = {
  active: false,
  pos: new THREE.Vector3(0, 26, -80),
  heading: 0,
  fireCooldown: 1.4
};

function placeGroundUnitAroundPlayer(unit, slotIdx, baseDist = 38) {
  const angle = spawnAngles[slotIdx % spawnAngles.length] + slotIdx * 0.55;
  const dist = baseDist + slotIdx * 8;
  const limit = GAME_CONFIG.worldLimit - 12;
  const px = Math.max(-limit, Math.min(limit, carBody.position.x + Math.cos(angle) * dist));
  const pz = Math.max(-limit, Math.min(limit, carBody.position.z + Math.sin(angle) * dist));
  unit.body.position.set(px, Math.max(1.0, carBody.position.y + 0.5), pz);
  unit.body.velocity.set(0, 0, 0);
  unit.heading = Math.atan2(-(carBody.position.x - px), -(carBody.position.z - pz));
  unit.speed = 14;
  unit.disabledTimer = 0;
}

function setGroundUnitActive(unit, active, slotIdx, baseDist) {
  unit.active = active;
  unit.mesh.visible = active;
  if (active) {
    unit.body.collisionFilterMask = 1 | 2;
    placeGroundUnitAroundPlayer(unit, slotIdx, baseDist);
  } else {
    unit.body.position.set(0, -60, 0);
    unit.body.velocity.set(0, 0, 0);
    unit.body.collisionFilterMask = 0;
  }
}

function syncPursuitRoster() {
  const roster = gameMode === "cleared" ? { cars: 0, bikes: 0, heli: false } : getRosterForStars(wantedStars);

  for (let i = 0; i < policeCars.length; i++) {
    const shouldBeActive = i < roster.cars;
    if (shouldBeActive && !policeCars[i].active) {
      setGroundUnitActive(policeCars[i], true, i, 38);
    } else if (!shouldBeActive && policeCars[i].active) {
      setGroundUnitActive(policeCars[i], false, 0, 38);
    }
  }

  for (let i = 0; i < policeBikes.length; i++) {
    const shouldBeActive = i < roster.bikes;
    if (shouldBeActive && !policeBikes[i].active) {
      setGroundUnitActive(policeBikes[i], true, i + 2, 34);
    } else if (!shouldBeActive && policeBikes[i].active) {
      setGroundUnitActive(policeBikes[i], false, 0, 34);
    }
  }

  if (roster.heli && !helicopter.active) {
    helicopter.active = true;
    helicopter.pos.set(carBody.position.x + 35, 25, carBody.position.z - 45);
    heliGroup.visible = true;
  } else if (!roster.heli && helicopter.active) {
    helicopter.active = false;
    heliGroup.visible = false;
  }
}

// Roadblocks & Spike Strips (activate at 3–5 stars)
const roadblocks = [];
const roadblockConfigs = [
  { x: 0, z: -65, rotY: 0 },
  { x: 0, z: 65, rotY: 0 },
  { x: -65, z: 0, rotY: Math.PI / 2 },
  { x: 65, z: 0, rotY: Math.PI / 2 }
];

for (const cfg of roadblockConfigs) {
  const group = new THREE.Group();
  group.position.set(cfg.x, 0, cfg.z);
  group.rotation.y = cfg.rotY;

  const leftBarrier = new THREE.Mesh(
    new THREE.BoxGeometry(4.4, 1.1, 1.2),
    new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.4 })
  );
  leftBarrier.position.set(-4.3, 0.55, 0);
  leftBarrier.castShadow = true;
  group.add(leftBarrier);

  const rightBarrier = new THREE.Mesh(
    new THREE.BoxGeometry(4.4, 1.1, 1.2),
    new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.4 })
  );
  rightBarrier.position.set(4.3, 0.55, 0);
  rightBarrier.castShadow = true;
  group.add(rightBarrier);

  const spikeStrip = new THREE.Mesh(
    new THREE.BoxGeometry(4.2, 0.14, 0.9),
    new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.7, roughness: 0.3 })
  );
  spikeStrip.position.set(0, 0.07, 0);
  group.add(spikeStrip);

  group.visible = false;
  scene.add(group);

  const bLeft = new CANNON.Body({
    mass: 0,
    material: groundMat,
    shape: new CANNON.Box(new CANNON.Vec3(2.2, 0.65, 0.6))
  });
  const bRight = new CANNON.Body({
    mass: 0,
    material: groundMat,
    shape: new CANNON.Box(new CANNON.Vec3(2.2, 0.65, 0.6))
  });
  world.addBody(bLeft);
  world.addBody(bRight);

  roadblocks.push({ ...cfg, active: false, group, bLeft, bRight, spikeCooldown: 0 });
}

function syncRoadblocks(dt) {
  const active = gameMode === "playing" && wantedStars >= 3;
  for (const rb of roadblocks) {
    if (rb.spikeCooldown > 0) rb.spikeCooldown = Math.max(0, rb.spikeCooldown - dt);
    rb.active = active;
    rb.group.visible = active;

    if (active) {
      const cos = Math.cos(rb.rotY);
      const sin = Math.sin(rb.rotY);
      rb.bLeft.position.set(rb.x - 4.3 * cos, 0.65, rb.z + 4.3 * sin);
      rb.bLeft.quaternion.setFromEuler(0, rb.rotY, 0);
      rb.bLeft.collisionFilterMask = 1 | 2;

      rb.bRight.position.set(rb.x + 4.3 * cos, 0.65, rb.z - 4.3 * sin);
      rb.bRight.quaternion.setFromEuler(0, rb.rotY, 0);
      rb.bRight.collisionFilterMask = 1 | 2;

      const dist = Math.hypot(carBody.position.x - rb.x, carBody.position.z - rb.z);
      if (dist < 2.4 && rb.spikeCooldown <= 0 && carBody.position.y < 1.3) {
        rb.spikeCooldown = 5.0;
        spikePenaltyTimer = 4.5;
        showToast("SPIKE STRIP HIT! Tires Shredded (4.5s)", true);
      }
    } else {
      rb.bLeft.position.set(0, -60, 0);
      rb.bLeft.collisionFilterMask = 0;
      rb.bRight.position.set(0, -60, 0);
      rb.bRight.collisionFilterMask = 0;
    }
  }
}

// --- 8. MODAL / OVERLAY CONTROLLER ---
function formatStars(n) {
  return `${"★".repeat(n)}${"☆".repeat(5 - n)} (${n})`;
}

function formatClock(sec) {
  const clamped = Math.max(0, Math.ceil(sec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function showModal(mode) {
  if (!modalOverlay) return;
  modalOverlay.style.display = "flex";

  if (mode === "start") {
    modalBadge.textContent = "HEAVY PURSUIT";
    modalTitle.textContent = "SUNSET STRIP PURSUIT";
    modalSubtitle.innerHTML =
      "Survive 6 minutes across 5 wanted stars.<br />3★: Pursuit Bikes & Roadblocks  •  4–5★: Attack Helicopter & Heavy Fire";
    summaryGrid.style.display = "none";
    modalActionBtn.textContent = "Start Pursuit";
  } else if (mode === "paused") {
    modalBadge.textContent = "GAME PAUSED";
    modalTitle.textContent = "PURSUIT ON HOLD";
    modalSubtitle.textContent = "Press P, Esc, or click Resume to jump back in.";
    summaryGrid.style.display = "none";
    modalActionBtn.textContent = "Resume Pursuit";
  } else if (mode === "cleared" || mode === "busted") {
    const isWin = mode === "cleared";
    const wrecked = playerArmor <= 0;
    modalBadge.textContent = isWin ? "LEVEL COMPLETE" : wrecked ? "VEHICLE WRECKED" : "CAUGHT BY POLICE";
    modalTitle.textContent = isWin ? "YOU HAVE CLEARED THIS LEVEL!" : wrecked ? "CAR DESTROYED!" : "BUSTED!";
    modalSubtitle.textContent = isWin
      ? "You survived the 6-minute city-wide lockdown."
      : wrecked
      ? "Police gunfire shredded your armor. Takedowns restore +20% armor!"
      : "Police boxed you in. Hit Play Again for another run.";
    sumScoreEl.textContent = String(Math.floor(score));
    sumTakedownsEl.textContent = String(takedowns);
    sumStarsEl.textContent = `${peakStars}★`;
    sumTimeEl.textContent = formatClock(levelElapsed);
    summaryGrid.style.display = "grid";
    modalActionBtn.textContent = "Play Again (R)";
  }
}

function hideModal() {
  if (modalOverlay) modalOverlay.style.display = "none";
}

function togglePause() {
  if (gameMode === "playing") {
    gameMode = "paused";
    showModal("paused");
  } else if (gameMode === "paused") {
    gameMode = "playing";
    hideModal();
  }
}

modalActionBtn?.addEventListener("click", () => {
  startAudio();
  if (gameMode === "start" || gameMode === "paused") {
    gameMode = "playing";
    hideModal();
  } else {
    resetGame(true);
  }
});

// --- 9. TRAFFIC & MULTI-UNIT PURSUIT UPDATES ---
const AXIS = { x: "x", z: "z" };
function updateTraffic(dt, t) {
  for (const c of traffic) {
    let target = c.cruise;

    const toLine = -9 - c.p * c.s;
    if (toLine > -0.5 && toLine < 30) {
      const light = lightState(c.axis, t);
      const canStop = toLine > (c.v * c.v) / 12;
      if (light === "red" || (light === "yellow" && canStop)) {
        target = toLine <= 1.2 ? 0 : Math.min(target, Math.max(0, toLine - 1) * 1.1);
      }
    }
    for (const o of traffic) {
      if (o === c || o.axis !== c.axis || o.s !== c.s) continue;
      const gap = (o.p - c.p) * c.s;
      if (gap > 0 && gap < 16) target = Math.min(target, Math.max(0, gap - 6));
    }
    const pp = carBody.position[AXIS[c.axis]];
    const lat = carBody.position[c.axis === "z" ? "x" : "z"] - c.off;
    const gapP = (pp - c.p) * c.s;
    if (Math.abs(lat) < 2.4 && gapP > 0 && gapP < 16) target = Math.min(target, Math.max(0, gapP - 6));

    const dv = target - c.v;
    c.v += Math.max(-11 * dt, Math.min(5 * dt, dv));

    const vel = c.v * c.s;
    c.body.velocity.set(c.axis === "x" ? vel : 0, 0, c.axis === "z" ? vel : 0);
  }
}

function syncTraffic() {
  for (const c of traffic) {
    c.p = c.body.position[c.axis];
    if (c.p * c.s > 175) {
      c.p = -175 * c.s;
      c.body.position[c.axis] = c.p;
    }
    c.body.position.y = 0.65;
    c.body.position[c.axis === "z" ? "x" : "z"] = c.off;
    c.mesh.position.set(c.body.position.x, 0.4, c.body.position.z);
  }
}
for (const c of traffic) {
  c.body.position.set(c.axis === "x" ? c.p : c.off, 0.65, c.axis === "z" ? c.p : c.off);
  c.mesh.position.set(c.body.position.x, 0.4, c.body.position.z);
}

function updateGroundUnit(unit, dt, t, opts) {
  if (!unit.active) return;

  if (unit.takedownCooldown > 0) unit.takedownCooldown = Math.max(0, unit.takedownCooldown - dt);

  if (unit.disabledTimer > 0) {
    unit.disabledTimer = Math.max(0, unit.disabledTimer - dt);
    unit.body.velocity.x *= 0.9;
    unit.body.velocity.z *= 0.9;
    unit.redBeacon.material.color.setHex(0x333333);
    unit.blueBeacon.material.color.setHex(0x333333);
    if (unit.disabledTimer === 0) {
      placeGroundUnitAroundPlayer(unit, unit.index, opts.spawnDist);
    }
    return;
  }

  const flashOn = Math.floor(t * 9) % 2 === 0;
  unit.redBeacon.material.color.setHex(flashOn ? 0xff2a2a : 0x450a0a);
  unit.blueBeacon.material.color.setHex(!flashOn ? 0x38bdf8 : 0x0c2d57);

  const flankAngle = opts.flankOffset + t * 0.45;
  const goalX = carBody.position.x + Math.cos(flankAngle) * opts.flankRadius;
  const goalZ = carBody.position.z + Math.sin(flankAngle) * opts.flankRadius;

  const dx = goalX - unit.body.position.x;
  const dz = goalZ - unit.body.position.z;
  const distToGoal = Math.hypot(dx, dz);

  const desiredHeading = Math.atan2(-dx, -dz);
  let diff = desiredHeading - unit.heading;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;

  unit.heading += Math.max(-opts.turnSpeed * dt, Math.min(opts.turnSpeed * dt, diff));

  const desiredSpeed = distToGoal > 5 ? opts.topSpeed : Math.max(10, opts.topSpeed * 0.72);
  unit.speed += (desiredSpeed - unit.speed) * (1 - Math.exp(-3.8 * dt));

  const fx = -Math.sin(unit.heading);
  const fz = -Math.cos(unit.heading);
  unit.body.velocity.x = fx * unit.speed;
  unit.body.velocity.z = fz * unit.speed;
  unit.body.quaternion.setFromEuler(0, unit.heading, 0);

  // Lean bikes into turns visually
  if (opts.isBike) {
    unit.mesh.rotation.z = Math.max(-0.42, Math.min(0.42, diff * 1.3));
  }

  const distToPlayer = Math.hypot(
    carBody.position.x - unit.body.position.x,
    carBody.position.z - unit.body.position.z
  );

  if (distToPlayer > 145) {
    placeGroundUnitAroundPlayer(unit, unit.index, opts.spawnDist);
    return;
  }

  // Live gunfire when unit is within shooting range and facing player
  unit.fireCooldown -= dt;
  if (
    unit.fireCooldown <= 0 &&
    distToPlayer < opts.shootRange &&
    Math.abs(diff) < 0.65 &&
    Math.abs(carBody.position.y - unit.body.position.y) < 3.0
  ) {
    unit.fireCooldown = opts.fireInterval + Math.random() * 0.45;
    const muzzle = new THREE.Vector3(
      unit.body.position.x + fx * 1.4,
      unit.body.position.y + 0.9,
      unit.body.position.z + fz * 1.4
    );
    const target = new THREE.Vector3(carBody.position.x, carBody.position.y + 0.45, carBody.position.z);
    spawnTracerShot(muzzle, target, opts.spread, 78, opts.damage);
  }

  const playerSpeedKmh = Math.hypot(carBody.velocity.x, carBody.velocity.z) * 3.6;

  // Player high-speed ram takedown
  if (distToPlayer < 3.6 && playerSpeedKmh > GAME_CONFIG.takedownMinKmh && unit.takedownCooldown <= 0) {
    unit.disabledTimer = 6.5;
    unit.takedownCooldown = 7.5;
    takedowns++;
    const pts = (opts.isBike ? 350 : GAME_CONFIG.takedownBasePoints) * wantedStars;
    score += pts;
    nitro = Math.min(100, nitro + 25);
    playerArmor = Math.min(100, playerArmor + 20);
    showToast(`${opts.type.toUpperCase()} TAKEDOWN! +${pts} pts, +20% Armor`);
    return;
  }

  // Busted if boxed in at near-zero speed
  if (distToPlayer < 3.5 && playerSpeedKmh < 12 && Math.abs(carBody.position.y - unit.body.position.y) < 1.8) {
    gameMode = "busted";
    showModal("busted");
  }
}

function updateHelicopter(dt, t) {
  if (!helicopter.active) return;

  mainRotor.rotation.y += 28 * dt;
  tailRotor.rotation.x += 34 * dt;

  const flashOn = Math.floor(t * 10) % 2 === 0;
  heliRedBeacon.material.color.setHex(flashOn ? 0xff2a2a : 0x450a0a);
  heliBlueBeacon.material.color.setHex(!flashOn ? 0x38bdf8 : 0x0c2d57);

  // Orbit slightly ahead/above player
  const leadX = carBody.position.x - Math.sin(carHeading) * 14 + Math.cos(t * 0.65) * 12;
  const leadZ = carBody.position.z - Math.cos(carHeading) * 14 + Math.sin(t * 0.65) * 12;
  const targetY = Math.max(23, carBody.position.y + 21);

  helicopter.pos.x += (leadX - helicopter.pos.x) * (1 - Math.exp(-2.2 * dt));
  helicopter.pos.y += (targetY - helicopter.pos.y) * (1 - Math.exp(-2.5 * dt));
  helicopter.pos.z += (leadZ - helicopter.pos.z) * (1 - Math.exp(-2.2 * dt));

  const dx = carBody.position.x - helicopter.pos.x;
  const dz = carBody.position.z - helicopter.pos.z;
  helicopter.heading = Math.atan2(-dx, -dz);

  heliGroup.position.copy(helicopter.pos);
  heliGroup.rotation.y = helicopter.heading;
  heliGroup.rotation.x = 0.14; // Forward nose tilt

  // Driving underneath an overpass bridge shelters you from helicopter fire!
  const underBridgeCover = BRIDGES.some((br) =>
    br.axis === "x"
      ? Math.abs(carBody.position.z - br.z) < 7.5 && Math.abs(carBody.position.x - br.x) < 28 && carBody.position.y < 3.0
      : Math.abs(carBody.position.x - br.x) < 7.5 && Math.abs(carBody.position.z - br.z) < 28 && carBody.position.y < 3.0
  );

  helicopter.fireCooldown -= dt;
  const horizDist = Math.hypot(dx, dz);
  if (helicopter.fireCooldown <= 0 && horizDist < 42 && !underBridgeCover) {
    helicopter.fireCooldown = wantedStars === 5 ? 0.55 : 0.85;
    const gunPos = new THREE.Vector3(helicopter.pos.x, helicopter.pos.y - 1.0, helicopter.pos.z);
    const target = new THREE.Vector3(carBody.position.x, carBody.position.y + 0.45, carBody.position.z);
    spawnTracerShot(gunPos, target, 4.2, 85, 3);
  }
}

function updatePursuit(dt, t) {
  syncPursuitRoster();
  if (gameMode !== "playing") return;

  const roster = getRosterForStars(wantedStars);

  for (let i = 0; i < policeCars.length; i++) {
    updateGroundUnit(policeCars[i], dt, t, {
      type: "Cruiser",
      isBike: false,
      spawnDist: 38,
      flankOffset: (i / Math.max(1, roster.cars)) * Math.PI * 2,
      flankRadius: 2.3,
      topSpeed: 24 + wantedStars * 2.5,
      turnSpeed: 2.1 + wantedStars * 0.2,
      shootRange: 34,
      fireInterval: Math.max(0.85, 2.1 - wantedStars * 0.22),
      spread: 4.5,
      damage: 2
    });
  }

  for (let i = 0; i < policeBikes.length; i++) {
    updateGroundUnit(policeBikes[i], dt, t, {
      type: "Pursuit Bike",
      isBike: true,
      spawnDist: 34,
      flankOffset: Math.PI / 2 + i * Math.PI,
      flankRadius: 3.8,
      topSpeed: 31 + wantedStars * 2.4,
      turnSpeed: 3.4,
      shootRange: 30,
      fireInterval: Math.max(0.65, 1.4 - wantedStars * 0.14),
      spread: 3.6,
      damage: 2
    });
  }

  updateHelicopter(dt, t);
}

function syncPursuitVisuals() {
  for (const p of policeCars) {
    if (!p.active) continue;
    p.mesh.position.set(p.body.position.x, p.body.position.y, p.body.position.z);
    p.mesh.rotation.y = p.heading;
  }
  for (const b of policeBikes) {
    if (!b.active) continue;
    b.mesh.position.set(b.body.position.x, b.body.position.y, b.body.position.z);
    b.mesh.rotation.y = b.heading;
  }
}

// --- 10. RESPONSIVE MINI-MAP RADAR (3 BRIDGES + CRUISERS + BIKES + HELI) ---
function syncRadarResolution() {
  if (!radarCanvas) return;
  const rect = radarCanvas.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const targetW = Math.max(64, Math.round(rect.width * dpr));
  const targetH = Math.max(64, Math.round(rect.height * dpr));
  if (radarCanvas.width !== targetW || radarCanvas.height !== targetH) {
    radarCanvas.width = targetW;
    radarCanvas.height = targetH;
  }
}

function drawRadar() {
  if (!radarCtx) return;
  syncRadarResolution();
  const w = radarCanvas.width;
  const h = radarCanvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const radius = cx - Math.max(2, w * 0.025);
  const scale = (w / 160) * 0.65;
  const dotScale = Math.max(0.55, w / 160);

  radarCtx.clearRect(0, 0, w, h);
  radarCtx.save();
  radarCtx.beginPath();
  radarCtx.arc(cx, cy, radius, 0, Math.PI * 2);
  radarCtx.clip();

  radarCtx.fillStyle = "rgba(15, 12, 24, 0.88)";
  radarCtx.fillRect(0, 0, w, h);

  radarCtx.translate(cx, cy);
  radarCtx.rotate(carHeading);

  // City avenues
  radarCtx.fillStyle = "#334155";
  const roadHalf = Math.max(2.5, 4.5 * dotScale);
  for (const coord of GAME_CONFIG.avenues) {
    const rx = (coord - carBody.position.x) * scale;
    const rz = (coord - carBody.position.z) * scale;
    radarCtx.fillRect(rx - roadHalf, -300, roadHalf * 2, 600);
    radarCtx.fillRect(-300, rz - roadHalf, 600, roadHalf * 2);
  }

  // Highlight all 3 Overpass Bridges
  radarCtx.lineWidth = Math.max(1.2, 2 * dotScale);
  for (const br of BRIDGES) {
    const bx = (br.x - carBody.position.x) * scale;
    const bz = (br.z - carBody.position.z) * scale;
    radarCtx.strokeStyle = `#${br.archColor.toString(16).padStart(6, "0")}`;
    if (br.axis === "x") {
      radarCtx.strokeRect(bx - 42 * scale, bz - 7.5 * scale, 84 * scale, 15 * scale);
    } else {
      radarCtx.strokeRect(bx - 7.5 * scale, bz - 42 * scale, 15 * scale, 84 * scale);
    }
  }

  // Roadblocks
  for (const rb of roadblocks) {
    if (!rb.active) continue;
    const rx = (rb.x - carBody.position.x) * scale;
    const rz = (rb.z - carBody.position.z) * scale;
    radarCtx.fillStyle = "#facc15";
    radarCtx.fillRect(rx - 4 * dotScale, rz - 4 * dotScale, 8 * dotScale, 8 * dotScale);
  }

  // Traffic
  radarCtx.fillStyle = "#94a3b8";
  for (const c of traffic) {
    const tx = (c.body.position.x - carBody.position.x) * scale;
    const tz = (c.body.position.z - carBody.position.z) * scale;
    radarCtx.beginPath();
    radarCtx.arc(tx, tz, 2.2 * dotScale, 0, Math.PI * 2);
    radarCtx.fill();
  }

  // Police Cruisers
  for (const p of policeCars) {
    if (!p.active || p.disabledTimer > 0) continue;
    const px = (p.body.position.x - carBody.position.x) * scale;
    const pz = (p.body.position.z - carBody.position.z) * scale;
    radarCtx.fillStyle = Math.floor(clock * 8) % 2 === 0 ? "#ef4444" : "#38bdf8";
    radarCtx.beginPath();
    radarCtx.arc(px, pz, 3.8 * dotScale, 0, Math.PI * 2);
    radarCtx.fill();
  }

  // Pursuit Bikes (Yellow-Orange diamonds)
  for (const b of policeBikes) {
    if (!b.active || b.disabledTimer > 0) continue;
    const bx = (b.body.position.x - carBody.position.x) * scale;
    const bz = (b.body.position.z - carBody.position.z) * scale;
    radarCtx.fillStyle = "#fb923c";
    radarCtx.fillRect(bx - 3 * dotScale, bz - 3 * dotScale, 6 * dotScale, 6 * dotScale);
  }

  // Attack Helicopter (Pulsing Ring)
  if (helicopter.active) {
    const hx = (helicopter.pos.x - carBody.position.x) * scale;
    const hz = (helicopter.pos.z - carBody.position.z) * scale;
    radarCtx.strokeStyle = "#f43f5e";
    radarCtx.lineWidth = 2 * dotScale;
    radarCtx.beginPath();
    radarCtx.arc(hx, hz, 6.5 * dotScale, 0, Math.PI * 2);
    radarCtx.stroke();
  }

  radarCtx.restore();

  // Player Arrow
  radarCtx.save();
  radarCtx.translate(cx, cy);
  radarCtx.fillStyle = "#fb923c";
  radarCtx.beginPath();
  radarCtx.moveTo(0, -6 * dotScale);
  radarCtx.lineTo(4.5 * dotScale, 5 * dotScale);
  radarCtx.lineTo(0, 2.5 * dotScale);
  radarCtx.lineTo(-4.5 * dotScale, 5 * dotScale);
  radarCtx.closePath();
  radarCtx.fill();
  radarCtx.restore();
}

// --- 11. DRIVING STATE & CONTROLS ---
let carHeading = 0;
let forwardSpeed = 0;
let steerAngle = 0;
let bodyPitch = 0;
let bodyRoll = 0;

function resetGame(startImmediately = false) {
  carBody.position.set(3.5, 1.0, 60);
  carBody.velocity.set(0, 0, 0);
  carHeading = 0;
  forwardSpeed = 0;
  steerAngle = 0;

  wantedStars = 1;
  peakStars = 1;
  starElapsed = 0;
  levelElapsed = 0;
  score = 0;
  takedowns = 0;
  nitro = 100;
  playerArmor = 100;
  spikePenaltyTimer = 0;
  hitFlashTimer = 0;
  bodyPaint.emissive.setHex(0x000000);

  clearSkidMarks();
  clearBullets();
  for (const c of policeCars) setGroundUnitActive(c, false, 0, 38);
  for (const b of policeBikes) setGroundUnitActive(b, false, 0, 34);
  helicopter.active = false;
  heliGroup.visible = false;
  syncPursuitRoster();

  if (startImmediately) {
    gameMode = "playing";
    hideModal();
  } else {
    gameMode = "start";
    showModal("start");
  }
}
resetGame(false);

const keys = Object.create(null);
addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
  const k = e.key.toLowerCase();
  if ((k === "p" || k === "escape") && !keys[k]) togglePause();
  if (k === "t" && !keys["t"] && gameMode === "playing") cycleTimeOfDay();
  if (k === "r" && !keys["r"]) resetGame(true);
  keys[k] = true;
});
addEventListener("keyup", (e) => {
  keys[e.key.toLowerCase()] = false;
});
addEventListener("blur", () => {
  for (const k of Object.keys(keys)) keys[k] = false;
});

document.querySelectorAll("#touch button").forEach((btn) => {
  const k = btn.dataset.k.toLowerCase();
  const set = (v) => {
    keys[k] = v;
    btn.classList.toggle("on", v);
  };
  btn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    set(true);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) {
    btn.addEventListener(ev, () => set(false));
  }
});

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  syncRadarResolution();
});

// --- AUDIO (ENGINE + SKID + SIREN + GUNFIRE) ---
let audio = null;
let muted = false;
function initAudio() {
  if (audio) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  const ctx = new AC();
  const master = ctx.createGain();
  master.gain.value = 0.22;
  master.connect(ctx.destination);

  const o1 = ctx.createOscillator();
  o1.type = "sawtooth";
  const o2 = ctx.createOscillator();
  o2.type = "triangle";
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 600;
  const eng = ctx.createGain();
  eng.gain.value = 0.2;
  o1.connect(lp);
  o2.connect(lp);
  lp.connect(eng);
  eng.connect(master);
  o1.start();
  o2.start();

  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buf;
  noise.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 1800;
  bp.Q.value = 1.2;
  const skid = ctx.createGain();
  skid.gain.value = 0;
  noise.connect(bp);
  bp.connect(skid);
  skid.connect(master);
  noise.start();

  const sirenOsc = ctx.createOscillator();
  sirenOsc.type = "sine";
  sirenOsc.frequency.value = 620;
  const sirenGain = ctx.createGain();
  sirenGain.gain.value = 0;
  sirenOsc.connect(sirenGain);
  sirenGain.connect(master);
  sirenOsc.start();

  // Sharp gunshot pulse oscillator
  const shotOsc = ctx.createOscillator();
  shotOsc.type = "square";
  shotOsc.frequency.value = 160;
  const shotGain = ctx.createGain();
  shotGain.gain.value = 0;
  shotOsc.connect(shotGain);
  shotGain.connect(master);
  shotOsc.start();

  audio = { ctx, master, o1, o2, lp, eng, skid, sirenOsc, sirenGain, shotOsc, shotGain };
}
function startAudio() {
  initAudio();
  if (audio && audio.ctx.state === "suspended") audio.ctx.resume();
}
for (const ev of ["pointerdown", "keydown", "touchend", "click"]) addEventListener(ev, startAudio);
addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() === "m") {
    muted = !muted;
    if (audio) audio.master.gain.value = muted ? 0 : 0.22;
    if (audioStatusEl) audioStatusEl.textContent = muted ? "MUTED" : "ON";
  }
});

const gearTop = [35, 72, 115, 175];
function updateAudio(speed, gas, boosting, grounded, skidding, t) {
  if (!audio) return;
  const now = audio.ctx.currentTime;
  const activeRun = gameMode === "playing";

  if (!activeRun) {
    audio.eng.gain.setTargetAtTime(0.04, now, 0.1);
    audio.skid.gain.setTargetAtTime(0, now, 0.05);
    audio.sirenGain.gain.setTargetAtTime(0, now, 0.08);
    audio.shotGain.gain.setTargetAtTime(0, now, 0.02);
    return;
  }

  let g = 0;
  while (g < gearTop.length - 1 && speed > gearTop[g]) g++;
  const lo = g ? gearTop[g - 1] : 0;
  const rpm = Math.min(1, Math.max(0, (speed - lo) / (gearTop[g] - lo)));
  const base = 72 + rpm * 195 + (gas ? 30 : 0) + (boosting ? 45 : 0);
  audio.o1.frequency.setTargetAtTime(base, now, 0.05);
  audio.o2.frequency.setTargetAtTime(base * 2.02, now, 0.05);
  audio.lp.frequency.setTargetAtTime(420 + rpm * 950 + (boosting ? 700 : gas ? 450 : 0), now, 0.08);
  audio.eng.gain.setTargetAtTime(!grounded ? 0.15 : boosting ? 0.68 : gas ? 0.52 : 0.24, now, 0.1);
  audio.skid.gain.setTargetAtTime(skidding ? 0.3 : 0, now, 0.05);

  const wailFreq = 580 + Math.sin(t * 5.2) * 180 + wantedStars * 25;
  audio.sirenOsc.frequency.setTargetAtTime(wailFreq, now, 0.05);
  audio.sirenGain.gain.setTargetAtTime(0.032, now, 0.1);

  if (bulletSoundFlag) {
    bulletSoundFlag = false;
    audio.shotOsc.frequency.setValueAtTime(220, now);
    audio.shotOsc.frequency.exponentialRampToValueAtTime(65, now + 0.06);
    audio.shotGain.gain.setValueAtTime(0.28, now);
    audio.shotGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
  }
}

// --- 12. ATMOSPHERE UPDATE ---
const bgColor = new THREE.Color(0x281738);
function updateAtmosphere(dt) {
  if (autoCycleSky && gameMode === "playing") {
    timeModeIndex = Math.floor(levelElapsed / 90) % TIME_MODES.length;
  }

  const target = TIME_MODES[timeModeIndex];
  const lerpRate = 1 - Math.exp(-1.8 * dt);

  bgColor.lerp(target.sky, lerpRate);
  scene.background = bgColor;
  fog.color.lerp(target.fog, lerpRate);

  hemiLight.color.lerp(target.hemiSky, lerpRate);
  hemiLight.groundColor.lerp(target.hemiGround, lerpRate);
  hemiLight.intensity += (target.hemiInt - hemiLight.intensity) * lerpRate;

  sunLight.color.lerp(target.sunCol, lerpRate);
  sunLight.intensity += (target.sunInt - sunLight.intensity) * lerpRate;

  skyOrbMat.color.lerp(target.orbCol, lerpRate);
  skyOrb.position.y += (target.orbY - skyOrb.position.y) * lerpRate;

  currentNightFactor += (target.nightFactor - currentNightFactor) * lerpRate;

  starMat.opacity = currentNightFactor * 0.85;
  lampPoolMat.opacity = currentNightFactor * 0.22;
  headBeam.intensity = currentNightFactor * 6.5;
  searchConeMat.opacity = 0.06 + currentNightFactor * 0.16;

  for (const wMat of windowMats) {
    wMat.opacity = 0.12 + currentNightFactor * 0.65;
  }

  if (timeOfDayEl) timeOfDayEl.textContent = target.name;
}

// --- 13. MAIN LOOP ---
const smoothCamPos = new THREE.Vector3(0, 5, 28);
const smoothLookAt = new THREE.Vector3(0, 1, 12);
const desiredCam = new THREE.Vector3();
const lookTarget = new THREE.Vector3();
const rearWheelWorld = new THREE.Vector3();
const rayFrom = new CANNON.Vec3();
const rayTo = new CANNON.Vec3();
const rayResult = new CANNON.RaycastResult();
let lastTime = performance.now();
let clock = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = (now - lastTime) / 1000;
  lastTime = now;
  const dt = rawDt > 0 ? Math.min(0.05, rawDt) : 1 / 60;

  updateAtmosphere(dt);

  if (gameMode === "playing") {
    clock += dt;

    if (spikePenaltyTimer > 0) spikePenaltyTimer = Math.max(0, spikePenaltyTimer - dt);

    starElapsed += dt;
    levelElapsed += dt;
    score += dt * (15 * wantedStars);

    if (starElapsed >= GAME_CONFIG.starDurationSec) {
      starElapsed -= GAME_CONFIG.starDurationSec;
      score += 500 * wantedStars;
      if (wantedStars < 5) {
        wantedStars++;
        peakStars = Math.max(peakStars, wantedStars);
        const r = getRosterForStars(wantedStars);
        const alertMsg =
          wantedStars === 3
            ? "3★ HEAT! Pursuit Bikes & Roadblocks Deployed!"
            : wantedStars === 4
            ? "4★ HEAT! Attack Helicopter Inbound!"
            : wantedStars === 5
            ? "5★ MAX HEAT! Heavy Gunfire!"
            : `WANTED LEVEL ${wantedStars}★!`;
        showToast(alertMsg, wantedStars >= 3);
      }
    }

    if (levelElapsed >= GAME_CONFIG.levelDurationSec) {
      levelElapsed = GAME_CONFIG.levelDurationSec;
      score += GAME_CONFIG.levelClearBonus;
      gameMode = "cleared";
      syncPursuitRoster();
      showModal("cleared");
    }

    const gas = Boolean(keys["w"] || keys["arrowup"]);
    const brake = Boolean(keys["s"] || keys["arrowdown"]);
    const left = Boolean(keys["a"] || keys["arrowleft"]);
    const right = Boolean(keys["d"] || keys["arrowright"]);
    const drift = Boolean(keys[" "]);
    const wantsBoost = Boolean(keys["shift"]);

    const boosting = wantsBoost && gas && nitro > 2 && spikePenaltyTimer <= 0;
    if (boosting) {
      nitro = Math.max(0, nitro - 34 * dt);
    } else {
      nitro = Math.min(100, nitro + (drift ? 16 : 9) * dt);
    }

    for (const f of nitroFlames) {
      f.visible = boosting;
      if (boosting) f.scale.set(1, 0.8 + Math.random() * 0.5, 1);
    }

    const forwardX = -Math.sin(carHeading);
    const forwardZ = -Math.cos(carHeading);

    rayFrom.copy(carBody.position);
    rayTo.set(carBody.position.x, carBody.position.y - (carRadius + 0.35), carBody.position.z);
    rayResult.reset();
    world.raycastClosest(rayFrom, rayTo, { collisionFilterMask: 1, skipBackfaces: true }, rayResult);
    const grounded = rayResult.hasHit || carBody.position.y <= carRadius + 0.18;

    forwardSpeed = carBody.velocity.x * forwardX + carBody.velocity.z * forwardZ;

    const damaged = spikePenaltyTimer > 0;
    const maxSpeed = damaged ? 21 : boosting ? 54 : 40;
    const maxReverse = -14;
    const accel = damaged ? 15 : boosting ? 44 : 27;
    const brakeDecel = 38;
    const coastDrag = 9;

    if (grounded) {
      if (gas) {
        forwardSpeed = Math.min(maxSpeed, forwardSpeed + accel * dt);
      } else if (brake) {
        forwardSpeed = forwardSpeed > 0.5
          ? Math.max(0, forwardSpeed - brakeDecel * dt)
          : Math.max(maxReverse, forwardSpeed - accel * 0.75 * dt);
      } else if (forwardSpeed > 0) {
        forwardSpeed = Math.max(0, forwardSpeed - coastDrag * dt);
      } else if (forwardSpeed < 0) {
        forwardSpeed = Math.min(0, forwardSpeed + coastDrag * dt);
      }
      if (drift && Math.abs(forwardSpeed) > 6) forwardSpeed *= 1 - 0.55 * dt;
    }

    const targetSteer = (left ? 0.45 : 0) - (right ? 0.45 : 0);
    steerAngle += (targetSteer - steerAngle) * (1 - Math.exp(-12 * dt));
    const speedFactor = Math.min(1, Math.abs(forwardSpeed) / 8);
    const reverseSign = forwardSpeed >= -0.05 ? 1 : -1;
    const turnRate = (drift ? 2.65 : 1.95) * steerAngle * speedFactor * reverseSign;
    if (grounded) carHeading += turnRate * dt;

    const fx = -Math.sin(carHeading);
    const fz = -Math.cos(carHeading);
    const grip = damaged ? 2.2 : drift ? 3.2 : 10.5;
    if (grounded) {
      const vx = carBody.velocity.x;
      const vz = carBody.velocity.z;
      const along = vx * fx + vz * fz;
      const keep = Math.exp(-grip * dt);
      carBody.velocity.x = fx * forwardSpeed + (vx - fx * along) * keep;
      carBody.velocity.z = fz * forwardSpeed + (vz - fz * along) * keep;
    }
    carBody.quaternion.setFromEuler(0, carHeading, 0);

    updateTraffic(dt, clock);
    updatePursuit(dt, clock);
    updateBullets(dt);
    syncRoadblocks(dt);
    world.step(1 / 60, dt, 3);

    const bound = GAME_CONFIG.worldLimit;
    if (carBody.position.x < -bound) carBody.position.x = -bound;
    if (carBody.position.x > bound) carBody.position.x = bound;
    if (carBody.position.z < -bound) carBody.position.z = -bound;
    if (carBody.position.z > bound) carBody.position.z = bound;

    syncTraffic();
    syncPursuitVisuals();
    updateLights(clock);

    carGroup.position.set(carBody.position.x, carBody.position.y, carBody.position.z);
    carGroup.rotation.y = carHeading;

    const targetPitch = boosting ? 0.04 : gas ? 0.025 : brake ? -0.03 : 0;
    const targetRoll = -steerAngle * (Math.abs(forwardSpeed) / 40) * 0.09;
    bodyPitch += (targetPitch - bodyPitch) * (1 - Math.exp(-10 * dt));
    bodyRoll += (targetRoll - bodyRoll) * (1 - Math.exp(-10 * dt));
    chassisVisual.rotation.x = bodyPitch;
    chassisVisual.rotation.z = bodyRoll;

    wheelPivots[0].rotation.y = steerAngle;
    wheelPivots[1].rotation.y = steerAngle;
    for (const s of wheelSpinners) s.rotation.x -= (forwardSpeed / 0.42) * dt;
    tailLightMat.color.setHex(brake || drift ? 0xff1e1e : 0x7f1d1d);

    const speedKmh = Math.round(Math.hypot(carBody.velocity.x, carBody.velocity.z) * 3.6);
    const rightX = Math.cos(carHeading);
    const rightZ = -Math.sin(carHeading);
    const lateralSpeed = Math.abs(carBody.velocity.x * rightX + carBody.velocity.z * rightZ);
    const isDrifting = grounded && ((drift && speedKmh > 18) || (lateralSpeed > 4.0 && speedKmh > 25));
    if (isDrifting) {
      for (const idx of [2, 3]) {
        wheelPivots[idx].getWorldPosition(rearWheelWorld);
        dropSkidMark(rearWheelWorld, carHeading);
      }
    }

    const targetFov = 62 + Math.min(22, speedKmh * 0.14) + (boosting ? 5 : 0);
    camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6 * dt));
    camera.updateProjectionMatrix();

    const camDist = 8.8 + Math.min(3.6, speedKmh * 0.024);
    desiredCam.set(
      carGroup.position.x - fx * camDist,
      Math.max(1.8, carGroup.position.y + 3.4),
      carGroup.position.z - fz * camDist
    );
    smoothCamPos.lerp(desiredCam, 1 - Math.exp(-8 * dt));
    camera.position.copy(smoothCamPos);
    lookTarget.set(carGroup.position.x + fx * 4.5, carGroup.position.y + 0.9, carGroup.position.z + fz * 4.5);
    smoothLookAt.lerp(lookTarget, 1 - Math.exp(-14 * dt));
    camera.lookAt(smoothLookAt);

    const starLeft = Math.max(0, Math.ceil(GAME_CONFIG.starDurationSec - starElapsed));
    const levelLeft = GAME_CONFIG.levelDurationSec - levelElapsed;
    const r = getRosterForStars(wantedStars);
    const unitSummary = `${r.cars}C${r.bikes ? ` + ${r.bikes}B` : ""}${r.heli ? " + Heli" : ""}`;

    if (speedEl) speedEl.textContent = String(speedKmh);
    if (stateEl) {
      stateEl.textContent = damaged
        ? "Tires Damaged!"
        : boosting
        ? "NITRO BOOST!"
        : !grounded
        ? "Airborne!"
        : isDrifting
        ? `Drifting (${unitSummary})`
        : `Pursuit (${unitSummary})`;
    }
    if (wantedEl) wantedEl.textContent = formatStars(wantedStars);
    if (starTimerEl) starTimerEl.textContent = `${starLeft}s`;
    if (levelTimerEl) levelTimerEl.textContent = formatClock(levelLeft);
    if (scoreEl) scoreEl.textContent = String(Math.floor(score));
    if (takedownsEl) takedownsEl.textContent = String(takedowns);
    if (nitroFillEl) nitroFillEl.style.width = `${Math.round(nitro)}%`;
    if (armorFillEl) {
      armorFillEl.style.width = `${Math.round(playerArmor)}%`;
      armorFillEl.style.background =
        playerArmor < 30
          ? "linear-gradient(90deg, #dc2626, #f87171)"
          : playerArmor < 60
          ? "linear-gradient(90deg, #d97706, #fbbf24)"
          : "linear-gradient(90deg, #10b981, #34d399)";
    }

    updateAudio(speedKmh, gas, boosting, grounded, isDrifting, clock);
  } else {
    const orbitAngle = now * 0.00025;
    camera.position.set(
      carGroup.position.x + Math.sin(orbitAngle) * 10,
      carGroup.position.y + 4.2,
      carGroup.position.z + Math.cos(orbitAngle) * 10
    );
    camera.lookAt(carGroup.position.x, carGroup.position.y + 1, carGroup.position.z);
    updateAudio(0, false, false, true, false, clock);
  }

  drawRadar();
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);