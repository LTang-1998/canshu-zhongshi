/* 叠筑 —— 导出
 * 整个场景 → 一份网格，再写成 STL（二进制）或 OBJ（文本），给切片软件直接打印。
 * 不依赖 three.js，浏览器与 node 共用。
 *
 * 场景坐标：Y 向上，X 为面阔，Z 为进深，正面朝 +Z，单位米。
 * 导出坐标：切片软件按 Z 向上、毫米读文件，所以绕 X 轴转 90°：(x, y, z) → (x, -z, y)，
 * 地面落在 Z = 0，正面朝 -Y。旋转不改变绕向，法线仍朝外。
 * 每个体块的每类结构都是封闭实体；体块之间、结构之间贴面或重叠的地方不合并，交给切片软件。
 */
(function (root) {
  'use strict';
  const HS = root.HS;

  const E = {
    MM_PER_M: 1000,      // 场景单位是米，文件里按毫米写
    DEFAULT_RATIO: 100,  // 比例 1 : N 的默认 N
    MIN_RATIO: 1,        // 比例 1 : N 的 N 取值范围
    MAX_RATIO: 10000,
    OBJ_DECIMALS: 4,     // OBJ 顶点坐标保留的小数位（毫米）
    STL_HEADER: 'binary STL, units: mm, Z up', // 文件头不能以 solid 开头，否则会被当成文本 STL
  };

  // 比例 1 : N → 合法的 N：不是数回默认，越界夹回范围内
  function exportRatio(n) {
    const v = typeof n === 'number' || typeof n === 'string' ? Number(n) : NaN;
    if (!Number.isFinite(v)) return E.DEFAULT_RATIO;
    return Math.min(E.MAX_RATIO, Math.max(E.MIN_RATIO, v));
  }

  // 场景 → { positions, triangles, ratio, min, max, size }
  // positions：毫米、Z 向上的三角形顶点，每 9 个数一个三角形；min / max / size：外廓（毫米）
  function exportMesh(scene, ratio) {
    const n = exportRatio(ratio), k = E.MM_PER_M / n;
    const parts = []; // [顶点数组, 这一块的世界 X, 世界 Z]
    let count = 0;
    for (const st of HS.resolve(scene).stacks) {
      for (const r of st.blocks) {
        // 每一块有自己的平面中心（cx, cz）：木台基可以偏离这一摞的中轴，上面的体块跟着它
        for (const part of HS.buildBlock(r).parts) {
          parts.push([part.positions, st.x + r.cx, st.z + r.cz]);
          count += part.positions.length;
        }
      }
    }
    const positions = new Float32Array(count);
    let o = 0;
    for (const [src, wx, wz] of parts) {
      for (let i = 0; i < src.length; i += 3) {
        positions[o++] = (wx + src[i]) * k;
        positions[o++] = -(wz + src[i + 2]) * k;
        positions[o++] = src[i + 1] * k;
      }
    }
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      for (let a = 0; a < 3; a++) {
        if (positions[i + a] < min[a]) min[a] = positions[i + a];
        if (positions[i + a] > max[a]) max[a] = positions[i + a];
      }
    }
    const size = positions.length ? [max[0] - min[0], max[1] - min[1], max[2] - min[2]] : [0, 0, 0];
    return { positions, triangles: positions.length / 9, ratio: n, min, max, size };
  }

  // 一个三角形的单位法线（与绕向一致）；退化三角形给零向量
  function faceNormal(pos, t) {
    const ux = pos[t + 3] - pos[t], uy = pos[t + 4] - pos[t + 1], uz = pos[t + 5] - pos[t + 2];
    const vx = pos[t + 6] - pos[t], vy = pos[t + 7] - pos[t + 1], vz = pos[t + 8] - pos[t + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    return len > 0 ? [nx / len, ny / len, nz / len] : [0, 0, 0];
  }

  // 二进制 STL：80 字节文件头 + 三角形数（uint32）+ 每个三角形 50 字节（法线、三个顶点、属性），小端
  function toSTL(mesh) {
    const pos = mesh.positions, tris = pos.length / 9;
    const buffer = new ArrayBuffer(84 + tris * 50), view = new DataView(buffer), bytes = new Uint8Array(buffer);
    const head = E.STL_HEADER + ', scale 1:' + mesh.ratio;
    for (let i = 0; i < head.length && i < 80; i++) bytes[i] = head.charCodeAt(i);
    view.setUint32(80, tris, true);
    for (let t = 0, o = 84; t < pos.length; t += 9, o += 50) {
      const n = faceNormal(pos, t);
      view.setFloat32(o, n[0], true);
      view.setFloat32(o + 4, n[1], true);
      view.setFloat32(o + 8, n[2], true);
      for (let i = 0; i < 9; i++) view.setFloat32(o + 12 + i * 4, pos[t + i], true);
      view.setUint16(o + 48, 0, true);
    }
    return bytes;
  }

  // 文本 OBJ：顶点按位置合并去重，面用 1 起始的顶点序号引用
  function toOBJ(mesh, name) {
    const pos = mesh.positions;
    const header = [
      '# ' + E.STL_HEADER + ', scale 1:' + mesh.ratio,
      'o ' + (name || 'scene'),
    ];
    const verts = [], faces = [], index = new Map();
    const fmt = (v) => v.toFixed(E.OBJ_DECIMALS);
    for (let t = 0; t < pos.length; t += 9) {
      const f = [];
      for (let v = 0; v < 9; v += 3) {
        const key = pos[t + v] + ',' + pos[t + v + 1] + ',' + pos[t + v + 2];
        let i = index.get(key);
        if (i === undefined) {
          i = verts.length + 1;
          index.set(key, i);
          verts.push('v ' + fmt(pos[t + v]) + ' ' + fmt(pos[t + v + 1]) + ' ' + fmt(pos[t + v + 2]));
        }
        f.push(i);
      }
      faces.push('f ' + f.join(' '));
    }
    return header.concat(verts, faces, ['']).join('\n');
  }

  HS.EXPORT = E;
  HS.exportRatio = exportRatio;
  HS.exportMesh = exportMesh;
  HS.toSTL = toSTL;
  HS.toOBJ = toOBJ;
})(typeof globalThis !== 'undefined' ? globalThis : this);

if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.HS;
