/* 自检：不开浏览器，直接验体块定义、场景模型与几何生成。
 * 用法：node tools/selfcheck.js
 *
 * 验六件事：
 *   1. 体块定义自洽：参数表默认值合法、叠放规则两边对得上、联动关系表与叠放规则一致、非法输入被收回来；
 *   2. 叠放规则：每种样式都搭得起来，接不上的组合一律拒绝，同一块斗拱 / 腰檐顶上能放多块木台基；
 *   3. 几何：每种样式 × 每类屋顶 × 参数取最小 / 最大与随机抽样；每个体块每类结构的实体法线朝外（体积为正）、
 *      网格闭合（每条有向边恰好配上一条反向边），体块首尾相接、落在地面上，木台基在顶面的允许范围内；
 *   4. 联动：按关系表逐条验——下层变化往上传到哪、上层屋身变时木台基和它正下方的顶面跟不跟、斗拱收到极限
 *      整组一起停、多块木台基谁往下传、中心怎么挪、每个开关关掉后怎样；
 *   5. 落位、删除、移动、硬山、柱网联动、拖高度；
 *   6. 存档 / 读档：存下来再读回来一模一样，非法文件一律拒收；
 *   7. 导出：整个场景的网格闭合、法线朝外，外廓与比例对得上，STL / OBJ 写出来的文件读回来仍然成立。
 */
'use strict';
const path = require('path');

const HS = require(path.join(__dirname, '..', 'src', 'params.js'));
require(path.join(__dirname, '..', 'src', 'builder.js'));
require(path.join(__dirname, '..', 'src', 'stack.js'));
require(path.join(__dirname, '..', 'src', 'export.js'));

const QUANT = 1e4;        // 顶点合并精度：坐标乘以此值后取整
const GROUND_EPS = 1e-6;
const FUZZ_COUNT = 200;
const SEED = 20261212;
const RIDGE_W_MAX = HS.PARAMS.top.find((d) => d.key === 'ridgeW').max;
const HANG = HS.G.RIDGE_MAX_DROP + RIDGE_W_MAX * HS.G.HIP_EXT; // 脊条端头最多探出檐口下面这么远

const STYLES = {
  单檐: ['stone', 'body', 'dougong', 'top'],
  重檐: ['stone', 'body', 'dougong', 'skirt', 'wood', 'body', 'dougong', 'top'],
  三重檐: ['stone', 'body', 'dougong', 'skirt', 'wood', 'body', 'dougong', 'skirt', 'wood', 'body', 'dougong', 'top'],
  楼阁: ['stone', 'body', 'dougong', 'wood', 'body', 'dougong', 'top'],
  楼阁带腰檐: ['stone', 'body', 'dougong', 'skirt', 'wood', 'body', 'dougong', 'wood', 'body', 'dougong', 'top'],
};

const failures = [];
let checked = 0;
const fail = (where, msg) => failures.push(`${where}: ${msg}`);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const def = (type, key) => HS.PARAMS[type].find((d) => d.key === key);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 搭一摞 ----------

// 放一块：onId 为空落在地面上，否则接到那块体块上面（x、z 是木台基的落点）
function place(scene, onId, type, x, z) {
  const plan = onId == null
    ? HS.planPlacement(scene, { kind: 'ground', x: x || 0, z: z || 0 }, type)
    : HS.planPlacement(scene, { kind: 'block', blockId: onId, x, z }, type);
  if (!plan.ok) { fail('落位', `${type} 接不上：${plan.reason}`); return null; }
  return HS.commitPlacement(scene, plan);
}

// 单链：一块接一块
function build(chain) {
  const scene = HS.createScene();
  let last = place(scene, null, chain[0], 0, 0);
  for (let i = 1; i < chain.length; i++) last = place(scene, last.id, chain[i]);
  return scene;
}

// 在一块斗拱 / 腰檐的顶上再起一串：木台基 → 屋身 → 斗拱 → 顶檐
function addTower(scene, supportId, x, z) {
  const wood = place(scene, supportId, 'wood', x, z);
  if (!wood) return null;
  place(scene, wood.id, 'body');
  place(scene, scene.stacks[0].blocks[scene.stacks[0].blocks.length - 1].id, 'dougong');
  place(scene, scene.stacks[0].blocks[scene.stacks[0].blocks.length - 1].id, 'top');
  return wood;
}

// ---------- 1. 体块定义 ----------

function checkDefs() {
  const types = HS.TYPES.map((t) => t.id);
  for (const type of types) {
    const rule = HS.RULES[type], params = HS.PARAMS[type], td = HS.TYPES.find((t) => t.id === type);
    if (!rule) { fail(`体块 ${type}`, '没有叠放规则'); continue; }
    if (!params) { fail(`体块 ${type}`, '没有参数表'); continue; }
    for (const b of rule.accepts) {
      if (!types.includes(b)) fail(`规则 ${type}`, `上面能接的 ${b} 不是一种体块`);
      else if (!HS.RULES[b].on.includes(type)) fail(`规则 ${type}`, `上面能接 ${b}，但 ${b} 不能放在 ${type} 上`);
    }
    for (const b of rule.on) {
      if (b === 'ground') continue;
      if (!types.includes(b)) fail(`规则 ${type}`, `能放在上面的 ${b} 不是一种体块`);
      else if (!HS.RULES[b].accepts.includes(type)) fail(`规则 ${type}`, `能放在 ${b} 上，但 ${b} 的上面接不了 ${type}`);
    }
    if (rule.multi && rule.on.includes('ground')) fail(`规则 ${type}`, '落在地面上的体块不该允许多块');
    for (const key of td.size) if (!params.some((d) => d.key === key && d.type === 'derived')) fail(`体块 ${type}`, `拖边参数 ${key} 不是尺寸类参数`);
    for (const key of td.out || []) if (!params.some((d) => d.key === key && d.type === 'derived')) fail(`体块 ${type}`, `落位外扩参数 ${key} 不是尺寸类参数`);
    if (!params.some((d) => d.key === td.height && d.type === 'range')) fail(`体块 ${type}`, `高度参数 ${td.height} 不是范围参数`);

    const keys = new Set();
    for (const d of params) {
      const where = `参数 ${type}.${d.key}`;
      if (keys.has(d.key)) fail(where, '键重复');
      keys.add(d.key);
      if (d.type === 'range') {
        if (!(d.min <= d.default && d.default <= d.max)) fail(where, '默认值超出范围');
        if (!(d.step > 0)) fail(where, '步长必须为正');
      } else if (d.type === 'select') {
        if (!d.options.some((o) => o.value === d.default)) fail(where, '默认值不在选项里');
      } else if (d.type === 'bool') {
        if (typeof d.default !== 'boolean') fail(where, '默认值不是布尔值');
      } else if (d.type === 'derived') {
        if (typeof d.get !== 'function' || (!d.readonly && typeof d.set !== 'function')) fail(where, '缺 get / set');
        if (!d.readonly && !(d.min <= d.default && d.default <= d.max && d.step > 0)) fail(where, '范围或默认值不对');
        if (d.bounds && typeof d.bounds !== 'function') fail(where, 'bounds 不是函数');
      } else {
        fail(where, `未知的控件类型 ${d.type}`);
      }
      if (d.after && typeof d.after !== 'function') fail(where, 'after 不是函数');
    }

    // 越界与非法输入要被收回来
    const range = params.find((d) => d.type === 'range'), select = params.find((d) => d.type === 'select'), bool = params.find((d) => d.type === 'bool');
    if (range) {
      if (HS.sanitize(type, Object.assign(HS.defaults(type), { [range.key]: 1e9 }))[range.key] !== range.max) fail(`sanitize ${type}`, '超上限的数值没被夹回');
      if (HS.sanitize(type, Object.assign(HS.defaults(type), { [range.key]: -1e9 }))[range.key] !== range.min) fail(`sanitize ${type}`, '小于下限的数值没被夹回');
    }
    if (select && HS.sanitize(type, Object.assign(HS.defaults(type), { [select.key]: '不存在' }))[select.key] !== select.default) fail(`sanitize ${type}`, '非法枚举没回默认');
    if (bool && HS.sanitize(type, Object.assign(HS.defaults(type), { [bool.key]: 'yes' }))[bool.key] !== bool.default) fail(`sanitize ${type}`, '非布尔值没回默认');
  }

  // 联动关系表：每种合法叠放都有一条边，每条边的两端都是合法叠放，开关是下家自己的开关参数
  const pairs = [];
  for (const a of types) for (const b of HS.RULES[a].accepts) pairs.push(`${a}>${b}`);
  for (const p of pairs) if (!HS.linkBetween(...p.split('>'))) fail('联动表', `${p} 之间没有联动边`);
  for (const l of HS.LINKS) {
    const name = `${l.lower}>${l.upper}`;
    if (!HS.RULES[l.lower].accepts.includes(l.upper)) fail('联动表', `${name} 不是合法叠放`);
    if (!['size', 'top'].includes(l.on)) fail('联动表', `${name} 的 on 不对`);
    if (l.on === 'top' && !HS.TYPES.find((t) => t.id === l.lower).top) fail('联动表', `${name} 跟的是上沿，但下家没有上沿`);
    if (l.downFirst && !HS.RULES[l.upper].multi) fail('联动表', `${name} 写了 downFirst，但上家不是能放多块的体块`);
    if (l.ceil && !l.downFirst) fail('联动表', `${name} 写了 ceil，但没写 downFirst`);
    if (l.floor && l.on !== 'size') fail('联动表', `${name} 写了 floor，但上家跟的不是下家的边长`);
    if (HS.RULES[l.upper].multi && !l.downFirst) fail('联动表', `${name} 的上家能放多块，往下传却没写只认首块`);
    for (const dir of ['up', 'down', 'relay']) {
      const v = l[dir];
      if (v === 'always' || v === 'never') continue;
      if (!HS.PARAMS[l.lower].some((d) => d.key === v && d.type === 'bool')) fail('联动表', `${name} 的 ${dir} 开关 ${v} 不是下家的开关参数`);
    }
  }
}

