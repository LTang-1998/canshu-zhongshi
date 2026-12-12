/* 手搭体块生成器 —— 体块定义
 * 体块种类、叠放规则、联动关系表、每类体块的参数表、默认值与取值收束，都只在这里定义一次。
 * 浏览器与 node 共用：浏览器挂到 window.HS，node 走 module.exports。
 */
(function (root) {
  'use strict';
  const HS = root.HS = root.HS || {};

  // 结构类别：名称与配色的唯一出处（生成器的分组、界面图例、查看器材质都从这里取）
  const KINDS = {
    stone: { label: '石台基', color: 0x8d8c86 },
    wood: { label: '木台基', color: 0x9b6a43 },
    body: { label: '屋身', color: 0xa53c2b },
    column: { label: '柱', color: 0x6f2b21 },
    dougong: { label: '斗拱', color: 0x2f7470 },
    roof: { label: '檐', color: 0x4a4f58 },
    ridge: { label: '屋脊', color: 0xc49a3c },
  };
  const KIND_ORDER = ['stone', 'wood', 'body', 'column', 'dougong', 'roof', 'ridge'];
  const MONO_COLOR = 0xe6e1d6; // 素模色

  // 体块种类：侧边栏的顺序、名称、说明。
  // size = 拖这个体块的边时改的参数（面阔向、进深向）；height = 拖高度手柄时改的参数；
  // top = 除了边长还另有一条上沿（腰檐）；
  // out = 放到下家上面时相对下家外扩多少，看这两个参数的默认值
  const TYPES = [
    { id: 'stone', label: '石台基', hint: '起在地面上，上面接屋身', size: ['w', 'd'], height: 'baseH' },
    { id: 'wood', label: '木台基', hint: '平座的一层木板，斗拱或腰檐的顶面上可以放多块，每块上面接屋身', size: ['w', 'd'], height: 'woodH', out: ['outX', 'outZ'] },
    { id: 'body', label: '屋身', hint: '立在台基上，带外圈柱网，上面接斗拱', size: ['bodyW', 'bodyD'], height: 'bodyH' },
    { id: 'dougong', label: '斗拱', hint: '坐在屋身上，上面接顶檐、腰檐或多块木台基', size: ['outX', 'outZ'], height: 'dgH', out: ['outX', 'outZ'] },
    { id: 'skirt', label: '腰檐', hint: '坐在斗拱上的一圈短檐，顶面上可以放多块木台基', size: ['eaveX', 'eaveZ'], height: 'skirtH', out: ['eaveX', 'eaveZ'], top: true },
    { id: 'top', label: '顶檐', hint: '坐在斗拱上的完整屋顶，到顶为止', size: ['eaveX', 'eaveZ'], height: 'roofH', out: ['eaveX', 'eaveZ'] },
  ];

  // 叠放规则：on = 能放在哪些体块上面（ground = 地面），accepts = 上面能接哪些；
  // multi = 同一块下家上面可以放多块（只有木台基）
  const RULES = {
    stone: { on: ['ground'], accepts: ['body'] },
    wood: { on: ['dougong', 'skirt'], accepts: ['body'], multi: true },
    body: { on: ['stone', 'wood'], accepts: ['dougong'] },
    dougong: { on: ['body'], accepts: ['top', 'skirt', 'wood'] },
    skirt: { on: ['dougong'], accepts: ['wood'] },
    top: { on: ['dougong'], accepts: [] },
  };

  // 联动关系表：下家 → 上家。尺寸变化沿这张表传递，场景模型里不再按体块类型写分支。
  //   up     下家变了，上家跟着变（下家上面有多块时，只有最先放的那块跟）
  //   down   上家自己变了，下家被跟的那个量跟着变；只到这一块，不往下传
  //   relay  变化穿过上家继续往上走
  // 三个方向各取 'always'、'never' 或开关名；开关是下家自己的一个开关参数。
  // on：上家跟的是下家的哪个量（size = 下家的边长，top = 腰檐的上沿）
  // downFirst：往下传只认这块下家上面最先放的那块上家（木台基）
  // floor：上家被带着变时不得小于下家（斗拱的顶边不能收到比底面还小）
  // ceil：下家不跟时，上家不得超出下家被跟的那个量（首块木台基不超出它坐的顶面）
  const LINKS = [
    { lower: 'stone', upper: 'body', on: 'size', up: 'follow', down: 'follow', relay: 'follow' },       // 石台基 ↔ 屋身
    { lower: 'body', upper: 'dougong', on: 'size', up: 'always', down: 'never', relay: 'always', floor: true },
    { lower: 'dougong', upper: 'skirt', on: 'size', up: 'always', down: 'never', relay: 'always' },
    { lower: 'dougong', upper: 'top', on: 'size', up: 'always', down: 'never', relay: 'always' },
    { lower: 'dougong', upper: 'wood', on: 'size', up: 'always', down: 'always', relay: 'always', downFirst: true, ceil: true },     // 斗拱 ↔ 木台基
    { lower: 'skirt', upper: 'wood', on: 'top', up: 'always', down: 'linkWood', relay: 'linkWood', downFirst: true, ceil: true },    // 腰檐 ↔ 木台基
    { lower: 'wood', upper: 'body', on: 'size', up: 'follow', down: 'follow', relay: 'follow' },        // 木台基 ↔ 上层屋身
  ];
  const linkBetween = (lower, upper) => LINKS.find((l) => l.lower === lower && l.upper === upper) || null;

  const ROOF_TYPES = [
    { value: 'wudian', label: '庑殿' },
    { value: 'xieshan', label: '歇山' },
    { value: 'xuanshan', label: '悬山' },
    { value: 'yingshan', label: '硬山' },
    { value: 'cuanjian', label: '攒尖' },
    { value: 'luding', label: '盝顶' },
  ];
  const MAIN_RIDGE_TYPES = ['wudian', 'xieshan', 'xuanshan', 'yingshan']; // 有正脊的屋顶形式
  const TUISHAN_TYPES = ['wudian', 'xieshan', 'luding'];                  // 推山只对这几类有意义
  const isMainRidgeType = (type) => MAIN_RIDGE_TYPES.includes(type);

  // 尺寸类参数（type: 'derived'）不存值，由体块自己的面阔 / 进深和上下邻居算出来：
  // get(ctx) 读数，set(ctx, v) 返回要改成的尺寸 { w, d }（只给一个就只改一个方向）。
  // ctx = { block, below, above }，都是解析后的体块；own = 数值就是体块自己的边长（拖边时改两倍）。
  // bounds(p, ctx) = 这个参数此刻的取值范围（随上下邻居变），不写就用 min / max。
  const derived = (key, label, extra) => Object.assign({ key, label, type: 'derived', unit: 'm', step: 0.05 }, extra);

  // 一个参数此刻的取值范围：参数表里写了 bounds(p, ctx) 就按它算，否则用 min / max
  const paramBounds = (d, p, ctx) => (d.bounds && d.bounds(p, ctx)) || { min: d.min, max: d.max };

  // 木台基坐在下面的斗拱顶 / 腰檐上沿上：这块顶面（下家被跟的那个量，按关系表取）
  const supportTop = (c) => (linkBetween(c.below.type, c.block.type).on === 'top' ? c.below.top : c.below);

  // 首块木台基整块在它坐的顶面之内：面阔 / 进深不得超出顶面，上层出挑因此有上限
  const withinTop = (c, size) => {
    const lim = c.above ? (supportTop(c)[size] - c.above[size]) / 2 : 6;
    return { min: Math.min(-3, lim), max: Math.min(6, lim) };
  };

  // 自己的边长：面阔 / 进深
  const own = (key, label, axis, def, lo, hi, extra) => {
    const size = axis === 'x' ? 'w' : 'd';
    return derived(key, label, Object.assign({
      own: true, min: lo, max: hi, default: def,
      get: (c) => c.block[size],
      set: (c, v) => ({ [size]: v }),
    }, extra));
  };

  // 相对下家向外扩多少：出挑 / 出檐。下家被跟的那个量按关系表取（坐在腰檐上就取腰檐的上沿）
  const out = (key, label, axis, def, lo, hi, extra) => {
    const size = axis === 'x' ? 'w' : 'd';
    return derived(key, label, Object.assign({
      min: lo, max: hi, default: def,
      get: (c) => (c.block[size] - supportTop(c)[size]) / 2,
      set: (c, v) => ({ [size]: supportTop(c)[size] + 2 * v }),
    }, extra));
  };

  // 石台基跟随上方屋身时的出沿：改它只动台基自己（offset: 'above'，不推屋身）
  const margin = (key, label, axis) => {
    const size = axis === 'x' ? 'w' : 'd';
    return derived(key, label, {
      offset: 'above', min: 0, max: 6, step: 0.1, default: 1.5,
      visible: (p, c) => p.follow && !!c.above,
      get: (c) => (c.block[size] - c.above[size]) / 2,
      set: (c, v) => ({ [size]: c.above[size] + 2 * v }),
    });
  };

  // 腰檐上沿：檐口按坡度收进（每边收 腰檐高 × 系数），不小于下限
  const skirtTop = (eave, h) => {
    const run = (span) => Math.max(0, Math.min(h * HS.G.SKIRT_RUN_RATIO, span / 2 - HS.G.MIN_HALF));
    return { w: eave.w - 2 * run(eave.w), d: eave.d - 2 * run(eave.d) };
  };
  const EAVE = 1.6; // 出檐的默认值（腰檐、顶檐共用；硬山换回别的形式时山面也按它恢复）

  // 每类体块的参数表。range（滑块 + 数字）/ select（下拉）/ bool（开关）/ derived（算出来的尺寸）
  // visible(p, ctx) / disabled(p, ctx)：按当前参数与上下邻居决定这一行显示不显示、能不能改
  // after(ctx, p, prev)：这个参数改完，体块自己的尺寸要不要跟着收拾一下（返回要改成的尺寸或 null）
  const PARAMS = {
    stone: [
      { key: 'follow', label: '跟随上方屋身', type: 'bool', default: true, hint: '开：台基与上方屋身互相跟随，拖哪一边的边，另一边都同增同减，出沿不变；关：两边互不影响' },
      own('w', '面阔', 'x', 15, 3, 60, { step: 0.1 }),
      own('d', '进深', 'z', 11, 3, 60, { step: 0.1 }),
      margin('marginX', '面阔出沿', 'x'),
      margin('marginZ', '进深出沿', 'z'),
      { key: 'baseH', label: '台基高', type: 'range', min: 0.2, max: 6, step: 0.1, default: 1.2, unit: 'm' },
      { key: 'baseTiers', label: '台基层数', type: 'range', min: 1, max: 3, step: 1, default: 2 },
      { key: 'baseInset', label: '层间收分', type: 'range', min: 0, max: 3, step: 0.1, default: 0.6, unit: 'm', visible: (p) => p.baseTiers > 1 },
      { key: 'baseForm', label: '台基形制', type: 'select', default: 'plain', options: [{ value: 'plain', label: '普通' }, { value: 'xumizuo', label: '须弥座' }] },
      { key: 'xumiInset', label: '束腰收进', type: 'range', min: 0.1, max: 1.5, step: 0.05, default: 0.4, unit: 'm', visible: (p) => p.baseForm === 'xumizuo' },
    ],

    body: [
      own('bodyW', '面阔', 'x', 12, 3, 40),
      own('bodyD', '进深', 'z', 8, 3, 30),
      { key: 'bodyH', label: '柱高', type: 'range', min: 1, max: 15, step: 0.1, default: 4.5, unit: 'm' },
      { key: 'grid', label: '柱网', type: 'bool', default: true, hint: '外圈一圈柱子带额枋；关掉就是一整块屋身' },
      { key: 'colD', label: '柱径', type: 'range', min: 0.2, max: 1.2, step: 0.05, default: 0.5, unit: 'm', visible: (p) => p.grid },
      { key: 'nx', label: '柱数（面阔）', type: 'range', min: 2, max: 20, step: 1, default: 5, visible: (p) => p.grid, hint: '正面一排的柱数，含两根角柱；间数 = 柱数 − 1' },
      derived('sx', '间距（面阔）', {
        min: 0.5, max: 20, default: 3, visible: (p) => p.grid,
        get: (c) => c.block.w / (c.block.p.nx - 1),
        set: (c, v) => ({ w: v * (c.block.p.nx - 1) }),
        hint: '面阔 = 间距 ×（柱数 − 1）；改间距，面阔跟着变',
      }),
      { key: 'nz', label: '柱数（进深）', type: 'range', min: 2, max: 12, step: 1, default: 3, visible: (p) => p.grid },
      derived('sz', '间距（进深）', {
        min: 0.5, max: 20, default: 4, visible: (p) => p.grid,
        get: (c) => c.block.d / (c.block.p.nz - 1),
        set: (c, v) => ({ d: v * (c.block.p.nz - 1) }),
      }),
    ],

    dougong: [
      { key: 'dgH', label: '斗拱高', type: 'range', min: 0.2, max: 3, step: 0.05, default: 0.9, unit: 'm' },
      out('outX', '出挑（面阔）', 'x', 0.6, 0, 2),
      out('outZ', '出挑（进深）', 'z', 0.6, 0, 2),
    ],

    skirt: [
      { key: 'linkWood', label: '与上方木台基联动', type: 'bool', default: true, hint: '开：腰檐和上方的木台基互相联动——腰檐变了木台基跟着变并继续往上传到上层，木台基自己变了腰檐的上沿跟着变；关：木台基仍跟着腰檐，但变化到木台基为止，上层不动' },
      { key: 'skirtH', label: '腰檐高', type: 'range', min: 0.3, max: 6, step: 0.1, default: 1.7, unit: 'm', after: (c) => ({ top: skirtTop(c.block, c.block.p.skirtH) }) },
      out('eaveX', '出檐（面阔）', 'x', EAVE, 0, 5, { step: 0.1 }),
      out('eaveZ', '出檐（进深）', 'z', EAVE, 0, 5, { step: 0.1 }),
      derived('runX', '上沿收进（面阔）', { readonly: true, get: (c) => (c.block.w - c.block.top.w) / 2 }),
      derived('runZ', '上沿收进（进深）', { readonly: true, get: (c) => (c.block.d - c.block.top.d) / 2 }),
      { key: 'curve', label: '屋面凹曲', type: 'range', min: 0, max: 1, step: 0.05, default: 0.5, hint: '0 为直坡，越大越凹' },
      { key: 'zheShu', label: '屋面折数', type: 'range', min: 1, max: 6, step: 1, default: 3, hint: '1 为直坡，越多越接近曲线' },
      { key: 'hipRidge', label: '角脊', type: 'bool', default: true },
      { key: 'weiji', label: '围脊', type: 'bool', default: true, hint: '腰檐顶边一圈' },
      { key: 'ridgeH', label: '脊高', type: 'range', min: 0.1, max: 2, step: 0.05, default: 0.5, unit: 'm', visible: (p) => p.hipRidge || p.weiji },
      { key: 'ridgeW', label: '脊宽', type: 'range', min: 0.1, max: 1.5, step: 0.05, default: 0.35, unit: 'm', visible: (p) => p.hipRidge || p.weiji },
    ],

    wood: [
      { key: 'follow', label: '跟随上方屋身', type: 'bool', default: true, hint: '开：木台基与上方屋身互相跟随，拖哪一边的边，另一边都同增同减；关：两边互不影响。它始终跟着下面的斗拱 / 腰檐；只有最先放的那块木台基会把变化往下传到斗拱顶 / 腰檐上沿' },
      { key: 'woodH', label: '高', type: 'range', min: 0.1, max: 2, step: 0.05, default: 0.5, unit: 'm' },
      own('w', '面阔', 'x', 15, 1, 80, { step: 0.1 }),
      own('d', '进深', 'z', 11, 1, 80, { step: 0.1 }),
      // 出挑只对最先放的那块木台基有意义（它与下面的顶面联动）；首块整块在顶面内，所以最多与顶面齐平
      out('outX', '出挑（面阔）', 'x', 0, -2, 3, {
        offset: 'below', visible: (p, c) => !!c.block.first, bounds: () => ({ min: -2, max: 0 }),
        hint: '相对下面的斗拱顶 / 腰檐上沿；改它只动木台基自己。首块木台基不能探出顶面，最多与顶面齐平',
      }),
      out('outZ', '出挑（进深）', 'z', 0, -2, 3, { offset: 'below', visible: (p, c) => !!c.block.first, bounds: () => ({ min: -2, max: 0 }) }),
      derived('upX', '上层出挑（面阔）', {
        offset: 'above', min: -3, max: 6, default: 1.6, visible: (p, c) => p.follow && !!c.above,
        bounds: (p, c) => (c.block.first ? withinTop(c, 'w') : null),
        get: (c) => (c.block.w - c.above.w) / 2,
        set: (c, v) => ({ w: c.above.w + 2 * v }),
        hint: '木台基超出上层屋身多少；改它只动木台基自己。首块木台基不能探出下面的顶面',
      }),
      derived('upZ', '上层出挑（进深）', {
        offset: 'above', min: -3, max: 6, default: 1.6, visible: (p, c) => p.follow && !!c.above,
        bounds: (p, c) => (c.block.first ? withinTop(c, 'd') : null),
        get: (c) => (c.block.d - c.above.d) / 2,
        set: (c, v) => ({ d: c.above.d + 2 * v }),
      }),
    ],

    top: [
      { key: 'roofType', label: '屋顶形式', type: 'select', default: 'wudian', options: ROOF_TYPES,
        // 硬山山面不出际；换回别的形式时山面恢复默认出檐
        after: (c, p, prev) => (p.roofType === 'yingshan' ? { w: c.below.w } : prev.roofType === 'yingshan' ? { w: c.below.w + 2 * EAVE } : null) },
      { key: 'roofH', label: '屋顶高', type: 'range', min: 0.5, max: 15, step: 0.1, default: 4, unit: 'm' },
      out('eaveX', '出檐（面阔）', 'x', EAVE, 0, 5, {
        step: 0.1,
        labelBy: (p) => (p.roofType === 'xuanshan' ? '山面出际' : '出檐（面阔）'),
        disabled: (p) => p.roofType === 'yingshan',
      }),
      out('eaveZ', '出檐（进深）', 'z', EAVE, 0, 5, { step: 0.1 }),
      { key: 'curve', label: '屋面凹曲', type: 'range', min: 0, max: 1, step: 0.05, default: 0.5, hint: '0 为直坡，越大越凹' },
      { key: 'zheShu', label: '屋面折数', type: 'range', min: 1, max: 6, step: 1, default: 3, hint: '1 为直坡，越多越接近曲线' },
      { key: 'tuishan', label: '推山', type: 'range', min: 0, max: 0.6, step: 0.05, default: 0.2, visible: (p) => TUISHAN_TYPES.includes(p.roofType) },
      { key: 'xieshanRatio', label: '歇山收山', type: 'range', min: 0.2, max: 0.8, step: 0.05, default: 0.5, visible: (p) => p.roofType === 'xieshan' },
      { key: 'ludingRatio', label: '盝顶留宽', type: 'range', min: 0.1, max: 0.6, step: 0.05, default: 0.35, visible: (p) => p.roofType === 'luding' },
      { key: 'mainRidge', label: '正脊', type: 'bool', default: true, visible: (p) => isMainRidgeType(p.roofType) },
      { key: 'chiwen', label: '鸱吻', type: 'bool', default: true, visible: (p) => isMainRidgeType(p.roofType) },
      { key: 'hipRidge', label: '垂脊 / 围脊', type: 'bool', default: true },
      { key: 'ridgeH', label: '脊高', type: 'range', min: 0.1, max: 2, step: 0.05, default: 0.5, unit: 'm' },
      { key: 'ridgeW', label: '脊宽', type: 'range', min: 0.1, max: 1.5, step: 0.05, default: 0.35, unit: 'm' },
      { key: 'baoding', label: '宝顶', type: 'bool', default: true, visible: (p) => p.roofType === 'cuanjian' },
      { key: 'baodingH', label: '宝顶高', type: 'range', min: 0.2, max: 5, step: 0.1, default: 1.2, unit: 'm', visible: (p) => p.roofType === 'cuanjian' && p.baoding },
    ],
  };

  // 显示设置：全局，不属于任何体块
  const DISPLAY = [
    { key: 'colorMode', label: '配色', type: 'select', default: 'struct', options: [{ value: 'struct', label: '按结构着色' }, { value: 'mono', label: '素模' }] },
    { key: 'edges', label: '轮廓线', type: 'bool', default: true },
  ];

  function defaults(type) {
    const res = {};
    for (const d of PARAMS[type]) if (d.type !== 'derived') res[d.key] = d.default;
    return res;
  }

  // 把任意输入收成一份合法参数：缺的补默认值，数值夹到范围内并对齐步长，枚举不在表里的回默认
  function sanitize(type, p) {
    const res = defaults(type);
    for (const d of PARAMS[type]) {
      if (d.type === 'derived') continue;
      const v = p ? p[d.key] : undefined;
      if (d.type === 'range') {
        const n = Number(v);
        if (Number.isFinite(n)) res[d.key] = snap(d, n);
      } else if (d.type === 'select') {
        if (d.options.some((o) => o.value === v)) res[d.key] = v;
      } else if (d.type === 'bool') {
        if (typeof v === 'boolean') res[d.key] = v;
      }
    }
    return res;
  }

  // 数值夹到 [min, max] 并对齐步长；b = 此刻的取值范围（不传就用参数表里的 min / max）
  function snap(d, n, b) {
    const lo = b ? b.min : d.min, hi = b ? b.max : d.max;
    const snapped = lo + Math.round((n - lo) / d.step) * d.step;
    return Number(Math.min(hi, Math.max(lo, snapped)).toFixed(4));
  }

  HS.KINDS = KINDS;
  HS.KIND_ORDER = KIND_ORDER;
  HS.MONO_COLOR = MONO_COLOR;
  HS.TYPES = TYPES;
  HS.RULES = RULES;
  HS.LINKS = LINKS;
  HS.linkBetween = linkBetween;
  HS.ROOF_TYPES = ROOF_TYPES;
  HS.isMainRidgeType = isMainRidgeType;
  HS.PARAMS = PARAMS;
  HS.DISPLAY = DISPLAY;
  HS.defaults = defaults;
  HS.sanitize = sanitize;
  HS.snap = snap;
  HS.paramBounds = paramBounds;
})(typeof globalThis !== 'undefined' ? globalThis : this);

if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.HS;
