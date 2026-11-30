// e2e for the 画衣间 (wardrobe): boots the real Electron app with a CDP port,
// drives the paint engine / outfit storage through the __wd test hooks and
// DOM events, and reports PASS/FAIL per assertion.
// Usage: node scripts/test-wardrobe.mjs [port]
import { spawn, execSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const PORT = Number(process.argv[2] ?? 9341);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(p) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
        let s = '';
        res.on('data', (d) => (s += d));
        res.on('end', () => {
          try {
            resolve(JSON.parse(s));
          } catch {
            resolve(null);
          }
        });
      })
      .on('error', reject);
  });
}

class Page {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.id && this.pending.has(m.id)) {
        this.pending.get(m.id)(m);
        this.pending.delete(m.id);
      }
    });
  }
  async open() {
    await new Promise((r, j) => {
      this.ws.on('open', r);
      this.ws.on('error', j);
    });
  }
  /** eval an expression (awaited); throws when the page threw. */
  async eval(expr) {
    const id = this.nextId++;
    const p = new Promise((r) => this.pending.set(id, r));
    this.ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } }));
    const m = await Promise.race([p, sleep(20000).then(() => ({ timeout: true }))]);
    if (m.timeout) throw new Error(`eval timeout: ${expr.slice(0, 80)}`);
    if (m.result?.exceptionDetails) {
      throw new Error(`page exception: ${JSON.stringify(m.result.exceptionDetails.exception?.description ?? m.result.exceptionDetails.text)}`);
    }
    return m.result?.result?.value;
  }
  close() {
    this.ws.close();
  }
}

const results = [];
function check(name, cond, extra = '') {
  results.push({ name, ok: !!cond, extra });
  console.log(`${cond ? '✔' : '✘'} ${name}${cond ? '' : `  <- ${extra}`}`);
}

// --- boot the app -----------------------------------------------------------
// Isolated userData: the app holds a single-instance lock per userData dir,
// so a separately running pet (or a leftover) cannot kill this test instance.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'live3d-wd-e2e-'));
const child = spawn('npx', ['electron', '.', `--remote-debugging-port=${PORT}`], {
  cwd: ROOT,
  shell: true,
  stdio: 'ignore',
  env: { ...process.env, LIVE3D_USER_DATA_DIR: userDataDir },
});

