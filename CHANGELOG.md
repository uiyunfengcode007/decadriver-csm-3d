# 更新日志（Changelog）

## v1.2.0（2026-12-30）

### 新增与优化
- **高档（`cinema`）骑士专属全息 3D 特效系统**（新增 `vfx-cinema-3d.js`，联动 `vfx-3d.js`、`vfx.js`）
  - 独立编排高档专属全息特效，覆盖昭和 15 骑士与平成旧十年（Kuuga～Kiva，含基础 / 形态 / 最终形态及 Clock Up 演出）。
  - 新增专属特效贴图资源：Blade 黑桃 1～13 普/金卡与卡背（`assets/blade-cards/`）、OOO 核心硬币（`assets/ooo-medals/`）、Wizard / Infinity 魔法阵（`assets/textures/`）。
  - 移动端启用降采样高斯光晕渲染（Quarter / Half-res halo）替代高开销 `shadowBlur`，兼顾霓虹发光质感与帧率。
  - 插卡待机阶段关闭多余特效，演出统一在推合闭合瞬间爆发；引入 LRU 纹理/数据缓存上限与异步着色器预编译（`compileAsync`）。
- **卡库扩展至 131 张与令和分类支持**（`assets/cards-data.json`、`cards.js`、`ktouch-3d.js`）
  - 新增 **#129 GRAND ZI-O**（含二段音效）、**#130 ZERO-ONE**、**#131 ZERO-TWO** 及其卡面、卡背与原声音效。
  - `cards.js` 新增令和（`reiwa`）分类、配色与台词映射。
  - K-Touch 21 新增 `GRAND ZI-O` / `ZERO-TWO` 召唤音效，并升级为预烘焙发光印章与无 `shadowBlur` 双层霓虹拖尾。
- **帧率切换、沉浸模式与性能调优**（`index.html`、`style.css`、`app.js`、`driver-3d.js`、`audio.js`）
  - 右上角新增 **30 / 60 FPS 帧率上限切换**（移动端默认 30，桌面端默认 60，记忆至 `localStorage`）。
  - 右上角新增 **隐藏 UI 沉浸模式**（快捷键 `H`，按 `H` / `Esc` 恢复），隐藏全部 HUD 仅通过 3D 腰带与卡盒交互。
  - 新增定向卡盒预热，仅预热当前剧情阶段或自定义卡盒内可用卡片；页面切后台自动暂停渲染与音效循环。
  - `audio.js` 升级为 LRU 字节限额缓存（低内存 24 MB / 常规 48 MB），避免长时间游玩内存增长。
  - 内置轻量级性能诊断条（`?debug=1` 或连点状态栏 5 次唤起）与 `CanvasRenderingContext2D.roundRect` 兼容性 polyfill。
- **安卓 WebView 贴图兼容加固**（`vendor/GLTFLoader.js`）
  - 统一使用 `TextureLoader` 替代 `ImageBitmapLoader`，并在 `blob:` URL 失败时自动回退 Base64 Data URI 解码，兼容 OriginOS / ColorOS 等 WebView 内核。
- **资源版本刷新**（`index.html`、`cards.js`）：更新缓存参数至 `20261230opt17`。

---

## v1.1.0（2026-12-24）

### 新增与优化
- **中档（`standard`）特效全面重构——中心向外延伸生长**（`vfx-3d.js`、`vfx.js`）
  - **非帝骑骑士徽章**：采用 8 连通测地距离场（Geodesic Distance Field）算法，推合时从符号中心沿真实线条有机描边生成霓虹骨架线框 → 短暂定格 → 沿符号内部从中心向外注满能量光 → 爆发闪烁为纯白高光徽章 → 延长清晰停留展示时长。
  - **帝骑专属条码徽章**：将竖向条码徽章切片为独立条码块，从左右两侧带速度拖影飞入并精准拼合锁定。
  - **最终攻击驾驭（FAR）**：低/中档移除多余内圈空心金环与引导弧线，外圈保持纯净逆时针生长闭合且无多余旋转。
  - **最终形态驾驭（FFR）**：低/中档移除纯圆形空心环，视觉聚焦于徽章本体。
  - **2D 屏幕光效分层**：冲击波、粒子爆发、次元壁光幕及 CMY 三色幻影收敛至高档（`cinema`），中档仅保留与 3D 符号完成瞬间同步的柔和外圈光晕。
- **神主 / 神主 21 召唤音画同步升级**（`app.js`）
  - 多骑士召唤动画时钟直接锁定 Web Audio 硬件时钟，消除累计音画漂移。
  - 中档模式下自动调整召唤间隔（最低 `1.18s`），完整呈现骨架描边 → 能量填充 → 高光闪烁演出。
  - 白帝神主态下点击 `DECADE` 纹章修正为播放 `FINAL ATTACK RIDE — DECADE` 原声（`card_043.m4a`）。
- **K-Touch 21 贴图与按键精准校准**（`ktouch-3d.js`）
  - 修正 `NEO_GRID` 中 `GAIM` 与 `WIZARD` 的网格位置以匹配 K-Touch 21 实拍面板。
  - 精确校准 1:1 UV 裁切参数并收紧 `touchOverlay` 与实体卡面的 Z 轴间距，消除斜视角下发光纹章与面板卡之间的重影偏移。
- **资源版本刷新**（`index.html`、`driver-3d.js`）：更新缓存参数至 `20261224s7`。

---

## v1.0.0（2026-12-23）
- 首次发布：2×2 全态 3D 模型、128 张实拍卡数据、双时代基础与神主 / 神主 21 变身交互、左右分栏卡盒、自定义卡盒方案及首版离线安卓 APK。