// ---------- 2. 叠放规则 ----------

// 顶上是什么时，上面能接哪些（独立写一份，不从 HS.RULES 推）
const CAN_GO_ON = {
  ground: ['stone'],
  stone: ['body'],
  body: ['dougong'],
  dougong: ['top', 'skirt', 'wood'],
  skirt: ['wood'],
  wood: ['body'],
  top: [],
};

function checkRules() {
  const types = HS.TYPES.map((t) => t.id);
  for (const type of types) { // 只有石台基能落在地面上
    const plan = HS.planPlacement(HS.createScene(), { kind: 'ground', x: 0, z: 0 }, type);
    if (plan.ok !== CAN_GO_ON.ground.includes(type)) fail('规则', `${type} 落在地面上的判断不对`);
  }
  const empty = HS.createScene();
  if (!HS.canPlaceAnywhere(empty, 'stone') || types.some((t) => t !== 'stone' && HS.canPlaceAnywhere(empty, t))) fail('规则', '空场景里可放的体块判断不对');

  for (const [name, chain] of Object.entries(STYLES)) {
    const scene = HS.createScene();
    let last = place(scene, null, chain[0], 0, 0);
    for (let i = 1; i < chain.length; i++) {
      const top = chain[i - 1];
      for (const other of types) { // 这一步除了样式里的下一块，别的接不接得上要和 CAN_GO_ON 一致
        const plan = HS.planPlacement(scene, { kind: 'block', blockId: last.id }, other);
        if (plan.ok !== CAN_GO_ON[top].includes(other)) fail('规则', `${name} 第 ${i + 1} 块：${other} 接在 ${top} 上判断不对（${plan.reason || '接上了'}）`);
      }
      last = place(scene, last.id, chain[i]);
    }
    if (HS.resolve(scene).stacks[0].blocks.map((r) => r.type).join('>') !== chain.join('>')) fail('规则', `${name} 搭出来的不对`);
  }

  // 同一块斗拱顶上可以放多块木台基；接了木台基的斗拱不能再接别的
  {
    const scene = build(['stone', 'body', 'dougong']);
    const dg = scene.stacks[0].blocks[2].id;
    const plan = (onId, type, x, z) => HS.planPlacement(scene, { kind: 'block', blockId: onId, x, z }, type);
    const w1 = place(scene, dg, 'wood', 0, 0);
    if (!plan(dg, 'wood', 40, 0).ok) fail('规则', '斗拱顶上放不了第二块木台基');
    for (const other of ['top', 'skirt', 'body', 'dougong']) if (plan(dg, other).ok) fail('规则', `斗拱顶上接了木台基后不该还能接 ${other}`);
    place(scene, w1.id, 'body');
    for (const other of types) if (plan(w1.id, other).ok) fail('规则', `木台基上接了屋身后不该还能接 ${other}`);
    if (HS.canPlaceAnywhere(scene, 'top')) fail('规则', '斗拱顶上接了木台基后，场景里不该还能接顶檐');
    if (!HS.canPlaceAnywhere(scene, 'wood')) fail('规则', '斗拱顶上接了木台基后，场景里应该还能再放木台基');
    const w2 = place(scene, dg, 'wood', 40, 0);
    const rs = HS.resolve(scene).stacks[0].blocks;
    if (rs.filter((r) => r.type === 'wood').map((r) => r.first).join() !== 'true,false') fail('规则', '首块木台基的认定不对');
    if (!near(rs[4].cx, 0) || !near(rs[5].cx, w2.pos.x)) fail('规则', '第二块木台基没落在偏移后的位置');
  }

  // 腰檐顶上可以放多块木台基
  {
    const scene = build(['stone', 'body', 'dougong', 'skirt']);
    const skirt = scene.stacks[0].blocks[3].id;
    const plan = (type, x, z) => HS.planPlacement(scene, { kind: 'block', blockId: skirt, x, z }, type);
    place(scene, skirt, 'wood', 0, 0);
    if (!plan('wood', 0, 40).ok) fail('规则', '腰檐顶上放不了第二块木台基');
    for (const other of ['body', 'dougong', 'top', 'skirt']) if (plan(other).ok) fail('规则', `腰檐顶上不该能接 ${other}`);
  }
}

// ---------- 3. 几何 ----------

function meshProblems(positions) {
  const problems = [];
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) { problems.push('坐标含 NaN / Infinity'); break; }
  }
  if (problems.length) return problems;

  const key = (i) => `${Math.round(positions[i] * QUANT)},${Math.round(positions[i + 1] * QUANT)},${Math.round(positions[i + 2] * QUANT)}`;
  const open = new Map(); // 还没被反向边配对的有向边 → 出现次数
  let volume6 = 0;
  for (let t = 0; t < positions.length; t += 9) {
    const k = [key(t), key(t + 3), key(t + 6)];
    for (let e = 0; e < 3; e++) {
      const a = k[e], b = k[(e + 1) % 3];
      const rev = `${b}|${a}`;
      if (open.has(rev)) {
        if (open.get(rev) === 1) open.delete(rev); else open.set(rev, open.get(rev) - 1);
      } else {
        const fwd = `${a}|${b}`;
        open.set(fwd, (open.get(fwd) || 0) + 1);
      }
    }
    const ax = positions[t], ay = positions[t + 1], az = positions[t + 2];
    const bx = positions[t + 3], by = positions[t + 4], bz = positions[t + 5];
    const cx = positions[t + 6], cy = positions[t + 7], cz = positions[t + 8];
    volume6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  if (open.size) problems.push(`网格不闭合或绕向不一致：${open.size} 条有向边没配上反向边`);
  if (!(volume6 > 0)) problems.push(`体积不为正（${(volume6 / 6).toFixed(3)}），法线朝里了`);
  return problems;
}

function checkScene(label, scene) {
  checked++;
  for (const st of HS.resolve(scene).stacks) {
    const woods = new Map(); // 支撑它的斗拱 / 腰檐 → 那块顶面上的木台基
    for (const r of st.blocks) if (r.type === 'wood') woods.set(r.below, (woods.get(r.below) || []).concat(r));
    for (const r of st.blocks) {
      const where = `${label} / ${HS.typeLabel(r.type)}#${r.id}`;
      const prev = r.below;
      if (!prev) {
        if (r.type !== 'stone') fail(where, '这一摞不是从石台基起的');
        if (Math.abs(r.y0) > GROUND_EPS) fail(where, '底面不在地面上');
      } else {
        if (!near(r.y0, prev.y1)) fail(where, `底面 ${r.y0} 没接在下面那块顶面 ${prev.y1} 上`);
        if (!HS.RULES[r.type].on.includes(prev.type)) fail(where, '叠放不合法');
        if (!prev.above) fail(where, '下家没有记下上家');
        if (prev.type === 'wood' && (r.cx !== prev.cx || r.cz !== prev.cz)) fail(where, '没跟着下面木台基的中心');
      }
      if (r.w < 2 * HS.G.MIN_HALF - GROUND_EPS || r.d < 2 * HS.G.MIN_HALF - GROUND_EPS) fail(where, `边长过小 ${r.w} × ${r.d}`);
      if (r.top && (r.top.w < 2 * HS.G.MIN_HALF - GROUND_EPS || r.top.d < 2 * HS.G.MIN_HALF - GROUND_EPS)) fail(where, `上沿过小 ${r.top.w} × ${r.top.d}`);
      if (r.type === 'dougong' && prev && (r.w < prev.w - GROUND_EPS || r.d < prev.d - GROUND_EPS)) fail(where, `斗拱顶边 ${r.w} × ${r.d} 比底面 ${prev.w} × ${prev.d} 还小`);
      if (r.type === 'wood') {
        const top = HS.linkBetween(prev.type, 'wood').on === 'top' ? prev.top : prev;
        const reach = (t, s) => (r.first ? Math.max(0, (t - s) / 2) : (t + s) / 2); // 中心最多能偏多少
        if (Math.abs(r.cx - prev.cx) > reach(top.w, r.w) + GROUND_EPS || Math.abs(r.cz - prev.cz) > reach(top.d, r.d) + GROUND_EPS) fail(where, '木台基超出了顶面的允许范围');
        if (r.first && (r.w > top.w + GROUND_EPS || r.d > top.d + GROUND_EPS)) fail(where, '首块木台基探出了顶面');
        if (r.first !== (woods.get(prev)[0] === r)) fail(where, '首块木台基的认定不对');
      }

      const built = HS.buildBlock(r);
      if (!built.parts.length) fail(where, '没有几何');
      let lo = Infinity, hi = -Infinity;
      for (const part of built.parts) {
        for (const msg of meshProblems(part.positions)) fail(`${where} / ${HS.KINDS[part.kind].label}`, msg);
        for (let i = 1; i < part.positions.length; i += 3) { lo = Math.min(lo, part.positions[i]); hi = Math.max(hi, part.positions[i]); }
      }
      const hasRidge = built.parts.some((x) => x.kind === 'ridge');
      const hang = r.type === 'top' || r.type === 'skirt' ? (hasRidge ? HANG : 0) : 0; // 脊条端头会探出檐口下面一点
      // 顶点是 32 位浮点，叠得高了会有几微米的舍入
      const eps = 1e-5 * Math.max(1, r.y1);
      if (lo < r.y0 - hang - eps) fail(where, `几何比底面还低（${lo} < ${r.y0}）`);
      if (r.type !== 'top' && r.type !== 'skirt' && hi > r.y1 + eps) fail(where, `几何比顶面还高（${hi} > ${r.y1}）`); // 檐和脊本来就高出屋面
      const ring = built.ring;
      if (!(ring.hx > 0 && ring.hz > 0 && ring.y >= r.y0 - GROUND_EPS && ring.y <= r.y1 + GROUND_EPS)) fail(where, '边线环不在体块上');
    }
  }
}

