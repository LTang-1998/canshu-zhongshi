/* 手搭体块生成器 —— 3D 查看器与交互
 * 透视相机做实时预览，正交相机做六视图；两套 OrbitControls 同一时刻只启用一套。
 * 画面按需渲染：只有相机、模型或选中状态变了才重画。
 * 交互：点选体块；拖选中体块的边线改边长；拖选中体块顶面上方的手柄改高度；
 * 拖顶面上方的移动手柄（石台基、第二块及以后的木台基）挪位置——本体被上层体块盖住时也挪得动；
 * 拖选中的石台基在地面上移动整摞；旋转 / 缩放 / 平移归 OrbitControls。
 */
(function (root) {
  'use strict';
  const HS = root.HS;
  const THREE = root.THREE;

  // 查看器常量：只在这里定义
  const V = {
    FOV: 35,              // 透视相机竖向视角（度）
    FIT_MARGIN: 1.2,      // 适应窗口：模型外廓再放 20%
    NEAR: 0.1,
    PERSP_FAR: 4,         // 透视远裁剪面 = 相机距离 + 外接球半径 × 此值
    ORTHO_DIST: 4,        // 正交相机离中心 = 外接球半径 × 此值
    ORTHO_FAR: 8,         // 正交远裁剪面 = 外接球半径 × (ORTHO_DIST + 此值)
    START_DIR: [0.62, 0.42, 0.66], // 初始透视方向（未归一化）
    EDGE_ANGLE: 20,       // 两面夹角超过此值（度）才画轮廓线
    VIEW_DOT: 0.9995,     // 视线与坐标轴夹角余弦超过此值，算还停在该视图上
    MAX_PIXEL_RATIO: 2,
    GRID_SIZE: 100,
    GRID_DIV: 50,
    GRID_MAJOR: 0x9c978c,
    GRID_MINOR: 0xcfcac0,
    GROUND_DROP: 0.01,    // 地面比模型底面低这么多，避免共面
    BG: 0xe9e6df,
    EDGE_COLOR: 0x1c1b19,
    MONO_EDGE: 0x55524c,
    SHADOW_OPACITY: 0.2,
    SHADOW_MAP: 2048,
    SHADOW_BIAS: -0.0004,
    SHADOW_NORMAL_BIAS: 0.04,
    SHADOW_SPAN: 1.5,     // 阴影相机半幅 = 外接球半径 × 此值
    SUN_DIR: [0.55, 1, 0.4],
    SUN_COLOR: 0xfff1dc,
    SUN_INTENSITY: 2.6,
    SKY_COLOR: 0xffffff,
    GROUND_COLOR: 0xb9b2a4,
    HEMI_INTENSITY: 1.5,
    FILL_DIR: [-0.3, -1, -0.25], // 仰视时从下方补光的方向
    FILL_COLOR: 0xffffff,
    FILL_INTENSITY: 2.2,
    EMPTY_RADIUS: 12,     // 场景为空时按这么大的范围取景（m）
    SELECT_COLOR: 0xd9480f, // 选中体块的边线环与手柄
    GHOST_OK: 0xd9480f,   // 拖放落位示意：放得下
    GHOST_BAD: 0x7a756c,  // 拖放落位示意：放不下
    GHOST_OPACITY: 0.35,
    EDGE_PX: 9,           // 指针离选中体块的边线多近算抓住这条边（像素）
    CLICK_PX: 5,          // 按下到抬起挪动不超过这么多算点击（像素）
    DRAG_MIN_SIN: 0.12,   // 指针射线与水平面夹角的正弦低于此值时，水平面上的落点算不稳，拖边改用斜面
    HANDLE_SIZE: 0.02,    // 手柄大小 = 画面竖向可视范围 × 此值
    HEIGHT_GAP: 1.4,      // 高度手柄悬在顶面上方 = 手柄大小 × 此值
    MOVE_GAP: 2.6,        // 移动手柄在屏幕上离高度手柄 = 手柄大小 × 此值（沿相机的右方向并排）
    HEIGHT_MIN_FLAT: 0.2, // 视线与水平面夹角的正弦低于此值（近乎俯视 / 仰视）时，拖高度改按屏幕上的上下挪动换算
    SNAP: 0.1,            // 落点与移动整摞时吸附到这么宽的格（m）
    GROUND_FAR: 400,      // 落点离相机超过这么远就不算落在地面上（m）
    TIE_EPS: 1e-4,        // 几处命中的距离差不超过这么多算打平（共面重叠），取后放的那块
  };

  // 视角：dir 为相机相对模型中心的方向。六视图按第一角画法摆放
  //（俯视时正面在下、仰视时正面在上、左视时正面在右）。
  const VIEWS = [
    { id: 'persp', label: '透视', key: '0', dir: null },
    { id: 'front', label: '正视', key: '1', dir: [0, 0, 1] },
    { id: 'back', label: '后视', key: '2', dir: [0, 0, -1] },
    { id: 'left', label: '左视', key: '3', dir: [-1, 0, 0] },
    { id: 'right', label: '右视', key: '4', dir: [1, 0, 0] },
    { id: 'top', label: '俯视', key: '5', dir: [0, 1, 0] },
    { id: 'bottom', label: '仰视', key: '6', dir: [0, -1, 0] },
  ];
  const AXO_LABEL = '轴测';

  // 移动手柄的几何：三根细方条拼成的立体十字
  function crossGeometry() {
    const bar = (sx, sy, sz) => new THREE.BoxGeometry(sx, sy, sz).toNonIndexed().getAttribute('position').array;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([...bar(1.8, 0.36, 0.36), ...bar(0.36, 1.8, 0.36), ...bar(0.36, 0.36, 1.8)]), 3));
    return geo;
  }

  // 这类体块选中时能不能挪：石台基（挪整摞）、第二块及以后的木台基（挪它自己这一串）；首块木台基不能挪
  const movable = (info) => info.type === 'stone' || (info.type === 'wood' && !info.first);

  function createViewer(canvas, stage, hooks) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, V.MAX_PIXEL_RATIO));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(V.BG);
    scene.add(new THREE.HemisphereLight(V.SKY_COLOR, V.GROUND_COLOR, V.HEMI_INTENSITY));

    const sun = new THREE.DirectionalLight(V.SUN_COLOR, V.SUN_INTENSITY);
    sun.castShadow = true;
    sun.shadow.mapSize.set(V.SHADOW_MAP, V.SHADOW_MAP);
    sun.shadow.bias = V.SHADOW_BIAS;
    sun.shadow.normalBias = V.SHADOW_NORMAL_BIAS;
    scene.add(sun, sun.target);

    // 仰视专用补光：平时强度为 0，只有仰视时点亮，否则底面一片黑
    const fill = new THREE.DirectionalLight(V.FILL_COLOR, 0);
    fill.position.set(V.FILL_DIR[0], V.FILL_DIR[1], V.FILL_DIR[2]).multiplyScalar(100);
    scene.add(fill);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(V.GRID_SIZE, V.GRID_SIZE),
      new THREE.ShadowMaterial({ opacity: V.SHADOW_OPACITY }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -V.GROUND_DROP;
    ground.receiveShadow = true;
    const grid = new THREE.GridHelper(V.GRID_SIZE, V.GRID_DIV, V.GRID_MAJOR, V.GRID_MINOR);
    scene.add(ground, grid);

    // 模型：每个体块每类结构一个网格 + 一组轮廓线
    const model = new THREE.Group();
    scene.add(model);
    const materials = {};
    for (const kind of HS.KIND_ORDER) {
      materials[kind] = new THREE.MeshStandardMaterial({
        color: HS.KINDS[kind].color,
        roughness: 0.92,
        metalness: 0,
        flatShading: true,
        polygonOffset: true, // 面略往后让，轮廓线不被遮住
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
    }
    const lineMaterial = new THREE.LineBasicMaterial({ color: V.EDGE_COLOR });

    // 选中体块：轮廓、边线环、手柄。环和手柄画在最上面，不被别的体块挡住
    const gizmo = new THREE.Group();
    scene.add(gizmo);
    const onTop = { depthTest: false, transparent: true };
    const selectLineMaterial = new THREE.LineBasicMaterial({ color: V.SELECT_COLOR });
    const ringMaterial = new THREE.LineBasicMaterial(Object.assign({ color: V.SELECT_COLOR }, onTop));
    const handleMaterial = new THREE.MeshBasicMaterial(Object.assign({ color: V.SELECT_COLOR }, onTop));
    const handleGeometry = new THREE.BoxGeometry(1, 1, 1);
    const heightGeometry = new THREE.ConeGeometry(0.5, 1, 4); // 高度手柄：朝上的小棱锥
    const moveGeometry = crossGeometry(); // 移动手柄：立体十字

    // 拖放时的落位示意
    const ghostLineMaterial = new THREE.LineBasicMaterial({ color: V.GHOST_OK });
    const ghost = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: V.GHOST_OK, transparent: true, opacity: V.GHOST_OPACITY, depthWrite: false, flatShading: true }),
    );
    ghost.add(new THREE.LineSegments(new THREE.EdgesGeometry(ghost.geometry), ghostLineMaterial));
    ghost.visible = false;
    scene.add(ghost);

    const blocks = new Map(); // 体块 id → { stackId, x, z, type, ring, meshes }
    let pickables = [];
    let lines = [];
    let handles = [];
    let hot = null; // 指针正悬着的那条边
    let heightHandle = null; // 选中体块顶面上方的高度手柄
    let hotHeight = false; // 指针正悬着高度手柄
    let moveHandle = null; // 选中体块顶面上方的移动手柄（石台基、第二块及以后的木台基）
    let hotMove = false; // 指针正悬着移动手柄
    let selectedId = null;
    let showEdges = true;
    let bounds = null; // { box, center, radius }

    // 相机与控制器
    const persp = new THREE.PerspectiveCamera(V.FOV, 1, V.NEAR, 1000);
    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, V.NEAR, 1000);
    persp.position.set(V.START_DIR[0], V.START_DIR[1], V.START_DIR[2]).multiplyScalar(50);
    const perspCtl = new THREE.OrbitControls(persp, canvas);
    const orthoCtl = new THREE.OrbitControls(ortho, canvas);
    orthoCtl.enabled = false;

    let mode = 'persp'; // 'persp' 或某个视图 id
    let aspect = 1;     // 视口宽高比（正交相机没有 aspect 属性，由查看器自己记）
    let dirty = true;
    let lastView = null;
    const listeners = [];
    const invalidate = () => { dirty = true; };
    const snapTo = (v) => Number((Math.round(v / V.SNAP) * V.SNAP).toFixed(4)); // 吸附到 V.SNAP 宽的格

    const activeCamera = () => (mode === 'persp' ? persp : ortho);
    const activeControl = () => (mode === 'persp' ? perspCtl : orthoCtl);

    function currentView() {
      if (mode === 'persp') return 'persp';
      const d = ortho.position.clone().sub(orthoCtl.target).normalize();
      for (const v of VIEWS) {
        if (v.dir && d.x * v.dir[0] + d.y * v.dir[1] + d.z * v.dir[2] > V.VIEW_DOT) return v.id;
      }
      return 'axo'; // 正交相机被转离了标准方向
    }

    function notify(force) {
      const view = currentView();
      if (!force && view === lastView) return;
      lastView = view;
      for (const fn of listeners) fn(view);
    }

    for (const ctl of [perspCtl, orthoCtl]) {
      ctl.enableDamping = true;
      ctl.dampingFactor = 0.12;
      ctl.addEventListener('change', () => { updateClipping(); invalidate(); notify(false); });
    }

    // 让两台相机的裁剪面始终罩住模型：模型变大或相机拉远后，旧的远裁剪面会把远处切掉
    function updateClipping() {
      if (!bounds) return;
      const far = Math.max(
        persp.position.distanceTo(bounds.center),
        ortho.position.distanceTo(bounds.center),
      ) + bounds.radius * V.PERSP_FAR;
      for (const cam of [persp, ortho]) {
        cam.near = V.NEAR;
        cam.far = far;
        cam.updateProjectionMatrix();
      }
    }

    // 模型整个落在画面内吗：外廓八个角点都在视锥里
    function inView() {
      const cam = activeCamera();
      cam.updateMatrixWorld();
      const v = new THREE.Vector3(), { box } = bounds;
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam);
        if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || v.z < -1 || v.z > 1) return false;
      }
      return true;
    }

    // 手柄大小跟着画面缩放，远处不至于小到点不着
    function spanOf() {
      return mode === 'persp'
        ? 2 * Math.tan(THREE.MathUtils.degToRad(persp.fov) / 2) * persp.position.distanceTo(perspCtl.target)
        : (ortho.top - ortho.bottom) / ortho.zoom;
    }

    function updateHandles() {
      if (!handles.length && !heightHandle && !moveHandle) return;
      const size = spanOf() * V.HANDLE_SIZE;
      for (const h of handles) {
        const e = h.userData.edge;
        h.scale.setScalar(size * (hot && hot.axis === e.axis && hot.sign === e.sign ? 1.5 : 1));
      }
      if (heightHandle) {
        heightHandle.scale.set(size * 1.3, size * (hotHeight ? 2.3 : 1.7), size * 1.3);
        heightHandle.position.y = heightHandle.userData.top + size * V.HEIGHT_GAP;
      }
      if (moveHandle) { // 和高度手柄并排：在屏幕上往右挪一点；两个都画在最上层，不被别的体块挡住
        const cam = activeCamera();
        cam.updateMatrixWorld();
        const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
        moveHandle.scale.setScalar(size * (hotMove ? 1.6 : 1.1));
        moveHandle.position.set(right.x * size * V.MOVE_GAP, moveHandle.userData.top + size * V.HEIGHT_GAP, right.z * size * V.MOVE_GAP);
      }
    }

    function frame() {
      root.requestAnimationFrame(frame);
      if (activeControl().update()) invalidate();
      if (!dirty) return;
      dirty = false;
      updateHandles();
      renderer.render(scene, mode === 'persp' ? persp : ortho);
    }

    // ---------- 模型 ----------

    function clearGroup(group) {
      for (const child of group.children.slice()) {
        group.remove(child);
        child.traverse((o) => { if (o.geometry && o.geometry !== handleGeometry && o.geometry !== heightGeometry && o.geometry !== moveGeometry) o.geometry.dispose(); });
      }
    }

    // resolved：stack.js 的 resolve(scene)。refit：模型长出画面时要不要自动退后重新框景
    function setScene(resolved, refit) {
      clearGroup(model);
      blocks.clear();
      pickables = [];
      lines = [];
      for (const st of resolved.stacks) {
        const group = new THREE.Group();
        group.position.set(st.x, 0, st.z);
        for (const r of st.blocks) {
          const built = HS.buildBlock(r);
          // 每一块有自己的平面中心（cx, cz）：木台基可以偏离这一摞的中轴，上面的体块跟着它
          const info = { stackId: st.id, x: st.x + r.cx, z: st.z + r.cz, type: r.type, first: !!r.first, ring: built.ring, meshes: [], y0: r.y0, y1: r.y1, parent: r.below ? r.below.id : null, kids: [] };
          for (const part of built.parts) {
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
            geo.computeVertexNormals();
            const mesh = new THREE.Mesh(geo, materials[part.kind]);
            mesh.position.set(r.cx, 0, r.cz);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.userData.blockId = r.id;
            mesh.userData.kind = part.kind;
            const line = new THREE.LineSegments(new THREE.EdgesGeometry(geo, V.EDGE_ANGLE), lineMaterial);
            line.position.copy(mesh.position);
            line.visible = showEdges;
            group.add(mesh, line);
            info.meshes.push(mesh);
            pickables.push(mesh);
            lines.push(line);
          }
          blocks.set(r.id, info);
          if (info.parent !== null) blocks.get(info.parent).kids.push(r.id);
        }
        model.add(group);
      }
      model.updateMatrixWorld(true); // 外廓与阴影范围要算上每一摞、每一块的位置

      const box = new THREE.Box3();
      for (const mesh of pickables) box.expandByObject(mesh);
      if (box.isEmpty()) {
        box.set(new THREE.Vector3(-V.EMPTY_RADIUS, 0, -V.EMPTY_RADIUS), new THREE.Vector3(V.EMPTY_RADIUS, V.EMPTY_RADIUS * 0.6, V.EMPTY_RADIUS));
      }
      const center = box.getCenter(new THREE.Vector3());
      const radius = box.getSize(new THREE.Vector3()).length() / 2;
      bounds = { box, center, radius };

      // 阴影相机罩住整个模型
      sun.position.copy(center).addScaledVector(new THREE.Vector3(V.SUN_DIR[0], V.SUN_DIR[1], V.SUN_DIR[2]).normalize(), radius * 2);
      sun.target.position.copy(center);
      const sc = sun.shadow.camera;
      sc.left = sc.bottom = -radius * V.SHADOW_SPAN;
      sc.right = sc.top = radius * V.SHADOW_SPAN;
      sc.near = V.NEAR;
      sc.far = radius * 4.5;
      sc.updateProjectionMatrix();

      updateClipping();
      if (refit && !inView()) fit(); // 模型长大到画面装不下时自动退后；变小则不自动拉近
      updateGizmo();
      invalidate();
    }

    // 选中体块的边线环：四条边各自的方向（axis）、正负（sign）与两端的坐标（相对这一摞的中心）。
    // 边线和手柄都画在跟着这一摞走的 gizmo 组里，拾取时再加上这一摞的位置
    function ringEdges(info) {
      const { hx, hz, y } = info.ring;
      const corner = (x, z) => new THREE.Vector3(x, y, z);
      return [
        { axis: 'z', sign: -1, on: info.ring.z, a: corner(-hx, -hz), b: corner(hx, -hz) }, // 后
        { axis: 'x', sign: 1, on: info.ring.x, a: corner(hx, -hz), b: corner(hx, hz) },    // 右
        { axis: 'z', sign: 1, on: info.ring.z, a: corner(hx, hz), b: corner(-hx, hz) },    // 前
        { axis: 'x', sign: -1, on: info.ring.x, a: corner(-hx, hz), b: corner(-hx, -hz) }, // 左
      ];
    }

    // 选中体块的轮廓、可拖的边线环和四个手柄
    function updateGizmo() {
      clearGroup(gizmo);
      handles = [];
      hot = null;
      heightHandle = null;
      hotHeight = false;
      moveHandle = null;
      hotMove = false;
      const info = blocks.get(selectedId);
      if (!info) return;
      gizmo.position.set(info.x, 0, info.z);
      for (const mesh of info.meshes) { // 柱子太密，不描它们的边
        if (mesh.userData.kind !== 'column') gizmo.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, V.EDGE_ANGLE), selectLineMaterial));
      }
      const edges = ringEdges(info);
      const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(edges.map((e) => e.a)), ringMaterial);
      ring.renderOrder = 11;
      gizmo.add(ring);
      for (const e of edges) {
        if (!e.on) continue;
        const handle = new THREE.Mesh(handleGeometry, handleMaterial);
        handle.position.set((e.a.x + e.b.x) / 2, e.a.y, (e.a.z + e.b.z) / 2);
        handle.renderOrder = 12;
        handle.userData.edge = e;
        gizmo.add(handle);
        handles.push(handle);
      }
      // 高度手柄：悬在选中体块顶面中心上方
      heightHandle = new THREE.Mesh(heightGeometry, handleMaterial);
      heightHandle.renderOrder = 12;
      heightHandle.userData.top = info.y1;
      heightHandle.position.set(0, info.y1, 0);
      gizmo.add(heightHandle);
      // 移动手柄：只有石台基和第二块及以后的木台基才有；本体被上层体块盖住时也能按住它挪
      if (movable(info)) {
        moveHandle = new THREE.Mesh(moveGeometry, handleMaterial);
        moveHandle.renderOrder = 12;
        moveHandle.userData.top = info.y1;
        moveHandle.position.set(0, info.y1, 0);
        gizmo.add(moveHandle);
      }
    }

    function setSelection(id) {
      selectedId = id;
      updateGizmo();
      invalidate();
    }

    function setColorMode(m) {
      for (const kind of HS.KIND_ORDER) {
        materials[kind].color.setHex(m === 'mono' ? HS.MONO_COLOR : HS.KINDS[kind].color);
      }
      lineMaterial.color.setHex(m === 'mono' ? V.MONO_EDGE : V.EDGE_COLOR);
      invalidate();
    }

    function setEdges(on) {
      showEdges = on;
      for (const line of lines) line.visible = on;
      invalidate();
    }

    // ---------- 拾取 ----------

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    function aim(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      const cam = activeCamera();
      cam.updateMatrixWorld();
      raycaster.setFromCamera(ndc, cam);
      return raycaster;
    }

    // 指针指着的是哪一块：取最近的命中；几块共面重叠时（比如压在首块木台基上的第二块）取后放的那块
    function pickBlock(clientX, clientY) {
      const hits = aim(clientX, clientY).intersectObjects(pickables, false);
      if (!hits.length) return null;
      let best = hits[0];
      for (const h of hits) {
        if (h.distance > hits[0].distance + V.TIE_EPS) break; // 命中按距离排好序
        if (h.object.userData.blockId > best.object.userData.blockId) best = h;
      }
      return best.object.userData.blockId;
    }

    // 指针射线与地面（y = 0）的交点
    function groundPoint(clientX, clientY) {
      const ray = aim(clientX, clientY).ray;
      if (!(ray.direction.y < -1e-6)) return null;
      const t = -ray.origin.y / ray.direction.y;
      if (!(t > 0) || t > V.GROUND_FAR) return null;
      return new THREE.Vector3(ray.origin.x + ray.direction.x * t, 0, ray.origin.z + ray.direction.z * t);
    }

    function toScreen(x, y, z) {
      const cam = activeCamera();
      cam.updateMatrixWorld();
      const rect = canvas.getBoundingClientRect();
      const v = new THREE.Vector3(x, y, z).project(cam);
      return [((v.x + 1) / 2) * rect.width, ((1 - v.y) / 2) * rect.height];
    }

    function distToSegment(px, py, a, b) {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.min(1, Math.max(0, ((px - a[0]) * dx + (py - a[1]) * dy) / len2)) : 0;
      return Math.hypot(px - (a[0] + dx * t), py - (a[1] + dy * t));
    }

    // 指针抓住的是选中体块边线环上的哪条边（按屏幕距离找最近的）
    function edgeAt(clientX, clientY) {
      const info = blocks.get(selectedId);
      if (!info) return null;
      const rect = canvas.getBoundingClientRect();
      const px = clientX - rect.left, py = clientY - rect.top;
      let best = null, bestD = V.EDGE_PX;
      for (const e of ringEdges(info)) {
        if (!e.on) continue;
        const d = distToSegment(px, py, toScreen(info.x + e.a.x, e.a.y, info.z + e.a.z), toScreen(info.x + e.b.x, e.a.y, info.z + e.b.z));
        if (d < bestD) { best = e; bestD = d; }
      }
      return best;
    }

    // 指针离某个手柄（高度 / 移动）在屏幕上够不够近；half = 手柄半宽（米）
    function nearHandle(handle, half, clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const cam = activeCamera();
      cam.updateMatrixWorld();
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      const cx = handle.position.x + gizmo.position.x, cy = handle.position.y, cz = handle.position.z + gizmo.position.z;
      const a = toScreen(cx, cy, cz), b = toScreen(cx + right.x * half, cy + right.y * half, cz + right.z * half);
      const radius = Math.max(V.EDGE_PX, Math.hypot(b[0] - a[0], b[1] - a[1]) * 1.5);
      return Math.hypot(clientX - rect.left - a[0], clientY - rect.top - a[1]) <= radius;
    }

    // 指针抓住的是不是高度手柄 / 移动手柄（按屏幕距离）
    function heightAt(clientX, clientY) {
      return !!heightHandle && nearHandle(heightHandle, spanOf() * V.HANDLE_SIZE * 0.65, clientX, clientY);
    }

    function moveAt(clientX, clientY) {
      return !!moveHandle && nearHandle(moveHandle, spanOf() * V.HANDLE_SIZE * 0.9, clientX, clientY);
    }

    // 指针射线与高度 y 的水平面的交点
    function planePoint(clientX, clientY, y) {
      const ray = aim(clientX, clientY).ray;
      if (Math.abs(ray.direction.y) < 1e-6) return null;
      const t = (y - ray.origin.y) / ray.direction.y;
      if (!(t > 0) || t > V.GROUND_FAR) return null;
      return new THREE.Vector3(ray.origin.x + ray.direction.x * t, y, ray.origin.z + ray.direction.z * t);
    }

    // ---------- 指针交互 ----------

    let drag = null; // { kind: 'edge' | 'height' | 'move' | 'press', ... }

    function setHot(e) {
      if (hot === e) return;
      hot = e;
      invalidate();
    }

    function setHotHeight(on) {
      if (hotHeight === on) return;
      hotHeight = on;
      invalidate();
    }

    function setHotMove(on) {
      if (hotMove === on) return;
      hotMove = on;
      invalidate();
    }

    function hover(clientX, clientY) {
      const info = blocks.get(selectedId);
      const onMove = !!info && moveAt(clientX, clientY);
      const onHeight = !onMove && !!info && heightAt(clientX, clientY);
      setHotMove(onMove);
      setHotHeight(onHeight);
      const e = onMove || onHeight ? null : edgeAt(clientX, clientY);
      setHot(e);
      const id = e || onMove || onHeight ? null : pickBlock(clientX, clientY);
      canvas.style.cursor = onMove ? 'move'
        : onHeight ? 'ns-resize'
          : e ? (e.axis === 'x' ? 'ew-resize' : 'ns-resize')
            : id !== null && id === selectedId && movable(info) ? 'move'
              : id !== null ? 'pointer' : '';
    }

    function beginEdgeDrag(e, clientX, clientY) {
      const info = blocks.get(selectedId);
      const { hx, hz, y } = info.ring;
      const ray = aim(clientX, clientY).ray;
      // 边在水平面里移动：用过这条边的水平面，指针落在这条边上，拖多少跟多少。
      // 视线太贴近水平（平视、指针快到地平线）时落点算不稳，退回「过这条边、最正对相机」的斜面
      const level = Math.abs(ray.direction.y) > V.DRAG_MIN_SIN;
      let plane;
      if (level) {
        plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
      } else {
        const dir = e.axis === 'x' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0); // 这条边的走向
        const origin = e.axis === 'x'
          ? new THREE.Vector3(info.x + e.sign * hx, y, info.z)
          : new THREE.Vector3(info.x, y, info.z + e.sign * hz);
        const view = activeCamera().getWorldDirection(new THREE.Vector3());
        const normal = new THREE.Vector3().crossVectors(dir, new THREE.Vector3().crossVectors(view, dir));
        if (normal.lengthSq() < 1e-4) return null; // 视线正好顺着这条边，拖不动
        plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal.normalize(), origin);
      }
      const start = new THREE.Vector3();
      if (!ray.intersectPlane(plane, start)) return null;
      return { kind: 'edge', id: selectedId, axis: e.axis, sign: e.sign, plane, start, level };
    }

    function moveEdgeDrag(clientX, clientY) {
      const ray = aim(clientX, clientY).ray;
      if (drag.level && Math.abs(ray.direction.y) < V.DRAG_MIN_SIN) return; // 指针到了地平线附近，这一帧不动
      const hit = new THREE.Vector3();
      if (!ray.intersectPlane(drag.plane, hit)) return;
      const along = drag.axis === 'x' ? hit.x - drag.start.x : hit.z - drag.start.z;
      hooks.onEdgeDrag(drag.id, drag.axis, along * drag.sign, 'move');
    }

    function beginHeightDrag(clientX, clientY) {
      const info = blocks.get(selectedId);
      const origin = new THREE.Vector3(info.x, heightHandle.position.y, info.z);
      const view = activeCamera().getWorldDirection(new THREE.Vector3());
      const flat = new THREE.Vector3(view.x, 0, view.z);
      if (flat.length() > V.HEIGHT_MIN_FLAT) {
        // 竖直面：过手柄、正对相机，指针上下挪多少、手柄跟多少
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(flat.normalize(), origin);
        const start = new THREE.Vector3();
        if (aim(clientX, clientY).ray.intersectPlane(plane, start)) return { kind: 'height', id: selectedId, plane, start, perPx: 0 };
      }
      // 近乎俯视 / 仰视：竖直面与视线平行，改按屏幕上的上下挪动换算
      return { kind: 'height', id: selectedId, plane: null, start: new THREE.Vector3(clientX, clientY, 0), perPx: spanOf() / canvas.getBoundingClientRect().height };
    }

    function moveHeightDrag(clientX, clientY) {
      let dy;
      if (drag.plane) {
        const hit = new THREE.Vector3();
        if (!aim(clientX, clientY).ray.intersectPlane(drag.plane, hit)) return;
        dy = hit.y - drag.start.y;
      } else {
        dy = (drag.start.y - clientY) * drag.perPx;
      }
      hooks.onHeightDrag(drag.id, dy, 'move');
    }

    function moveDrag(clientX, clientY) {
      const p = drag.onWood ? planePoint(clientX, clientY, drag.y) : groundPoint(clientX, clientY);
      if (!p) return;
      const x = snapTo(p.x - drag.ox), z = snapTo(p.z - drag.oz);
      if (drag.onWood) hooks.onMoveWood(drag.blockId, x, z, 'move');
      else hooks.onMove(drag.stackId, x, z, 'move');
    }

    // 按住移动手柄：石台基带着整摞在地面上挪，木台基连同它上面的体块在它坐的顶面上挪
    function beginMoveDrag(clientX, clientY) {
      const info = blocks.get(selectedId), onWood = info.type === 'wood';
      const p = onWood ? planePoint(clientX, clientY, info.y0) : groundPoint(clientX, clientY);
      if (!p) return null;
      return { kind: 'move', stackId: info.stackId, blockId: selectedId, onWood, y: info.y0, ox: p.x - info.x, oz: p.z - info.z };
    }

    function startMove(dragState, info) {
      drag = dragState;
      activeControl().enabled = false;
      canvas.style.cursor = 'move';
      if (drag.onWood) hooks.onMoveWood(drag.blockId, info.x, info.z, 'start');
      else hooks.onMove(drag.stackId, info.x, info.z, 'start');
    }

    // 按下：先于 OrbitControls（捕获阶段）。抓住移动手柄、高度手柄、边线、选中的石台基或木台基时，这一拽归我们
    stage.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.target !== canvas) return;
      const info = blocks.get(selectedId);
      if (info && moveAt(ev.clientX, ev.clientY)) {
        const d = beginMoveDrag(ev.clientX, ev.clientY);
        if (d) startMove(d, info);
        return;
      }
      if (info && heightAt(ev.clientX, ev.clientY)) {
        drag = beginHeightDrag(ev.clientX, ev.clientY);
        activeControl().enabled = false;
        canvas.style.cursor = 'ns-resize';
        hooks.onHeightDrag(drag.id, 0, 'start');
        return;
      }
      const e = edgeAt(ev.clientX, ev.clientY);
      if (e) {
        drag = e && beginEdgeDrag(e, ev.clientX, ev.clientY);
        if (drag) {
          activeControl().enabled = false;
          canvas.style.cursor = e.axis === 'x' ? 'ew-resize' : 'ns-resize';
          hooks.onEdgeDrag(drag.id, drag.axis, 0, 'start');
        }
        return;
      }
      const id = pickBlock(ev.clientX, ev.clientY);
      const onWood = !!info && info.type === 'wood';
      const canMove = id !== null && id === selectedId && movable(info);
      if (canMove) activeControl().enabled = false; // 按在选中的石台基 / 木台基上：这一拽多半是挪位置，别让视角先转起来
      drag = { kind: 'press', x: ev.clientX, y: ev.clientY, id, moved: false, canMove, onWood };
    }, true);

    // 移动与抬起挂在 window 上：指针拖出画布也收得到，不依赖指针捕获
    root.addEventListener('pointermove', (ev) => {
      if (!drag) {
        if (ev.target === canvas) hover(ev.clientX, ev.clientY);
        else { setHot(null); setHotHeight(false); setHotMove(false); }
        return;
      }
      if (ev.buttons === 0) { endDrag(); return; } // 按键已经在别处松开了：这一拽早就结束了
      if (drag.kind === 'edge') {
        moveEdgeDrag(ev.clientX, ev.clientY);
      } else if (drag.kind === 'height') {
        moveHeightDrag(ev.clientX, ev.clientY);
      } else if (drag.kind === 'move') {
        moveDrag(ev.clientX, ev.clientY);
      } else if (!drag.moved && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > V.CLICK_PX) {
        drag.moved = true;
        const info = blocks.get(selectedId);
        const p = drag.canMove && (drag.onWood ? planePoint(ev.clientX, ev.clientY, info.y0) : groundPoint(ev.clientX, ev.clientY));
        if (p) { // 选中的石台基：整摞在地面上挪；选中的木台基：连同它上面的体块在顶面上挪
          startMove({ kind: 'move', stackId: info.stackId, blockId: selectedId, onWood: drag.onWood, y: info.y0, ox: p.x - info.x, oz: p.z - info.z }, info);
        }
      }
    });

    function endDrag() {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.kind === 'edge') {
        activeControl().enabled = true;
        hooks.onEdgeDrag(d.id, d.axis, 0, 'end');
      } else if (d.kind === 'height') {
        activeControl().enabled = true;
        hooks.onHeightDrag(d.id, 0, 'end');
      } else if (d.kind === 'move') {
        activeControl().enabled = true;
        if (d.onWood) hooks.onMoveWood(d.blockId, 0, 0, 'end');
        else hooks.onMove(d.stackId, 0, 0, 'end');
      } else {
        if (d.canMove) activeControl().enabled = true;
        if (!d.moved) hooks.onSelect(d.id); // 没挪动：算一次点击
      }
    }
    root.addEventListener('pointerup', endDrag);
    root.addEventListener('pointercancel', endDrag);

    // ---------- 拖放落点 ----------

    // 从体块库拖进来时，指针指的是哪块体块、顶面上的哪个位置，还是空地面
    function pickDrop(clientX, clientY, type) {
      const id = pickBlock(clientX, clientY);
      if (id !== null) {
        let targetId = id;
        if (HS.RULES[type].multi) { // 多块木台基：找离指针最近的、还能接木台基的斗拱 / 腰檐
          const seen = new Set(), queue = [id];
          while (queue.length) {
            const bid = queue.shift();
            if (seen.has(bid)) continue;
            seen.add(bid);
            const b = blocks.get(bid);
            if (HS.RULES[type].on.includes(b.type) && (!b.kids.length || blocks.get(b.kids[0]).type === type)) { targetId = bid; break; }
            if (b.parent !== null) queue.push(b.parent);
            for (const k of b.kids) queue.push(k);
          }
        } else { // 别的体块：接到指针所在这条链的顶头
          while (blocks.get(targetId).kids.length) targetId = blocks.get(targetId).kids[0];
        }
        const target = blocks.get(targetId);
        const p = planePoint(clientX, clientY, target.y1); // 木台基的落点：指针射线与这块顶面所在水平面的交点，吸附到格
        return { kind: 'block', blockId: targetId, x: p ? snapTo(p.x) : target.x, z: p ? snapTo(p.z) : target.z };
      }
      const g = groundPoint(clientX, clientY);
      if (!g) return null;
      return { kind: 'ground', x: snapTo(g.x), z: snapTo(g.z) };
    }

    // g = { x, y, z, w, h, d, ok }：在 (x, y, z) 处画一个 w × h × d 的示意块；不给就收起
    function setGhost(g) {
      if (!g) {
        ghost.visible = false;
      } else {
        ghost.visible = true;
        ghost.position.set(g.x, g.y + g.h / 2, g.z);
        ghost.scale.set(g.w, g.h, g.d);
        ghost.material.color.setHex(g.ok ? V.GHOST_OK : V.GHOST_BAD);
        ghostLineMaterial.color.setHex(g.ok ? V.GHOST_OK : V.GHOST_BAD);
      }
      invalidate();
    }

    // ---------- 相机 ----------

    function fitPersp() {
      if (!bounds) return;
      const { center, radius } = bounds;
      const dir = persp.position.clone().sub(perspCtl.target);
      if (dir.lengthSq() < 1e-12) dir.set(V.START_DIR[0], V.START_DIR[1], V.START_DIR[2]);
      dir.normalize();
      const vfov = THREE.MathUtils.degToRad(persp.fov);
      const hfov = 2 * Math.atan(Math.tan(vfov / 2) * persp.aspect);
      const dist = (radius / Math.sin(Math.min(vfov, hfov) / 2)) * V.FIT_MARGIN;
      perspCtl.target.copy(center);
      persp.position.copy(center).addScaledVector(dir, dist);
      persp.near = V.NEAR;
      persp.far = dist + radius * V.PERSP_FAR;
      persp.updateProjectionMatrix();
      perspCtl.update();
      invalidate();
    }

    // 让正交相机沿当前朝向把整个模型框进画面
    function fitOrtho() {
      if (!bounds) return;
      const { box, center, radius } = bounds;
      const dir = ortho.position.clone().sub(orthoCtl.target);
      if (dir.lengthSq() < 1e-12) dir.set(0, 0, 1);
      dir.normalize();
      orthoCtl.target.copy(center);
      ortho.position.copy(center).addScaledVector(dir, radius * V.ORTHO_DIST);
      ortho.up.set(0, 1, 0);
      ortho.lookAt(center);
      ortho.updateMatrixWorld();

      const right = new THREE.Vector3().setFromMatrixColumn(ortho.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(ortho.matrixWorld, 1);
      let ex = 0, ey = 0;
      const d = new THREE.Vector3();
      for (let i = 0; i < 8; i++) {
        d.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
        ex = Math.max(ex, Math.abs(d.dot(right)));
        ey = Math.max(ey, Math.abs(d.dot(up)));
      }
      const halfH = Math.max(ey, ex / aspect) * V.FIT_MARGIN;
      ortho.top = halfH;
      ortho.bottom = -halfH;
      ortho.left = -halfH * aspect;
      ortho.right = halfH * aspect;
      ortho.zoom = 1;
      ortho.near = V.NEAR;
      ortho.far = radius * (V.ORTHO_DIST + V.ORTHO_FAR);
      ortho.updateProjectionMatrix();
      orthoCtl.update();
      invalidate();
    }

    // 切到某个视角并把模型框进画面；点哪个视角都重新框一次
    function setView(id) {
      const v = VIEWS.find((x) => x.id === id);
      if (!v) return;
      if (id === 'persp') {
        mode = 'persp';
        perspCtl.enabled = true;
        orthoCtl.enabled = false;
        ground.visible = true;
        grid.visible = true;
        fill.intensity = 0;
        fitPersp();
      } else {
        mode = id;
        perspCtl.enabled = false;
        orthoCtl.enabled = true;
        ground.visible = grid.visible = id !== 'bottom'; // 仰视时地面会挡住模型
        fill.intensity = id === 'bottom' ? V.FILL_INTENSITY : 0;
        if (bounds) {
          ortho.position.copy(bounds.center).addScaledVector(new THREE.Vector3(v.dir[0], v.dir[1], v.dir[2]), bounds.radius * V.ORTHO_DIST);
          orthoCtl.target.copy(bounds.center);
        }
        fitOrtho();
      }
      invalidate();
      notify(true);
    }

    function fit() {
      if (mode === 'persp') fitPersp();
      else fitOrtho();
      notify(true);
    }

    function resize() {
      const w = stage.clientWidth, h = stage.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      aspect = w / h;
      persp.aspect = aspect;
      persp.updateProjectionMatrix();
      const halfH = ortho.top; // 正交：保持竖向比例，只改宽高比
      ortho.left = -halfH * aspect;
      ortho.right = halfH * aspect;
      ortho.updateProjectionMatrix();
      invalidate();
    }

    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(stage);
    root.addEventListener('resize', resize);
    resize();
    root.requestAnimationFrame(frame);

    return {
      setScene,
      setSelection,
      setColorMode,
      setEdges,
      setView,
      fit,
      currentView,
      onViewChange(fn) { listeners.push(fn); },
      pickDrop,
      setGhost,
      size() {
        const s = bounds.box.getSize(new THREE.Vector3());
        return { width: s.x, depth: s.z, height: s.y };
      },
    };
  }

  HS.VIEWS = VIEWS;
  HS.AXO_LABEL = AXO_LABEL;
  HS.createViewer = createViewer;
})(typeof globalThis !== 'undefined' ? globalThis : this);
