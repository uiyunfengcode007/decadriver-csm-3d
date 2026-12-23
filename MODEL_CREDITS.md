# 3D 建模与素材借用说明（Model Credits & Attribution）

本项目为非商业性质的粉丝自制 3D 变身交互演示作品，项目中的 3D 模型借用并基于以下开源 / CC-BY-4.0 协议作者的建模成果进行了二次材质精修、骨骼绑定与组合改造，在此向各位原作者致以诚挚感谢！

---

## 一、借用的 3D 建模清单

### 1. Decadriver（帝骑驱动器主体）
- **原模型名称**：`Decadriver`
- **原作者**：**Ahbangkun**（https://sketchfab.com/Ahbangkun）
- **原发布页**：https://sketchfab.com/3d-models/decadriver-38f7cf3a785f4c4e8e5c51a2952045b0
- **开源数据集镜像**：`allenai/objaverse`（`glbs/000-133/38f7cf3a785f4c4e8e5c51a2952045b0.glb`）
- **授权协议**：[CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **本项目对应文件**：`assets/models/decadriver.glb`（同时作为 `decadriver_complete.glb`、`decadriver_complete21.glb` 腰带框架与右腰核心的派生基础）
- **二次修改说明**：补充卡槽密封结构与内衬、PBR 金属/珠光双时代（初代白帝 / 品红 Neo）材质拆分、3D 实体卡片装载机构与 90° 推拉联动动画。

### 2. The Ride Booker（左腰卡盒）
- **原模型名称**：`The Ride Booker`
- **原作者**：**Ahbangkun**（https://sketchfab.com/Ahbangkun）
- **原发布页**：https://sketchfab.com/3d-models/the-ride-booker-acbde88d012242fd9c298cfb5aa5a400
- **开源数据集镜像**：`allenai/objaverse`（`glbs/000-059/acbde88d012242fd9c298cfb5aa5a400.glb`）
- **授权协议**：[CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **本项目对应文件**：`assets/models/ride_booker.glb`
- **二次修改说明**：隐藏剑/枪形态网格，仅保留书本模式按 1:1 比例垂直挂载于腰带左腰卡扣并绑定交互选卡。

### 3. K-Touch（神主终端本体）
- **原模型名称**：`K-touch with no text`
- **原作者**：**keikeiko2004**（https://sketchfab.com/keikeiko2004）
- **原发布页**：https://sketchfab.com/3d-models/k-touch-with-no-text-f4555ba8cb954b538ef45655393ad849
- **授权协议**：[CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)
- **本项目对应文件**：派生并合成为 `assets/models/decadriver_complete.glb`（白帝神主）与 `assets/models/decadriver_complete21.glb`（品红神主 21）
- **二次修改说明**：在 Blender 中结合 `Decadriver`（Ahbangkun）组装为完整神主/神主 21 腰带模型，新增左端面板卡插槽、4×3 触控背光屏幕叠加层、可按压绿色确认键、右腰核心挂载结构及合体动画节点。

---

## 二、使用的开源渲染库

- **Three.js**（`vendor/three.module.min.js`、`vendor/GLTFLoader.js`、`vendor/BufferGeometryUtils.js`）
  - 官网：https://threejs.org/
  - 授权协议：MIT License

---

## 三、版权与免责声明
- 《假面骑士帝骑（Kamen Rider Decade）》及其相关角色、标志、卡片与音效版权归东映株式会社（Toei Company）、石森制作（Ishimori Productions）及万代（Bandai）所有。
- 本仓库仅用于 3D WebGL 交互技术学习与特摄爱好者非商业交流，严禁任何商业用途；如原作者或版权方有任何异议，请联系仓库维护者及时处理或下架。