// 把场景里每个体块的每个参数都设一遍：pick(lo, hi) 给出取值
function vary(scene, pick) {
  for (const stack of scene.stacks) {
    for (const block of stack.blocks) {
      for (const d of HS.PARAMS[block.type]) {
        if (d.type === 'range' || (d.type === 'derived' && !d.readonly)) HS.setParam(scene, block.id, d.key, pick(d.min, d.max));
        else if (d.type === 'select') HS.setParam(scene, block.id, d.key, d.options[Math.floor(pick(0, d.options.length - 0.001))].value);
        else if (d.type === 'bool') HS.setParam(scene, block.id, d.key, pick(0, 1) < 0.5);
      }
    }
  }
}

// 这种样式里再放一块木台基的位置：楼阁放在斗拱顶上，别的带腰檐的样式放在第一层腰檐顶上
function extraTower(scene, name) {
  const blocks = scene.stacks[0].blocks;
  if (name === '楼阁') return addTower(scene, blocks[2].id, 40, 0);
  if (blocks[3] && blocks[3].type === 'skirt') return addTower(scene, blocks[3].id, 0, 40);
  return null;
}

function checkGeometry() {
  for (const [name, chain] of Object.entries(STYLES)) {
    for (const roof of HS.ROOF_TYPES) { // 每类屋顶
      const scene = build(chain);
      for (const block of scene.stacks[0].blocks) if (block.type === 'top') HS.setParam(scene, block.id, 'roofType', roof.value);
      checkScene(`${name} / ${roof.label} / 默认`, scene);
    }
    const minScene = build(chain);
    vary(minScene, (lo) => lo);
    checkScene(`${name} / 全取最小`, minScene);
    const maxScene = build(chain);
    vary(maxScene, (lo, hi) => hi);
    checkScene(`${name} / 全取最大`, maxScene);
  }

  const rand = rng(SEED);
  const names = Object.keys(STYLES);
  for (let n = 0; n < FUZZ_COUNT; n++) {
    const name = names[n % names.length];
    const scene = build(STYLES[name]);
    if (n % 2) extraTower(scene, name); // 隔一份在顶面上再起一串（多块木台基）
    vary(scene, (lo, hi) => lo + rand() * (hi - lo));
    checkScene(`随机 #${n + 1} / ${name}`, scene);
  }
}

// ---------- 4. 联动（按关系表逐条验） ----------

