# 假面骑士帝骑 CSM Decadriver 3D 变身模拟器

基于 Three.js + Canvas 2D + Web Audio 打造的假面骑士帝骑（Kamen Rider Decade）CSM Decadriver / Neo Decadriver 3D 交互变身模拟器，完整还原白帝 / 品红双时代基础形态与神主（Complete / Complete 21）形态。

## 主要特性
- **2×2 全态 3D 实机模型**：初代白帝 / 品红 Neo 基础驱动器、左腰 Ride Booker 卡盒、K-Touch / K-Touch 21 神主终端与右腰副驱动器，支持 360° 自由旋转与滚轮 / 双指捏合缩放。
- **全套 TV 风格 3D/2D 变身与技能特效**：
  - `KAMEN RIDE` / `ATTACK RIDE` / `FORM RIDE` 悬浮字条、骑士徽章与全息波纹；
  - `FINAL ATTACK RIDE` 同平面双圈顺/逆时针条码环与必杀特效；
  - `FINAL FORM RIDE`（含 `DECADE ALL RIDER` 九骑士阵列）；
  - 神主 / 神主 21 触控发光与多骑士连招召唤（去重队列 + 三枚一行自动排版）。
- **剧情卡盒与自定义卡盒双模式**：
  - 支持 `NONE → DECADE → 对应时代骑士 → 专属骑士系列` 剧情推进规则（白帝旧十年 / 品红新十年）；
  - 通过左上角 `所有卡片` 可自由浏览全部 131 张卡片，或通过 `配置卡盒` 自由搭配左侧角色卡与右侧攻击卡（不受剧情限制）。
- **物理手感交互**：
  - 选卡时短按：3D 卡片悬浮至驱动器上方，点击翻转 180° 后按住向下拖拽入槽；
  - 选卡时长按：直接自动旋转 180° 并顺滑插入卡槽。
- **三档特效调节（低 / 中 / 高）**、音效开关与一键重置：
  - **低（lite）**：精简纯净，保留符号本体与关键反馈；
  - **中（standard）**：全新中心向外测地线骨架描边→内部填充→白闪徽章演出、帝骑条码块左右飞入拼合、神主多骑士硬件时钟同步召唤；
  - **高（cinema）**：独立骑士专属全息 3D 特效编排（含昭和 15 骑士与平成旧十年全形态及 Clock Up）、Blade 黑桃卡 / OOO 硬币 / Wizard 魔法阵专属贴图与移动端降采样光晕。
- **帧率控制与沉浸模式**：右上角支持 `30 / 60 FPS` 帧率上限切换及 `隐藏 UI` 纯净沉浸模式（`H` 键切换，`Esc` 恢复），支持定向卡盒预热与 `?debug=1` 性能诊断条。
- **131 张实拍与扩展卡库**：覆盖昭和、平成旧十年 / 新十年、帝骑及令和（含 `GRAND ZI-O`、`ZERO-ONE`、`ZERO-TWO`）。

## 更新日志
版本迭代与详细改动请查看 **[CHANGELOG.md](./CHANGELOG.md)**（当前版本：**v1.2.0**）。

## 本地运行
由于浏览器对 ES Module 与本地 `fetch` 的安全策略，请使用任意本地静态服务器打开，例如：

```powershell
python -m http.server 8765
```

然后在浏览器访问 `http://127.0.0.1:8765/` 即可。

## 建模借用与致谢声明
- 本项目为非商业粉丝自制交互演示作品，仅供学习与交流使用。
- 3D 模型借用并基于以下 CC-BY-4.0 原作者的建模二次改造（完整来源链接与修改详情请见 **[MODEL_CREDITS.md](./MODEL_CREDITS.md)**）：
  - **Ahbangkun**：`Decadriver`、`The Ride Booker`（Sketchfab / CC-BY-4.0）
  - **keikeiko2004**：`K-touch with no text`（Sketchfab / CC-BY-4.0）
  - **Three.js**：3D WebGL 渲染引擎（MIT License）
