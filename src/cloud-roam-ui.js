// Cloud page UI (CDN web mode): the whole chrome around the pet.
//
//   top-left  ● 接桌宠回家 (adopt, enabled while the pet is free)
//   top-right ● 送回云之家 (release, enabled while I hold the pet)
//   top-center, pet HERE  → the console: 5 dropdown buttons in a row
//                           (模型 / Actions / Emotions / Dances / Idle)
//   top-center, pet AWAY  → always-on whereabouts: 在谁家做客 + 串门记录
//                           + 在线的家 (no button needed — 老金)
// First open asks for this home's name once.
import { platform } from './platform.js';

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

const basename = (p) => String(p ?? '').split(/[\\/]/).pop().toLowerCase();
const prettyName = (p) =>
  basename(p)
    .replace(/\.(vrma?|glb)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === new Date().toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

function fmtDur(ms) {
  const min = Math.max(1, Math.round(ms / 60000));
  return min < 60 ? `${min} 分钟` : `${(min / 60).toFixed(1)} 小时`;
}

/** Same grouping the desktop menu uses. */
function groupOf(file) {
  const n = basename(file);
  if (n.startsWith('action_')) return 'Actions';
  if (n.startsWith('dance_')) return 'Dances';
  if (n.startsWith('sit_') || n.startsWith('idle')) return 'Idle';
  return 'Emotions';
}

export function createCloudRoamUI({ models, animations, onPickModel, onPickAnimation }) {
  // --- first-open prompt: name this home -------------------------------
  function askName() {
    return new Promise((resolve) => {
      const card = el('div', 'roam-prompt');
      const title = el('div', 'roam-prompt-title', '🐾 这里是谁的家？');
      const sub = el('div', 'roam-prompt-sub', '给这个浏览器起个名字，桌宠串门时好认路（只问这一次）');
      const input = el('input', 'roam-prompt-input');
      input.type = 'text';
      input.maxLength = 24;
      input.placeholder = '例如：老金的家 / 宿舍的电脑';
      const btn = el('button', 'web-btn', '就是这儿');
      btn.disabled = true;
      input.addEventListener('input', () => (btn.disabled = !input.value.trim()));
      const done = () => {
        const name = input.value.trim();
        if (!name) return;
        card.remove();
        resolve(name);
      };
      btn.addEventListener('click', done);
      input.addEventListener('keydown', (e) => e.key === 'Enter' && done());
      card.append(title, sub, input, btn);
      document.body.append(card);
      setTimeout(() => input.focus(), 100);
    });
  }
  if (!platform.getHomeName()) {
    askName().then((name) => platform.renameHome(name));
  }

  // --- layout skeleton ---------------------------------------------------
  const bar = el('div', 'cloud-bar');
  const adoptBtn = el('button', 'cloud-corner left', '🐾 接回家');
  adoptBtn.title = '把桌宠接到你家（云之家自由状态时可用）';
  const releaseBtn = el('button', 'cloud-corner right', '☁️ 送回云之家');
  releaseBtn.title = '让桌宠回云之家，大家都能看到它';
  const center = el('div', 'cloud-center');
  bar.append(adoptBtn, center, releaseBtn);
  // The 5-button console lives on the LEFT EDGE, vertically stacked
  // (老金: 左侧中间纵向排列), separate from the top bar.
  const consoleWrap = el('div', 'cloud-console hidden');
  document.body.append(bar, consoleWrap);

  // --- adopt / release with the anti-double-fire cooldown ----------------
  let lastActionAt = 0;
  function roamAction(btn, fn) {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      if (Date.now() - lastActionAt < 2000) return;
      lastActionAt = Date.now();
      btn.disabled = true;
      try {
        await fn();
      } finally {
        renderRoam(currentState);
      }
    });
  }
  roamAction(adoptBtn, () => platform.adoptPet());
  roamAction(releaseBtn, () => platform.releasePet());

  // --- console: 5 dropdown buttons (built once per here-mode) -----------
  const pick = { model: null, animation: null };
  let openList = null;

  function closeList() {
    openList?.remove();
    openList = null;
  }
  document.addEventListener('click', (e) => {
    if (openList && !openList.contains(e.target) && !e.target.closest('.cloud-dd')) closeList();
  });

  function dropdown(label, items, isCur, onPick) {
    const wrap = el('div', 'cloud-dd');
    const btn = el('button', 'cloud-dd-btn', label);
    const cur = el('div', 'cloud-dd-cur');
    function refreshCur() {
      const c = items.find(isCur);
      cur.textContent = c ? c.label : '';
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (openList?.parentWrap === wrap) {
        closeList();
        return;
      }
      closeList();
      const list = el('div', 'cloud-dd-list');
      list.parentWrap = wrap;
      for (const it of items) {
        const row = el('div', 'cloud-dd-item' + (isCur(it) ? ' cur' : ''), it.label);
        row.addEventListener('click', () => {
          closeList();
          onPick(it);
        });
        list.append(row);
      }
      wrap.append(list);
      openList = list;
    });
    wrap.append(btn, cur);
    wrap.refreshCur = refreshCur;
    refreshCur();
    return wrap;
  }

  function buildConsole() {
    consoleWrap.replaceChildren();
    const box = consoleWrap;
    const anims = animations ?? [];
    const groups = { Actions: [], Dances: [], Idle: [], Emotions: [] };
    for (const a of anims) (groups[groupOf(a.path)] ?? groups.Emotions).push(a);
    const animItems = (arr) => arr.map((a) => ({ label: prettyName(a.path), entry: a }));
    const modelItems = (models ?? []).map((m) => ({ label: prettyName(m.path), entry: m }));

    box.append(
      dropdown('模型', modelItems, (it) => basename(it.entry.path) === pick.model, (it) => {
        pick.model = basename(it.entry.path);
        box.refresh?.();
        onPickModel?.(it.entry);
      })
    );
    for (const gname of ['Actions', 'Dances', 'Idle', 'Emotions']) {
      box.append(
        dropdown(gname, animItems(groups[gname]), (it) => basename(it.entry.path) === pick.animation, (it) => {
          pick.animation = basename(it.entry.path);
          box.refresh?.();
          onPickAnimation?.(it.entry);
        })
      );
    }
    box.refresh = () => {
      for (const d of box.querySelectorAll('.cloud-dd')) d.refreshCur?.();
    };
  }

  // --- away display: 在谁家 + 串门记录 + 在线的家 ------------------------
  // Content goes inside an inner wrapper with margin:auto — the classic
  // safe-centering pattern: centered when it fits, normally scrollable when
  // it doesn't (plain justify-content:center CLIPS the top on short
  // screens — seen on an Honor phone).
  function buildAway(state) {
    center.replaceChildren();
    const box = el('div', 'cloud-away');
    const inner = el('div', 'cloud-away-inner');
    const mins = fmtDur(Date.now() - (state.holderSince ?? Date.now()));
    const offline = state.holderOnline ? '' : '（那家已关页面，桌宠马上回云之家）';
    inner.append(el('div', 'cloud-away-now', `🐾 在「${state.holderName ?? '某家'}」做客 · ${mins}${offline}`));

    inner.append(el('div', 'cloud-away-h', '串门记录'));
    const visits = [...state.visits].reverse().slice(0, 12);
    const vbox = el('div', 'cloud-away-visits');
    if (visits.length === 0) {
      vbox.append(el('div', 'cloud-dim', '还没有串过门'));
    } else {
      for (const v of visits) {
        const span = v.to ? fmtDur(v.to - v.from) : '还在做客';
        const range = v.to ? `${fmtTime(v.from)} – ${fmtTime(v.to)}` : `${fmtTime(v.from)} 起`;
        const row = el('div', 'cloud-vrow');
        row.append(el('span', 'cloud-vname', `${v.name ?? '某家'}${v.id === state.me ? '（你）' : ''}`));
        row.append(el('span', 'cloud-vtime', `${range} · ${span}`));
        vbox.append(row);
      }
    }
    inner.append(vbox);

    const homes = state.homes ?? [];
    inner.append(el('div', 'cloud-away-h', `开着的家（${homes.length}）`));
    const hbox = el('div', 'cloud-away-visits');
    for (const h of [...homes].sort((a, b) => (a.id === state.me ? -1 : b.id === state.me ? 1 : 0))) {
      const tag = h.id === state.holder ? '· 持有中' : h.id === state.me ? '· 你自己' : '· 等待中';
      const row = el('div', 'cloud-vrow');
      row.append(el('span', 'cloud-vname', `● ${h.name}${tag}`));
      hbox.append(row);
    }
    if (homes.length === 0) hbox.append(el('div', 'cloud-dim', '刚打开，等几秒名单就到'));
    inner.append(hbox);
    box.append(inner);
    center.append(box);
  }

  // --- roam state rendering ----------------------------------------------
  let currentState = null;
  let mode = ''; // 'here' | 'away' (rebuild only on change — open dropdowns
  // and scroll positions must survive the 5s state ticks)

  function renderRoam(state) {
    currentState = state;
    if (!state) return;
    document.body.dataset.petHere = !state.holder || state.holder === state.me ? '1' : '0';
    document.body.dataset.roamHomesCount = String(state.homes.length);

    const away = !!state.holder && state.holder !== state.me;
    const newMode = away ? 'away' : 'here';
    // Corner buttons: adopt only from the free state, release only mine.
    adoptBtn.disabled = !!state.holder;
    releaseBtn.disabled = state.holder !== state.me;
    if (newMode !== mode) {
      mode = newMode;
      closeList();
      center.replaceChildren();
      consoleWrap.classList.toggle('hidden', away);
      if (away) buildAway(state);
      else buildConsole();
    } else if (away) {
      buildAway(state); // durations/在线名单 keep ticking; no dropdowns here
    }
  }

  platform.onRoamState(renderRoam);
  renderRoam(platform.getRoamState());

  // --- selection highlighting (same contract as the LAN web picker) ------
  function select(sel) {
    if (sel.model !== undefined) pick.model = sel.model ? basename(sel.model) : null;
    if (sel.animation !== undefined) pick.animation = sel.animation ? basename(sel.animation) : null;
    const box = center.querySelector('.cloud-console');
    box?.refresh?.();
  }
  return { select };
}
