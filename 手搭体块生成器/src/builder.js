/* 手搭体块生成器 —— 几何生成
 * 输入一个解析后的体块（见 stack.js 的 resolveStack），输出它自己的三角形（按结构类别分份）和可拖的边线环。
 * 不依赖 three.js，浏览器与 node 共用同一份代码。
 *
 * 坐标：Y 向上，X 为面阔方向，Z 为进深方向，正面朝 +Z，单位米；每摞以自己的中心为原点。
 * 约定：截面环从上方看为逆时针；侧面四边形按（下 i，下 i+1，上 i+1，上 i）绕，法线朝外。
 */
(function (root) {
  'use strict';
  const HS = root.HS = root.HS || {};

  // 几何常量：只在这里定义，生成逻辑里不散落字面量
  const G = {
    MIN_HALF: 0.5,          // 任何半边长的下限（m）
    CURVE_GAIN: 0.8,        // 「屋面凹曲」0..1 换算成举折系数 c 的倍数
    CURVE_EPS: 1e-6,        // c 小于此值按直坡算
    XUMI_PROFILE: [[0.22, 1], [0.14, 0], [0.28, 0], [0.14, 1], [0.22, 1]], // 须弥座每层自下而上各段的 [高度占比, 1 枭枋 / 0 束腰]
    SKIRT_RUN_RATIO: 1.7,   // 腰檐上沿相对檐口的水平收进 = 腰檐高 × 此值
    UPPER_INSET: 1.0,       // 上层屋身放到木台基上时，默认比下层屋身每边收进这么多（m）
    COLUMN_SIDES: 12,       // 柱子的截面边数
    EFANG_H_RATIO: 0.8,     // 额枋高 = 柱径 × 此值
    EFANG_MAX_RATIO: 0.3,   // 额枋高最多占柱高的比例
    HIP_EXT: 0.25,          // 垂脊两端外伸 = 脊宽 × 此值
    RIDGE_END_EXT: 0.3,     // 正脊 / 围脊两端外伸 = 脊宽 × 此值
    RIDGE_EMBED: 0.03,      // 脊条压入屋面的余量（m）
    RIDGE_MAX_DROP: 0.3,    // 脊条最多压进屋面这么深（m）：屋面太陡时不至于从檐口下面穿出去
    CHIWEN_LEN: 1.6,        // 鸱吻顺脊方向长度 = 脊宽 × 此值
    CHIWEN_W: 1.3,          // 鸱吻横向宽度 = 脊宽 × 此值
    CHIWEN_H: 2.2,          // 鸱吻高 = 脊高 × 此值
    CHIWEN_TOP: 0.6,        // 鸱吻顶面相对底面的收分比例
    BAODING_RATIO: 0.1,     // 宝顶底边边心距 = 檐口短边边心距 × 此值
    BAODING_MIN: 0.4,       // 宝顶底边边心距下限（m）
    BAODING_MAX: 3,         // 宝顶底边边心距上限（m）
    LEN_EPS: 1e-9,          // 长度小于此值视为零
    AREA_EPS2: 1e-12,       // 叉积长度平方小于此值的三角形视为退化，不生成
  };

  // ---------- 基础几何 ----------

  class Soup {
    constructor() { this.pos = []; }

    tri(a, b, c) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (nx * nx + ny * ny + nz * nz < G.AREA_EPS2) return; // 退化三角形（屋脊线、攒尖顶）不生成
      this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    }

    quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }

    // 一串截面环放样成封闭实体：相邻两环之间连侧面，两端封口
    loft(rings) {
      for (let i = 0; i < rings.length - 1; i++) {
        const A = rings[i], B = rings[i + 1], n = A.length;
        for (let j = 0; j < n; j++) {
          const k = (j + 1) % n;
          this.quad(A[j], A[k], B[k], B[j]);
        }
      }
      this.cap(rings[0], false);
      this.cap(rings[rings.length - 1], true);
    }

    cap(ring, up) {
      for (let j = 1; j < ring.length - 1; j++) {
        if (up) this.tri(ring[0], ring[j], ring[j + 1]);
        else this.tri(ring[0], ring[j + 1], ring[j]);
      }
    }

    toArray() { return new Float32Array(this.pos); }
  }

  // 矩形环：从上看逆时针，中心 (cx, cz)
  function rectRing(hx, hz, y, cx = 0, cz = 0) {
    return [[cx - hx, y, cz - hz], [cx - hx, y, cz + hz], [cx + hx, y, cz + hz], [cx + hx, y, cz - hz]];
  }

  // 正多边形环：外接圆半径 R
  function ngonRing(n, R, y, cx = 0, cz = 0) {
    const ring = [];
    for (let j = 0; j < n; j++) {
      const th = Math.PI / 2 + Math.PI / n + (j * 2 * Math.PI) / n;
      ring.push([cx + R * Math.cos(th), y, cz - R * Math.sin(th)]);
    }
    return ring;
  }

  // 轴对齐的盒子
  function box(soup, x0, x1, y0, y1, z0, z1) {
    const hx = (x1 - x0) / 2, hz = (z1 - z0) / 2, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    soup.loft([rectRing(hx, hz, y0, cx, cz), rectRing(hx, hz, y1, cx, cz)]);
  }

  // 屋面举折：高度比例 t → 水平收进比例 u。c = 0 为直坡，c 越大越凹（檐口缓、屋脊陡）
  function profileRun(t, c) {
    if (c < G.CURVE_EPS) return t;
    const a = 1 - c;
    return (-a + Math.sqrt(a * a + 4 * c * t)) / (2 * c);
  }

  // 举折的反函数：水平收进比例 u → 高度比例 t
  function profileRise(u, c) {
    return (1 - c) * u + c * u * u;
  }

  // 沿 a→b 的矩形截面梁：宽 w（水平）、露出高度 h、压入深度 drop，两端各外伸 ext
  function beam(soup, a, b, w, h, drop, ext) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < G.LEN_EPS) return;
    const z = [dx / len, dy / len, dz / len]; // 顺梁
    let x = [z[2], 0, -z[0]];                // 水平且垂直于梁：Y × z
    const xl = Math.hypot(x[0], x[2]);
    x = xl < G.LEN_EPS ? [1, 0, 0] : [x[0] / xl, 0, x[2] / xl];
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]]; // 梁的「上」= z × x
    const hh = (h + drop) / 2, hl = len / 2 + ext, lift = (h - drop) / 2;
    const c = [(a[0] + b[0]) / 2 + y[0] * lift, (a[1] + b[1]) / 2 + y[1] * lift, (a[2] + b[2]) / 2 + y[2] * lift];
    const P = (su, sv, sy) => [
      c[0] + x[0] * su + z[0] * sv + y[0] * sy,
      c[1] + x[1] * su + z[1] * sv + y[1] * sy,
      c[2] + x[2] * su + z[2] * sv + y[2] * sy,
    ];
    const ring = (sy) => [P(-w / 2, -hl, sy), P(-w / 2, hl, sy), P(w / 2, hl, sy), P(w / 2, -hl, sy)];
    soup.loft([ring(-hh), ring(hh)]);
  }

  // 脊条压进屋面多深：按坡度算（脊条两侧才贴得住屋面），太陡时封顶
  function ridgeDrop(ridgeW, slope) {
    return Math.min((ridgeW / 2) * slope + G.RIDGE_EMBED, G.RIDGE_MAX_DROP);
  }

  // 沿屋脊线的脊条：按这一段的坡度压进屋面
  function hipBar(soup, a, b, p) {
    const run = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const slope = run < G.LEN_EPS ? 0 : Math.abs(b[1] - a[1]) / run;
    beam(soup, a, b, p.ridgeW, p.ridgeH, ridgeDrop(p.ridgeW, slope), p.ridgeW * G.HIP_EXT);
  }

  // 以 (cx, cz) 为中心、uz 为横向的矩形棱台（底半宽 bu×bv，顶半宽 tu×tv）
  function orientedFrustum(soup, cx, cz, uz, bu, bv, tu, tv, y0, y1) {
    const ux = [uz[1], -uz[0]];
    const ring = (hu, hv, y) => [
      [cx - ux[0] * hu - uz[0] * hv, y, cz - ux[1] * hu - uz[1] * hv],
      [cx - ux[0] * hu + uz[0] * hv, y, cz - ux[1] * hu + uz[1] * hv],
      [cx + ux[0] * hu + uz[0] * hv, y, cz + ux[1] * hu + uz[1] * hv],
      [cx + ux[0] * hu - uz[0] * hv, y, cz + ux[1] * hu - uz[1] * hv],
    ];
    soup.loft([ring(bu, bv, y0), ring(tu, tv, y1)]);
  }

  // ---------- 石台基 ----------

  // 一层台基：普通的是一块棱柱；须弥座是「下枋—下枭—束腰—上枭—上枋」五段放样，束腰比上下枭枋收进 xumiInset
  function addTier(soup, hx, hz, off, y0, h, p) {
    const ring = (mold, y) => rectRing(hx + off + mold, hz + off + mold, y);
    if (p.baseForm !== 'xumizuo') {
      soup.loft([ring(0, y0), ring(0, y0 + h)]);
      return;
    }
    const rings = [];
    let y = y0;
    for (const [frac, mold] of G.XUMI_PROFILE) {
      rings.push(ring(mold ? p.xumiInset : 0, y));
      y += h * frac;
    }
    rings.push(ring(p.xumiInset, y0 + h));
    soup.loft(rings);
  }

  // 石台基：w × d 是顶层台面，底下几层逐层外扩 baseInset
  function addStone(soup, r) {
    const p = r.p, tiers = p.baseTiers, h = p.baseH / tiers;
    for (let i = 0; i < tiers; i++) addTier(soup, r.w / 2, r.d / 2, (tiers - 1 - i) * p.baseInset, i * h, h, p);
  }

  // ---------- 屋身 ----------

  function addColumn(soup, cx, cz, rad, y0, y1) {
    soup.loft([ngonRing(G.COLUMN_SIDES, rad, y0, cx, cz), ngonRing(G.COLUMN_SIDES, rad, y1, cx, cz)]);
  }

  // 屋身：一块墙身；柱网开着时墙身退到柱心线以内半根柱径，外圈立柱，柱头一圈额枋
  function addBody(soups, r) {
    const soup = (kind) => soups[kind] || (soups[kind] = new Soup());
    const p = r.p, hx = r.w / 2, hz = r.d / 2;
    const rad = p.grid ? p.colD / 2 : 0;
    const inset = Math.min(rad, hx - G.MIN_HALF, hz - G.MIN_HALF);
    soup('body').loft([rectRing(hx - inset, hz - inset, r.y0), rectRing(hx - inset, hz - inset, r.y1)]);
    if (!p.grid) return;

    const nx = p.nx, nz = p.nz, columns = soup('column');
    for (let i = 0; i < nx; i++) { // 正面、背面各一排，含角柱
      const x = -hx + (i * r.w) / (nx - 1);
      addColumn(columns, x, hz, rad, r.y0, r.y1);
      addColumn(columns, x, -hz, rad, r.y0, r.y1);
    }
    for (let j = 1; j < nz - 1; j++) { // 两侧山面的中间几根
      const z = -hz + (j * r.d) / (nz - 1);
      addColumn(columns, hx, z, rad, r.y0, r.y1);
      addColumn(columns, -hx, z, rad, r.y0, r.y1);
    }

    const eh = Math.min(p.colD * G.EFANG_H_RATIO, p.bodyH * G.EFANG_MAX_RATIO), y0 = r.y1 - eh;
    box(columns, -hx, hx, y0, r.y1, hz - rad, hz + rad);
    box(columns, -hx, hx, y0, r.y1, -hz - rad, -hz + rad);
    box(columns, hx - rad, hx + rad, y0, r.y1, -hz, hz);
    box(columns, -hx - rad, -hx + rad, y0, r.y1, -hz, hz);
  }

  // ---------- 斗拱、木台基 ----------

  // 斗拱：坐在屋身上的一圈下小上大的棱台，底边是屋身轮廓，顶边是自己的 w × d
  function addDougong(soup, r) {
    soup.loft([rectRing(r.below.w / 2, r.below.d / 2, r.y0), rectRing(r.w / 2, r.d / 2, r.y1)]);
  }

  // 木台基（平座）：一块板
  function addWood(soup, r) {
    soup.loft([rectRing(r.w / 2, r.d / 2, r.y0), rectRing(r.w / 2, r.d / 2, r.y1)]);
  }

  // ---------- 腰檐 ----------

  // 腰檐：从檐口（自己的 w × d）按举折收到上沿（r.top），上沿顶边一圈围脊
  function addSkirt(roof, ridge, r) {
    const p = r.p, N = p.zheShu, c = p.curve * G.CURVE_GAIN;
    const bottom = rectRing(r.w / 2, r.d / 2, r.y0);
    const top = rectRing(r.top.w / 2, r.top.d / 2, r.y1);
    const rings = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, f = profileRun(t, c);
      rings.push(bottom.map((b, j) => [
        b[0] + (top[j][0] - b[0]) * f,
        r.y0 + p.skirtH * t,
        b[2] + (top[j][2] - b[2]) * f,
      ]));
    }
    roof.loft(rings);

    if (p.hipRidge) { // 四条角脊
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < N; i++) hipBar(ridge, rings[i][j], rings[i + 1][j], p);
      }
    }
    if (p.weiji) { // 围脊：绕上沿一圈
      const prev = rings[N - 1], ext = p.ridgeW * G.RIDGE_END_EXT;
      for (let j = 0; j < 4; j++) {
        const a = top[j], b = top[(j + 1) % 4];
        const run = Math.hypot(a[0] - prev[j][0], a[2] - prev[j][2]);
        const slope = run < G.LEN_EPS ? 0 : (a[1] - prev[j][1]) / run;
        beam(ridge, a, b, p.ridgeW, p.ridgeH, ridgeDrop(p.ridgeW, slope), ext);
      }
    }
  }

  // ---------- 顶檐 ----------

  // 局部坐标下的屋面截面：y 为相对檐口的高度，hl / hs 为沿脊 / 垂直于脊方向的半长
  function roofSections(hl0, hs0, eaveL, eaveS, p) {
    const type = p.roofType, N = p.zheShu, c = p.curve * G.CURVE_GAIN, H = p.roofH;
    const hlE = hl0 + eaveL, hsE = hs0 + eaveS;
    const secs = [];
    let gableIndex = -1;
    const at = (t, hl, hs) => secs.push({ t, y: H * t, hl, hs });
    // 长短边各自收进一段水平距离的屋面（庑殿、盝顶、悬山 / 硬山、攒尖）
    const taper = (insetLong, insetShort) => {
      for (let i = 0; i <= N; i++) {
        const t = i / N, f = profileRun(t, c);
        at(t, hlE - insetLong * f, hsE - insetShort * f);
      }
    };
    if (type === 'cuanjian') {
      taper(hlE, hsE);
    } else if (type === 'xuanshan' || type === 'yingshan') {
      taper(0, hsE);
    } else if (type === 'wudian') {
      taper(hsE * (1 - p.tuishan), hsE);
    } else if (type === 'luding') {
      const top = hsE * p.ludingRatio;
      taper((hsE - top) * (1 - p.tuishan), hsE - top);
    } else {
      // 歇山：下半四面坡，上半两坡，山花立在中间
      const fs = 1 - p.xieshanRatio; // 山花处的收进比例
      const ts = profileRise(fs, c);  // 收到这个比例时的高度比例（举折的反函数）
      const endInset = hsE * fs * (1 - p.tuishan);
      const n1 = Math.max(1, Math.round(N * ts)), n2 = Math.max(1, N - n1);
      for (let i = 0; i <= n1; i++) {
        const t = (ts * i) / n1, f = profileRun(t, c) / fs;
        at(t, hlE - endInset * f, hsE - hsE * fs * f);
      }
      for (let i = 1; i <= n2; i++) {
        const t = ts + ((1 - ts) * i) / n2, f = (profileRun(t, c) - fs) / (1 - fs);
        at(t, hlE - endInset, hsE * (1 - fs) * (1 - f)); // 上半：沿脊半长不变（山面垂直），进深从山花脚收到脊
      }
      gableIndex = n1;
    }
    return { secs, gableIndex };
  }

  // 宝顶：底环压到屋面上，向上收成棱锥
  function addFinial(soup, ringAt, y0, p, hsE, c) {
    const rb = Math.min(Math.max(hsE * G.BAODING_RATIO, G.BAODING_MIN), G.BAODING_MAX, hsE * 0.5);
    const yb = y0 + p.roofH * profileRise(1 - rb / hsE, c);
    const apex = [0, y0 + p.roofH + p.baodingH, 0];
    soup.loft([ringAt(rb, yb), ringAt(rb, yb).map(() => apex)]);
  }

  // 在局部坐标（lx 沿正脊、lz 垂直于脊）里放一座屋顶和它的脊，再经 toWorld 映射到世界。
  // across：局部「垂直于脊」方向在世界 XZ 平面里的单位向量 [x, z]。
  function addLocalRoof(roof, ridge, hl0, hs0, eaveL, eaveS, y0, p, toWorld, across) {
    const { secs, gableIndex } = roofSections(hl0, hs0, eaveL, eaveS, p);
    const W = (x, y, z) => toWorld([x, y0 + y, z]);
    roof.loft(secs.map((s) => rectRing(s.hl, s.hs, y0 + s.y).map(toWorld)));

    const type = p.roofType, main = HS.isMainRidgeType(type);
    const last = secs[secs.length - 1], prev = secs[secs.length - 2];
    const slopeTop = (last.y - prev.y) / Math.max(G.LEN_EPS, prev.hs - last.hs);
    const drop = ridgeDrop(p.ridgeW, slopeTop);

    if (main && p.mainRidge) { // 正脊
      beam(ridge, W(-last.hl, last.y, 0), W(last.hl, last.y, 0), p.ridgeW, p.ridgeH, drop, p.ridgeW * G.RIDGE_END_EXT);
    }
    if (main && p.chiwen) { // 鸱吻：正脊两端各一块上小下大的棱台
      const len = p.ridgeW * G.CHIWEN_LEN, half = p.ridgeW * G.CHIWEN_W / 2;
      for (const sx of [-1, 1]) {
        const end = W(sx * last.hl, last.y, 0), inner = W(sx * (last.hl - len), last.y, 0);
        orientedFrustum(
          ridge, (end[0] + inner[0]) / 2, (end[2] + inner[2]) / 2, across,
          len / 2, half, (len / 2) * G.CHIWEN_TOP, half * G.CHIWEN_TOP,
          end[1] - drop, end[1] + p.ridgeH * G.CHIWEN_H,
        );
      }
    }
    if (p.hipRidge) {
      const hip = (list) => {
        for (let i = 0; i < list.length - 1; i++) hipBar(ridge, W(...list[i]), W(...list[i + 1]), p);
      };
      const corners = (list) => {
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) hip(list.map((s) => [sx * s.hl, s.y, sz * s.hs]));
      };
      if (type === 'xieshan') {
        corners(secs.slice(0, gableIndex + 1)); // 戗脊：檐角到山花脚
        corners(secs.slice(gableIndex));         // 垂脊：沿山花边缘
        const a = secs[gableIndex], q = secs[gableIndex - 1];
        const slopeEnd = (a.y - q.y) / Math.max(G.LEN_EPS, q.hl - a.hl);
        for (const sx of [-1, 1]) { // 博脊：山花脚下的横脊
          beam(ridge, W(sx * a.hl, a.y, -a.hs), W(sx * a.hl, a.y, a.hs), p.ridgeW, p.ridgeH, ridgeDrop(p.ridgeW, slopeEnd), 0);
        }
      } else {
        corners(secs); // 庑殿 / 盝顶 / 攒尖：四条角脊；悬山 / 硬山：沿山面边缘的垂脊
        if (type === 'luding') { // 围脊：绕顶部平台一圈
          const ext = p.ridgeW * G.RIDGE_END_EXT;
          for (const s of [-1, 1]) {
            beam(ridge, W(-last.hl, last.y, s * last.hs), W(last.hl, last.y, s * last.hs), p.ridgeW, p.ridgeH, drop, ext);
            beam(ridge, W(s * last.hl, last.y, -last.hs), W(s * last.hl, last.y, last.hs), p.ridgeW, p.ridgeH, drop, ext);
          }
        }
      }
    }
    if (type === 'cuanjian' && p.baoding) {
      addFinial(ridge, (h, y) => rectRing(h, h, y).map(toWorld), y0, p, secs[0].hs, p.curve * G.CURVE_GAIN);
    }
  }

  // 顶檐：坐在斗拱顶上，檐口是自己的 w × d；进深大于面阔时正脊改沿 Z 向
  function addTop(roof, ridge, r) {
    const p = r.p, base = r.below, swap = base.d > base.w;
    const hl0 = (swap ? base.d : base.w) / 2, hs0 = (swap ? base.w : base.d) / 2;
    const eaveX = (r.w - base.w) / 2, eaveZ = (r.d - base.d) / 2;
    const toWorld = swap ? (q) => [q[2], q[1], -q[0]] : (q) => q; // 绕 Y 转 90°，不改变环的绕向
    addLocalRoof(roof, ridge, hl0, hs0, swap ? eaveZ : eaveX, swap ? eaveX : eaveZ, r.y0, p, toWorld, swap ? [1, 0] : [0, 1]);
  }

  // ---------- 总装 ----------

  // 可拖的边线环：选中体块时画出来，拖它的四条边改边长。x / z = 这两个方向的边能不能拖
  function handleRing(r) {
    const p = r.p, hx = r.w / 2, hz = r.d / 2;
    switch (r.type) {
      case 'stone': {
        const mold = p.baseForm === 'xumizuo' ? p.xumiInset : 0; // 须弥座的台面边在枭枋外沿
        return { hx: hx + mold, hz: hz + mold, y: r.y1, x: true, z: true };
      }
      case 'body': return { hx, hz, y: r.y0, x: true, z: true };
      case 'dougong': return { hx, hz, y: r.y1, x: true, z: true };
      case 'wood': return { hx, hz, y: (r.y0 + r.y1) / 2, x: true, z: true };
      default: return { hx, hz, y: r.y0, x: p.roofType !== 'yingshan', z: true }; // 腰檐、顶檐：檐口
    }
  }

  // 一个体块 → { parts: [{ kind, positions }], ring }
  function buildBlock(r) {
    const soups = {};
    const soup = (kind) => soups[kind] || (soups[kind] = new Soup());
    switch (r.type) {
      case 'stone': addStone(soup('stone'), r); break;
      case 'body': addBody(soups, r); break;
      case 'dougong': addDougong(soup('dougong'), r); break;
      case 'skirt': addSkirt(soup('roof'), soup('ridge'), r); break;
      case 'wood': addWood(soup('wood'), r); break;
      default: addTop(soup('roof'), soup('ridge'), r);
    }
    const parts = [];
    for (const kind of HS.KIND_ORDER) {
      if (!soups[kind]) continue;
      const positions = soups[kind].toArray();
      if (positions.length) parts.push({ kind, positions });
    }
    return { parts, ring: handleRing(r) };
  }

  HS.G = G;
  HS.buildBlock = buildBlock;
  HS.profileRun = profileRun;
  HS.profileRise = profileRise;
})(typeof globalThis !== 'undefined' ? globalThis : this);

if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.HS;