function checkPropagation() {
  // 每块的边长（w, d）、上沿（tw, td；没有上沿的记 0）和平面中心（cx, cz）
  const dims = (scene) => HS.resolve(scene).stacks[0].blocks.map((r) => ({ w: r.w, d: r.d, tw: r.top ? r.top.w : 0, td: r.top ? r.top.d : 0, cx: r.cx, cz: r.cz }));
  const moved = (b, a, i, dw, dd, what, tw = 0, td = 0) => {
    const g = (k) => a[i][k] - b[i][k];
    if (!near(g('w'), dw) || !near(g('d'), dd) || !near(g('tw'), tw) || !near(g('td'), td)) {
      fail('联动', `${what}：第 ${i + 1} 块应变化 边长 (${dw}, ${dd})、上沿 (${tw}, ${td})，实际 边长 (${g('w').toFixed(3)}, ${g('d').toFixed(3)})、上沿 (${g('tw').toFixed(3)}, ${g('td').toFixed(3)})`);
    }
  };
  const still = (b, a, i, what) => moved(b, a, i, 0, 0, what);
  const stillAll = (b, a, what) => b.forEach((_, i) => still(b, a, i, what));
  const each = (list, fn) => list.forEach(fn);
  const at = (a, i, cx, cz, what) => {
    if (!near(a[i].cx, cx) || !near(a[i].cz, cz)) fail('联动', `${what}：第 ${i + 1} 块应在 (${cx}, ${cz})，实际 (${a[i].cx.toFixed(3)}, ${a[i].cz.toFixed(3)})`);
  };

  // 楼阁：石台基 屋身 斗拱 木台基 屋身 斗拱 顶檐
  {
    const scene = build(STYLES.楼阁), id = (i) => scene.stacks[0].blocks[i].id;
    let before = dims(scene);

    // 石台基关掉跟随：下层屋身变，石台基不动；木台基开着跟随，变化一路传到顶
    HS.setParam(scene, id(0), 'follow', false);
    stillAll(before, dims(scene), '石台基关掉跟随');
    HS.setParam(scene, id(1), 'bodyW', before[1].w + 2);
    HS.setParam(scene, id(1), 'bodyD', before[1].d + 1);
    let after = dims(scene);
    still(before, after, 0, '下层屋身变，石台基没开跟随');
    each([1, 2, 3, 4, 5, 6], (i) => moved(before, after, i, 2, 1, '下层屋身变，木台基开着跟随，整摞跟着'));

    // 拖石台基的边（没开跟随）：只动自己
    before = dims(scene);
    HS.edgeDrag(scene, id(0), 'x', 0.5);
    after = dims(scene);
    moved(before, after, 0, 1, 0, '拖石台基的边（没开跟随）');
    each([1, 2, 3, 4, 5, 6], (i) => still(before, after, i, '拖石台基的边（没开跟随），上面不动'));

    // 石台基开着跟随：拖它的边，整摞跟着变，出沿不变
    before = dims(scene);
    HS.setParam(scene, id(0), 'follow', true);
    stillAll(before, dims(scene), '石台基打开跟随');
    const margin = HS.paramValue(scene, id(0), 'marginX');
    HS.edgeDrag(scene, id(0), 'x', 0.5);
    after = dims(scene);
    each([0, 1, 2, 3, 4, 5, 6], (i) => moved(before, after, i, 1, 0, '拖石台基的边（开着跟随），整摞跟着'));
    if (!near(HS.paramValue(scene, id(0), 'marginX'), margin)) fail('联动', '拖石台基的边（开着跟随），出沿变了');

    // 木台基关掉跟随：下层屋身变，到木台基为止；上层屋身变，木台基不动
    before = dims(scene);
    HS.setParam(scene, id(3), 'follow', false);
    stillAll(before, dims(scene), '木台基关掉跟随');
    HS.setParam(scene, id(1), 'bodyW', before[1].w + 2);
    HS.setParam(scene, id(1), 'bodyD', before[1].d + 1);
    after = dims(scene);
    each([0, 1, 2, 3], (i) => moved(before, after, i, 2, 1, '下层屋身变，木台基没开跟随，到木台基为止'));
    each([4, 5, 6], (i) => still(before, after, i, '下层屋身变，木台基没开跟随，上层不动'));

    before = dims(scene);
    HS.setParam(scene, id(4), 'bodyW', before[4].w + 1);
    HS.setParam(scene, id(4), 'bodyD', before[4].d + 2);
    after = dims(scene);
    still(before, after, 3, '上层屋身变，木台基没开跟随');
    moved(before, after, 4, 1, 2, '上层屋身变');
    moved(before, after, 5, 1, 2, '上层屋身变，上层斗拱跟着');
    moved(before, after, 6, 1, 2, '上层屋身变，顶檐跟着');
    still(before, after, 1, '上层屋身变，下层屋身不跟');
    still(before, after, 0, '上层屋身变，石台基不跟');

    // 拖木台基的边（没开跟随）：木台基和它下面的斗拱顶边跟着变，别的都不动
    before = dims(scene);
    HS.edgeDrag(scene, id(3), 'z', 0.3);
    after = dims(scene);
    moved(before, after, 3, 0, 0.6, '拖木台基的边（没开跟随）');
    moved(before, after, 2, 0, 0.6, '拖木台基的边（没开跟随），斗拱顶边跟着');
    each([0, 1, 4, 5, 6], (i) => still(before, after, i, '拖木台基的边（没开跟随），别的不动'));

    // 木台基开着跟随：拖它的边，上层屋身及其上跟着；下层屋身、石台基不动
    before = dims(scene);
    HS.setParam(scene, id(3), 'follow', true);
    stillAll(before, dims(scene), '木台基打开跟随');
    HS.edgeDrag(scene, id(3), 'z', 0.3);
    after = dims(scene);
    moved(before, after, 3, 0, 0.6, '拖木台基的边（开着跟随）');
    moved(before, after, 2, 0, 0.6, '拖木台基的边（开着跟随），斗拱顶边跟着');
    each([4, 5, 6], (i) => moved(before, after, i, 0, 0.6, '拖木台基的边（开着跟随），上层跟着'));
    still(before, after, 0, '拖木台基的边（开着跟随），石台基不跟');
    still(before, after, 1, '拖木台基的边（开着跟随），下层屋身不跟');

    // 改木台基的「出挑」（相对下面的斗拱顶）：只动木台基自己，斗拱顶边不动；上层按木台基的开关跟
    before = dims(scene);
    HS.setParam(scene, id(3), 'outX', -0.5);
    after = dims(scene);
    moved(before, after, 3, -1, 0, '改木台基的出挑');
    still(before, after, 2, '改木台基的出挑，斗拱顶边不动');
    each([4, 5, 6], (i) => moved(before, after, i, -1, 0, '改木台基的出挑，木台基开着跟随，上层跟着'));
    still(before, after, 1, '改木台基的出挑，下层屋身不动');
    // 首块木台基不能探出顶面：出挑往正方向改不动
    if (HS.paramValue(scene, id(3), 'outX') > 0 || HS.paramState(scene, id(3), 'outX').max !== 0) fail('联动', '首块木台基的出挑上限不是 0');
    HS.setParam(scene, id(3), 'outX', 1);
    if (HS.paramValue(scene, id(3), 'outX') !== 0 || !near(HS.resolve(scene).stacks[0].blocks[3].w, HS.resolve(scene).stacks[0].blocks[2].w)) fail('联动', '首块木台基的出挑能调到探出顶面');

    // 改木台基的「上层出挑」（相对上层屋身）：上层屋身不动，斗拱顶边跟着；首块不得超出顶面
    before = dims(scene);
    HS.setParam(scene, id(3), 'upX', HS.paramValue(scene, id(3), 'upX') - 0.5);
    after = dims(scene);
    moved(before, after, 3, -1, 0, '改木台基的上层出挑');
    still(before, after, 4, '改木台基的上层出挑，上层屋身不动');
    moved(before, after, 2, -1, 0, '改木台基的上层出挑，斗拱顶边跟着');
    before = dims(scene);
    HS.setParam(scene, id(3), 'upX', 5);
    after = dims(scene);
    still(before, after, 3, '首块木台基的上层出挑超限时不该动');
    if (!near(after[3].w, after[2].w)) fail('联动', '首块木台基超出了它坐的顶面');

    // 拖斗拱的边：木台基跟着；木台基开着跟随，上层跟着；下层屋身不动
    before = dims(scene);
    HS.edgeDrag(scene, id(2), 'x', 0.2);
    after = dims(scene);
    each([2, 3, 4, 5, 6], (i) => moved(before, after, i, 0.4, 0, '拖斗拱的边，木台基开着跟随，上面一路跟着'));
    still(before, after, 0, '拖斗拱的边，石台基不跟');
    still(before, after, 1, '拖斗拱的边，下层屋身不跟');

    // 拖顶檐的边：只动顶檐
    before = dims(scene);
    HS.edgeDrag(scene, id(6), 'x', 0.4);
    after = dims(scene);
    moved(before, after, 6, 0.8, 0, '拖顶檐的边');
    still(before, after, 5, '拖顶檐的边，斗拱不动');
  }

  // 上层屋身变：木台基跟着，木台基正下方的斗拱顶边也跟着（只到这一块）
  {
    const scene = build(STYLES.楼阁), id = (i) => scene.stacks[0].blocks[i].id;
    let before = dims(scene);
    HS.setParam(scene, id(4), 'bodyW', before[4].w - 1);
    HS.setParam(scene, id(4), 'bodyD', before[4].d - 1);
    let after = dims(scene);
    each([2, 3, 4, 5, 6], (i) => moved(before, after, i, -1, -1, '上层屋身变，木台基和它下面的斗拱顶边跟着'));
    each([0, 1], (i) => still(before, after, i, '上层屋身变，下层屋身和石台基不动'));
    if (!near(HS.paramValue(scene, id(3), 'outX'), 0) || !near(HS.paramValue(scene, id(3), 'outZ'), 0)) fail('联动', '上层屋身变，木台基对斗拱的出挑变了');
    if (after[2].w < after[1].w || after[2].d < after[1].d) fail('联动', '上层屋身变，斗拱顶边收到了比底面还小');

    // 斗拱顶边收到和底面一样大就停：整组一起停，木台基、屋身都停在极限处，出挑不变
    before = dims(scene);
    const up = HS.paramValue(scene, id(3), 'upX');
    HS.setParam(scene, id(4), 'bodyW', 3);
    HS.setParam(scene, id(4), 'bodyD', 3);
    after = dims(scene);
    const dw = after[1].w - before[2].w, dd = after[1].d - before[2].d; // 斗拱顶边还能收多少
    if (!near(after[2].w, after[1].w) || !near(after[2].d, after[1].d)) fail('联动', '斗拱顶边没收到底面那么大');
    each([2, 3, 4, 5, 6], (i) => moved(before, after, i, dw, dd, '斗拱收到极限，整组一起停'));
    if (!near(HS.paramValue(scene, id(3), 'outX'), 0) || !near(HS.paramValue(scene, id(3), 'upX'), up)) fail('联动', '整组一起停时出挑变了');

    // 往回拖：一起变大
    before = dims(scene);
    HS.edgeDrag(scene, id(4), 'x', 0.5);
    after = dims(scene);
    each([2, 3, 4, 5, 6], (i) => moved(before, after, i, 1, 0, '从极限往回拖，整组一起变大'));
  }

  // 重檐：石台基 屋身 斗拱 腰檐 木台基 屋身 斗拱 顶檐
  {
    const scene = build(STYLES.重檐), id = (i) => scene.stacks[0].blocks[i].id;
    const run2 = 2 * HS.G.SKIRT_RUN_RATIO; // 腰檐加高 1 米，上沿每边多收这么多
    let before = dims(scene);

    // 下层屋身变：腰檐、木台基跟着；腰檐开关和木台基开关都默认开，变化一路传到顶
    HS.setParam(scene, id(1), 'bodyW', before[1].w + 2);
    HS.setParam(scene, id(1), 'bodyD', before[1].d + 1);
    let after = dims(scene);
    each([0, 1, 2, 3, 4, 5, 6, 7], (i) => moved(before, after, i, 2, 1, '下层屋身变，两个开关都开着，整摞跟着', i === 3 ? 2 : 0, i === 3 ? 1 : 0));

    // 关掉腰檐开关：下层屋身变，到木台基为止
    before = dims(scene);
    HS.setParam(scene, id(3), 'linkWood', false);
    stillAll(before, dims(scene), '腰檐关掉与木台基联动');
    HS.setParam(scene, id(1), 'bodyW', before[1].w + 1);
    HS.setParam(scene, id(1), 'bodyD', before[1].d + 1);
    after = dims(scene);
    each([0, 1, 2, 3, 4], (i) => moved(before, after, i, 1, 1, '下层屋身变，腰檐开关关着，到木台基为止', i === 3 ? 1 : 0, i === 3 ? 1 : 0));
    each([5, 6, 7], (i) => still(before, after, i, '下层屋身变，腰檐开关关着，上层不动'));

    // 上层屋身变（腰檐开关关）：木台基跟着，腰檐上沿不跟
    before = dims(scene);
    HS.setParam(scene, id(5), 'bodyW', before[5].w - 2);
    after = dims(scene);
    each([4, 5, 6, 7], (i) => moved(before, after, i, -2, 0, '上层屋身变，腰檐开关关着，木台基和上层跟着'));
    each([0, 1, 2, 3], (i) => still(before, after, i, '上层屋身变，腰檐开关关着，腰檐上沿和下层不动'));

    // 上层屋身变大（腰檐开关关）：木台基涨到与上沿齐平就停，屋身也一起停
    before = dims(scene);
    HS.setParam(scene, id(5), 'bodyW', before[5].w + 5);
    after = dims(scene);
    const room = before[3].tw - before[4].w; // 木台基还能涨多少才与上沿齐平
    each([4, 5, 6, 7], (i) => moved(before, after, i, room, 0, '腰檐开关关着，上层屋身变大：木台基涨到与上沿齐平就停，整组一起停'));
    each([0, 1, 2, 3], (i) => still(before, after, i, '腰檐开关关着，上层屋身变大：腰檐上沿和下层不动'));

    // 拖腰檐的边（开关关）：木台基跟着，上层不跟，斗拱不动
    before = dims(scene);
    HS.edgeDrag(scene, id(3), 'x', 0.5);
    after = dims(scene);
    moved(before, after, 3, 1, 0, '拖腰檐的边（开关关）', 1, 0);
    moved(before, after, 4, 1, 0, '拖腰檐的边（开关关），木台基跟着');
    each([0, 1, 2, 5, 6, 7], (i) => still(before, after, i, '拖腰檐的边（开关关），别的不动'));

    // 腰檐加高（开关关）：上沿内收，木台基跟着，上层不跟
    before = dims(scene);
    HS.setParam(scene, id(3), 'skirtH', HS.paramValue(scene, id(3), 'skirtH') + 1);
    after = dims(scene);
    moved(before, after, 3, 0, 0, '腰檐加高，檐口不变、上沿内收', -run2, -run2);
    moved(before, after, 4, -run2, -run2, '腰檐加高，木台基跟着');
    each([0, 1, 2, 5, 6, 7], (i) => still(before, after, i, '腰檐加高，别的不动'));

    // 拖木台基的边往里（腰檐开关关）：腰檐上沿不动；木台基自己开着跟随上层跟着
    before = dims(scene);
    HS.edgeDrag(scene, id(4), 'x', -0.3);
    after = dims(scene);
    moved(before, after, 4, -0.6, 0, '拖木台基的边往里（腰檐开关关）');
    each([5, 6, 7], (i) => moved(before, after, i, -0.6, 0, '拖木台基的边往里（腰檐开关关），木台基开着跟随，上层跟着'));
    each([0, 1, 2, 3], (i) => still(before, after, i, '拖木台基的边往里（腰檐开关关），下层和腰檐上沿不动'));

    // 拖木台基的边往外（腰檐开关关）：涨到与上沿齐平就停，上层也一起停
    before = dims(scene);
    HS.edgeDrag(scene, id(4), 'x', 1);
    after = dims(scene);
    const room2 = before[3].tw - before[4].w; // 木台基还能涨多少才与上沿齐平
    each([4, 5, 6, 7], (i) => moved(before, after, i, room2, 0, '拖木台基的边往外（腰檐开关关）：涨到与上沿齐平就停'));
    each([0, 1, 2, 3], (i) => still(before, after, i, '拖木台基的边往外（腰檐开关关）：腰檐上沿和下层不动'));

    // 打开腰檐开关：拖木台基的边，腰檐上沿跟着；上层跟着
    before = dims(scene);
    HS.setParam(scene, id(3), 'linkWood', true);
    stillAll(before, dims(scene), '腰檐打开与木台基联动');
    HS.edgeDrag(scene, id(4), 'x', 0.3);
    after = dims(scene);
    moved(before, after, 4, 0.6, 0, '拖木台基的边（腰檐开关开）');
    moved(before, after, 3, 0, 0, '拖木台基的边（腰檐开关开），腰檐上沿跟着', 0.6, 0);
    each([5, 6, 7], (i) => moved(before, after, i, 0.6, 0, '拖木台基的边（腰檐开关开），上层跟着'));
    each([0, 1, 2], (i) => still(before, after, i, '拖木台基的边（腰檐开关开），下层不动'));

    // 拖斗拱的边：腰檐、木台基、上层都跟着（两个开关都开）
    before = dims(scene);
    HS.edgeDrag(scene, id(2), 'x', 0.2);
    after = dims(scene);
    each([2, 3, 4, 5, 6, 7], (i) => moved(before, after, i, 0.4, 0, '拖斗拱的边，两个开关都开着，上面一路跟着', i === 3 ? 0.4 : 0, 0));
    still(before, after, 0, '拖斗拱的边，石台基不跟');
    still(before, after, 1, '拖斗拱的边，下层屋身不跟');
  }

  // 上层屋身变：木台基跟着，腰檐的上沿也跟着；檐口、斗拱、下层不动
  {
    const scene = build(STYLES.重檐), id = (i) => scene.stacks[0].blocks[i].id;
    const before = dims(scene);
    HS.setParam(scene, id(5), 'bodyW', before[5].w - 2);
    HS.setParam(scene, id(5), 'bodyD', before[5].d - 1);
    const after = dims(scene);
    each([4, 5, 6, 7], (i) => moved(before, after, i, -2, -1, '上层屋身变，木台基跟着'));
    moved(before, after, 3, 0, 0, '上层屋身变，腰檐上沿跟着、檐口不动', -2, -1);
    each([0, 1, 2], (i) => still(before, after, i, '上层屋身变，斗拱和下层不动'));
  }

  // 多块木台基：只有首块往下传；其它块中心按比例跟着顶面挪、大小不动
  {
    // 楼阁的斗拱顶上再起一串：0 石 1 屋 2 斗 3 木① 4 屋① 5 斗① 6 顶① 7 木② 8 屋② 9 斗② 10 顶②
    const fresh = () => {
      const scene = build(STYLES.楼阁);
      addTower(scene, scene.stacks[0].blocks[2].id, 40, 0);
      return scene;
    };
    const idOf = (scene) => (i) => scene.stacks[0].blocks[i].id;

    // 第二串的屋身变：只动第二串，斗拱顶和第一串都不动
    let scene = fresh(), id = idOf(scene), before = dims(scene);
    if (!near(before[7].cx, (before[2].w + before[7].w) / 2)) fail('联动', '第二块木台基没停在贴着顶面的最远处');
    each([8, 9, 10], (i) => at(before, i, before[7].cx, 0, '第二串跟着第二块木台基偏移'));
    HS.setParam(scene, id(8), 'bodyW', before[8].w - 3);
    let after = dims(scene);
    each([7, 8, 9, 10], (i) => moved(before, after, i, -3, 0, '第二串屋身变，第二串跟着'));
    each([0, 1, 2, 3, 4, 5, 6], (i) => still(before, after, i, '第二串屋身变，斗拱顶和第一串不动'));

    // 第一串的屋身变：首块木台基、斗拱顶跟着；第二串大小不动，中心按比例挪
    scene = fresh(); id = idOf(scene); before = dims(scene);
    HS.setParam(scene, id(4), 'bodyW', before[4].w - 1);
    after = dims(scene);
    each([2, 3, 4, 5, 6], (i) => moved(before, after, i, -1, 0, '第一串屋身变，首块木台基和斗拱顶跟着'));
    each([0, 1], (i) => still(before, after, i, '第一串屋身变，下层不动'));
    each([7, 8, 9, 10], (i) => still(before, after, i, '第一串屋身变，第二串大小不动'));
    each([7, 8, 9, 10], (i) => at(after, i, before[7].cx * after[2].w / before[2].w, 0, '第二块木台基中心按比例挪'));

    // 斗拱顶收到极限：整组一起停，第二块木台基中心按比例挪
    scene = fresh(); id = idOf(scene); before = dims(scene);
    HS.setParam(scene, id(4), 'bodyW', 3);
    after = dims(scene);
    if (!near(after[2].w, after[1].w)) fail('联动', '斗拱顶边没收到底面那么大');
    each([2, 3, 4, 5, 6], (i) => moved(before, after, i, after[1].w - before[2].w, 0, '第一串屋身缩到极限，整组一起停'));
    each([7, 8, 9, 10], (i) => still(before, after, i, '第一串屋身缩到极限，第二串大小不动'));
    each([7, 8, 9, 10], (i) => at(after, i, before[7].cx * after[2].w / before[2].w, 0, '第二块木台基中心按比例挪'));

    // 下层屋身变：斗拱顶、首块木台基、第一串跟着；第二块木台基中心按比例挪，挪过头就停在贴着顶面的最远处
    scene = fresh(); id = idOf(scene); before = dims(scene);
    HS.setParam(scene, id(1), 'bodyW', before[1].w + 2);
    after = dims(scene);
    each([1, 2, 3, 4, 5, 6], (i) => moved(before, after, i, 2, 0, '下层屋身变，斗拱顶和第一串跟着'));
    each([7, 8, 9, 10], (i) => still(before, after, i, '下层屋身变，第二串大小不动'));
    each([7, 8, 9, 10], (i) => at(after, i, (after[2].w + after[7].w) / 2, 0, '第二块木台基停在贴着顶面的最远处'));

    // 拖首块木台基的边：斗拱顶跟着，第二块木台基跟着挪；拖第二块的边：只动第二串
    scene = fresh(); id = idOf(scene); before = dims(scene);
    HS.edgeDrag(scene, id(3), 'x', 0.5);
    after = dims(scene);
    each([2, 3, 4, 5, 6], (i) => moved(before, after, i, 1, 0, '拖首块木台基的边，斗拱顶和第一串跟着'));
    each([7, 8, 9, 10], (i) => at(after, i, (after[2].w + after[7].w) / 2, 0, '第二块木台基停在贴着顶面的最远处'));
    before = dims(scene);
    HS.edgeDrag(scene, id(7), 'x', 0.5);
    after = dims(scene);
    each([7, 8, 9, 10], (i) => moved(before, after, i, 1, 0, '拖第二块木台基的边，第二串跟着'));
    each([0, 1, 2, 3, 4, 5, 6], (i) => still(before, after, i, '拖第二块木台基的边，斗拱顶和第一串不动'));
    each([7, 8, 9, 10], (i) => at(after, i, before[7].cx, 0, '拖第二块木台基的边，它的位置不动'));

    // 首块木台基的出挑有上限（不能探出顶面），第二块不显示出挑
    scene = fresh(); id = idOf(scene);
    if (HS.paramState(scene, id(7), 'outX').visible) fail('联动', '第二块木台基不该显示出挑');
    if (HS.paramState(scene, id(3), 'outX').max !== 0) fail('联动', '首块木台基的出挑上限不是 0');

    // 腰檐顶上放两块：首块木台基变，腰檐上沿跟着；第二块中心按比例挪
    const skirtScene = build(['stone', 'body', 'dougong', 'skirt']);
    addTower(skirtScene, skirtScene.stacks[0].blocks[3].id, 0, 0);
    addTower(skirtScene, skirtScene.stacks[0].blocks[3].id, 0, 40);
    // 0 石 1 屋 2 斗 3 腰檐 4 木① 5 屋① 6 斗① 7 顶① 8 木② 9 屋② 10 斗② 11 顶②
    const sid = idOf(skirtScene);
    before = dims(skirtScene);
    HS.setParam(skirtScene, sid(5), 'bodyD', before[5].d - 1);
    after = dims(skirtScene);
    each([4, 5, 6, 7], (i) => moved(before, after, i, 0, -1, '腰檐顶上第一串屋身变，首块木台基跟着'));
    moved(before, after, 3, 0, 0, '腰檐顶上第一串屋身变，腰檐上沿跟着、檐口不动', 0, -1);
    each([8, 9, 10, 11], (i) => still(before, after, i, '腰檐顶上第一串屋身变，第二串大小不动'));
    each([8, 9, 10, 11], (i) => at(after, i, 0, before[8].cz * after[3].td / before[3].td, '腰檐顶上第二块木台基中心按比例挪'));
    before = dims(skirtScene);
    HS.setParam(skirtScene, sid(9), 'bodyD', before[9].d - 1);
    after = dims(skirtScene);
    each([8, 9, 10, 11], (i) => moved(before, after, i, 0, -1, '腰檐顶上第二串屋身变，第二串跟着'));
    each([0, 1, 2, 3, 4, 5, 6, 7], (i) => still(before, after, i, '腰檐顶上第二串屋身变，腰檐上沿和第一串不动'));
  }

  // 拖边不越界
  {
    const scene = build(STYLES.单檐), id = (i) => scene.stacks[0].blocks[i].id;
    HS.edgeDrag(scene, id(1), 'x', 100);
    if (HS.paramValue(scene, id(1), 'bodyW') !== def('body', 'bodyW').max) fail('拖边', '屋身拖到最宽没停在上限');
    HS.edgeDrag(scene, id(1), 'x', -100);
    if (HS.paramValue(scene, id(1), 'bodyW') !== def('body', 'bodyW').min) fail('拖边', '屋身拖到最窄没停在下限');
    HS.edgeDrag(scene, id(2), 'x', 100);
    if (HS.paramValue(scene, id(2), 'outX') !== def('dougong', 'outX').max) fail('拖边', '斗拱出挑拖到最大没停在上限');
    HS.edgeDrag(scene, id(2), 'x', -100);
    if (HS.paramValue(scene, id(2), 'outX') !== def('dougong', 'outX').min) fail('拖边', '斗拱出挑拖到最小没停在下限');
  }
}

