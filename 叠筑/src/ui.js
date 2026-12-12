/* 叠筑 —— 界面
 * 左侧：体块库（按住拖进视图）与场景里的每一摞；右侧：选中体块的属性面板，没选中时是显示设置和规则提示。
 */
(function (root) {
  'use strict';
  const HS = root.HS;

  const DRAG_PX = 5; // 按住体块库条目挪动超过这么多像素才算拖

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const fmt = (n) => String(Math.round(n * 100) / 100);
  const hex = (color) => '#' + color.toString(16).padStart(6, '0');
  const CHIP_KIND = { stone: 'stone', wood: 'wood', body: 'body', dougong: 'dougong', skirt: 'roof', top: 'roof' };
  const NOTES = [
    '叠放：石台基 → 屋身 → 斗拱 →（顶檐 ｜ 腰檐 → 多块木台基 ｜ 多块木台基）→ 屋身 → 斗拱 → … → 顶檐',
    '拖边：选中体块后，拖它的边线改边长，拖顶面上方的手柄改高度。尺寸变化按关系表传：下层变了往上传；木台基勾了「跟随上方屋身」就与上方屋身互相跟随，并把变化传到它正下方的斗拱顶 / 腰檐上沿（只有最先放的那块木台基往下传）。',
    '移动：拖选中的石台基，整摞在地面上挪；拖选中的木台基，连同它上面的体块在顶面上挪。',
    '存档：左下角「存档」把场景存成一份文件，「读档」选文件复现；读错了可以撤销。',
    '导出：左下角「导出」选格式（STL / OBJ）和比例，把整个场景存成一份能直接打印的模型文件。',
    '视角：左键拖动旋转、滚轮缩放、右键拖动平移；0–6 切视图，F 适应。',
  ];

  function createUI(els, handlers) {
    let display = {};
    let rows = [];
    let shownId = undefined; // 面板现在画的是哪个体块（null = 没选中）

    // ---------- 体块库 ----------

    const items = {};
    let drag = null;

    function showChip(label, text, x, y, ok) {
      els.chip.hidden = false;
      els.chip.textContent = text ? label + ' · ' + text : label;
      els.chip.classList.toggle('bad', !ok);
      els.chip.style.left = x + 'px';
      els.chip.style.top = y + 'px';
    }

    function hideChip() {
      els.chip.hidden = true;
    }

    function endDrag(ev, cancelled) {
      if (!drag || ev.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      items[d.type].classList.remove('dragging');
      hideChip();
      if (d.active) handlers.onLibraryDrag(cancelled ? 'cancel' : 'end', d.type, ev.clientX, ev.clientY);
    }

    // 移动与抬起挂在 window 上：指针拖出按钮、拖到视图里都收得到，不依赖指针捕获
    root.addEventListener('pointermove', (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      if (ev.buttons === 0) { endDrag(ev, true); return; } // 按键已经在别处松开了
      if (!drag.active && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < DRAG_PX) return;
      drag.active = true;
      items[drag.type].classList.add('dragging');
      const res = handlers.onLibraryDrag('move', drag.type, ev.clientX, ev.clientY);
      showChip(HS.typeLabel(drag.type), res && res.text, ev.clientX, ev.clientY, !!(res && res.ok));
    });
    root.addEventListener('pointerup', (ev) => endDrag(ev, false));
    root.addEventListener('pointercancel', (ev) => endDrag(ev, true));

    for (const t of HS.TYPES) {
      const item = el('button', { class: 'block', type: 'button', title: t.hint + '（按住拖进视图）' });
      item.append(el('i', { style: 'background:' + hex(HS.KINDS[CHIP_KIND[t.id]].color) }), el('span', null, t.label));
      item.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        drag = { type: t.id, id: ev.pointerId, x: ev.clientX, y: ev.clientY, active: false };
      });
      els.library.appendChild(item);
      items[t.id] = item;
    }

    // ---------- 场景里的每一摞 ----------

    // 场景里的每一摞：一块一行、按上下层级缩进的树形列表；同一块斗拱 / 腰檐上的多块木台基是同级分支
    function renderOutline(resolved, selectedId) {
      els.outline.textContent = '';
      if (!resolved.stacks.length) {
        els.outline.appendChild(el('p', { class: 'note' }, '还没有体块'));
        return;
      }
      const branch = (list, kids) => {
        const ul = el('ul', { class: 'tree' });
        for (const b of list) {
          const li = el('li');
          const node = el('button', { class: 'node' + (b.id === selectedId ? ' on' : ''), type: 'button' });
          node.append(el('i', { style: 'background:' + hex(HS.KINDS[CHIP_KIND[b.type]].color) }), el('span', null, HS.typeLabel(b.type)));
          node.addEventListener('click', () => handlers.onSelect(b.id));
          li.appendChild(node);
          if (kids.has(b.id)) li.appendChild(branch(kids.get(b.id), kids));
          ul.appendChild(li);
        }
        return ul;
      };
      resolved.stacks.forEach((st, i) => {
        const kids = new Map(); // 下家 → 它上面的几块（按放置顺序）
        for (const b of st.blocks) {
          const key = b.below ? b.below.id : null;
          if (!kids.has(key)) kids.set(key, []);
          kids.get(key).push(b);
        }
        const pile = el('div', { class: 'pile' });
        pile.append(el('span', { class: 'pile-no' }, String(i + 1)), branch(kids.get(null) || [], kids));
        els.outline.appendChild(pile);
      });
    }

    // ---------- 属性面板 ----------

    // 一行控件。尺寸类参数（derived）没有存值，读写都经 handlers.onParam → HS.paramValue / HS.setParam
    function makeRow(d, onChange) {
      const node = el('div', { class: 'row row-' + d.type + (d.readonly ? ' ro' : '') });
      const id = 'p-' + d.key;
      const label = el('label', { for: id }, d.label);
      if (d.hint) label.title = d.hint;
      node.appendChild(label);
      const row = { node, def: d, label, range: null, num: null, select: null, check: null };

      if (d.type === 'range' || (d.type === 'derived' && !d.readonly)) {
        const range = el('input', { type: 'range', id, min: d.min, max: d.max, step: d.step });
        const num = el('input', { type: 'number', min: d.min, max: d.max, step: d.step, 'aria-label': d.label + '数值' });
        range.addEventListener('input', () => onChange(d.key, Number(range.value), 'input'));
        range.addEventListener('change', () => onChange(d.key, Number(range.value), 'change'));
        num.addEventListener('input', () => {
          // 边输边更新；空值、越界、还没输完的中间值不处理，留给 change 收尾
          const n = Number(num.value);
          if (num.value === '' || !Number.isFinite(n) || n < d.min || n > d.max) return;
          onChange(d.key, n, 'input');
        });
        num.addEventListener('change', () => onChange(d.key, Number(num.value), 'change'));
        node.append(range, num);
        row.range = range;
        row.num = num;
      } else if (d.type === 'derived') { // 只读的尺寸
        const num = el('input', { type: 'number', id, disabled: '' });
        node.appendChild(num);
        row.num = num;
      } else if (d.type === 'select') {
        const select = el('select', { id });
        for (const o of d.options) select.appendChild(el('option', { value: String(o.value) }, o.label));
        select.addEventListener('change', () => onChange(d.key, d.options.find((o) => String(o.value) === select.value).value, 'change'));
        node.appendChild(select);
        row.select = select;
      } else {
        const check = el('input', { type: 'checkbox', id });
        check.addEventListener('change', () => onChange(d.key, check.checked, 'change'));
        node.appendChild(check);
        row.check = check;
      }
      return row;
    }

    function renderOverview() {
      const head = el('header');
      head.append(el('h2', null, '场景'), el('p', null, '点视图里的体块，或点左侧的摞，改它的属性'));
      els.inspector.appendChild(head);
      const box = el('div', { id: 'rows' });
      for (const d of HS.DISPLAY) {
        const row = makeRow(d, (key, value) => handlers.onDisplay(key, value));
        rows.push(row);
        box.appendChild(row.node);
      }
      for (const text of NOTES) box.appendChild(el('p', { class: 'note' }, text));
      els.inspector.appendChild(box);
    }

    function renderBlock(scene, id) {
      const hit = HS.findBlock(scene, id);
      let depth = 1; // 自下而上第几层
      for (let b = hit.block; b.parent != null; depth++) b = hit.stack.blocks.find((x) => x.id === b.parent);
      const head = el('header');
      head.append(el('h2', null, HS.typeLabel(hit.block.type)), el('p', null, `第 ${scene.stacks.indexOf(hit.stack) + 1} 摞 · 自下而上第 ${depth} 层`));
      els.inspector.appendChild(head);
      const box = el('div', { id: 'rows' });
      for (const d of HS.PARAMS[hit.block.type]) {
        const row = makeRow(d, handlers.onParam);
        rows.push(row);
        box.appendChild(row.node);
      }
      els.inspector.appendChild(box);
      const gone = new Set([id]); // 这一块和它上面的全部（多块木台基时只算这一串）
      for (const b of hit.stack.blocks) if (gone.has(b.parent)) gone.add(b.id);
      const above = gone.size - 1;
      const foot = el('footer');
      const remove = el('button', { class: 'danger', type: 'button' }, above ? `删除（连同上面 ${above} 块）` : '删除');
      remove.addEventListener('click', () => handlers.onRemove());
      foot.appendChild(remove);
      els.inspector.appendChild(foot);
    }

    // 把面板刷成当前体块的最新值。选中对象变了就重画；force = 正在输入的数字框也回填
    function refreshInspector(scene, id, force) {
      if (id !== shownId) {
        shownId = id;
        rows = [];
        els.inspector.textContent = '';
        if (id === null || !HS.findBlock(scene, id)) renderOverview();
        else renderBlock(scene, id);
        force = true;
      }
      for (const row of rows) {
        const d = row.def;
        const st = id === null ? { visible: true, disabled: false, label: d.label } : HS.paramState(scene, id, d.key);
        row.node.hidden = !st.visible;
        row.label.textContent = st.label;
        if (!st.visible) continue;
        const v = id === null ? display[d.key] : HS.paramValue(scene, id, d.key);
        if (row.range) {
          row.range.disabled = st.disabled;
          row.num.disabled = st.disabled;
          if (st.min !== undefined) { // 取值范围会随上下邻居变（首块木台基的出挑）
            for (const input of [row.range, row.num]) { input.min = st.min; input.max = st.max; }
          }
          row.range.value = v;
          if (force || document.activeElement !== row.num) row.num.value = fmt(v);
        } else if (row.num) {
          row.num.value = fmt(v);
        } else if (row.select) {
          row.select.disabled = st.disabled;
          row.select.value = String(v);
        } else {
          row.check.disabled = st.disabled;
          row.check.checked = v;
        }
      }
    }

    return {
      refreshInspector,
      renderOutline,
      setDisplay(d) { display = d; },
      setAvailability(scene) {
        for (const t of HS.TYPES) items[t.id].classList.toggle('off', !HS.canPlaceAnywhere(scene, t.id));
      },
      setEmpty(on) { els.empty.hidden = !on; },
      setHistory(canUndo, canRedo) {
        els.undo.disabled = !canUndo;
        els.redo.disabled = !canRedo;
      },
      cancelDrag() {
        if (!drag) return;
        const d = drag;
        drag = null;
        items[d.type].classList.remove('dragging');
        hideChip();
        handlers.onLibraryDrag('cancel', d.type, 0, 0);
      },
    };
  }

  HS.createUI = createUI;
})(typeof globalThis !== 'undefined' ? globalThis : this);
