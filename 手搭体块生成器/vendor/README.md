# vendor

`three.bundle.js` = three.js 0.187.0 核心 + OrbitControls（`three/addons/controls/OrbitControls.js`），用 esbuild 0.28.2 打成一个 IIFE，挂到全局 `THREE`。这样页面能用普通 `<script>` 引入，`file://` 下也能跑。three.js 为 MIT 许可，许可声明保留在包内。

这个包是从同目录的 `体块生成器` 原样拷来的。不要手改这个文件。要升级 three.js：

```
cd tools\vendor-build
npm install
node build.mjs ..\..\vendor\three.bundle.js
```

版本号在 `tools\vendor-build\package.json` 里。