let page = null;
try {
  // wait for the CDP endpoint, then the page target
  for (let i = 0; i < 60 && !page; i++) {
    await sleep(1000);
    try {
      const list = await getJson('/json/list');
      const t = list?.find((x) => x.type === 'page');
      if (t) {
        page = new Page(t.webSocketDebuggerUrl);
        await page.open();
      }
    } catch {
      /* not up yet */
    }
  }
  if (!page) throw new Error('Electron page target never appeared on CDP');

  // wait for the model to load and the wardrobe to bind slots
  let state = null;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      state = await page.eval('window.__wd ? __wd.state() : null');
    } catch {
      /* bundle may still be loading */
    }
    if (state?.slots?.length) break;
  }
  check('model loaded & slots collected', state?.slots?.length > 0, JSON.stringify(state)?.slice(0, 200));
  if (!state?.slots?.length) throw new Error('no slots — cannot continue');
  console.log(`   model=${state.model}, slots: ${state.slots.map((s) => `${s.name}${s.cloth ? '*' : ''}`).join(', ')}`);

  // --- paint engine ----------------------------------------------------------
  await page.eval('__wd.testSetSlot(1, true)'); // edit the part (0,-0.35) hits
  const painted = await page.eval('__wd.testPaintAt(0, -0.35)'); // NDC: center, below waist
  check('raycast hit while painting', painted?.hit === true && painted?.painted === true, JSON.stringify(painted));
  const idx = painted?.index ?? 0; // assert against the slot actually hit
  console.log(`   stroke landed on slot ${idx} (${painted?.slot})`);
  const paintedOk = await page.eval(`__wd.testSlotPainted(${idx})`);
  check('texture canvas changed after a stroke', paintedOk === true, `painted=${paintedOk}`);
  const mapCustom = await page.eval(`__wd.testSlotMapIsCustom(${idx})`);
  check('material now wears the paint CanvasTexture', mapCustom === true, `mapCustom=${mapCustom}`);
  const undoDepth = (await page.eval('__wd.state()'))?.undo;
  check('stroke registered on the undo stack', undoDepth >= 1, `undo=${undoDepth}`);

  // --- DOM: FAB opens the panel ------------------------------------------------
  const fabExists = await page.eval('!!document.querySelector(".wd-fab")');
  check('wardrobe FAB present', fabExists === true);
  const winW0 = await page.eval('window.innerWidth');
  await page.eval('document.querySelector(".wd-fab").click()');
  await sleep(700); // resize IPC round-trip + relayout
  const panelVisible = await page.eval('!document.querySelector(".wd-panel").classList.contains("hidden")');
  check('FAB click opens the panel', panelVisible === true);
  const winW1 = await page.eval('window.innerWidth');
  check('desktop window widens for the editor', winW1 > winW0 + 200, `w ${winW0} -> ${winW1}`);
  const panelW = await page.eval('document.querySelector(".wd-panel").getBoundingClientRect().width');
  check('editor panel is the big layout (>=300px)', panelW >= 300, `panelW=${panelW}`);
  const openState = (await page.eval('__wd.state()'))?.open;
  check('panel state tracks open', openState === true, `open=${openState}`);
  const chips = await page.eval('document.querySelectorAll(".wd-chip").length');
  check('part chips rendered', chips === state.slots.length, `chips=${chips} slots=${state.slots.length}`);
  const toolBtns = await page.eval('document.querySelectorAll(".wd-tool").length');
  check('4 tools rendered (brush/eraser/fill/fillAll)', toolBtns === 4, `tools=${toolBtns}`);
  const boardExists = await page.eval('!!document.querySelector(".wd-board")');
  check('2D texture board rendered', boardExists === true);
  const patBtns = await page.eval('document.querySelectorAll(".wd-pat").length');
  check('patterns + textures rendered', patBtns === 11, `pats=${patBtns} (7 patterns + 4 textures)`);
  const selOk = await page.eval('getComputedStyle(document.querySelector(".wd-name")).userSelect');
  check('name input allows text entry (user-select:text)', selOk === 'text', `userSelect=${selOk}`);

  // undo via the panel button, then redo
  await page.eval('[...document.querySelectorAll(".wd-act")].find(b=>b.textContent.includes("撤销")).click()');
  const afterUndo = await page.eval(`__wd.testSlotPainted(${idx})`);
  check('undo reverts the stroke', afterUndo === false, `painted=${afterUndo}`);
  await page.eval('[...document.querySelectorAll(".wd-act")].find(b=>b.textContent.includes("重做")).click()');
  const afterRedo = await page.eval(`__wd.testSlotPainted(${idx})`);
  check('redo re-applies the stroke', afterRedo === true, `painted=${afterRedo}`);

  // close panel via ✕
  await page.eval('document.querySelector(".wd-close").click()');
  await sleep(700);
  const closed = (await page.eval('__wd.state()'))?.open === false;
  check('✕ closes the panel', closed === true);
  const winW2 = await page.eval('window.innerWidth');
  check('window shrinks back on close', Math.abs(winW2 - winW0) <= 2, `w0=${winW0} w2=${winW2}`);

  // --- real pointer event through the DOM path --------------------------------
  // (start clean so "some slot customized" can only come from this stroke)
  await page.eval('Promise.resolve(__wd.testUnwear())');
  const domPaint = await page.eval(`(() => {
    const c = document.getElementById('stage');
    const r = c.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height * 0.6;
    __wd.openPanel();
    c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, pointerId: 7, pointerType: 'touch', bubbles: true, cancelable: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7 }));
    __wd.closePanel();
    return __wd.state().slots.some((s) => s.customized);
  })()`);
  check('synthetic pointerdown paints through the DOM path', domPaint === true, `customized=${domPaint}`);

  // --- 2D texture board (老金: edit INSIDE the panel, model follows live) ------
  await page.eval('Promise.resolve(__wd.testUnwear())');
  await page.eval('__wd.testSetSlot(1, true)'); // board edits the current part
  const boardPaint = await page.eval(`(() => {
    __wd.openPanel();
    const uv = __wd.testBoardUV(1); // a guaranteed on-island board position
    if (!uv) return 'no-uv';
    const b = document.querySelector('.wd-board');
    const r = b.getBoundingClientRect();
    const cx = r.left + r.width * uv.bx;
    const cy = r.top + r.height * uv.by;
    b.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, pointerId: 11, pointerType: 'mouse', bubbles: true, cancelable: true }));
    b.dispatchEvent(new PointerEvent('pointermove', { clientX: cx + 20, clientY: cy + 8, pointerId: 11, bubbles: true, cancelable: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11 }));
    return __wd.testSlotPainted(1) && __wd.state().slots[1].customized;
  })()`);
  check('2D board stroke paints the texture (model follows live)', boardPaint === true, `boardPaint=${boardPaint}`);
  const boardOps = (await page.eval('__wd.state()'))?.ops;
  check('board stroke recorded recipe ops (uv anchors)', boardOps >= 1, `ops=${boardOps}`);

  // --- outfit save / wear / unwear --------------------------------------------
  const saved = await page.eval(`__wd.testSave('e2e-测试衣').then(r => r.ok ? r.id : 'FAIL:' + r.error)`);
  check('outfit saved to wardrobe', typeof saved === 'string' && !saved.startsWith('FAIL:'), String(saved));
  await page.eval('Promise.resolve(__wd.testUnwear())');
  const restored = await page.eval(`__wd.testSlotMapIsCustom(${idx})`);
  check('unwear restores the original texture', restored === false, `mapCustom=${restored}`);
  const reworn = await page.eval(`__wd.testWear('${saved}')`);
  check('wear re-applies the outfit', reworn === true);
  const wearing = (await page.eval('__wd.state()'))?.wearing;
  check('wearing state recorded', wearing === saved, `wearing=${wearing}`);
  const mapCustom2 = await page.eval('__wd.state().slots.some(s => s.customized)');
  check('material back on the custom texture after wear', mapCustom2 === true, `customized=${mapCustom2}`);

  const listed = await page.eval('__wd.testList().then(l => l.length)');
  check('outfit listed in the wardrobe', listed >= 1, `count=${listed}`);

  // cleanup the test outfit
  await page.eval(`__wd.testDelete('${saved}')`);
  const listed2 = await page.eval('__wd.testList().then(l => l.length)');
  check('test outfit cleaned up', listed2 === Math.max(0, listed - 1), `count=${listed2}`);

  // --- cross-model recipe replay (跨模型同步衣品) -----------------------------
  // Paint a fresh outfit (fill + stroke recorded as recipe ops), save it,
  // then switch the SAME instance to model B via a second-instance CLI and
  // verify the recipe re-tailors itself onto B's own UVs.
  await page.eval(`(async () => {
    __wd.testUnwear();
    // a fill op: blue dots on the bottoms (the part being edited)
    __wd.testSetSlot(1, true);
    document.querySelectorAll('.wd-swatch')[5].click();
    document.querySelectorAll('.wd-pat')[2].click();
    [...document.querySelectorAll('.wd-tool')].find(b => b.textContent.includes('填本件')).click();
    __wd.testPaintAt(0, -0.35);
    // a stroke op: back to brush, paint one dab on the torso (its own part)
    __wd.testSetSlot(0, true);
    [...document.querySelectorAll('.wd-tool')].find(b => b.textContent.includes('画笔')).click();
    document.querySelectorAll('.wd-swatch')[0].click();
    return true;
  })()`);
  const stroked = await page.eval('__wd.testPaintAt(0, 0.1)');
  check('pre-recipe stroke painted', stroked?.painted === true, JSON.stringify(stroked));
  const opsCount = (await page.eval('__wd.state()'))?.ops;
  check('recipe ops recorded (fill + stroke)', opsCount >= 2, `ops=${opsCount}`);
  const savedR = await page.eval(`__wd.testSave('e2e-配方衣').then(r => r.ok ? r.id : 'FAIL:' + r.error)`);
  check('recipe outfit saved', typeof savedR === 'string' && !savedR.startsWith('FAIL:'), String(savedR));

  // second instance CLI-switches the running app to model B (same userData)
  const sw = spawn('npx', ['electron', '.', '--model', 'avatarsample_b.vrm'], {
    cwd: ROOT,
    shell: true,
    stdio: 'ignore',
    env: { ...process.env, LIVE3D_USER_DATA_DIR: userDataDir },
  });
  let bState = null;
  for (let i = 0; i < 40; i++) {
    await sleep(700);
    try {
      bState = await page.eval('window.__wd ? __wd.state() : null');
    } catch {
      /* page may be reloading the model */
    }
    // ready when B is in AND the auto re-wear finished replaying the recipe
    if (bState?.model === 'avatarsample_b.vrm' && bState?.slots?.length && bState?.ops >= 2) break;
  }
  check('switched to model B', bState?.model === 'avatarsample_b.vrm', `model=${bState?.model}`);
  const bCloth = bState?.slots?.filter((s) => s.cloth && s.customized).length ?? 0;
  check('recipe auto re-tailored onto B (cloth slots customized)', bCloth > 0, `customized=${bCloth}`);
  const bWearing = bState?.wearing;
  check('B is wearing the recipe outfit', bWearing === savedR, `wearing=${bWearing}`);
  const bOps = bState?.ops;
  check('recipe loaded for continued editing on B', bOps >= 2, `ops=${bOps}`);

  // cleanup recipe outfit too
  await page.eval(`__wd.testDelete('${savedR}')`);
} catch (err) {
  console.error(`\n[wardrobe-e2e] FATAL: ${err.message}`);
  results.push({ name: 'fatal', ok: false, extra: err.message });
} finally {
  page?.close();
  // Kill the whole tree FIRST while the root pid still exists (killing the
  // shell root first orphans electron — bitten twice on Windows). Synchronous
  // so node's exit cannot cut taskkill short.
  if (process.platform === 'win32' && child.pid) {
    try {
      execSync(`taskkill /F /T /PID ${child.pid}`, { stdio: 'ignore' });
    } catch {
      child.kill();
    }
  } else {
    child.kill();
  }
  await sleep(800);
  try {
    rmSync(userDataDir, { recursive: true, force: true });
  } catch {
    /* locked files on Windows — the temp dir is fine to leave behind */
  }
}

const pass = results.filter((r) => r.ok).length;
console.log(`\n[wardrobe-e2e] ${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
