---
version: v0.8.0
updated: 2026-12-13
---

# AGENTS —— 叠筑

## 这是什么

叠筑：手搭式中式建筑体块搭建工具。石台基、木台基、屋身、斗拱、腰檐、顶檐六种体块按固定顺序叠放，侧边栏拖进视图放置，点选改属性，拖边改边长、拖顶面上方的手柄改高度；同一块斗拱或腰檐的顶面上可以放多块木台基；场景能存档成文件、再读回来，也能导出成 STL / OBJ 去打印。零依赖、不构建、不联网，`index.html` 双击即开。

## 怎么验

- `npm run check`：体块定义、叠放规则、场景模型与几何自检 + 常量约定检查，必须通过。改了 `src\params.js`、`src\builder.js`、`src\stack.js` 之后必须跑。
- 改了页面（`index.html`、`src\viewer.js`、`src\ui.js`、`src\main.js`、`src\style.css`）之后，要在浏览器里实际打开看一眼，并看控制台有没有报错。

## 本项目特殊约定

- **不用 ES module**：页面按顺序用 `<script>` 引入 `vendor\three.bundle.js` 和 `src\*.js`，各文件挂到全局 `HS`。`file://` 下 ES module 加载不了。
- **改什么去哪改**：体块种类、叠放规则、联动关系表、参数表（范围、默认值、显示条件）只改 `src\params.js`；几何常量只改 `src\builder.js` 顶部的 `G`；查看器常量只改 `src\viewer.js` 顶部的 `V`；导出常量只改 `src\export.js` 顶部的 `E`。
- **尺寸模型**：每个体块存自己的面阔 / 进深（`size`），腰檐另外存上沿（`top`），木台基另外存相对斗拱 / 腰檐中心的平面偏移（`pos`）；出挑、出檐、出沿是相对上下邻居算出来的「尺寸类参数」（`type: 'derived'`），不存值。一摞是树：每块记下家（`parent`），同一块斗拱 / 腰檐顶上可以有多块木台基，数组顺序就是放置顺序。
- **联动按关系表走**：`src\params.js` 的 `HS.LINKS` 写明每对相邻体块之间下家变了上家跟不跟（up）、上家自己变了下家跟不跟（down，只到这一块）、变化能不能穿过上家继续往上（relay）；开关是下家的一个开关参数。`src\stack.js` 只按表推送，不按体块类型写分支。带 `offset` 的参数（出沿、出挑、上层出挑）是调关系的，改它不推关系对面的那块。表里另有三个标记：`downFirst`（往下传只认最先放的那块木台基）、`floor`（上家不得小于下家，斗拱顶边不小于底面）、`ceil`（下家不跟时上家不得超出下家被跟的量，首块木台基不超出顶面）；下面没吃下的部分，上家自己收回（整组一起停）。
- **几何约定**：Y 向上，X 为面阔，Z 为进深，正面朝 +Z，单位米；每摞以自己的中心为原点，木台基和它上面的体块以木台基自己的中心为准；截面环从上方看为逆时针。
- **导出约定**：导出文件给切片软件用，按毫米、Z 向上写——场景坐标绕 X 轴转 90°（`(x, y, z)` → `(x, -z, y)`），地面落在 Z = 0，正面朝 -Y；比例 1 : N；STL 写二进制，OBJ 写文本并合并重复顶点；不合并贴面或重叠的实体。比例的取值范围、默认值和坐标小数位在 `src\export.js` 的 `E` 里。
- **指针事件挂在 window 上**：拖体块、拖边、拖高度、挪整摞、挪木台基都不依赖指针捕获。
- **vendor 包不手改**：要升级 three.js 按 `vendor\README.md` 重新打包。
- **改前不存快照**：本项目有独立 Git 仓，改动靠 Git 追溯，不往工作区 `备份文件夹\` 存改前副本。

## 公共索引

| 模块 | 位置 | 语义 |
| --- | --- | --- |
| 体块种类与叠放规则 | `src\params.js` → `HS.TYPES`、`HS.RULES` | 六种体块的名称与说明；每种能放在什么上面、上面能接什么、能不能放多块（`multi`）；拖边、拖高度改哪个参数，落位外扩看哪个参数 |
| 联动关系表 | `src\params.js` → `HS.LINKS`、`HS.linkBetween` | 每对相邻体块之间 up / down / relay 三个方向通不通、跟的是下家的边长还是上沿；downFirst / floor / ceil 三个标记 |
| 参数表 | `src\params.js` → `HS.PARAMS`、`HS.paramBounds` | 每类体块的参数：键、标签、范围、步长、默认值、显示 / 禁用条件；尺寸类参数带 get / set；`bounds` 是随上下邻居变的取值范围 |
| 结构类别与配色 | `src\params.js` → `HS.KINDS`、`HS.KIND_ORDER`、`HS.MONO_COLOR` | 各类结构的名称与颜色、素模色 |
| 默认值与收束 | `src\params.js` → `HS.defaults(type)`、`HS.sanitize(type, p)`、`HS.snap` | 任何输入先过 `sanitize` 再进模型 |
| 场景模型 | `src\stack.js` → `HS.createScene`、`HS.resolve`、`HS.resolveStack` | 一摞一摞的体块；解析成带高度、上下邻居和平面位置的体块 |
| 落位与删除 | `src\stack.js` → `HS.planPlacement`、`HS.commitPlacement`、`HS.removeBlock`、`HS.moveStack`、`HS.moveWood` | 先打算（不改场景）再落位；删除连带上面的全部；挪整摞、挪木台基 |
| 参数读写 | `src\stack.js` → `HS.paramValue`、`HS.paramState`、`HS.setParam` | 面板与拖边都走这里；`paramState` 另给出这一行此刻的取值范围 |
| 拖边、拖高度 | `src\stack.js` → `HS.edgeParam`、`HS.edgeDragFrom`、`HS.edgeDrag`、`HS.heightParam`、`HS.heightDragFrom` | 边 → 参数、高度手柄 → 参数；拖动以按下时的数值为基准、不取整到步长；联动推送在 `spreadUp` / `spreadDown` |
| 存档与读档 | `src\stack.js` → `HS.saveText`、`HS.loadText`、`HS.SAVE_FORMAT`、`HS.LEGACY_SAVE_FORMATS` | 场景 ↔ 存档文本；当前格式标记、改名前的旧标记与版本号在 `stack.js` 顶部；读档先校验（格式、版本、叠放、尺寸）再收束，不合格返回原因。存档文件后缀 `.tikuai`（内容是 JSON），读档仍认 `.json` |
| 导出 | `src\export.js` → `HS.exportMesh`、`HS.toSTL`、`HS.toOBJ`、`HS.exportRatio`、`HS.EXPORT` | 整个场景 → 毫米、Z 向上的网格；写成二进制 STL / 文本 OBJ；比例 1 : N 的取值范围与默认 |
| 生成器 | `src\builder.js` → `HS.buildBlock(r)` | 一个体块 → `{ parts, ring }`；`parts` 是每类结构一份三角形，`ring` 是可拖的边线环 |
| 几何常量 | `src\builder.js` → `G` | 举折、腰檐收进、柱、额枋、屋脊、宝顶的尺寸系数 |
| 查看器 | `src\viewer.js` → `HS.createViewer(canvas, stage, hooks)` | 透视 / 正交两套相机、六视图、点选、拖边、拖高度、挪整摞、挪木台基（按本体，或按顶面上方的移动手柄）、落点拾取、落位示意 |
| 视角表 | `src\viewer.js` → `HS.VIEWS` | 透视与六视图的方向、标签、快捷键 |
| 查看器常量 | `src\viewer.js` → `V` | 相机、网格、阴影、灯光、拾取与手柄 |
| 界面 | `src\ui.js` → `HS.createUI(els, handlers)` | 体块库、场景里的每一摞（树形列表）、属性面板 |
| 装配 | `src\main.js` | 场景模型 ↔ 查看器 ↔ 界面，撤销 / 重做，存档 / 读档 |

## 常量表

常量集中在四处：`HS.KINDS` / `HS.MONO_COLOR`（配色）、`G`（几何）、`V`（查看器）、`E`（导出）。值归代码，本文只记位置与语义。可执行的检查：颜色字面量只应出现在 `src\params.js` 与 `src\viewer.js` 里，由 `tools\lint.js` 查，`npm run check` 一并跑。