// ---------- 5. 落位、删除、移动、硬山、柱网、拖高度 ----------

function checkEdits() {
  // 落位：屋身按石台基留出默认出沿，石台基不跳
  {
    const scene = HS.createScene();
    const stone = place(scene, null, 'stone', 1, 2);
    const before = HS.resolve(scene).stacks[0].blocks[0];
    const body = place(scene, stone.id, 'body');
    const st = HS.resolve(scene).stacks[0], rs = st.blocks;
    if (!near(rs[0].w, before.w) || !near(rs[0].d, before.d)) fail('落位', '屋身放上去，石台基跟着跳了');
    if (!near(rs[1].w, before.w - 2 * def('stone', 'marginX').default) || !near(rs[1].d, before.d - 2 * def('stone', 'marginZ').default)) fail('落位', '屋身没按默认出沿落在石台基上');
    if (!near(rs[0].y1, rs[1].y0) || !near(rs[0].y0, 0)) fail('落位', '屋身没坐在石台基顶面上');
    if (!near(st.x, 1) || !near(st.z, 2)) fail('落位', '这一摞没落在指定位置');
    if (stone.id === body.id) fail('落位', '体块 id 重复');
    const m = def('stone', 'marginX');
    if (!near(HS.paramValue(scene, stone.id, 'marginX'), m.default) || !HS.paramState(scene, stone.id, 'marginX').visible || !HS.paramState(scene, stone.id, 'w').visible) fail('落位', '石台基跟随屋身时没显示出沿和面阔');

    // 联动时：改出沿只动石台基；改石台基自己的面阔，上方屋身跟着
    const bodyW = rs[1].w;
    HS.setParam(scene, stone.id, 'marginX', 2.5);
    let now = HS.resolve(scene).stacks[0].blocks;
    if (!near(now[0].w, before.w + 2) || !near(now[1].w, bodyW)) fail('联动', '改出沿应只动石台基');
    HS.setParam(scene, stone.id, 'w', now[0].w + 1);
    now = HS.resolve(scene).stacks[0].blocks;
    if (!near(now[0].w, before.w + 3) || !near(now[1].w, bodyW + 1)) fail('联动', '改石台基的面阔，上方屋身应跟着');
  }

  // 上层屋身：比下层屋身每边收进；木台基与下面那块被跟的量齐平
  {
    const scene = build(STYLES.楼阁), rs = HS.resolve(scene).stacks[0].blocks;
    const inset = HS.G.UPPER_INSET;
    if (!near(rs[4].w, rs[1].w - 2 * inset) || !near(rs[4].d, rs[1].d - 2 * inset)) fail('落位', '上层屋身没按默认收进落在木台基上');
    if (rs[4].w > rs[3].w + GROUND_EPS || rs[4].d > rs[3].d + GROUND_EPS) fail('落位', '上层屋身比木台基还大');
    if (!near(rs[3].w, rs[2].w) || !near(rs[3].d, rs[2].d)) fail('落位', '木台基没和下面的斗拱顶边齐平');
    const chong = HS.resolve(build(STYLES.重檐)).stacks[0].blocks;
    if (!near(chong[4].w, chong[3].top.w) || !near(chong[4].d, chong[3].top.d)) fail('落位', '木台基没和下面的腰檐上沿齐平');
  }

  // 多块木台基的落位：首块铺满顶面、整块在顶面内；第二块及以后默认和屋身一样大，落在落点处，可以和别的木台基重叠；
  // 可以整块在顶面外，但最远贴着顶面
  {
    const scene = build(['stone', 'body', 'dougong']);
    const dg = scene.stacks[0].blocks[2].id, st = HS.resolve(scene).stacks[0], top = st.blocks[2];
    const w1 = place(scene, dg, 'wood', 5, -4);
    if (!near(w1.pos.x, 0) || !near(w1.pos.z, 0)) fail('落位', '首块木台基没落在顶面内');
    if (!near(w1.size.w, top.w) || !near(w1.size.d, top.d)) fail('落位', '首块木台基没铺满顶面');
    const bodySize = HS.planPlacement(scene, { kind: 'block', blockId: w1.id }, 'body'); // 屋身放在首块木台基上的默认大小
    const onTop = HS.planPlacement(scene, { kind: 'block', blockId: dg, x: 1, z: 0 }, 'wood');
    if (!onTop.ok) fail('落位', '压在首块木台基上的第二块放不下');
    if (!near(onTop.block.size.w, bodySize.w) || !near(onTop.block.size.d, bodySize.d) || !near(onTop.x - st.x, 1) || !near(onTop.z - st.z, 0)) fail('落位', '第二块木台基没按屋身的默认大小落在落点处');
    const far = HS.planPlacement(scene, { kind: 'block', blockId: dg, x: 100, z: 0 }, 'wood');
    if (!far.ok || !near(far.x - st.x, (top.w + far.w) / 2) || !near(far.z - st.z, 0)) fail('落位', '第二块木台基没停在贴着顶面的最远处');
    const w2 = HS.commitPlacement(scene, far);
    const rs = HS.resolve(scene).stacks[0].blocks;
    if (!near(rs[3].cx, 0) || !near(rs[4].cx, w2.pos.x) || !near(rs[3].y0, rs[2].y1) || !near(rs[4].y0, rs[2].y1)) fail('落位', '两块木台基的位置或高度不对');

    // 挪木台基：可以挪到别的木台基上面；挪过头停在允许范围边上；没挪动不算挪了
    if (!HS.moveWood(scene, w2.id, st.x + 1, st.z) || !near(HS.resolve(scene).stacks[0].blocks[4].cx, 1)) fail('移动', '第二块木台基没能挪到首块上面');
    if (!HS.moveWood(scene, w2.id, st.x + 30, st.z) || !near(HS.resolve(scene).stacks[0].blocks[4].cx, (top.w + w2.size.w) / 2)) fail('移动', '第二块木台基没停在允许范围边上');
    if (HS.moveWood(scene, w2.id, st.x + 30, st.z)) fail('移动', '没挪动却报挪了');
    if (!HS.moveWood(scene, w2.id, st.x + top.w / 2, st.z + 2) || !near(HS.resolve(scene).stacks[0].blocks[4].cx, top.w / 2) || !near(HS.resolve(scene).stacks[0].blocks[4].cz, 2)) fail('移动', '第二块木台基没挪到指定位置');
    if (HS.moveWood(scene, w1.id, st.x + 1, st.z)) fail('移动', '首块木台基不该能挪');
    HS.setParam(scene, w1.id, 'outX', -1); // 首块比顶面小一圈：照样不能挪
    if (HS.moveWood(scene, w1.id, st.x + 1, st.z) || !near(w1.pos.x, 0) || !near(w1.pos.z, 0)) fail('移动', '首块木台基比顶面小时也不该能挪');
    if (HS.moveWood(scene, dg, st.x + 1, st.z)) fail('移动', '不是木台基的体块也报挪动了');
  }

  // 删除：连同上面的全部拿掉（多块木台基时只拿掉这一串）；这一摞空了连摞一起拿掉
  {
    const scene = build(STYLES.单檐), id = (i) => scene.stacks[0].blocks[i].id;
    HS.removeBlock(scene, id(2));
    if (HS.resolve(scene).stacks[0].blocks.map((r) => r.type).join('>') !== 'stone>body') fail('删除', '删斗拱没连顶檐一起拿掉');
    if (HS.removeBlock(scene, 9999)) fail('删除', '不存在的体块也报删掉了');
    HS.removeBlock(scene, id(1));
    if (HS.resolve(scene).stacks[0].blocks.length !== 1) fail('删除', '删屋身后应只剩石台基');
    HS.removeBlock(scene, id(0));
    if (scene.stacks.length !== 0) fail('删除', '这一摞空了却没拿掉');
  }
  {
    const scene = build(STYLES.楼阁);
    const blocks = scene.stacks[0].blocks;
    const w1 = blocks[3].id;
    const w2 = addTower(scene, blocks[2].id, 40, 0).id;
    HS.removeBlock(scene, w1);
    let rs = HS.resolve(scene).stacks[0].blocks;
    if (rs.map((r) => r.type).join('>') !== 'stone>body>dougong>wood>body>dougong>top') fail('删除', '删首块木台基没只拿掉它那一串');
    if (!rs[3].first) fail('删除', '首块木台基删掉后，剩下那块没接替成首块');
    HS.removeBlock(scene, blocks[2].id);
    if (HS.resolve(scene).stacks[0].blocks.map((r) => r.type).join('>') !== 'stone>body' || scene.stacks.length !== 1) fail('删除', '删斗拱没把上面的两串都拿掉');
    if (HS.findBlock(scene, w2)) fail('删除', '第二块木台基还留在场景里');
  }

  // 移动整摞
  {
    const scene = build(STYLES.单檐);
    HS.moveStack(scene, scene.stacks[0].id, 3.5, -2);
    const st = HS.resolve(scene).stacks[0];
    if (!near(st.x, 3.5) || !near(st.z, -2)) fail('移动', '整摞没挪到指定位置');
  }

  // 硬山：山面不出际，檐口面阔跟着斗拱顶；换回别的形式恢复默认出檐
  {
    const scene = build(STYLES.单檐), id = (i) => scene.stacks[0].blocks[i].id;
    HS.setParam(scene, id(3), 'roofType', 'yingshan');
    let rs = HS.resolve(scene).stacks[0].blocks;
    if (!near(rs[3].w, rs[2].w)) fail('硬山', '檐口面阔没收到斗拱顶');
    if (HS.setParam(scene, id(3), 'eaveX', 1)) fail('硬山', '硬山的山面出檐不该能改');
    if (HS.edgeDrag(scene, id(3), 'x', 1)) fail('硬山', '硬山的山面边不该能拖');
    HS.setParam(scene, id(2), 'outX', HS.paramValue(scene, id(2), 'outX') + 0.5);
    rs = HS.resolve(scene).stacks[0].blocks;
    if (!near(rs[3].w, rs[2].w)) fail('硬山', '斗拱变宽，硬山的檐口没跟着');
    HS.setParam(scene, id(3), 'roofType', 'wudian');
    rs = HS.resolve(scene).stacks[0].blocks;
    if (!near(rs[3].w, rs[2].w + 2 * def('top', 'eaveX').default)) fail('硬山', '换回庑殿后山面没恢复默认出檐');
  }

  // 柱网：面阔 = 间距 ×（柱数 − 1）；改柱数面阔不动，改间距面阔跟着
  {
    const scene = build(STYLES.单檐), id = (i) => scene.stacks[0].blocks[i].id;
    const w = HS.paramValue(scene, id(1), 'bodyW');
    HS.setParam(scene, id(1), 'nx', 7);
    if (!near(HS.paramValue(scene, id(1), 'bodyW'), w) || !near(HS.paramValue(scene, id(1), 'sx'), w / 6)) fail('柱网', '改柱数后间距不对');
    HS.setParam(scene, id(1), 'sx', 2.5);
    if (!near(HS.paramValue(scene, id(1), 'bodyW'), 15)) fail('柱网', '改间距后面阔没跟着');
    HS.setParam(scene, id(1), 'grid', false);
    if (HS.paramState(scene, id(1), 'nx').visible) fail('柱网', '柱网关了还显示柱数');
  }

  // 拖高度手柄：每种体块改的是自己的高度参数；腰檐改高时上沿按坡度重算；拖过头停在上下限
  {
    const scene = build(STYLES.重檐), id = (i) => scene.stacks[0].blocks[i].id;
    scene.stacks[0].blocks.forEach((block, i) => {
      const key = HS.TYPES.find((t) => t.id === block.type).height;
      if (HS.heightParam(scene, block.id) !== key) fail('高度', `第 ${i + 1} 块的高度参数不是 ${key}`);
      const h0 = HS.paramValue(scene, block.id, key);
      HS.heightDragFrom(scene, block.id, h0, 0.3);
      if (!near(HS.paramValue(scene, block.id, key), h0 + 0.3)) fail('高度', `拖第 ${i + 1} 块的高度没改 ${key}`);
      HS.heightDragFrom(scene, block.id, h0, -0.2);
      if (!near(HS.paramValue(scene, block.id, key), h0 - 0.2)) fail('高度', `往回拖第 ${i + 1} 块的高度没改 ${key}`);
    });
    const d = def('stone', 'baseH');
    HS.heightDragFrom(scene, id(0), d.default, 100);
    if (HS.paramValue(scene, id(0), 'baseH') !== d.max) fail('高度', '石台基拖到最高没停在上限');
    HS.heightDragFrom(scene, id(0), d.default, -100);
    if (HS.paramValue(scene, id(0), 'baseH') !== d.min) fail('高度', '石台基拖到最矮没停在下限');
    const h0 = HS.paramValue(scene, id(3), 'skirtH'), run = 0.4 * HS.G.SKIRT_RUN_RATIO;
    const before = HS.resolve(scene).stacks[0].blocks[3];
    HS.heightDragFrom(scene, id(3), h0, 0.4);
    const after = HS.resolve(scene).stacks[0].blocks[3];
    if (!near(after.w, before.w) || !near(after.top.w, before.top.w - 2 * run) || !near(after.top.d, before.top.d - 2 * run)) fail('高度', '腰檐加高后上沿没收进');
    const rs = HS.resolve(scene).stacks[0].blocks;
    for (let i = 1; i < rs.length; i++) if (!near(rs[i].y0, rs[i - 1].y1)) fail('高度', `第 ${i + 1} 块没接在下面那块顶面上`);

    // 每种体块往下拖到底：停在各自高度参数的下限；整摞压到最矮后几何仍然成立
    for (const block of scene.stacks[0].blocks) {
      const key = HS.heightParam(scene, block.id);
      HS.heightDragFrom(scene, block.id, HS.paramValue(scene, block.id, key), -100);
      if (HS.paramValue(scene, block.id, key) !== def(block.type, key).min) fail('高度', `${HS.typeLabel(block.type)} 往下拖到底没停在下限`);
    }
    checkScene('重檐 / 高度全取最小', scene);
  }
}

