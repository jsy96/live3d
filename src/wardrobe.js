// 画衣间 (Wardrobe): paint clothes DIRECTLY on the 3D model and keep them
// as swappable outfits.
//   pointer on the model -> raycast -> UV -> stamp onto the material's
//   texture canvas -> the CanvasTexture updates the render live.
// An outfit = per-material texture snapshots stored in IndexedDB, so it can
// be worn / taken off / re-edited any time (auto re-worn after a model
// reload of the same .vrm). Everything is local to this device — outfits do
// NOT roam to the phones (each browser keeps its own wardrobe).
import * as THREE from 'three';
import { platform } from './platform.js';

const DB_NAME = 'live3d-wardrobe';
const DB_VERSION = 1;
const LS_WEARING = 'live3d.wardrobe.wearing';
const UNDO_LIMIT = 10;

// ---------------------------------------------------------------------------
// tiny helpers
// ---------------------------------------------------------------------------
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

const uid = () =>
  crypto.randomUUID?.() ?? `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function copyCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

/** Smallest canvas hold of both stroke ends before we connect them with a
 *  line — beyond this the pointer hopped across UV islands (or the ray left
 *  the model and came back), and connecting would smear a straight line over
 *  unrelated parts of the texture. */
const HOP_LIMIT_FRAC = 0.22;

// ---------------------------------------------------------------------------
// IndexedDB: 'clothes' holds meta+thumbnail (cheap to list), 'pieces' holds
// the heavy per-material blobs (only touched when saving / wearing).
// ---------------------------------------------------------------------------
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('clothes')) db.createObjectStore('clothes', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('pieces')) db.createObjectStore('pieces', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}

// ---------------------------------------------------------------------------
// material name heuristics: what counts as "clothes" (pre-checked) vs parts
// you usually do NOT want to paint over (face / eyes / hair / skin).
// ---------------------------------------------------------------------------
// MToon outline passes the silhouette only — no map, nothing to paint.
const OUTLINE_RE = /\(\s*outline\s*\)|[-_]outline$|^outline\b/i;

// Cross-model part typing: recipes speak part TYPES, not raw material names,
// so "fill the tops" maps onto whatever the target model calls its tops.
const PART_TYPES = [
  [/tops?\b|top_|shirt|jacket|coat|blouse|上衣/i, 'tops'],
  [/bottoms?\b|bottom_|pants|skirt|trousers|裙|裤/i, 'bottoms'],
  [/shoes?\b|shoe_|boot|sock|鞋|靴|袜/i, 'shoes'],
];
function partTypeOf(name) {
  for (const [re, t] of PART_TYPES) if (re.test(name)) return t;
  return 'cloth';
}

// Bones strokes anchor to (VRM normalized rig — same names on every VRM).
const ANCHOR_BONES = [
  'hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
  'leftShoulder', 'rightShoulder', 'leftUpperArm', 'rightUpperArm',
  'leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand',
  'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg',
  'leftFoot', 'rightFoot',
];

const GUARD_PATTERNS = [
  [/face|facial|eye|eyes|mouth|tongue|brow|lash|iris|顔|脸|眼|目|口|唇|眉/i, null],
  [/hair|bang|髪|发|头发/i, null],
  [/skin|body|flesh|素体|肌|皮肤|身体/i, null],
];
const CLOTH_PATTERNS = /cloth|clothes|clothing|outfit|dress|costume|garment|top|shirt|jacket|coat|blouse|bottom|pants|trousers|skirt|shoes|shoe|boot|sock|glove|scarf|hat|cape|服|衣|裙|裤|上衣|鞋|靴|袜|手套|围巾|帽/i;

function classifyMaterial(name) {
  for (const [re] of GUARD_PATTERNS) {
    if (re.test(name)) return { label: name, cloth: false };
  }
  return { label: name, cloth: CLOTH_PATTERNS.test(name) };
}

// ---------------------------------------------------------------------------
// pattern tiles (图案/花纹) and fabric textures (质地), generated in code so
// no assets are needed. Tiles are cached per (kind,color).
// ---------------------------------------------------------------------------
const tileCache = new Map();

function contrastOf(hex) {
  // pick black or white-ish partner color by luminance
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.55 ? '#1f2430' : '#f7f4ee';
}

function drawStar(ctx, cx, cy, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.45;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function drawHeart(ctx, cx, cy, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.9);
  ctx.bezierCurveTo(cx - r * 1.4, cy - r * 0.2, cx - r * 0.55, cy - r * 1.15, cx, cy - r * 0.35);
  ctx.bezierCurveTo(cx + r * 0.55, cy - r * 1.15, cx + r * 1.4, cy - r * 0.2, cx, cy + r * 0.9);
  ctx.fill();
}

function drawFlower(ctx, cx, cy, r, petal, core) {
  ctx.fillStyle = petal;
  for (let i = 0; i < 5; i++) {
    const a = (Math.PI * 2 * i) / 5 - Math.PI / 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r * 0.62, cy + Math.sin(a) * r * 0.62, r * 0.42, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.3, 0, Math.PI * 2);
  ctx.fill();
}

function makeTile(kind, color) {
  const key = `p:${kind}:${color}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const c = document.createElement('canvas');
  c.width = c.height = 36;
  const ctx = c.getContext('2d');
  const k = contrastOf(color);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 36, 36);
  switch (kind) {
    case 'stripes':
      ctx.fillStyle = k;
      ctx.fillRect(0, 0, 36, 18);
      break;
    case 'dots':
      ctx.fillStyle = k;
      for (const [x, y] of [[9, 9], [27, 27]]) {
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case 'grid':
      ctx.strokeStyle = k;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, 1);
      ctx.lineTo(36, 1);
      ctx.moveTo(1, 0);
      ctx.lineTo(1, 36);
      ctx.stroke();
      break;
    case 'stars':
      drawStar(ctx, 9, 10, 7, k);
      drawStar(ctx, 27, 26, 7, k);
      break;
    case 'hearts':
      drawHeart(ctx, 10, 12, 7, k);
      drawHeart(ctx, 27, 26, 7, k);
      break;
    case 'flowers':
      drawFlower(ctx, 10, 12, 8, k, color);
      drawFlower(ctx, 27, 27, 8, k, color);
      break;
    default:
      break;
  }
  tileCache.set(key, c);
  return c;
}

