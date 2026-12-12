/* 叠筑 —— 场景模型
 * 场景 = 若干「摞」；每摞从一块石台基起，自下而上按叠放规则接体块。
 * 只管数据与规则：能不能接、接上去多大、尺寸变了谁跟着变。不依赖 three.js，浏览器与 node 共用。
 *
 * 尺寸模型：每个体块存自己的面阔 / 进深（size.w / size.d），腰檐另外存上沿（top）。
 * 木台基另外存自己相对斗拱 / 腰檐中心的平面偏移（pos）。同一块斗拱或腰檐的顶面上可以放多块木台基，
 * 每块木台基上面各是一条独立的链。
 * 体块之间的联动是 params.js 里的一张关系表（HS.LINKS）：下家变了上家跟着变（up）、
 * 上家自己变了下家被跟的量跟着变（down，只到这一块）、变化能不能穿过上家继续往上走（relay）。
 * 出挑、出檐、出沿这些「尺寸类参数」不存值，按关系表从上下邻居算出来。
 */
(function (root) {
  'use strict';
  const HS = root.HS;
  const G = HS.G;
  const RULES = HS.RULES;

  const def = (type, key) => HS.PARAMS[type].find((d) => d.key === key);
  const typeDef = (type) => HS.TYPES.find((t) => t.id === type);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const typeLabel = (type) => typeDef(type).label;
  const NONE = { w: 0, d: 0 };
  const SAVE_FORMAT = '叠筑'; // 存档文件的格式标记
  const LEGACY_SAVE_FORMATS = ['手搭体块生成器']; // 改名前的格式标记：旧存档照样能读
  const SAVE_VERSION = 1;              // 存档格式版本

  function createScene() { return { stacks: [], nextId: 1 }; }

  function findBlock(scene, blockId) {
    for (const stack of scene.stacks) {
      const index = stack.blocks.findIndex((b) => b.id === blockId);
      if (index >= 0) return { stack, index, block: stack.blocks[index] };
    }
    return null;
  }

  // ---------- 一摞里的上下家 ----------
  // 每块记下家（parent）；数组顺序就是放置顺序，一块下家上面的几块按这个顺序排

  function parentOf(stack, block) {
    return block.parent == null ? null : stack.blocks.find((b) => b.id === block.parent) || null;
  }

  function kidsOf(stack, block) { return stack.blocks.filter((b) => b.parent === block.id); }

  // 这类体块能不能接到这块体块上面：下家上面还没有东西，或者下家上面已经放的都是同类（多块木台基）
  function canPlaceOn(stack, block, type) {
    if (!RULES[type].on.includes(block.type)) return false;
    const kids = kidsOf(stack, block);
    return !kids.length || (!!RULES[type].multi && kids[0].type === type);
  }

  // 这类体块现在有没有地方可放
  function canPlaceAnywhere(scene, type) {
    return RULES[type].on.includes('ground') || scene.stacks.some((s) => s.blocks.some((b) => canPlaceOn(s, b, type)));
  }

  // ---------- 解析：体块 → 带高度、上下邻居、平面位置的「解析后体块」 ----------

  function resolveBlock(block, below, cx, cz) {
    const p = HS.sanitize(block.type, block.p);
    const r = { id: block.id, type: block.type, p, below: below || null, above: null, cx, cz, depth: below ? below.depth + 1 : 0 };
    r.w = block.size.w;
    r.d = block.size.d;
    if (block.top) r.top = block.top;
    r.y0 = below ? below.y1 : 0;
    r.h = p[typeDef(block.type).height];
    r.y1 = r.y0 + r.h;
    return r;
  }

  // 先序遍历：下家在前；一块斗拱 / 腰檐上面的多块木台基按放置顺序各带一串
  function resolveStack(stack) {
    const out = [];
    const walk = (block, below, cx, cz) => {
      const pos = block.pos;
      const r = resolveBlock(block, below, cx + (pos ? pos.x : 0), cz + (pos ? pos.z : 0));
      if (below && !below.above) below.above = r;
      if (pos) r.first = below.above === r; // 这块斗拱 / 腰檐顶面上最先放的木台基
      out.push(r);
      for (const kid of kidsOf(stack, block)) walk(kid, r, r.cx, r.cz);
    };
    for (const block of stack.blocks) if (block.parent == null) walk(block, null, 0, 0);
    return out;
  }

  function resolve(scene) {
    return { stacks: scene.stacks.map((s) => ({ id: s.id, x: s.x, z: s.z, blocks: resolveStack(s) })) };
  }

  function resolvedOf(scene, blockId) {
    const hit = findBlock(scene, blockId);
    return hit ? resolveStack(hit.stack).find((r) => r.id === blockId) || null : null;
  }

  const context = (r) => ({ block: r, below: r.below, above: r.above });

  // ---------- 参数读写 ----------

  // 读一个参数：存着的直接读，尺寸类的现算
  function paramValue(scene, blockId, key) {
    const hit = findBlock(scene, blockId);
    if (!hit) return undefined;
    const d = HS.PARAMS[hit.block.type].find((x) => x.key === key);
    if (!d) return undefined;
    if (d.type !== 'derived') return hit.block.p[key];
    return d.get(context(resolvedOf(scene, blockId)));
  }

  // 这一行现在显示不显示、能不能改、标签是什么、取值范围是多少
  function paramState(scene, blockId, key) {
    const hit = findBlock(scene, blockId);
    if (!hit) return { visible: false, disabled: true, label: '' };
    const d = HS.PARAMS[hit.block.type].find((x) => x.key === key);
    if (!d) return { visible: false, disabled: true, label: '' };
    const ctx = context(resolvedOf(scene, blockId));
    const visible = d.visible ? d.visible(ctx.block.p, ctx) : true;
    const bounds = visible ? HS.paramBounds(d, ctx.block.p, ctx) : {};
    return {
      visible,
      disabled: d.disabled ? d.disabled(ctx.block.p, ctx) : false,
      label: d.labelBy ? d.labelBy(ctx.block.p, ctx) : d.label,
      min: bounds.min,
      max: bounds.max,
    };
  }

  // ---------- 尺寸与联动（按 HS.LINKS 走） ----------

  // 木台基坐在下面的斗拱顶 / 腰檐上沿上：这块顶面（下家被跟的那个量，按关系表取）
  const supportTop = (support, wood) => (HS.linkBetween(support.type, wood.type).on === 'top' ? support.top : support.size);

  // 这块木台基的位置收进允许范围：首块整块在顶面内；其它块可以整块在顶面外，但必须还贴着顶面
  function settleWood(stack, wood) {
    const support = parentOf(stack, wood);
    const top = supportTop(support, wood);
    const first = kidsOf(stack, support)[0] === wood;
    const reach = (t, s) => (first ? Math.max(0, (t - s) / 2) : (t + s) / 2); // 中心最多能偏多少
    const pos = wood.pos || { x: 0, z: 0 };
    wood.pos = { x: clamp(pos.x, -reach(top.w, wood.size.w), reach(top.w, wood.size.w)), z: clamp(pos.z, -reach(top.d, wood.size.d), reach(top.d, wood.size.d)) };
  }

  // 顶面变了：首块木台基之外的木台基，中心偏移按顶面尺寸等比例缩放，再收进允许范围
  function retargetWoods(stack, support, before, after) {
    const woods = kidsOf(stack, support);
    for (let i = 1; i < woods.length; i++) {
      const wood = woods[i], pos = wood.pos;
      wood.pos = { x: pos.x * after.w / before.w, z: pos.z * after.d / before.d };
      settleWood(stack, wood);
    }
  }

  // 尺寸变完收尾：木台基别离开顶面；斗拱 / 腰檐的顶面变了，它上面的其它木台基跟着挪
  function afterSize(stack, block, before, after) {
    if (block.pos) { settleWood(stack, block); return; }
    if (kidsOf(stack, block).some((b) => b.pos)) retargetWoods(stack, block, before, after);
  }

  // 边长加一个差值，返回实际变了多少。腰檐的檐口动了，上沿同进同退；
  // 关系表里写了 floor 的上家不得小于下家（斗拱的顶边不能收到比底面还小）
  function addSize(stack, block, dw, dd) {
    const below = parentOf(stack, block);
    const link = below ? HS.linkBetween(below.type, block.type) : null;
    const floor = link && link.floor ? below.size : null;
    const min = floor ? { w: floor.w, d: floor.d } : { w: 2 * G.MIN_HALF, d: 2 * G.MIN_HALF };
    const before = block.top || block.size;
    const w = Math.max(min.w, block.size.w + dw), d = Math.max(min.d, block.size.d + dd);
    const moved = { w: w - block.size.w, d: d - block.size.d };
    block.size = { w, d };
    if (block.top) block.top = { w: Math.max(2 * G.MIN_HALF, block.top.w + moved.w), d: Math.max(2 * G.MIN_HALF, block.top.d + moved.d) };
    afterSize(stack, block, before, block.top || block.size);
    return moved;
  }

  // 腰檐的上沿加一个差值（檐口不动）
  function addTop(stack, block, dw, dd) {
    const before = block.top;
    const w = Math.max(2 * G.MIN_HALF, block.top.w + dw), d = Math.max(2 * G.MIN_HALF, block.top.d + dd);
    const moved = { w: w - block.top.w, d: d - block.top.d };
    block.top = { w, d };
    afterSize(stack, block, before, block.top);
    return moved;
  }

  // 往上推时这条边的某个方向通不通：'always' / 'never' / 下家身上的开关
  function linkOn(link, dir, lower) {
    const v = link[dir];
    return v === 'always' || (v !== 'never' && !!lower.p[v]);
  }

  // 往上推：第 block 块变了，它上面的体块跟着变；这块下家上面有多块时只有最先放的那块跟。
  // 这条边 relay 通的话，变化穿过上家继续往上
  function spreadUp(stack, block, dw, dd) {
    const upper = kidsOf(stack, block)[0];
    if (!upper) return;
    const link = HS.linkBetween(block.type, upper.type);
    if (!link || !linkOn(link, 'up', block)) return;
    const moved = addSize(stack, upper, dw, dd);
    if ((moved.w || moved.d) && linkOn(link, 'relay', block)) spreadUp(stack, upper, moved.w, moved.d);
  }

  // 下面不跟时：首块木台基不得超出它坐的顶面，涨出去的部分收回来
  function capToTop(stack, wood, dw, dd) {
    const top = supportTop(parentOf(stack, wood), wood);
    const over = { w: Math.max(0, wood.size.w - top.w), d: Math.max(0, wood.size.d - top.d) };
    if (!over.w && !over.d) return { w: dw, d: dd };
    const back = addSize(stack, wood, -over.w, -over.d);
    return { w: dw + back.w, d: dd + back.d };
  }

  // 往下推：block 已经按 (dw, dd) 变过，它下面那块被跟的量跟着变；下面没吃下的部分 block 自己收回
  //（整组一起停）。返回 block 最终实际变了多少。只推到下面这一块，不往更下面传
  function spreadDown(stack, block, dw, dd) {
    const lower = parentOf(stack, block);
    const link = lower ? HS.linkBetween(lower.type, block.type) : null;
    const v = link ? link.down : 'never';
    // 下面不跟（没这条边、开关关着）：关系表写了 ceil 的，自己也不许超出下家被跟的那个量
    if (!link || v === 'never' || (v !== 'always' && !lower.p[v])) return link && link.ceil ? capToTop(stack, block, dw, dd) : { w: dw, d: dd };
    if (link.downFirst && kidsOf(stack, lower)[0] !== block) return { w: dw, d: dd }; // 不是最先放的那块木台基：下面不跟
    const onTop = link.on === 'top';
    const want = onTop ? addTop(stack, lower, dw, dd) : addSize(stack, lower, dw, dd); // 下面这块跟着变（受它自己的下限限制）
    const got = spreadDown(stack, lower, want.w, want.d); // 下面这块最终实际变了多少
    const give = { w: got.w - dw, d: got.d - dd }; // 下面没吃下的部分
    if (!give.w && !give.d) return { w: dw, d: dd };
    const back = addSize(stack, block, give.w, give.d);
    return { w: dw + back.w, d: dd + back.d };
  }

  // 改一个体块的尺寸：patch 给 { w, d }（自己的边长）或 { top: { w, d } }（腰檐的上沿）。
  // skip：这次改动不往哪个方向联动——改「出沿」「出挑」这种调关系的参数时，不推关系对面的那块
  //（'above' 不推上面，'below' 不推下面，'none' 都不推，不给就都推）。返回是否真的变了
  function changeBlock(stack, block, patch, skip) {
    const top0 = block.top ? { w: block.top.w, d: block.top.d } : null;
    let moved = NONE;
    if (patch.w !== undefined || patch.d !== undefined) {
      moved = addSize(stack, block, patch.w === undefined ? 0 : patch.w - block.size.w, patch.d === undefined ? 0 : patch.d - block.size.d);
    }
    if (patch.top && block.top) addTop(stack, block, patch.top.w - block.top.w, patch.top.d - block.top.d);
    const movedTop = block.top ? { w: block.top.w - top0.w, d: block.top.d - top0.d } : null;
    if (!(moved.w || moved.d || (movedTop && (movedTop.w || movedTop.d)))) return false;
    if (skip === 'none') return true;
    if ((moved.w || moved.d) && skip !== 'below') moved = spreadDown(stack, block, moved.w, moved.d);
    const up = movedTop || moved; // 往上推的是上沿的变化（腰檐）或自己边长的变化
    if ((up.w || up.d) && skip !== 'above') spreadUp(stack, block, up.w, up.d);
    return true;
  }

  // 改一个参数（面板与拖边都走这里）。exact = 拖边：不取整到步长，只夹在范围内，边挪多少跟多少。返回是否真的改了
  function setParam(scene, blockId, key, value, exact) {
    const hit = findBlock(scene, blockId);
    if (!hit) return false;
    const { stack, block } = hit;
    const d = HS.PARAMS[block.type].find((x) => x.key === key);
    if (!d || d.readonly) return false;
    const ctx = context(resolvedOf(scene, blockId));
    if (d.visible && !d.visible(ctx.block.p, ctx)) return false;
    if (d.disabled && d.disabled(ctx.block.p, ctx)) return false;

    if (d.type === 'derived') {
      const n = Number(value);
      if (!Number.isFinite(n)) return false;
      const b = HS.paramBounds(d, ctx.block.p, ctx);
      const v = exact ? clamp(n, b.min, b.max) : HS.snap(d, n, b);
      return changeBlock(stack, block, d.set(ctx, v), d.offset || null);
    }
    if (d.type === 'range') {
      const n = Number(value);
      if (!Number.isFinite(n)) return false;
      value = HS.snap(d, n);
    }
    const prev = block.p;
    block.p = HS.sanitize(block.type, Object.assign({}, block.p, { [key]: value }));
    if (d.after) { // 改完这个参数，体块自己的尺寸要跟着收拾一下的（腰檐高、屋顶形式），在参数表里写
      const patch = d.after(context(resolvedOf(scene, blockId)), block.p, prev);
      if (patch) changeBlock(stack, block, patch, null);
    }
    return true;
  }

  // ---------- 拖边、拖高度 ----------

  // 拖选中体块的一条边（axis = 'x' | 'z'）改哪个参数：每种体块自己的边长参数登记在 HS.TYPES 里。
  // 这条边现在拖不动（硬山的山面）时返回 null
  function edgeParam(scene, blockId, axis) {
    const r = resolvedOf(scene, blockId);
    if (!r) return null;
    const key = typeDef(r.type).size[axis === 'x' ? 0 : 1];
    const d = def(r.type, key);
    return d.disabled && d.disabled(r.p, context(r)) ? null : key;
  }

  // 拖选中体块的一条边：from = 按下时这条边对应的参数值，delta = 这条边相对按下时向外挪了多少（米）。
  // 参数是体块自己的边长时（own），边挪 1 米、边长变 2 米；出挑、出檐这类是 1 米对 1 米
  function edgeDragFrom(scene, blockId, axis, from, delta) {
    const key = edgeParam(scene, blockId, axis);
    if (!key) return false;
    const own = def(findBlock(scene, blockId).block.type, key).own;
    return setParam(scene, blockId, key, from + (own ? 2 : 1) * delta, true);
  }

  // 拖选中体块的一条边：在当前值的基础上再向外挪 delta（米）
  function edgeDrag(scene, blockId, axis, delta) {
    const key = edgeParam(scene, blockId, axis);
    return key ? edgeDragFrom(scene, blockId, axis, paramValue(scene, blockId, key), delta) : false;
  }

  // 拖高度手柄改哪个参数：每种体块的高度参数登记在 HS.TYPES 里
  function heightParam(scene, blockId) {
    const hit = findBlock(scene, blockId);
    return hit ? typeDef(hit.block.type).height : null;
  }

  // 拖高度手柄：from = 按下时的高度，delta = 手柄相对按下时向上挪了多少（米）
  function heightDragFrom(scene, blockId, from, delta) {
    const key = heightParam(scene, blockId);
    return key ? setParam(scene, blockId, key, from + delta, true) : false;
  }

  // ---------- 落位、删除、移动 ----------

  // 新体块放上去时的面阔 / 进深：
  //   做「跟随者」的体块 = 下家被跟的那个量 + 默认出挑 / 出檐（按关系表取）
  //   屋身是基准：放在石台基上按默认出沿留边，放在木台基上比下层屋身每边收进一点
  function initialSize(type, below) {
    if (type === 'stone') return { w: def('stone', 'w').default, d: def('stone', 'd').default };
    if (type === 'body') {
      const lw = def('body', 'bodyW'), ld = def('body', 'bodyD');
      if (below.type === 'stone') {
        const m = def('stone', 'marginX').default;
        return { w: clamp(below.w - 2 * m, lw.min, lw.max), d: clamp(below.d - 2 * m, ld.min, ld.max) };
      }
      let lower = null;
      for (let b = below.below; b && !lower; b = b.below) if (b.type === 'body') lower = b;
      return {
        w: clamp(lower.w - 2 * G.UPPER_INSET, lw.min, Math.max(lw.min, below.w)),
        d: clamp(lower.d - 2 * G.UPPER_INSET, ld.min, Math.max(ld.min, below.d)),
      };
    }
    const base = HS.linkBetween(below.type, type).on === 'top' ? below.top : below;
    const keys = typeDef(type).out;
    return { w: base.w + 2 * def(type, keys[0]).default, d: base.d + 2 * def(type, keys[1]).default };
  }

  // 新体块按参数表里各参数的 after 把尺寸收拾到位（腰檐的上沿由腰檐高定，硬山的山面不出际）
  function settle(block, below) {
    for (const d of HS.PARAMS[block.type]) {
      if (!d.after) continue;
      const patch = d.after({ block: resolveBlock(block, below, 0, 0), below, above: null }, block.p, block.p);
      if (patch) changeBlock({ blocks: [block] }, block, patch, 'none');
    }
  }

  // 落位前的打算：算出一个新体块，不改动场景。
  // target = { kind: 'ground', x, z }（落在地面上）或 { kind: 'block', blockId, x, z }（接到某块体块上面；
  // 木台基的 x、z 是落点：落在这块斗拱 / 腰檐顶面的那个位置）
  function planPlacement(scene, target, type) {
    const block = { id: scene.nextId, type, p: HS.defaults(type), size: null, top: null, parent: null, pos: null };
    const h = block.p[typeDef(type).height];
    if (target.kind === 'ground') {
      if (!RULES[type].on.includes('ground')) return { ok: false, reason: typeLabel(type) + '不能直接放在地面上' };
      block.size = initialSize(type, null);
      return { ok: true, block, x: target.x, z: target.z, y0: 0, w: block.size.w, d: block.size.d, h };
    }
    const hit = findBlock(scene, target.blockId);
    if (!hit) return { ok: false, reason: '这里没有可以接的体块' };
    const on = hit.block, kids = kidsOf(hit.stack, on);
    if (!RULES[type].on.includes(on.type)) return { ok: false, reason: typeLabel(type) + '接不到' + typeLabel(on.type) + '上' };
    if (kids.length && !(RULES[type].multi && kids[0].type === type)) return { ok: false, reason: typeLabel(on.type) + '上已经接了' + typeLabel(kids[0].type) };
    const rs = resolveStack(hit.stack), below = rs.find((r) => r.id === on.id);
    block.parent = on.id;
    block.size = initialSize(type, below);
    if (typeDef(type).top) block.top = { w: block.size.w, d: block.size.d };
    let x = hit.stack.x + below.cx, z = hit.stack.z + below.cz;
    if (type === 'wood') {
      const firstWood = kids.find((k) => k.pos); // 这块顶面上最先放的那块木台基
      // 首块铺满顶面；第二块及以后和屋身放下去时的默认大小一样（比首块小一圈，看得出区别、好拖）；多块之间可以重叠
      if (firstWood) block.size = initialSize('body', rs.find((r) => r.id === firstWood.id));
      const drop = Number.isFinite(target.x) && Number.isFinite(target.z) ? { x: target.x - x, z: target.z - z } : { x: 0, z: 0 };
      block.pos = clampWoodPos(on, block, drop, !firstWood);
      x += block.pos.x;
      z += block.pos.z;
    }
    settle(block, below);
    return { ok: true, block, stackId: hit.stack.id, x, z, y0: below.y1, w: block.size.w, d: block.size.d, h };
  }

  function commitPlacement(scene, plan) {
    if (!plan || !plan.ok) return null;
    plan.block.id = scene.nextId++;
    if (plan.stackId === undefined) scene.stacks.push({ id: scene.nextId++, x: plan.x, z: plan.z, blocks: [plan.block] });
    else scene.stacks.find((s) => s.id === plan.stackId).blocks.push(plan.block);
    return plan.block;
  }

  // 拿掉一块体块和它上面的全部（多块木台基时只拿掉这一串）；这一摞空了就连摞一起拿掉
  function removeBlock(scene, blockId) {
    const hit = findBlock(scene, blockId);
    if (!hit) return false;
    const gone = new Set([blockId]);
    for (const b of hit.stack.blocks) if (gone.has(b.parent)) gone.add(b.id); // 下家总在上家之前进数组，一遍就够
    hit.stack.blocks = hit.stack.blocks.filter((b) => !gone.has(b.id));
    if (!hit.stack.blocks.length) scene.stacks.splice(scene.stacks.indexOf(hit.stack), 1);
    return true;
  }

  function moveStack(scene, stackId, x, z) {
    const stack = scene.stacks.find((s) => s.id === stackId);
    if (!stack) return false;
    stack.x = x;
    stack.z = z;
    return true;
  }

  // 把一块木台基（连同它上面的体块）挪到世界坐标 (x, z)：收进它那块斗拱 / 腰檐顶面的允许范围。
  // 首块木台基不能挪；没挪动返回 false
  function moveWood(scene, woodId, x, z) {
    const hit = findBlock(scene, woodId);
    if (!hit || !hit.block.pos) return false;
    const r = resolvedOf(scene, woodId), support = parentOf(hit.stack, hit.block);
    if (r.first) return false;
    const pos = clampWoodPos(support, hit.block, { x: x - hit.stack.x - r.below.cx, z: z - hit.stack.z - r.below.cz }, r.first);
    if (pos.x === hit.block.pos.x && pos.z === hit.block.pos.z) return false;
    hit.block.pos = pos;
    return true;
  }

  // 落点（相对顶面中心）收进允许范围：首块整块在顶面内；其它块可以整块在顶面外，但必须还贴着顶面
  function clampWoodPos(support, wood, pos, first) {
    const top = supportTop(support, wood);
    const reach = (t, s) => (first ? Math.max(0, (t - s) / 2) : (t + s) / 2);
    return { x: clamp(pos.x, -reach(top.w, wood.size.w), reach(top.w, wood.size.w)), z: clamp(pos.z, -reach(top.d, wood.size.d), reach(top.d, wood.size.d)) };
  }

  // ---------- 存档 / 读档 ----------

  // 当前场景 → 存档文本（JSON）
  function saveText(scene) {
    return JSON.stringify({ format: SAVE_FORMAT, version: SAVE_VERSION, stacks: scene.stacks, nextId: scene.nextId });
  }

  // 存档文本 → 场景。格式不对、版本不认识、叠放不合法、尺寸或位置不是数都拒收；木台基位置收进允许范围
  function loadText(text) {
    const bad = (reason) => ({ ok: false, reason });
    const num = (v, lo) => Number.isFinite(v) && v >= lo;
    let data;
    try { data = JSON.parse(text); } catch (e) { return bad('不是一份能读的文件'); }
    if (!data || (data.format !== SAVE_FORMAT && !LEGACY_SAVE_FORMATS.includes(data.format))) return bad('不是' + SAVE_FORMAT + '的存档');
    if (data.version !== SAVE_VERSION) return bad(`存档版本 ${data.version} 不认识`);
    if (!Array.isArray(data.stacks)) return bad('存档里没有摞');
    const stacks = [], ids = new Set();
    let maxId = 0;
    for (const s of data.stacks) {
      if (!s || !Array.isArray(s.blocks) || !s.blocks.length) return bad('有一摞是空的');
      if (!num(s.x, -Infinity) || !num(s.z, -Infinity)) return bad('有一摞的位置不对');
      if (!Number.isInteger(s.id) || s.id < 1 || ids.has(s.id)) return bad('摞的编号不对');
      ids.add(s.id);
      const stack = { id: s.id, x: s.x, z: s.z, blocks: [] }, byId = new Map();
      for (const b of s.blocks) {
        if (!b || !HS.TYPES.some((t) => t.id === b.type)) return bad('有不认识的体块');
        if (!Number.isInteger(b.id) || b.id < 1 || byId.has(b.id) || ids.has(b.id)) return bad('体块编号不对');
        const parent = b.parent == null ? null : byId.get(b.parent);
        if (b.parent != null && !parent) return bad('有体块找不到它的下家');
        if (parent ? !canPlaceOn(stack, parent, b.type) : !RULES[b.type].on.includes('ground') || stack.blocks.length) return bad(typeLabel(b.type) + '不能这样叠放');
        if (!b.size || !num(b.size.w, 2 * G.MIN_HALF) || !num(b.size.d, 2 * G.MIN_HALF)) return bad('有体块的尺寸不对');
        const block = { id: b.id, type: b.type, p: HS.sanitize(b.type, b.p), size: { w: b.size.w, d: b.size.d }, top: null, parent: parent ? parent.id : null, pos: null };
        if (typeDef(b.type).top) {
          if (!b.top || !num(b.top.w, 2 * G.MIN_HALF) || !num(b.top.d, 2 * G.MIN_HALF)) return bad('腰檐的上沿不对');
          block.top = { w: b.top.w, d: b.top.d };
        }
        if (b.type === 'wood') {
          if (!b.pos || !num(b.pos.x, -Infinity) || !num(b.pos.z, -Infinity)) return bad('木台基的位置不对');
          block.pos = { x: b.pos.x, z: b.pos.z };
        }
        stack.blocks.push(block);
        byId.set(block.id, block);
        if (block.pos) settleWood(stack, block);
        maxId = Math.max(maxId, block.id);
      }
      maxId = Math.max(maxId, stack.id);
      stacks.push(stack);
    }
    return { ok: true, scene: { stacks, nextId: maxId + 1 } };
  }

  HS.createScene = createScene;
  HS.findBlock = findBlock;
  HS.canPlaceOn = canPlaceOn;
  HS.canPlaceAnywhere = canPlaceAnywhere;
  HS.resolveStack = resolveStack;
  HS.resolve = resolve;
  HS.paramValue = paramValue;
  HS.paramState = paramState;
  HS.setParam = setParam;
  HS.edgeParam = edgeParam;
  HS.edgeDragFrom = edgeDragFrom;
  HS.edgeDrag = edgeDrag;
  HS.heightParam = heightParam;
  HS.heightDragFrom = heightDragFrom;
  HS.planPlacement = planPlacement;
  HS.commitPlacement = commitPlacement;
  HS.removeBlock = removeBlock;
  HS.moveStack = moveStack;
  HS.moveWood = moveWood;
  HS.saveText = saveText;
  HS.loadText = loadText;
  HS.SAVE_FORMAT = SAVE_FORMAT;
  HS.LEGACY_SAVE_FORMATS = LEGACY_SAVE_FORMATS;
  HS.typeLabel = typeLabel;
})(typeof globalThis !== 'undefined' ? globalThis : this);

if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.HS;