// ---------- 6. 存档 / 读档 ----------

function checkSave() {
  // 往返：存下来再读回来，场景一模一样
  const roundTrip = (label, scene) => {
    const res = HS.loadText(HS.saveText(scene));
    if (!res.ok) { fail('存档', `${label} 存下来读不回来：${res.reason}`); return; }
    if (JSON.stringify(res.scene.stacks) !== JSON.stringify(scene.stacks)) fail('存档', `${label} 读回来和存之前不一样`);
    const maxId = Math.max(0, ...scene.stacks.map((s) => s.id), ...scene.stacks.flatMap((s) => s.blocks.map((b) => b.id)));
    if (res.scene.nextId <= maxId) fail('存档', `${label} 读回来后编号会撞`);
    checkScene(`${label} / 读档后`, res.scene);
  };
  for (const [name, chain] of Object.entries(STYLES)) {
    roundTrip(name, build(chain));
    const scene = build(chain);
    if (extraTower(scene, name)) roundTrip(`${name} + 多块木台基`, scene);
  }
  roundTrip('空场景', HS.createScene());
  const rand = rng(SEED + 1);
  const names = Object.keys(STYLES);
  for (let n = 0; n < 40; n++) {
    const name = names[n % names.length];
    const scene = build(STYLES[name]);
    if (n % 2) extraTower(scene, name);
    vary(scene, (lo, hi) => lo + rand() * (hi - lo));
    roundTrip(`随机 #${n + 1} / ${name}`, scene);
  }

  // 新存档写当前格式标记；改名前的旧标记的存档照样读得回来
  if (JSON.parse(HS.saveText(HS.createScene())).format !== HS.SAVE_FORMAT) fail('存档', '新存档没写当前格式标记');
  for (const legacy of HS.LEGACY_SAVE_FORMATS) {
    const res = HS.loadText(HS.saveText(build(STYLES.楼阁)).replace(`"format":"${HS.SAVE_FORMAT}"`, `"format":"${legacy}"`));
    if (!res.ok) fail('存档', `旧格式标记「${legacy}」的存档读不回来：${res.reason}`);
  }

  // 拒收：不是存档、版本不认识、叠放不合法、尺寸或位置不是数
  const good = JSON.parse(HS.saveText(build(STYLES.楼阁)));
  const mutate = (fn) => { const d = JSON.parse(JSON.stringify(good)); fn(d); return HS.loadText(JSON.stringify(d)); };
  const rejected = (label, res) => { if (res.ok) fail('存档', `${label} 居然收下了`); };
  rejected('不是 JSON', HS.loadText('这不是 JSON'));
  rejected('空对象', HS.loadText('{}'));
  rejected('别的格式', mutate((d) => { d.format = '别的'; }));
  rejected('不认识的版本', mutate((d) => { d.version = 99; }));
  rejected('没有摞', mutate((d) => { d.stacks = null; }));
  rejected('空的一摞', mutate((d) => { d.stacks[0].blocks = []; }));
  rejected('不认识的体块', mutate((d) => { d.stacks[0].blocks[1].type = 'pagoda'; }));
  rejected('编号重复', mutate((d) => { d.stacks[0].blocks[2].id = d.stacks[0].blocks[1].id; }));
  rejected('编号不是正整数', mutate((d) => { d.stacks[0].blocks[2].id = 0; }));
  rejected('找不到下家', mutate((d) => { d.stacks[0].blocks[2].parent = 999; }));
  rejected('叠放不合法', mutate((d) => { d.stacks[0].blocks[2].type = 'body'; }));
  rejected('一摞里两块石台基', mutate((d) => { d.stacks[0].blocks[1].type = 'stone'; d.stacks[0].blocks[1].parent = null; }));
  rejected('尺寸不是数', mutate((d) => { d.stacks[0].blocks[1].size.w = '宽'; }));
  rejected('尺寸过小', mutate((d) => { d.stacks[0].blocks[1].size.w = 0.2; }));
  rejected('木台基没有位置', mutate((d) => { delete d.stacks[0].blocks[3].pos; }));
  rejected('摞的位置不是数', mutate((d) => { d.stacks[0].x = null; }));
}