// Fabric "feel" overlays: transparent tiles stamped over the paint layer at
// low alpha, so the color/pattern below still shows through.
function makeTextureTile(kind) {
  const key = `t:${kind}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const c = document.createElement('canvas');
  c.width = c.height = 28;
  const ctx = c.getContext('2d');
  switch (kind) {
    case 'fabric': {
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 7);
      ctx.lineTo(28, 7);
      ctx.moveTo(0, 21);
      ctx.lineTo(28, 21);
      ctx.moveTo(7, 0);
      ctx.lineTo(7, 28);
      ctx.moveTo(21, 0);
      ctx.lineTo(21, 28);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.lineTo(28, 14);
      ctx.moveTo(14, 0);
      ctx.lineTo(14, 28);
      ctx.stroke();
      break;
    }
    case 'leather': {
      // deterministic pseudo-random grain (same tile every time)
      let s = 12345;
      const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      for (let i = 0; i < 26; i++) {
        const x = rnd() * 28;
        const y = rnd() * 28;
        ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.arc(x, y, 0.8 + rnd() * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'glitter': {
      let s = 4242;
      const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      for (let i = 0; i < 10; i++) {
        const x = rnd() * 28;
        const y = rnd() * 28;
        const g = ctx.createRadialGradient(x, y, 0, x, y, 3);
        g.addColorStop(0, 'rgba(255,255,255,0.95)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - 3, y - 3, 6, 6);
      }
      break;
    }
    default:
      break;
  }
  tileCache.set(key, c);
  return c;
}

const SWATCHES = [
  '#e74c3c', '#e67e22', '#f1c40f', '#2ecc71', '#1abc9c', '#3498db',
  '#9b59b6', '#e91e63', '#ffffff', '#95a5a6', '#2c3e50', '#8d5524',
];
const PATTERNS = [
  ['none', '纯色'], ['stripes', '条纹'], ['dots', '圆点'], ['grid', '格纹'],
  ['stars', '星星'], ['hearts', '爱心'], ['flowers', '小花'],
];
const TEXTURES = [
  ['none', '光滑'], ['fabric', '布纹'], ['leather', '皮革'], ['glitter', '亮片'],
];

// ---------------------------------------------------------------------------
// the wardrobe
// ---------------------------------------------------------------------------
export function createWardrobe({ viewer }) {
  let dbPromise = null;
  function db() {
    if (!dbPromise) dbPromise = openDB();
    return dbPromise;
  }

  // --- model state ---------------------------------------------------------
  let slots = []; // paintable material slots (see collectSlots)
  let meshes = []; // raycast targets of the current model
  let clothMeshes = []; // meshes carrying garment materials (replay raycasts)
  let modelBase = null;
  // The part being edited RIGHT NOW (single select): the 2D board shows its
  // texture and both board strokes and on-model strokes only paint it.
  let currentSlot = null;

  let interactor = null; // suspended while painting (no poke / drag / orbit)
  let open = false;

  const brush = { color: '#e74c3c', size: 22, opacity: 1 };
  let tool = 'brush'; // 'brush' | 'eraser' | 'fill'
  let pattern = 'none';
  let textureFx = 'none';

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  // --- material slots ------------------------------------------------------
  function collectSlots(vrm) {
    const found = new Map(); // material -> slot (same material on many meshes)
    const meshList = [];
    vrm.scene.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      meshList.push(o);
      // Skinned meshes animate away from the bind-pose bounding sphere; widen
      // it so raycasts (and frustum tests) keep hitting the moving limbs.
      const g = o.geometry;
      if (g && !g.boundingSphere) g.computeBoundingSphere();
      if (g?.boundingSphere) g.boundingSphere.radius *= 2.5;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || found.has(m) || OUTLINE_RE.test(m.name ?? '')) continue;
        found.set(m, makeSlot(m));
      }
    });
    meshes = meshList;
    // cloth-like slots first, then everything else, guarded parts last
    slots = [...found.values()].sort((a, b) => Number(b.cloth) - Number(a.cloth));
    // replay raycasts only ever target garment surfaces — skip the face/hair/
    // body triangles entirely (roughly halves the raycast cost).
    clothMeshes = meshList.filter((m) => {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      return mats.some((mat) => slots.some((s) => s.mat === mat && s.cloth));
    });
  }

  function makeSlot(mat) {
    const name = mat.name || '(unnamed)';
    const { cloth } = classifyMaterial(name);
    const map = mat.map ?? null;
    const img = map?.image;
    const drawable =
      img &&
      typeof img.width === 'number' &&
      (img instanceof ImageBitmap ||
        img instanceof HTMLImageElement ||
        img instanceof HTMLCanvasElement ||
        (typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas));
    const w = drawable ? img.width : 1024;
    const h = drawable ? img.height : 1024;

    // base = pristine snapshot the eraser (and 脱下) restores to
    const base = document.createElement('canvas');
    base.width = w;
    base.height = h;
    const bctx = base.getContext('2d');
    if (drawable) {
      bctx.drawImage(img, 0, 0, w, h);
    } else {
      // untextured material: paint starts from its base color factor
      const c = mat.color ?? new THREE.Color(0xffffff);
      bctx.fillStyle = `#${c.getHexString()}`;
      bctx.fillRect(0, 0, w, h);
    }

    const canvas = copyCanvas(base);
    return {
      mat,
      name,
      cloth,
      origMap: map,
      uvMatrix: map?.matrix ?? null, // KHR_texture_transform (offset/repeat)
      w,
      h,
      base,
      canvas,
      ctx: canvas.getContext('2d'),
      tex: null, // lazily built CanvasTexture once painted
    };
  }

  function applyTex(slot) {
    if (!slot.tex) {
      slot.tex = new THREE.CanvasTexture(slot.canvas);
      // match how GLTF loads its textures (flipY off, sRGB colors)
      slot.tex.flipY = false;
      slot.tex.wrapS = THREE.RepeatWrapping;
      slot.tex.wrapT = THREE.RepeatWrapping;
      slot.tex.colorSpace = THREE.SRGBColorSpace;
    }
    if (slot.mat.map !== slot.tex) {
      slot.mat.map = slot.tex;
      slot.mat.needsUpdate = true;
    }
    slot.tex.needsUpdate = true;
  }

  function restoreSlot(slot) {
    if (slot.mat.map !== slot.origMap) {
      slot.mat.map = slot.origMap;
      slot.mat.needsUpdate = true;
    }
  }

  // --- undo / redo (per-stroke canvas snapshots, taken right before the
  //     slot is first touched by that stroke) -------------------------------
  const undoStack = [];
  const redoStack = [];

  // --- recipe log (跨模型同步衣品) -----------------------------------------
  // Every paint action this editing session is also recorded as a
  // model-independent "recipe op" (part types for fills, bone-anchored 3D
  // points for strokes). Saving an outfit snapshots this log; wearing it on
  // a DIFFERENT model replays it against that model's own rig + UVs.
  let opLog = [];

  function undoPush(patches, op) {
    if (!patches.length) return;
    undoStack.push({ patches, op });
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    redoStack.length = 0;
    if (op) opLog.push(op);
    refreshUndoButtons();
  }

  function blit(slot, src) {
    slot.ctx.clearRect(0, 0, slot.w, slot.h);
    slot.ctx.drawImage(src, 0, 0, slot.w, slot.h);
    applyTex(slot);
  }

  function undo() {
    const entry = undoStack.pop();
    if (!entry) return;
    const back = entry.patches.map(({ slot, before }) => {
      const after = copyCanvas(slot.canvas);
      blit(slot, before);
      return { slot, before: after };
    });
    redoStack.push({ patches: back, op: entry.op });
    if (entry.op) opLog.pop(); // recipe rewinds with the canvas
    refreshUndoButtons();
    scheduleBoard();
  }

  function redo() {
    const entry = redoStack.pop();
    if (!entry) return;
    const back = entry.patches.map(({ slot, before }) => {
      const after = copyCanvas(slot.canvas);
      blit(slot, before);
      return { slot, before: after };
    });
    undoStack.push({ patches: back, op: entry.op });
    if (entry.op) opLog.push(entry.op);
    refreshUndoButtons();
    scheduleBoard();
  }

  // --- rig-space anchoring (for cross-model stroke replay) -----------------
  // The VRM normalized rig is standardized across models (names, T-pose,
  // facing), so expressing a stroke point as "offset from bone X in rig
  // space" survives a model switch: replay re-projects it onto the target
  // model's surface with a raycast. The rig root's world transform cancels
  // out rotateVRM0 / turntable / window placement.
  let rigCache = null; // rebuilt when a stroke starts
  function buildRigCache() {
    rigCache = null;
    const vrm = viewer.vrm;
    if (!vrm?.humanoid?.getNormalizedBoneNode) return null;
    // VRM1 exposes normalizedHumanBones.root; VRM 0.x does not — the hips'
    // parent IS the normalized rig root there (same standardized space).
    const hips = vrm.humanoid.getNormalizedBoneNode('hips');
    const root = vrm.humanoid.normalizedHumanBones?.root ?? hips?.parent;
    if (!root) return null;
    root.updateWorldMatrix(true, true);
    const rigInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const bones = [];
    for (const name of ANCHOR_BONES) {
      const b = vrm.humanoid.getNormalizedBoneNode(name);
      if (!b) continue;
      const m = new THREE.Matrix4().copy(b.matrixWorld).multiply(rigInv);
      bones.push({ name, m, inv: m.clone().invert(), pos: new THREE.Vector3().setFromMatrixPosition(m) });
    }
    if (!bones.length) return null;
    rigCache = { root, rigInv, bones };
    return rigCache;
  }

  /** world point -> {b: boneName, o: [x,y,z] offset in that bone's rig space} */
  function anchorPoint(worldPoint) {
    if (!rigCache && !buildRigCache()) return null;
    const pRig = worldPoint.clone().applyMatrix4(rigCache.rigInv);
    let best = null;
    let bd = Infinity;
    for (const b of rigCache.bones) {
      const d = b.pos.distanceToSquared(pRig);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    if (!best) return null;
    const off = pRig.applyMatrix4(best.inv);
    return { b: best.name, o: [off.x, off.y, off.z] };
  }

  /**
   * Texture pixel -> recipe anchor (for strokes painted on the 2D board).
   * Finds the triangle whose UVs contain the point, barycentric-interpolates
   * the bind-pose position + skin weights, skins it into the CURRENT pose,
   * then anchors it like an on-model stroke — so board strokes replay on
   * other models too. Returns null for blank (unused) texture areas.
   */
  const _skinM = new THREE.Matrix4();
  const _skinV = new THREE.Vector3();
  function uvAnchor(slot, tx, ty) {
    let u = tx / slot.w;
    let v = ty / slot.h;
    if (slot.uvMatrix) {
      const inv = new THREE.Matrix3().copy(slot.uvMatrix).invert();
      const p = new THREE.Vector3(u, v, 1).applyMatrix3(inv);
      u = p.x;
      v = p.y;
    }
    for (const mesh of meshes) {
      const geo = mesh.geometry;
      const uvA = geo?.attributes?.uv;
      const posA = geo?.attributes?.position;
      if (!uvA || !posA) continue;
      // triangle index ranges belonging to this slot's material (EVERY
      // texture spans the full 0-1 UV space — without this filter the lookup
      // happily resolves a board point onto the FACE mesh's same-UV triangle)
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const ranges = [];
      if (mats.length <= 1) {
        if (mats[0] === slot.mat) ranges.push([0, geo.index ? geo.index.count : posA.count]);
      } else {
        for (const g of geo.groups ?? []) {
          if (mats[g.materialIndex] === slot.mat) ranges.push([g.start, g.count]);
        }
      }
      if (!ranges.length) continue;
      const idx = geo.index;
      const skI = geo.attributes.skinIndex;
      const skW = geo.attributes.skinWeight;
      for (const [start, count] of ranges) {
        for (let t = start; t < start + count; t += 3) {
          const ia = idx ? idx.getX(t) : t;
          const ib = idx ? idx.getX(t + 1) : t + 1;
          const ic = idx ? idx.getX(t + 2) : t + 2;
          const aU = uvA.getX(ia), aV = uvA.getY(ia);
          const bU = uvA.getX(ib), bV = uvA.getY(ib);
          const cU = uvA.getX(ic), cV = uvA.getY(ic);
          const d = (bV - cV) * (aU - cU) + (cU - bU) * (aV - cV);
          if (Math.abs(d) < 1e-12) continue;
          const w1 = ((bV - cV) * (u - cU) + (cU - bU) * (v - cV)) / d;
          const w2 = ((cV - aV) * (u - cU) + (aU - cU) * (v - cV)) / d;
          const w3 = 1 - w1 - w2;
          if (w1 < -0.001 || w2 < -0.001 || w3 < -0.001) continue;
          // bind-pose local position (barycentric)
          _skinV.set(
            posA.getX(ia) * w1 + posA.getX(ib) * w2 + posA.getX(ic) * w3,
            posA.getY(ia) * w1 + posA.getY(ib) * w2 + posA.getY(ic) * w3,
            posA.getZ(ia) * w1 + posA.getZ(ib) * w2 + posA.getZ(ic) * w3
          );
          // skin to the current pose: up to 4 influences from vertex ia
          // (interpolating weights across the triangle is over-precision here)
          let world = null;
          if (skI && skW && mesh.isSkinnedMesh && mesh.skeleton) {
            world = new THREE.Vector3();
            const w4 = [skW.getX(ia), skW.getY(ia), skW.getZ(ia), skW.getW(ia)];
            const b4 = [skI.getX(ia), skI.getY(ia), skI.getZ(ia), skI.getW(ia)];
            for (let k = 0; k < 4; k++) {
              if (w4[k] <= 0) continue;
              const bone = mesh.skeleton.bones[b4[k]];
              if (!bone) continue;
              // full three.js skinning: bindMatrixInverse * Σ w * (boneWorld *
              // boneInverse) * bindMatrix * pos
              _skinM.copy(bone.matrixWorld).multiply(mesh.skeleton.boneInverses[b4[k]]);
              if (mesh.bindMatrix) _skinM.multiply(mesh.bindMatrix);
              const v = _skinV.clone().applyMatrix4(_skinM);
              if (mesh.bindMatrixInverse) v.applyMatrix4(mesh.bindMatrixInverse);
              world.addScaledVector(v, w4[k]);
            }
          } else {
            world = _skinV.clone().applyMatrix4(mesh.matrixWorld);
          }
          return anchorPoint(world);
        }
      }
    }
    return null;
  }

  // --- painting ------------------------------------------------------------
  let strokeTouched = null; // Map<slot, backupCanvas> while a stroke is live
  let lastPt = null; // last painted texture point {slot, x, y}
  let strokePts = []; // bone-anchored recipe points of the live stroke

  function touchSlot(slot) {
    if (!strokeTouched) return;
    if (!strokeTouched.has(slot)) strokeTouched.set(slot, copyCanvas(slot.canvas));
  }

  function fillStyleFor(ctx) {
    if (pattern === 'none') return brush.color;
    return ctx.createPattern(makeTile(pattern, brush.color), 'repeat');
  }

  function brushScale(slot) {
    return slot.w / 1024;
  }

  function paintDot(slot, x, y) {
    paintLine(slot, null, { x, y });
  }

  function paintLine(slot, from, to) {
    const ctx = slot.ctx;
    const s = brushScale(slot);
    const width = Math.max(2, brush.size * s);
    ctx.save();
    ctx.globalAlpha = brush.opacity;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.lineWidth = width;
    ctx.strokeStyle = fillStyleFor(ctx);
    ctx.beginPath();
    if (from) {
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
    } else {
      // a zero-length segment still renders a dot thanks to round caps
      ctx.moveTo(to.x, to.y);
      ctx.lineTo(to.x + 0.01, to.y);
    }
    ctx.stroke();
    if (textureFx !== 'none') {
      ctx.globalAlpha = brush.opacity * 0.4;
      ctx.strokeStyle = ctx.createPattern(makeTextureTile(textureFx), 'repeat');
      ctx.stroke(); // same path, fabric overlay on top
    }
    ctx.restore();
    applyTex(slot);
  }

  function eraserStamp(slot, x, y) {
    const ctx = slot.ctx;
    const r = Math.max(1, (brush.size / 2) * brushScale(slot));
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(slot.base, 0, 0); // restore the pristine pixels inside
    ctx.restore();
    applyTex(slot);
  }

  function eraserLine(slot, from, to) {
    const r = Math.max(1, (brush.size / 2) * brushScale(slot));
    const step = Math.max(1, r * 0.35);
    if (!from) {
      eraserStamp(slot, to.x, to.y);
      return;
    }
    const d = Math.hypot(to.x - from.x, to.y - from.y);
    const n = Math.max(1, Math.ceil(d / step));
    for (let i = 0; i <= n; i++) {
      eraserStamp(slot, from.x + ((to.x - from.x) * i) / n, from.y + ((to.y - from.y) * i) / n);
    }
  }

  /** Repaint whole garments: 'source-atop' keeps the original alpha, so
   *  transparent cut-outs (lace hems, skirt slits) stay cut out. */
  function fillTargets(targets) {
    targets = targets.filter(Boolean);
    if (!targets.length) return;
    const patches = targets.map((slot) => ({ slot, before: copyCanvas(slot.canvas) }));
    for (const slot of targets) {
      const ctx = slot.ctx;
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = fillStyleFor(ctx);
      ctx.fillRect(0, 0, slot.w, slot.h);
      if (textureFx !== 'none') {
        ctx.globalAlpha = 0.4;
        ctx.fillStyle = ctx.createPattern(makeTextureTile(textureFx), 'repeat');
        ctx.fillRect(0, 0, slot.w, slot.h);
      }
      ctx.restore();
      applyTex(slot);
    }
    undoPush(patches, {
      kind: 'fill',
      parts: [...new Set(targets.map((s) => partTypeOf(s.name)))],
      color: brush.color,
      pattern,
      fx: textureFx,
    });
    scheduleBoard();
  }

  function restoreOriginal() {
    const targets = slots.filter((s) => s.cloth);
    if (!targets.length) return;
    const patches = targets.map((slot) => ({ slot, before: copyCanvas(slot.canvas) }));
    for (const slot of targets) {
      blit(slot, slot.base);
    }
    undoPush(patches, { kind: 'reset' });
    scheduleBoard();
  }

  // --- raycast -------------------------------------------------------------
  function materialAt(mesh, faceIndex) {
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    if (mats.length <= 1) return mats[0] ?? null;
    const idx3 = faceIndex * 3;
    for (const g of mesh.geometry?.groups ?? []) {
      if (idx3 >= g.start && idx3 < g.start + g.count) return mats[g.materialIndex] ?? mats[0];
    }
    return mats[0] ?? null;
  }

  function slotOf(mesh, faceIndex) {
    const mat = materialAt(mesh, faceIndex);
    if (!mat) return null;
    return slots.find((s) => s.mat === mat) ?? null;
  }

  /** NDC raycast; returns {slot, x, y, point} (texture px + world point). */
  function pick(nx, ny) {
    ndc.set(nx, ny);
    raycaster.setFromCamera(ndc, viewer.camera);
    const hits = raycaster.intersectObjects(meshes, false);
    for (const h of hits) {
      if (!h.uv) continue;
      const slot = slotOf(h.object, h.faceIndex);
      if (!slot) continue;
      const u = h.uv.x;
      const v = h.uv.y;
      const base = slot.uvMatrix
        ? new THREE.Vector2(u, v).applyMatrix3(slot.uvMatrix)
        : { x: u, y: v };
      return { slot, x: base.x * slot.w, y: base.y * slot.h, point: h.point };
    }
    return null;
  }

  function paintAt(nx, ny) {
    const hit = pick(nx, ny);
    if (!hit) return null;
    const index = slots.indexOf(hit.slot);
    if (tool === 'fill' || tool === 'fillAll') {
      // clicking any garment triggers the fill; skin/face clicks do nothing
      if (!hit.slot.cloth) return { hit: true, index, slot: hit.slot.name, painted: false };
      fillTargets(tool === 'fillAll' ? slots.filter((s) => s.cloth) : [currentSlot]);
      return { hit: true, index, slot: hit.slot.name, painted: true, fill: true };
    }
    if (hit.slot !== currentSlot) return { hit: true, index, slot: hit.slot.name, painted: false };
    touchSlot(hit.slot);
    // record the recipe point (bone-anchored, model-independent)
    if (hit.point) {
      const a = anchorPoint(hit.point);
      if (a) strokePts.push(a);
    }
    const cur = { slot: hit.slot, x: hit.x, y: hit.y };
    const connect =
      lastPt &&
      lastPt.slot === hit.slot &&
      Math.hypot(cur.x - lastPt.x, cur.y - lastPt.y) < Math.hypot(hit.slot.w, hit.slot.h) * HOP_LIMIT_FRAC;
    if (tool === 'eraser') eraserLine(hit.slot, connect ? lastPt : null, cur);
    else paintLine(hit.slot, connect ? lastPt : null, cur);
    lastPt = cur;
    scheduleBoard();
    return { hit: true, index, slot: hit.slot.name, painted: true };
  }

  // --- pointer plumbing (rAF-throttled: one raycast per frame at most) -----
  let pendingMove = null;
  let rafId = 0;

  function onPointerDown(e) {
    if (!open) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const c = viewer.canvas;
    const nx = (e.clientX / (c.clientWidth || 1)) * 2 - 1;
    const ny = -(e.clientY / (c.clientHeight || 1)) * 2 + 1;
    strokeTouched = new Map();
    lastPt = null;
    strokePts = [];
    buildRigCache(); // anchor points resolve against this frame's pose
    const res = paintAt(nx, ny);
    if (res?.hit) {
      try {
        c.setPointerCapture?.(e.pointerId);
      } catch {
        /* synthetic events carry no active pointer — fine, stroke still works */
      }
      e.preventDefault();
    }
  }

  function onPointerMove(e) {
    if (!open || !strokeTouched) return;
    pendingMove = { x: e.clientX, y: e.clientY };
    if (!rafId) {
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const p = pendingMove;
        pendingMove = null;
        if (!p || !strokeTouched) return;
        const c = viewer.canvas;
        const nx = (p.x / (c.clientWidth || 1)) * 2 - 1;
        const ny = -(p.y / (c.clientHeight || 1)) * 2 + 1;
        // pointer left the model: break the line so re-entering doesn't smear
        const hit = pick(nx, ny);
        if (!hit || hit.slot !== currentSlot) {
          lastPt = null;
          return;
        }
        paintAt(nx, ny);
      });
    }
  }

  function endStroke() {
    if (!strokeTouched) return;
    const patches = [...strokeTouched].map(([slot, before]) => ({ slot, before }));
    const hadPts = strokePts.length > 0;
    const op = {
      kind: 'stroke',
      tool: tool === 'eraser' ? 'eraser' : 'brush',
      color: brush.color,
      pattern,
      fx: textureFx,
      alpha: brush.opacity,
      size: brush.size,
      pts: strokePts,
    };
    strokeTouched = null;
    lastPt = null;
    strokePts = [];
    undoPush(patches, hadPts ? op : undefined);
  }

  const canvas = viewer.canvas;
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);

  // --- outfits storage -----------------------------------------------------
  function getWearing() {
    try {
      return localStorage.getItem(LS_WEARING);
    } catch {
      return null;
    }
  }
  function setWearing(id) {
    try {
      id ? localStorage.setItem(LS_WEARING, id) : localStorage.removeItem(LS_WEARING);
    } catch {
      /* private mode etc. — outfits still work within this session */
    }
  }

  function canvasToBlob(c) {
    // WebP (with alpha) when the encoder supports it — far smaller in IDB.
    // Encoding 2048² textures ON THE MAIN THREAD froze the whole pet for
    // seconds (the "slow outfit load"); OffscreenCanvas.convertToBlob encodes
    // on a background thread — the main thread only pays a quick drawImage
    // copy. Falls back to main-thread toBlob where OffscreenCanvas is absent.
    return new Promise((resolve) => {
      const png = () => c.toBlob((b2) => resolve(b2), 'image/png');
      if (typeof OffscreenCanvas !== 'undefined') {
        try {
          const off = new OffscreenCanvas(c.width, c.height);
          off.getContext('2d').drawImage(c, 0, 0);
          off
            .convertToBlob({ type: 'image/webp', quality: 0.9 })
            .then((b) => (b && b.type === 'image/webp' ? resolve(b) : png()))
            .catch(() => png());
          return;
        } catch {
          /* fall through to the legacy path */
        }
      }
      c.toBlob((b) => {
        if (b && b.type === 'image/webp') return resolve(b);
        png();
      }, 'image/webp', 0.9);
    });
  }

  // Recipe ops are plain data (safe to structured-clone into IDB and across
  // saves); JSON clone is the fallback for older WebKits.
  function cloneOps(ops) {
    try {
      return structuredClone(ops);
    } catch {
      return JSON.parse(JSON.stringify(ops));
    }
  }

  /**
   * Replay a recipe onto the CURRENT model's own rig + UVs (跨模型同步衣品).
   * Fills map by part type; strokes re-project bone-anchored points onto the
   * target surface with raycasts, so the pattern lands wherever that model
   * keeps its clothes. Paints straight onto the slots (no undo entries).
   * @returns {number} how many paint applications landed
   */
  function replayRecipe(recipe) {
    const frame = buildRigCache();
    if (!frame || !recipe?.ops?.length) return 0;
    const boneMap = new Map(frame.bones.map((b) => [b.name, b]));
    const rootM = frame.root.matrixWorld;
    const saved = { tool, pattern, fx: textureFx, color: brush.color, size: brush.size, alpha: brush.opacity };
    let applied = 0;
    for (const op of recipe.ops) {
      if (op.kind === 'fill') {
        const targets = slots.filter((s) => s.cloth && (op.parts ?? []).includes(partTypeOf(s.name)));
        if (!targets.length) continue;
        brush.color = op.color ?? saved.color;
        pattern = op.pattern ?? 'none';
        textureFx = op.fx ?? 'none';
        for (const slot of targets) {
          const ctx = slot.ctx;
          ctx.save();
          ctx.globalCompositeOperation = 'source-atop';
          ctx.fillStyle = fillStyleFor(ctx);
          ctx.fillRect(0, 0, slot.w, slot.h);
          if (textureFx !== 'none') {
            ctx.globalAlpha = 0.4;
            ctx.fillStyle = ctx.createPattern(makeTextureTile(textureFx), 'repeat');
            ctx.fillRect(0, 0, slot.w, slot.h);
          }
          ctx.restore();
          applyTex(slot);
          applied++;
        }
      } else if (op.kind === 'stroke') {
        tool = op.tool === 'eraser' ? 'eraser' : 'brush';
        brush.color = op.color ?? saved.color;
        brush.size = op.size ?? saved.size;
        brush.opacity = op.alpha ?? 1;
        pattern = op.pattern ?? 'none';
        textureFx = op.fx ?? 'none';
        lastPt = null;
        for (const pt of op.pts ?? []) {
          const b = boneMap.get(pt.b);
          if (!b) continue;
          const off = new THREE.Vector3(pt.o[0], pt.o[1], pt.o[2]);
          // outward direction = bone -> point, rotated into the target pose
          const dir = off
            .clone()
            .normalize()
            .applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(b.m))
            .normalize();
          const world = off.clone().applyMatrix4(b.m).applyMatrix4(rootM);
          const origin = world.clone().addScaledVector(dir, -0.35); // start outside the body
          raycaster.set(origin, dir);
          const h = raycaster.intersectObjects(clothMeshes, false).find((x) => x.uv);
          if (!h) continue;
          const slot = slotOf(h.object, h.faceIndex);
          if (!slot || !slot.cloth) continue; // never replay paint onto skin/face
          const base = slot.uvMatrix
            ? new THREE.Vector2(h.uv.x, h.uv.y).applyMatrix3(slot.uvMatrix)
            : { x: h.uv.x, y: h.uv.y };
          const cur = { slot, x: base.x * slot.w, y: base.y * slot.h };
          const connect =
            lastPt &&
            lastPt.slot === slot &&
            Math.hypot(cur.x - lastPt.x, cur.y - lastPt.y) < Math.hypot(slot.w, slot.h) * HOP_LIMIT_FRAC;
          if (tool === 'eraser') eraserLine(slot, connect ? lastPt : null, cur);
          else paintLine(slot, connect ? lastPt : null, cur);
          lastPt = cur;
          applied++;
        }
        lastPt = null;
      } else if (op.kind === 'reset') {
        for (const s of slots.filter((x) => x.cloth)) blit(s, s.base);
        applied++;
      }
    }
    // put the user's in-panel brush selection back
    tool = saved.tool;
    pattern = saved.pattern;
    textureFx = saved.fx;
    brush.color = saved.color;
    brush.size = saved.size;
    brush.opacity = saved.alpha;
    for (const [t, btn] of Object.entries(toolBtns)) btn.classList.toggle('cur', t === tool);
    for (const [k, btn] of Object.entries(patBtns)) btn.classList.toggle('cur', k === pattern);
    for (const [k, btn] of Object.entries(texBtns)) btn.classList.toggle('cur', k === textureFx);
    return applied;
  }

  async function saveOutfit(name) {
    const customized = slots.filter((s) => s.mat.map === s.tex && s.tex);
    if (!customized.length) return { ok: false, error: 'no-custom' };
    // thumbnail: tiny canvas, encodes in ~10ms — keeps the wardrobe list
    // instant while the big textures encode in the background.
    let thumb = null;
    {
      const s = customized[0];
      const t = document.createElement('canvas');
      t.width = 72;
      t.height = 72;
      const tctx = t.getContext('2d');
      const r = Math.min(s.w, s.h) / 72;
      tctx.drawImage(s.canvas, (s.w - 72 * r) / 2, (s.h - 72 * r) / 2, 72 * r, 72 * r, 0, 0, 72, 72);
      thumb = await canvasToBlob(t);
    }
    const all = await listClothes();
    const exist = all.find((c) => c.model === modelBase && c.name === name);
    const id = exist?.id ?? uid();
    const recipe = opLog.length ? { ops: cloneOps(opLog) } : null;
    // persist meta + recipe (+ any renders from other models) right away —
    // the outfit is wearable via recipe replay immediately; the heavy
    // per-model texture blobs land in the background.
    const oldPiece = await tx(await db(), 'pieces', 'readonly', (s) => s.get(id));
    const renders = oldPiece?.renders ?? {};
    if (oldPiece?.items && !renders[oldPiece.model ?? exist?.model]) {
      renders[exist?.model ?? modelBase] = oldPiece.items; // migrate legacy layout
    }
    if (recipe) {
      delete renders[modelBase]; // superseded — re-cached in the background
    } else {
      // no recipe (e.g. imported texture, strokes only on blank texture
      // areas): replay is impossible, so the render MUST be on disk before
      // this outfit can be worn again — encode synchronously here.
      const blobs = await Promise.all(customized.map((s) => canvasToBlob(s.canvas)));
      renders[modelBase] = customized.map((s, i) => ({ mat: s.name, blob: blobs[i] }));
    }
    await tx(await db(), 'pieces', 'readwrite', (store) => store.put({ id, recipe, renders }));
    await tx(await db(), 'clothes', 'readwrite', (store) =>
      store.put({
        id,
        name,
        model: modelBase,
        createdAt: exist?.createdAt ?? Date.now(),
        thumb,
        count: customized.length,
        hasRecipe: !!recipe,
      })
    );
    setWearing(id);
    if (recipe) cacheRenderInBackground(id, recipe);
    return { ok: true, id };
  }

  async function listClothes() {
    try {
      return (await tx(await db(), 'clothes', 'readonly', (s) => s.getAll())) ?? [];
    } catch {
      return [];
    }
  }

  /** Encode the current outfit's textures (in parallel) and persist them as
   *  this model's render cache — after the model is already dressed, so the
   *  user never waits on PNG/WebP encoding. */
  async function cacheRenderInBackground(id, recipe) {
    try {
      const customized = slots.filter((x) => x.mat.map === x.tex && x.tex);
      const blobs = await Promise.all(customized.map((s) => canvasToBlob(s.canvas)));
      const fresh = customized.map((s, i) => ({ mat: s.name, blob: blobs[i] }));
      // re-read: the piece may have been re-saved while we were encoding
      const cur = await tx(await db(), 'pieces', 'readonly', (st) => st.get(id));
      const renders = cur?.renders ?? {};
      renders[modelBase] = fresh;
      await tx(await db(), 'pieces', 'readwrite', (store) =>
        store.put({ id, recipe: cur?.recipe ?? recipe, renders })
      );
    } catch (err) {
      console.warn(`[wardrobe] background render cache failed: ${err?.message}`);
    }
  }

  async function wear(id) {
    try {
      const rec = await tx(await db(), 'clothes', 'readonly', (s) => s.get(id));
      const piece = await tx(await db(), 'pieces', 'readonly', (s) => s.get(id));
      if (!rec) return false;
      // reset every slot first so a partial outfit doesn't stack on an old one
      for (const s of slots) {
        blit(s, s.base);
        restoreSlot(s);
      }
      undoStack.length = 0;
      redoStack.length = 0;
      const renders = piece?.renders ?? {};
      if (piece?.items && !renders[rec.model]) renders[rec.model] = piece.items; // legacy
      let items = renders[modelBase];
      let applied = 0;
      if (items) {
        // decode all textures in parallel (serial decoding summed per-image
        // decode times; parallel takes the max instead)
        const bmps = await Promise.all(items.map(({ blob }) => createImageBitmap(blob)));
        items.forEach(({ mat }, i) => {
          for (const s of slots.filter((x) => x.name === mat)) {
            s.ctx.clearRect(0, 0, s.w, s.h);
            s.ctx.drawImage(bmps[i], 0, 0, s.w, s.h);
            applyTex(s);
            applied++;
          }
        });
      } else if (piece?.recipe) {
        // 跨模型同步衣品: no render for THIS model yet — replay the recipe
        // against its own rig/UVs. The model is dressed the moment replay
        // finishes; encoding the textures + persisting the cache happens in
        // the BACKGROUND (it was ~2.7s of the ~2.8s first-wear wait).
        applied = replayRecipe(piece.recipe);
        if (applied) cacheRenderInBackground(id, piece.recipe);
      }
      // continue editing extends the recipe that produced this outfit
      opLog = piece?.recipe ? cloneOps(piece.recipe.ops) : [];
      setWearing(applied ? id : null);
      return applied > 0;
    } catch (err) {
      console.error(`[wardrobe] wear failed: ${err?.message}`);
      return false;
    }
  }

  function unwear() {
    for (const s of slots) {
      blit(s, s.base);
      restoreSlot(s);
    }
    opLog = [];
    undoStack.length = 0;
    redoStack.length = 0;
    setWearing(null);
  }

  async function deleteOutfit(id) {
    await tx(await db(), 'clothes', 'readwrite', (s) => s.delete(id));
    await tx(await db(), 'pieces', 'readwrite', (s) => s.delete(id));
    if (getWearing() === id) setWearing(null);
  }

  // --- UI ------------------------------------------------------------------
  const root = el('div', 'wd-root');
  const fab = el('button', 'wd-fab', '👗');
  fab.title = '画衣间：给桌宠画一件衣服';
  const panel = el('div', 'wd-panel hidden');

  fab.addEventListener('click', () => togglePanel(true));
  root.append(fab, panel);
  document.body.append(root);

  const closeBtn = el('button', 'wd-close', '✕');
  closeBtn.addEventListener('click', () => togglePanel(false));
  const head = el('div', 'wd-head');
  head.append(el('div', 'wd-title', '👗 画衣间'), closeBtn);

  const body = el('div', 'wd-body');

  // -- part chips (no section headers — 老金: they carried no information;
  //   the controls are self-explanatory, headers only wasted vertical space)
  const chipBox = el('div', 'wd-chips');
  chipBox.title = '选择要画的衣服部位（默认已选衣服类；脸/皮肤等点可选）';

  // -- tools
  const toolBox = el('div', 'wd-tools');
  const toolBtns = {};
  for (const [t, label] of [['brush', '🖌 画笔'], ['eraser', '🧽 橡皮'], ['fill', '🪣 填本件'], ['fillAll', '🎨 填全套']]) {
    const b = el('button', 'wd-tool' + (t === tool ? ' cur' : ''), label);
    b.addEventListener('click', () => {
      tool = t;
      for (const [k, btn] of Object.entries(toolBtns)) btn.classList.toggle('cur', k === t);
    });
    toolBtns[t] = b;
    toolBox.append(b);
  }

  // -- colors
  const colorBox = el('div', 'wd-colors');
  const customColor = el('input', 'wd-color-custom');
  customColor.type = 'color';
  customColor.value = brush.color;
  customColor.title = '自定义颜色';
  for (const c of SWATCHES) {
    const sw = el('button', 'wd-swatch');
    sw.style.background = c;
    sw.title = c;
    sw.addEventListener('click', () => {
      brush.color = c;
      customColor.value = c;
      markSwatch(c);
    });
    colorBox.append(sw);
  }
  customColor.addEventListener('input', () => {
    brush.color = customColor.value;
    markSwatch(null);
  });
  colorBox.append(customColor);
  function markSwatch(c) {
    [...colorBox.querySelectorAll('.wd-swatch')].forEach((s, i) =>
      s.classList.toggle('cur', c != null && SWATCHES[i] === c)
    );
  }

  // -- brush size / opacity
  const sizeRow = el('div', 'wd-slider-row');
  const sizeVal = el('span', 'wd-slider-val', String(brush.size));
  const sizeInput = el('input');
  sizeInput.type = 'range';
  sizeInput.min = '4';
  sizeInput.max = '90';
  sizeInput.value = String(brush.size);
  sizeInput.addEventListener('input', () => {
    brush.size = Number(sizeInput.value);
    sizeVal.textContent = sizeInput.value;
  });
  sizeRow.append(el('span', 'wd-slider-label', '粗细'), sizeInput, sizeVal);

  const opRow = el('div', 'wd-slider-row');
  const opVal = el('span', 'wd-slider-val', '100%');
  const opInput = el('input');
  opInput.type = 'range';
  opInput.min = '10';
  opInput.max = '100';
  opInput.value = '100';
  opInput.addEventListener('input', () => {
    brush.opacity = Number(opInput.value) / 100;
    opVal.textContent = `${opInput.value}%`;
  });
  opRow.append(el('span', 'wd-slider-label', '浓淡'), opInput, opVal);

  // -- patterns & textures
  const patBox = el('div', 'wd-pats');
  const patBtns = {};
  for (const [k, label] of PATTERNS) {
    const b = el('button', 'wd-pat' + (k === pattern ? ' cur' : ''));
    if (k !== 'none') {
      const icon = el('canvas', 'wd-pat-icon');
      icon.width = icon.height = 30;
      const ic = icon.getContext('2d');
      ic.fillStyle = ic.createPattern(makeTile(k, '#5b9bd5'), 'repeat');
      ic.fillRect(0, 0, 30, 30);
      b.append(icon);
    }
    b.append(el('span', null, label));
    b.addEventListener('click', () => {
      pattern = k;
      for (const [kk, btn] of Object.entries(patBtns)) btn.classList.toggle('cur', kk === k);
    });
    patBtns[k] = b;
    patBox.append(b);
  }

  const texGap = el('div', 'wd-gap');
  const texBox = el('div', 'wd-pats');
  const texBtns = {};
  for (const [k, label] of TEXTURES) {
    const b = el('button', 'wd-pat' + (k === textureFx ? ' cur' : ''));
    if (k !== 'none') {
      const icon = el('canvas', 'wd-pat-icon');
      icon.width = icon.height = 30;
      const ic = icon.getContext('2d');
      ic.fillStyle = '#3a4a6b';
      ic.fillRect(0, 0, 30, 30);
      ic.fillStyle = ic.createPattern(makeTextureTile(k), 'repeat');
      ic.fillRect(0, 0, 30, 30);
      b.append(icon);
    }
    b.append(el('span', null, label));
    b.addEventListener('click', () => {
      textureFx = k;
      for (const [kk, btn] of Object.entries(texBtns)) btn.classList.toggle('cur', kk === k);
    });
    texBtns[k] = b;
    texBox.append(b);
  }

  // -- actions
  const actBox = el('div', 'wd-actions');
  const undoBtn = el('button', 'wd-act', '↩ 撤销');
  const redoBtn = el('button', 'wd-act', '↪ 重做');
  const resetBtn = el('button', 'wd-act', '⟲ 恢复原样');
  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);
  resetBtn.addEventListener('click', restoreOriginal);
  actBox.append(undoBtn, redoBtn, resetBtn);

  // -- 2D texture board: THE editor (老金 prefers painting in the panel) —
  //    strokes land on the current part's texture and the 3D model shows
  //    them live (it IS the CanvasTexture being painted).
  const boardCap = el('div', 'wd-board-cap', '（先选部位）');
  const board = el('canvas', 'wd-board');
  board.width = 320;
  board.height = 320;
  board.title = '直接在这块贴图上画衣服，模特身上实时同步';
  let boardRaf = 0;

  function redrawBoard() {
    const slot = currentSlot;
    const ctx = board.getContext('2d');
    ctx.clearRect(0, 0, board.width, board.height);
    if (!slot) return;
    const r = Math.min(board.width / slot.w, board.height / slot.h);
    const w = slot.w * r;
    const h = slot.h * r;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(slot.canvas, (board.width - w) / 2, (board.height - h) / 2, w, h);
  }

  function scheduleBoard() {
    if (boardRaf) return;
    boardRaf = requestAnimationFrame(() => {
      boardRaf = 0;
      redrawBoard();
    });
  }

  function boardSlotPoint(e) {
    const slot = currentSlot;
    if (!slot) return null;
    const r = board.getBoundingClientRect();
    if (r.width < 2) return null;
    // letterbox-aware: the texture is drawn centered with aspect kept
    const s = Math.min(board.width / slot.w, board.height / slot.h);
    const dw = slot.w * s;
    const dh = slot.h * s;
    const ox = (board.width - dw) / 2;
    const oy = (board.height - dh) / 2;
    const x = ((e.clientX - r.left) / r.width) * board.width;
    const y = ((e.clientY - r.top) / r.height) * board.height;
    const tx = ((x - ox) / dw) * slot.w;
    const ty = ((y - oy) / dh) * slot.h;
    if (tx < 0 || ty < 0 || tx > slot.w || ty > slot.h) return null;
    return { x: tx, y: ty };
  }

  let boardAnchorCounter = 0;
  function boardPaint(e) {
    const slot = currentSlot;
    const p = boardSlotPoint(e);
    if (!slot || !p) return false;
    if (tool === 'fill' || tool === 'fillAll') {
      fillTargets(tool === 'fillAll' ? slots.filter((s) => s.cloth) : [currentSlot]);
      return true;
    }
    touchSlot(slot);
    // recipe anchor every 3rd point (board points are dense)
    if (boardAnchorCounter++ % 3 === 0) {
      const a = uvAnchor(slot, p.x, p.y);
      if (a) strokePts.push(a);
    }
    const cur = { slot, x: p.x, y: p.y };
    const connect =
      lastPt &&
      lastPt.slot === slot &&
      Math.hypot(cur.x - lastPt.x, cur.y - lastPt.y) < Math.hypot(slot.w, slot.h) * HOP_LIMIT_FRAC;
    if (tool === 'eraser') eraserLine(slot, connect ? lastPt : null, cur);
    else paintLine(slot, connect ? lastPt : null, cur);
    lastPt = cur;
    scheduleBoard();
    return true;
  }

  board.addEventListener('pointerdown', (e) => {
    if (!open || e.button !== 0) return;
    strokeTouched = new Map();
    lastPt = null;
    strokePts = [];
    boardAnchorCounter = 0;
    buildRigCache();
    if (boardPaint(e)) {
      try {
        board.setPointerCapture?.(e.pointerId);
      } catch {
        /* synthetic events — fine */
      }
      e.preventDefault();
    } else {
      strokeTouched = null;
    }
  });
  board.addEventListener('pointermove', (e) => {
    if (!open || !strokeTouched) return;
    boardPaint(e);
  });
  board.addEventListener('pointercancel', endStroke);

  function refreshBoardCap() {
    boardCap.textContent = currentSlot ? `贴图画板：${currentSlot.name}` : '（先选部位）';
  }

  // -- wardrobe list
  const saveRow = el('div', 'wd-save-row');
  const nameInput = el('input', 'wd-name');
  nameInput.type = 'text';
  nameInput.maxLength = 24;
  nameInput.placeholder = '这件衣服叫…';
  const saveBtn = el('button', 'wd-save', '💾 存为衣服');
  saveRow.append(nameInput, saveBtn);
  const listBox = el('div', 'wd-list');

  saveBtn.addEventListener('click', async () => {
    const name = nameInput.value.trim();
    if (!name) {
      saveBtn.textContent = '先起个名字';
      setTimeout(() => (saveBtn.textContent = '💾 存为衣服'), 1200);
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = '保存中…';
    const res = await saveOutfit(name);
    saveBtn.disabled = false;
    saveBtn.textContent = res.ok ? '✓ 已存进衣柜' : '还没画过（先上色）';
    setTimeout(() => (saveBtn.textContent = '💾 存为衣服'), 1600);
    if (res.ok) {
      nameInput.value = '';
      refreshList();
      refreshChips();
    }
  });
  nameInput.addEventListener('keydown', (e) => e.key === 'Enter' && saveBtn.click());

  const hint = el('div', 'wd-hint', '在贴图画板上画，模特身上实时穿 · 直接点模特身上画也行');

  // separators between control groups (headers are gone — 老金)
  const sep = () => el('div', 'wd-gap');
  // The board is the star of the panel (老金 edits here) — right under the
  // part chips, always on the first screen; tools live below it.
  body.append(
    chipBox, boardCap, board, sep(), toolBox, colorBox, sizeRow, opRow, patBox, texGap, texBox,
    sep(), actBox, sep(), saveRow, listBox
  );
  panel.append(head, body, hint);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) togglePanel(false);
  });

  function refreshChips() {
    chipBox.replaceChildren();
    if (!slots.length) {
      chipBox.append(el('div', 'wd-dim', '（模型还没加载）'));
      return;
    }
    for (const slot of slots) {
      const chip = el('button', 'wd-chip' + (slot === currentSlot ? ' cur' : ''), slot.name);
      chip.title = '选中后贴图画板编辑这个部位';
      chip.addEventListener('click', () => {
        currentSlot = slot;
        refreshChips();
        refreshBoardCap();
        scheduleBoard();
      });
      chipBox.append(chip);
    }
  }

  function refreshUndoButtons() {
    undoBtn.disabled = undoStack.length === 0;
    redoBtn.disabled = redoStack.length === 0;
  }

  async function refreshList() {
    const clothes = await listClothes();
    listBox.replaceChildren();
    if (!clothes.length) {
      listBox.append(el('div', 'wd-dim', '衣柜还空着——画点东西再存'));
      return;
    }
    const wearing = getWearing();
    const mine = clothes.filter((c) => c.model === modelBase);
    const other = clothes.filter((c) => c.model !== modelBase);
    for (const c of [...mine].sort((a, b) => b.createdAt - a.createdAt)) {
      const card = el('div', 'wd-card' + (wearing === c.id ? ' wearing' : ''));
      const thumb = el('img', 'wd-thumb');
      if (c.thumb) thumb.src = URL.createObjectURL(c.thumb);
      else thumb.style.background = '#2c3e50';
      const info = el('div', 'wd-card-info');
      info.append(el('div', 'wd-card-name', c.name));
      info.append(el('div', 'wd-card-sub', c.hasRecipe ? `${c.count} 个部位 · 可跨模型` : `${c.count} 个部位`));
      const ops = el('div', 'wd-card-ops');
      const wearB = el('button', 'wd-mini', wearing === c.id ? '脱下' : '穿上');
      wearB.addEventListener('click', async () => {
        if (getWearing() === c.id) {
          unwear();
        } else {
          const ok = await wear(c.id);
          if (!ok) return;
        }
        refreshList();
        refreshChips();
      });
      const editB = el('button', 'wd-mini', '编辑');
      editB.title = '穿上并继续画';
      editB.addEventListener('click', async () => {
        await wear(c.id);
        refreshList();
        refreshChips();
        scheduleBoard();
      });
      const delB = el('button', 'wd-mini danger', '删');
      delB.addEventListener('click', async () => {
        if (!confirm(`删除衣服「${c.name}」？`)) return;
        await deleteOutfit(c.id);
        refreshList();
      });
      ops.append(wearB, editB, delB);
      card.append(thumb, info, ops);
      listBox.append(card);
    }
    // Other models' outfits — with a recipe they can be re-tailored onto THIS
    // model (跨模型同步衣品); without one they only fit their own model.
    const wearable = other.filter((c) => c.hasRecipe);
    if (wearable.length) {
      listBox.append(el('div', 'wd-dim', '其他模型的衣服（点 🎁 按这个模型的身材重做同款）'));
      for (const c of [...wearable].sort((a, b) => b.createdAt - a.createdAt)) {
        const card = el('div', 'wd-card');
        const thumb = el('img', 'wd-thumb');
        if (c.thumb) thumb.src = URL.createObjectURL(c.thumb);
        const info = el('div', 'wd-card-info');
        info.append(el('div', 'wd-card-name', `🎁 ${c.name}`));
        info.append(el('div', 'wd-card-sub', `来自 ${c.model ?? '另一模型'}`));
        const ops = el('div', 'wd-card-ops');
        const adaptB = el('button', 'wd-mini', '转穿');
        adaptB.title = '在本模型上重放配方，生成同款并穿上';
        adaptB.addEventListener('click', async () => {
          adaptB.disabled = true;
          adaptB.textContent = '适配中…';
          const ok = await wear(c.id);
          if (!ok) {
            adaptB.textContent = '本模型无对应部位';
            setTimeout(() => refreshList(), 1200);
            return;
          }
          refreshList();
          refreshChips();
          scheduleBoard();
        });
        const delB = el('button', 'wd-mini danger', '删');
        delB.addEventListener('click', async () => {
          if (!confirm(`删除衣服「${c.name}」？`)) return;
          await deleteOutfit(c.id);
          refreshList();
        });
        ops.append(adaptB, delB);
        card.append(thumb, info, ops);
        listBox.append(card);
      }
    }
    const legacy = other.length - wearable.length;
    if (legacy > 0) {
      listBox.append(el('div', 'wd-dim', `（还有 ${legacy} 件旧版成衣无配方，仅原模型可穿）`));
    }
  }

  function togglePanel(v) {
    open = v ?? !open;
    panel.classList.toggle('hidden', !open);
    fab.classList.toggle('hidden', open);
    if (open) {
      refreshChips();
      refreshBoardCap();
      refreshList();
      refreshUndoButtons();
      scheduleBoard();
    }
    interactor?.[open ? 'suspend' : 'resume']();
    // The stage canvas yields the panel strip (CSS) and re-frames the model
    // into the remaining area — one rAF later so the new layout is measured.
    document.body.classList.toggle('wd-painting', open);
    requestAnimationFrame(() => viewer.refit());
    // Desktop: widen the window while editing — the 380px pet window is too
    // cramped to paint in AND show the panel. Restores the exact rect on close.
    platform.wardrobeLayout(open);
  }

  /** Interactive rects (window-relative) to keep clickable on the desktop's
   *  click-through window: the FAB and, while open, the panel. */
  function uiRects() {
    const out = [];
    const r = (n) => {
      if (n && !n.classList.contains('hidden')) {
        const b = n.getBoundingClientRect();
        if (b.width > 0) out.push({ x: b.left, y: b.top, w: b.width, h: b.height });
      }
    };
    r(fab);
    r(panel);
    return out;
  }

  // --- model lifecycle -----------------------------------------------------
  async function onModelChanged(vrm, base) {
    // wipe state of the previous model (also restores any painted material)
    for (const s of slots) restoreSlot(s);
    slots = [];
    meshes = [];
    currentSlot = null;
    modelBase = base ?? null;
    undoStack.length = 0;
    redoStack.length = 0;
    opLog = []; // recipe edits are model-specific sessions
    if (!vrm) {
      fab.classList.add('hidden');
      return;
    }
    collectSlots(vrm);
    currentSlot = slots.find((s) => s.cloth) ?? slots[0] ?? null;
    fab.classList.toggle('hidden', open); // FAB hides while the panel is open
    refreshChips();
    if (open) {
      refreshList();
      scheduleBoard();
    }
    // re-wear what was last dressed in — recipe outfits follow across models
    // (wear() replays them onto THIS model); plain ones only fit their own.
    const wearing = getWearing();
    if (wearing) {
      const clothes = await listClothes();
      const rec = clothes.find((c) => c.id === wearing);
      if (rec) wear(wearing);
      else setWearing(null); // stale
    }
  }

  function setInteractor(it) {
    interactor = it;
    if (open) it?.suspend();
  }

  // --- test hooks (used by scripts/test-wardrobe.mjs e2e) -------------------
  function state() {
    return {
      open,
      model: modelBase,
      wearing: getWearing(),
      slots: slots.map((s) => ({
        name: s.name,
        cloth: s.cloth,
        cur: s === currentSlot,
        customized: s.mat.map === s.tex && !!s.tex,
      })),
      undo: undoStack.length,
      ops: opLog.length,
    };
  }

  return {
    onModelChanged,
    setInteractor,
    uiRects,
    get isOpen() {
      return open;
    },
    toggle: () => togglePanel(),
    openPanel: () => togglePanel(true),
    closePanel: () => togglePanel(false),
    testPaintAt(nx, ny) {
      strokeTouched = new Map();
      lastPt = null;
      strokePts = [];
      buildRigCache();
      const res = paintAt(nx, ny);
      endStroke();
      return res;
    },
    testSetSlot(i, v) {
      if (v) {
        if (slots[i]) currentSlot = slots[i];
      } else if (slots[i] === currentSlot) {
        currentSlot = null;
      }
      refreshChips();
      refreshBoardCap();
      scheduleBoard();
    },
    testSlotPainted(i) {
      const s = slots[i];
      if (!s) return null;
      return s.canvas.toDataURL('image/png') !== s.base.toDataURL('image/png');
    },
    testSlotMapIsCustom(i) {
      const s = slots[i];
      return !!s && s.mat.map === s.tex && !!s.tex;
    },
    /** Paint an arbitrary image (fetchable URL) onto slot i's texture — used
     *  by e2e and by the cross-model outfit transfer experiments. */
    async testImportTexture(i, url) {
      const s = slots[i];
      if (!s) return 'no slot';
      const r = await fetch(url);
      if (!r.ok) return `fetch ${r.status}`;
      const bmp = await createImageBitmap(await r.blob());
      s.ctx.clearRect(0, 0, s.w, s.h);
      s.ctx.drawImage(bmp, 0, 0, s.w, s.h);
      applyTex(s);
      scheduleBoard();
      return true;
    },
    testSave: saveOutfit,
    testWear: wear,
    testUnwear: unwear,
    testDelete: deleteOutfit,
    testList: listClothes,
    state,
    /** Board-normalized [0-1] coords of slot i's first UV island triangle
     *  centroid — e2e paints THERE so the stroke lands on real geometry. */
    testBoardUV(i) {
      const slot = slots[i];
      if (!slot) return null;
      for (const mesh of meshes) {
        const geo = mesh.geometry;
        const uvA = geo?.attributes?.uv;
        if (!uvA) continue;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const tris = [];
        if (mats.length <= 1) {
          if (mats[0] === slot.mat) tris.push([0, 1, 2]);
        } else {
          for (const g of geo.groups ?? []) {
            if (mats[g.materialIndex] === slot.mat) {
              for (let t = g.start; t < g.start + g.count; t += 3) {
                tris.push([t, t + 1, t + 2]);
              }
              break;
            }
          }
        }
        if (!tris.length) continue;
        const idx = geo.index;
        const ia = idx ? idx.getX(tris[0][0]) : tris[0][0];
        const ib = idx ? idx.getX(tris[0][1]) : tris[0][1];
        const ic = idx ? idx.getX(tris[0][2]) : tris[0][2];
        let u = (uvA.getX(ia) + uvA.getX(ib) + uvA.getX(ic)) / 3;
        let v = (uvA.getY(ia) + uvA.getY(ib) + uvA.getY(ic)) / 3;
        if (slot.uvMatrix) {
          const p = new THREE.Vector3(u, v, 1).applyMatrix3(slot.uvMatrix);
          u = p.x;
          v = p.y;
        }
        const tx = u * slot.w;
        const ty = v * slot.h;
        const s = Math.min(board.width / slot.w, board.height / slot.h);
        const dw = slot.w * s;
        const dh = slot.h * s;
        const ox = (board.width - dw) / 2;
        const oy = (board.height - dh) / 2;
        return { bx: (ox + tx * s) / board.width, by: (oy + ty * s) / board.height };
      }
      return null;
    },
    /** Replay diagnostics for e2e: where would the last stroke's first
     *  anchor land if replayed RIGHT NOW? */
    testDiag() {
      const op = [...opLog].reverse().find((o) => o.kind === 'stroke');
      if (!op?.pts?.length) return { op: null, ops: opLog.length };
      const frame = rigCache ?? buildRigCache();
      if (!frame) return { rig: null };
      const boneMap = new Map(frame.bones.map((b) => [b.name, b]));
      const pt = op.pts[0];
      const b = boneMap.get(pt.b);
      if (!b) return { bone: pt.b, missing: true };
      const off = new THREE.Vector3(pt.o[0], pt.o[1], pt.o[2]);
      const dir = off
        .clone()
        .normalize()
        .applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(b.m))
        .normalize();
      const world = off.clone().applyMatrix4(b.m).applyMatrix4(frame.root.matrixWorld);
      const origin = world.clone().addScaledVector(dir, -0.35);
      raycaster.set(origin, dir);
      const hits = raycaster.intersectObjects(clothMeshes, false);
      return {
        ops: opLog.length,
        pts: op.pts.length,
        bone: pt.b,
        off: pt.o.map((n) => +n.toFixed(3)),
        world: world.toArray().map((n) => +n.toFixed(2)),
        hits: hits.length,
        firstHit: hits[0]
          ? { d: +hits[0].distance.toFixed(2), slot: slotOf(hits[0].object, hits[0].faceIndex)?.name ?? null }
          : null,
      };
    },
  };
}
