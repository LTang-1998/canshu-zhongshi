/* 手搭体块生成器 —— 装配：场景模型 ↔ 查看器 ↔ 界面 */
(function () {
  'use strict';
  const HS = window.HS;
  const $ = (id) => document.getElementById(id);

  const scene = HS.createScene();
  const display = {};
  for (const d of HS.DISPLAY) display[d.key] = d.default;
  let selectedId = null;

  // ---------- 撤销 / 重做 ----------
  // 每步改动前存一份场景；同一次连续操作（拖滑块、拖边、挪位置）只记一步
  const past = [], future = [];
  let token = null;
  let edgeStart = 0; // 这一拽按下时那条边对应的参数值
  let heightStart = 0; // 这一拽按下时的高度
  const snapshot = () => JSON.stringify(scene);

  function record(tok) {
    if (tok && token === tok) return;
    token = tok || null;
    past.push(snapshot());
    if (past.length > 300) past.shift();
    future.length = 0;
  }

  function undo() {
    if (!past.length) return;
    future.push(snapshot());
    const next = JSON.parse(past.pop());
    scene.stacks = next.stacks;
    scene.nextId = next.nextId;
    token = null;
    refresh(true);
  }

  function redo() {
    if (!future.length) return;
    past.push(snapshot());
    const next = JSON.parse(future.pop());
    scene.stacks = next.stacks;
    scene.nextId = next.nextId;
    token = null;
    refresh(true);
  }

  // ---------- 刷新 ----------

  function updateHud(resolved) {
    const blocks = resolved.stacks.reduce((n, s) => n + s.blocks.length, 0);
    const s = viewer.size();
    $('dims').textContent = blocks
      ? `外廓 ${s.width.toFixed(1)} × ${s.depth.toFixed(1)} × ${s.height.toFixed(1)} m · ${resolved.stacks.length} 摞 ${blocks} 块`
      : '';
  }

  // refit：模型长出画面时自动退后重新框景（落位、删除、撤销时用；拖边、改参数时不用，免得镜头跟着抖）
  function refresh(refit, force) {
    if (selectedId !== null && !HS.findBlock(scene, selectedId)) selectedId = null;
    const resolved = HS.resolve(scene);
    viewer.setScene(resolved, !!refit);
    viewer.setSelection(selectedId);
    ui.refreshInspector(scene, selectedId, !!force);
    ui.renderOutline(resolved, selectedId);
    ui.setAvailability(scene);
    ui.setEmpty(scene.stacks.length === 0);
    ui.setHistory(past.length > 0, future.length > 0);
    updateHud(resolved);
  }

  function select(id) {
    selectedId = id;
    viewer.setSelection(id);
    ui.refreshInspector(scene, id, true);
    ui.renderOutline(HS.resolve(scene), id);
  }

  function applyDisplay() {
    viewer.setColorMode(display.colorMode);
    viewer.setEdges(display.edges);
    $('legend').hidden = display.colorMode === 'mono';
  }

  // ---------- 查看器与界面 ----------

  const canvas = $('view'), stage = $('stage');
  let viewer;
  try {
    viewer = HS.createViewer(canvas, stage, {
      onSelect: select,
      // 拖边：delta 是这条边相对按下时向外挪了多少。以按下时的数值为基准，不在当前值上累加
      onEdgeDrag(id, axis, delta, phase) {
        if (phase === 'end') { token = null; return; }
        if (phase === 'move') {
          const tok = 'edge:' + id, key = HS.edgeParam(scene, id, axis);
          if (!key) return;
          if (token !== tok) { record(tok); edgeStart = HS.paramValue(scene, id, key); }
          HS.edgeDragFrom(scene, id, axis, edgeStart, delta);
          refresh(false);
        }
      },
      // 拖高度手柄：delta 是手柄相对按下时向上挪了多少。以按下时的数值为基准，不在当前值上累加
      onHeightDrag(id, delta, phase) {
        if (phase === 'end') { token = null; return; }
        if (phase === 'move') {
          const tok = 'height:' + id, key = HS.heightParam(scene, id);
          if (!key) return;
          if (token !== tok) { record(tok); heightStart = HS.paramValue(scene, id, key); }
          HS.heightDragFrom(scene, id, heightStart, delta);
          refresh(false);
        }
      },
      onMove(stackId, x, z, phase) {
        if (phase === 'end') { token = null; return; }
        if (phase === 'move') {
          const tok = 'move:' + stackId;
          if (token !== tok) record(tok);
          HS.moveStack(scene, stackId, x, z);
          refresh(false);
        }
      },
      // 拖木台基：连同它上面的体块，在它坐的斗拱顶 / 腰檐上沿上挪位置
      onMoveWood(id, x, z, phase) {
        if (phase === 'end') { token = null; return; }
        if (phase === 'move') {
          const tok = 'wood:' + id;
          if (token !== tok) record(tok);
          HS.moveWood(scene, id, x, z);
          refresh(false);
        }
      },
    });
  } catch (err) {
    stage.classList.add('failed');
    $('viewname').textContent = '无法启动 3D 预览：' + err.message;
    return;
  }

  const ui = HS.createUI({
    library: $('library'),
    outline: $('outline'),
    inspector: $('inspector'),
    undo: $('undo'),
    redo: $('redo'),
    empty: $('empty'),
    chip: $('dragchip'),
  }, {
    onSelect: select,
    onParam(key, value, phase) {
      if (selectedId === null) return;
      if (phase === 'input') record('param:' + selectedId + ':' + key);
      else token = null;
      HS.setParam(scene, selectedId, key, value);
      refresh(false, phase === 'change');
    },
    onDisplay(key, value) {
      display[key] = value;
      applyDisplay();
      ui.refreshInspector(scene, selectedId, true);
    },
    onRemove() {
      if (selectedId === null) return;
      record(null);
      HS.removeBlock(scene, selectedId);
      selectedId = null;
      refresh(true);
    },
    onUndo: undo,
    onRedo: redo,
    // 从体块库拖进来：move 时给出落位示意与提示，end 时落位
    onLibraryDrag(phase, type, x, y) {
      if (phase === 'cancel') { viewer.setGhost(null); return null; }
      const rect = canvas.getBoundingClientRect();
      const over = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      const target = over ? viewer.pickDrop(x, y, type) : null;
      const plan = target ? HS.planPlacement(scene, target, type) : null;
      if (phase === 'move') {
        if (plan && plan.ok) {
          viewer.setGhost({ x: plan.x, y: plan.y0, z: plan.z, w: plan.w, h: plan.h, d: plan.d, ok: true });
          return { ok: true, text: '松手放置' };
        }
        viewer.setGhost(null);
        return { ok: false, text: over ? (plan ? plan.reason : '这里放不了') : '' };
      }
      viewer.setGhost(null);
      if (plan && plan.ok) {
        record(null);
        selectedId = HS.commitPlacement(scene, plan).id;
        refresh(true);
      }
      return null;
    },
  });
  ui.setDisplay(display);
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);

  // ---------- 存档 / 读档 ----------

  const notice = $('notice');
  let noticeTimer = 0;
  function showNotice(text, bad) {
    notice.textContent = text;
    notice.classList.toggle('bad', !!bad);
    notice.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 6000);
  }

  // 存档：把场景写成一份文件下载下来（后缀 .tikuai = 体块的拼音，内容仍是 JSON）
  function saveScene() {
    const pad = (n) => String(n).padStart(2, '0'), t = new Date();
    const name = `手搭体块-${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}.tikuai`;
    const url = URL.createObjectURL(new Blob([HS.saveText(scene)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showNotice('已存档：' + name, false);
  }

  // 读档：选一份之前存的文件，读进来复现场景；不合格就不动当前场景
  function loadScene(file) {
    file.text().then((text) => {
      const res = HS.loadText(text);
      if (!res.ok) { showNotice('读档失败：' + res.reason, true); return; }
      record(null); // 读档算一步撤销
      scene.stacks = res.scene.stacks;
      scene.nextId = res.scene.nextId;
      selectedId = null;
      refresh(true);
      const blocks = res.scene.stacks.reduce((n, s) => n + s.blocks.length, 0);
      showNotice(`已读档：${res.scene.stacks.length} 摞 ${blocks} 块`, false);
    }).catch(() => showNotice('读档失败：文件读不出来', true));
  }

  $('save').addEventListener('click', saveScene);
  $('load').addEventListener('click', () => $('loadfile').click());
  $('loadfile').addEventListener('change', (ev) => {
    const file = ev.target.files[0];
    ev.target.value = ''; // 同一份文件可以再选一次
    if (file) loadScene(file);
  });

  // 图例：各类结构的配色
  const legend = $('legend');
  for (const kind of HS.KIND_ORDER) {
    const li = document.createElement('li');
    const chip = document.createElement('i');
    chip.style.background = '#' + HS.KINDS[kind].color.toString(16).padStart(6, '0');
    li.append(chip, document.createTextNode(HS.KINDS[kind].label));
    legend.appendChild(li);
  }

  // 视角栏：透视 + 六视图 + 适应
  const bar = $('viewbar');
  const buttons = {};
  for (const v of HS.VIEWS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = v.label;
    b.title = `快捷键 ${v.key}`;
    b.addEventListener('click', () => viewer.setView(v.id));
    buttons[v.id] = b;
    bar.appendChild(b);
  }
  bar.appendChild(Object.assign(document.createElement('span'), { className: 'sep' }));
  const fitButton = document.createElement('button');
  fitButton.type = 'button';
  fitButton.textContent = '适应';
  fitButton.title = '把模型重新框进画面（快捷键 F）';
  fitButton.addEventListener('click', () => viewer.fit());
  bar.appendChild(fitButton);

  function showView(id) {
    for (const k in buttons) buttons[k].classList.toggle('on', k === id);
    const v = HS.VIEWS.find((x) => x.id === id);
    $('viewname').textContent = v ? v.label + (id === 'persp' ? '' : ' · 正交') : HS.AXO_LABEL + ' · 正交';
  }
  viewer.onViewChange(showView);

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (k === 'y') { e.preventDefault(); redo(); }
      return;
    }
    if (e.altKey) return;
    const t = e.target;
    if (t instanceof HTMLSelectElement || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return; // 正在输入
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (selectedId !== null) {
        record(null);
        HS.removeBlock(scene, selectedId);
        selectedId = null;
        refresh(true);
      }
    } else if (e.key === 'Escape') {
      ui.cancelDrag();
      select(null);
    } else {
      const v = HS.VIEWS.find((x) => x.key === e.key);
      if (v) viewer.setView(v.id);
      else if (e.key === 'f' || e.key === 'F') viewer.fit();
    }
  });

  applyDisplay();
  refresh(true);
  viewer.setView('persp');
})();