// ---------- 7. 导出 ----------

// 多个封闭实体叠在一起时的闭合检查：每条无向边两个方向的次数要相等（贴面的两块可能共用一条边，不要求一一配对）。
// quant：顶点合并精度（坐标乘以它后取整），与体块几何的检查同一精度——场景里的 1e-4 米，换算成毫米。
function edgeBalance(positions, quant) {
  const key = (i) => `${Math.round(positions[i] * quant)},${Math.round(positions[i + 1] * quant)},${Math.round(positions[i + 2] * quant)}`;
  const edges = new Map(); // 无向边 → [正向次数, 反向次数]
  let volume6 = 0;
  for (let t = 0; t < positions.length; t += 9) {
    const k = [key(t), key(t + 3), key(t + 6)];
    for (let e = 0; e < 3; e++) {
      const a = k[e], b = k[(e + 1) % 3], fwd = a < b;
      const id = fwd ? `${a}|${b}` : `${b}|${a}`;
      const count = edges.get(id) || [0, 0];
      count[fwd ? 0 : 1]++;
      edges.set(id, count);
    }
    const ax = positions[t], ay = positions[t + 1], az = positions[t + 2];
    const bx = positions[t + 3], by = positions[t + 4], bz = positions[t + 5];
    const cx = positions[t + 6], cy = positions[t + 7], cz = positions[t + 8];
    volume6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  let unbalanced = 0;
  for (const count of edges.values()) if (count[0] !== count[1]) unbalanced++;
  return { unbalanced, volume6 };
}

function checkExport() {
  const E = HS.EXPORT;

  // 比例：不是数回默认，越界夹回范围
  for (const bad of [NaN, Infinity, -Infinity, 'abc', null, undefined]) {
    if (HS.exportRatio(bad) !== E.DEFAULT_RATIO) fail('导出', `比例 ${bad} 没回默认`);
  }
  for (const [bad, want] of [[0, E.MIN_RATIO], [-5, E.MIN_RATIO], [1e9, E.MAX_RATIO]]) {
    if (HS.exportRatio(bad) !== want) fail('导出', `比例 ${bad} 没夹回 ${want}`);
  }
  if (!(E.MIN_RATIO <= E.DEFAULT_RATIO && E.DEFAULT_RATIO <= E.MAX_RATIO)) fail('导出', '默认比例不在范围内');

  // 一块石台基放在 (3, -2)，按 1 : 1 导出：毫米、Z 向上、地面在 Z = 0、正面朝 -Y
  {
    const scene = HS.createScene();
    place(scene, null, 'stone', 3, -2);
    const r = HS.resolve(scene).stacks[0].blocks[0];
    const hx = r.w / 2 + (r.p.baseTiers - 1) * r.p.baseInset, hz = r.d / 2 + (r.p.baseTiers - 1) * r.p.baseInset;
    const m = HS.exportMesh(scene, 1), k = E.MM_PER_M;
    const want = { min: [(3 - hx) * k, (2 - hz) * k, 0], max: [(3 + hx) * k, (2 + hz) * k, r.p.baseH * k] };
    for (let a = 0; a < 3; a++) {
      if (!near(m.min[a], want.min[a], 1e-2) || !near(m.max[a], want.max[a], 1e-2)) {
        fail('导出', `石台基的外廓第 ${a + 1} 个方向不对：应 ${want.min[a].toFixed(2)} ~ ${want.max[a].toFixed(2)}，实际 ${m.min[a].toFixed(2)} ~ ${m.max[a].toFixed(2)}`);
      }
    }

    // 1 : 100 的坐标是 1 : 1 的百分之一
    const m100 = HS.exportMesh(scene, 100);
    if (m100.ratio !== 100 || m100.triangles !== m.triangles) fail('导出', '1 : 100 的三角形数或比例不对');
    for (let i = 0; i < m.positions.length; i++) {
      if (!near(m100.positions[i] * 100, m.positions[i], 1e-2)) { fail('导出', '1 : 100 的坐标不是 1 : 1 的百分之一'); break; }
    }

    // 空场景：没有三角形，外廓为零
    const empty = HS.exportMesh(HS.createScene(), E.DEFAULT_RATIO);
    if (empty.triangles !== 0 || empty.size.some((v) => v !== 0)) fail('导出', '空场景导出的不是空网格');

    // 二进制 STL：文件头不以 solid 开头；三角形数、顶点、法线都对得上
    const stl = HS.toSTL(m);
    if (stl.length !== 84 + 50 * m.triangles) fail('导出', 'STL 的字节数不对');
    if (String.fromCharCode.apply(null, stl.subarray(0, 5)) === 'solid') fail('导出', '二进制 STL 的文件头不能以 solid 开头');
    const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    if (view.getUint32(80, true) !== m.triangles) fail('导出', 'STL 里记的三角形数不对');
    for (let t = 0; t < m.triangles; t++) {
      const o = 84 + t * 50;
      const n = [0, 1, 2].map((i) => view.getFloat32(o + i * 4, true));
      const v = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => view.getFloat32(o + 12 + i * 4, true));
      if (v.some((x, i) => x !== m.positions[t * 9 + i])) { fail('导出', `STL 第 ${t + 1} 个三角形的顶点与网格不一致`); break; }
      const ux = v[3] - v[0], uy = v[4] - v[1], uz = v[5] - v[2], wx = v[6] - v[0], wy = v[7] - v[1], wz = v[8] - v[2];
      const c = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx], len = Math.hypot(c[0], c[1], c[2]);
      if (!near(Math.hypot(n[0], n[1], n[2]), 1, 1e-4) || !(n[0] * c[0] + n[1] * c[1] + n[2] * c[2] > len * 0.99)) {
        fail('导出', `STL 第 ${t + 1} 个三角形的法线不是与绕向一致的单位向量`);
        break;
      }
    }

    // 文本 OBJ：面数对得上，面引用的顶点都存在，顶点合并过，读回来仍然闭合、法线朝外
    const lines = HS.toOBJ(m100).split('\n');
    if (!lines[0].startsWith('#') || !lines.includes('o scene')) fail('导出', 'OBJ 的文件头或对象名不对');
    const verts = [], faces = [];
    for (const line of lines) {
      if (line.startsWith('v ')) verts.push(line.slice(2).split(' ').map(Number));
      else if (line.startsWith('f ')) faces.push(line.slice(2).split(' ').map(Number));
    }
    if (faces.length !== m100.triangles) fail('导出', 'OBJ 的面数不对');
    if (verts.some((v) => v.length !== 3 || v.some((x) => !Number.isFinite(x)))) fail('导出', 'OBJ 的顶点行格式不对');
    const rebuilt = [];
    let badFace = false;
    for (const f of faces) {
      if (f.length !== 3 || f.some((i) => !Number.isInteger(i) || i < 1 || i > verts.length)) { badFace = true; break; }
      for (const i of f) rebuilt.push(verts[i - 1][0], verts[i - 1][1], verts[i - 1][2]);
    }
    if (badFace) fail('导出', 'OBJ 的面引用了不存在的顶点');
    else {
      const bal = edgeBalance(rebuilt, QUANT / (E.MM_PER_M / 100));
      if (bal.unbalanced || !(bal.volume6 > 0)) fail('导出', 'OBJ 读回来的网格不闭合或法线朝里');
    }
    if (!(verts.length < m100.triangles * 3)) fail('导出', 'OBJ 的顶点没有合并');
  }

  // 整个场景：三角形数与场景一致，外廓与场景一致，底面在 Z = 0，网格闭合、法线朝外
  const checkMesh = (label, scene, ratio) => {
    checked++;
    const k = E.MM_PER_M / ratio, m = HS.exportMesh(scene, ratio);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    let tris = 0;
    for (const st of HS.resolve(scene).stacks) {
      for (const r of st.blocks) {
        for (const part of HS.buildBlock(r).parts) {
          const p = part.positions;
          tris += p.length / 9;
          for (let i = 0; i < p.length; i += 3) {
            const w = [st.x + r.cx + p[i], p[i + 1], st.z + r.cz + p[i + 2]];
            for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], w[a]); hi[a] = Math.max(hi[a], w[a]); }
          }
        }
      }
    }
    if (m.triangles !== tris) fail('导出', `${label}：三角形数与场景对不上`);
    const want = { min: [lo[0] * k, -hi[2] * k, lo[1] * k], max: [hi[0] * k, -lo[2] * k, hi[1] * k] };
    for (let a = 0; a < 3; a++) {
      if (!near(m.min[a], want.min[a], 1e-2) || !near(m.max[a], want.max[a], 1e-2)) fail('导出', `${label}：外廓第 ${a + 1} 个方向与场景对不上`);
    }
    if (!near(m.min[2], 0, 1e-3)) fail('导出', `${label}：底面不在 Z = 0`);
    const bal = edgeBalance(m.positions, QUANT / k);
    if (bal.unbalanced) fail('导出', `${label}：导出的网格不闭合（${bal.unbalanced} 条边）`);
    if (!(bal.volume6 > 0)) fail('导出', `${label}：导出的网格法线朝里`);
  };

  for (const [name, chain] of Object.entries(STYLES)) {
    const scene = build(chain);
    extraTower(scene, name);
    checkMesh(`${name}（1 : ${E.DEFAULT_RATIO}）`, scene, E.DEFAULT_RATIO);
  }

  // 两摞分开摆在不同位置：导出的是整个场景，两摞都要在
  {
    const scene = HS.createScene();
    for (const [x, z] of [[0, 0], [30, -10]]) {
      let last = place(scene, null, 'stone', x, z);
      for (const type of STYLES.单檐.slice(1)) last = place(scene, last.id, type);
    }
    checkMesh('两摞（1 : 200）', scene, 200);
  }

  const rand = rng(SEED + 2), names = Object.keys(STYLES);
  for (let n = 0; n < 40; n++) {
    const name = names[n % names.length], scene = build(STYLES[name]);
    if (n % 2) extraTower(scene, name);
    vary(scene, (lo, hi) => lo + rand() * (hi - lo));
    checkMesh(`随机 #${n + 1} / ${name}`, scene, E.DEFAULT_RATIO);
  }
}

// ---------- 跑 ----------

checkDefs();
checkRules();
checkGeometry();
checkPropagation();
checkEdits();
checkSave();
checkExport();

if (failures.length) {
  console.error(`自检未通过：${failures.length} 处问题（检查了 ${checked} 份场景）`);
  for (const f of failures.slice(0, 60)) console.error('  ' + f);
  if (failures.length > 60) console.error(`  …… 另有 ${failures.length - 60} 处`);
  process.exit(1);
}
console.log(`自检通过：体块定义、叠放规则、${checked} 份场景的几何与导出、联动关系表、落位删除移动、存档读档都对得上。`);
