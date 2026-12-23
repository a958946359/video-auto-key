# 视频自动抠图（video-auto-key）

无界画布（Infinite Canvas）第三方功能插件：在视频卡悬浮工具条新增「自动抠图」入口，调用已安装的 SatoDive `H3 Transparent Video` ComfyUI 节点，把纯色背景视频一键转为带真 alpha 的透明视频（默认 WebM VP9 alpha）。

作者：灬麒麟

## 功能

- 视频卡悬浮栏「自动抠图」✂️，点击弹出参数窗口（源视频预览、背景类型、输出格式、抠像强度/去雾/实心阈值/去溢色/帧间平滑/边缘解算 + 高级参数）。
- **遮罩（Pro · 静态）**：弹窗内置画板，可手绘两类遮罩（整段视频共用，以当前预览帧为底图）：
  - **保留区 `keep_mask`**：绿色画笔涂抹需强制不透明的区域（保护与背景同色、容易被抠出洞的主体部位）。也可以画出封闭轮廓，松开画笔后**立即在画板预览自动填充内部**（圈内补满绿色）；点「应用遮罩」时生效。
  - **清除区 `garbage_mask`**：红色画笔涂抹需强制透明清除的区域（背景残留、杂物）；其余区域保持不动。画出封闭轮廓后，松开画笔会**立即在画板预览自动填充外部并清除**（圈外填满红色清除、圈内保持透明保留）；轮廓未闭合时只清除涂抹处。节点内该遮罩语义为「白=允许保留、黑=强制清除」，插件导出时自动反转。
  - 原始笔画与自动填充分开记录，封闭填充只是实时预览，继续涂改、橡皮擦或点应用都不会污染原始笔画；支持画笔大小、橡皮擦、清空、重新编辑与清除已绘遮罩。
  - **圆形笔刷预览**：鼠标移到画板上会显示跟随指针的圆形笔刷范围，尺寸按当前画笔像素与画布显示比例换算；保留区为半透明绿色圆圈，清除区为半透明红色圆圈，拖动笔刷大小滑杆会即时变化，橡皮擦为同色虚线圆圈。
- 确认后在画布右侧生成透明视频子卡，自动连线、显示进度与错误状态。
- 底层链路：`comfy.uploadImage` → `LoadVideo` → `H3TransparentVideo_SatoDive`；带遮罩时额外接 `LoadImage` → `ImageToMask(red)` → `keep_mask` / `garbage_mask`。
- 缺依赖时通过 `/v1/videos/auto-key/ready` 检查并提示到资源中心安装，不静默失败。

## 安装

1. 将本仓库根目录的 `plugin.json`、`index.js`、`resources.json`、`gateway/` 打包为 zip（zip 根目录直接放文件，不包一层文件夹），在无界画布「节点插件」安装，或解压到 `comfyui-gateway/data/plugins/video-auto-key/`。
2. 在资源中心安装 `h3-transparent-video-satodive` 资源卡（SatoDive / Minimax-H3-Transparent-Video 节点），并重启 ComfyUI。
3. 需要 ComfyUI 0.47+（含原生 `LoadVideo` 节点）；节点为 Pro 版时支持 WebM VP9 alpha、ProRes 4444、RGBA PNG 序列等格式。

## 使用前提

输入视频须为纯色/绿幕/蓝幕/黑底/白底等均匀背景；复杂场景需先生成纯色底素材。本插件不做 AI 主体分割，也不下载模型权重。

## 文件

| 文件 | 说明 |
|---|---|
| `plugin.json` | 插件清单（id `video-auto-key`，1.0.9，含资源依赖声明） |
| `index.js` | 客户端：视频卡悬浮动作 + 参数弹窗 + 遮罩画板 |
| `gateway/index.js` | 网关：`/v1/videos/auto-key`（可选 `keep_mask` / `garbage_mask` PNG 遮罩）与 `/v1/videos/auto-key/ready` |
| `resources.json` | 节点依赖资源卡（schema 1，含真实 size/sha256/sources） |
| `icon.png` | 插件图标（256×256） |
| `LICENSE` | MIT 许可证与版权声明 |

## 版本记录

- **1.0.9**：发行包下载地址迁移到魔搭社区数据集（`a958946359/video-auto-key`）；功能代码与 1.0.8 相同。
- **1.0.8**：新增标准 MIT `LICENSE`；`defaultEnabled` 改为 `false`，安装后由用户手动启用。
- **1.0.7**：遮罩封闭轮廓自动填充预览与圆形笔刷范围预览。

## 许可

MIT（见 `LICENSE`）。
