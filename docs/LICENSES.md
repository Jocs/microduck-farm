# 素材来源和分发范围

核对日期为 2026-12-22。以下记录随本项目交付的内容及来源。产品名称用于说明兼容目标。本项目是独立社区项目，与上游没有官方合作或认证关系。

## 原创部分

| 交付物 | 来源与生成方法 | 使用范围 |
|---|---|---|
| Pip、Echo、Dot、控制器、球、工具台、灯光和材质 | [art/studio.py](../art/studio.py) 中的原创参数化几何、布光和镜头。鸭的装配尺寸、关节轴和 HOME 角度参照 [kissqy V377](https://github.com/kissqy/Microduck-kissqy/releases/tag/console-studio-v377)。固定种子 81，Blender Cycles 渲染 | 自有画面用于本站及内嵌界面，不含第三方网格、产品照片、贴图或训练模型 |
| 主图、竖屏构图、三个选鸭头像、可动模型 | [media.ts](../scripts/media.ts) 用 gltfpack 压缩保留节点名的 GLB，[portraits.ts](../art/portraits.ts) 在同一套 WebGL 材质下输出首帧和角色 WebP | 分发成品在 [public/media](../public/media/)，姿态视图由模拟器或关节反馈驱动。未采用原厂 CAD 或网格 |
| 探索、球场、激光、合唱卡面与跨网图解 | [cards.ts](../art/cards.ts) 自绘分镜、透视背景与漫画网点，组合原创姿势。接入示意图由 [Connect.tsx](../src/web/site/Connect.tsx) 生成 | 四幅游戏卡面是玩法插画，入口指向可操作的模拟器 |
| 第一视角、控制器、合唱分镜与分享图 | [scenes.ts](../scripts/scenes.ts) 操作实际本地前端和模拟器后取景，生成 control、controller、chorus 和 og.jpg | 项目自产运行画面，含下列获许可字体和 UI 图标 |
| 品牌标记、应用图标、手柄按键图、网点与放射纹 | [SVG 标记](../public/favicon.svg)、[图标生成](../scripts/icon.ts)、前端自绘图形和样式 | 本项目原创，没有移用上游 Logo、网页代码、品牌文案或影片 |
| 鸣叫和合唱 | [原创 16 拍旋律、低音与可选高音](../src/core/score.ts)，[Activities.tsx](../src/web/console/Activities.tsx) 用 Web Audio 实时合成正弦波与三角波 | 用户主动操作后发声。无第三方录音、BLE 曲库或采样音色 |
| 传输测试 | Go peer 与测试图样、FFmpeg/libvpx 产生的合成 VP8 视频 | 运行时生成，命令行工具与虚拟机镜像均不随网页、Bridge 或客户端分发 |

源文件和生成物随项目提供，未给项目所有者另行选择新的开源许可证。向第三方发布原生客户端前需保留适用的授权声明并检查目标平台要求。

## 可复现流程

日常构建直接使用已提交的媒体。重新制作时，在仓库根目录使用 Python 3.13 和 bpy 5.3.1。默认使用可用的 Metal 设备。无 GPU 时增加 `--cpu`。重新渲染的像素可能因设备和采样而变化。原始 PNG、GLB 中间件和虚拟环境保留在被忽略的 `.work`。

官网使用 `public/media/duck-v377.glb`。控制台的 `public/media/duck-console.glb` 可用 [console-model.sh](../scripts/console-model.sh) 单独生成。上一版已打开的页面可能稍后才加载三维视图，仍需带有 `J34` 的 `public/media/duck.glb`，因此保留原文件。

```sh
pnpm install --frozen-lockfile
python3.13 -m venv .work/venv
.work/venv/bin/python -m pip install bpy==5.3.1
.work/venv/bin/python art/studio.py --export
.work/venv/bin/python art/studio.py --render
node scripts/media.ts
bash scripts/console-model.sh
node scripts/icon.ts
pnpm exec tauri icon .work/icon.png
cp src-tauri/icons/icon.ico public/favicon.ico
pnpm preview
```

脚本使用 Chrome WebGL 执行头像与活动插画渲染，镜头参数在 [stage.json](../art/stage.json)。第二个终端运行 `FARM_ORIGIN=http://127.0.0.1:8787 node scripts/scenes.ts`。使用本机 Chrome，或指定可用的 Playwright `CHROME_CHANNEL`。停止预览后执行 `pnpm build`，复核各个宽度的裁切、关节名、照片与网页分镜。不要在压测、部署或验收一半时更新资产。

## 随界面分发的依赖

- 标题为 [Anton](../public/fonts/Anton-OFL.txt)，正文为 [DM Sans](../public/fonts/DM-Sans-OFL.txt)，均为 SIL Open Font License 1.1。分别来自锁定的 `@fontsource/anton` 5.3.1 的 `anton-latin-400-normal.woff2` 与 `@fontsource-variable/dm-sans` 5.3.1 的 `dm-sans-latin-wght-normal.woff2`。本地文件仅改文件名，逐字节核对一致。构建与浏览无字体外链。
- 中文采用[未来荧黑 0.93](https://github.com/welai/glow-sans/releases/tag/v0.93)，保留[字体许可](../public/fonts/GlowSans-OFL.txt)。从 `@fontpkg/glow-sans-sc@0.93.2` 提取 Normal 系列的 Medium 与 Heavy 两款 OTF。更新中文文案后，安装 `fonttools[woff]==4.69.1`，运行 `python3 scripts/subset-glow.py <OTF 所在目录>`，重新生成简繁中文界面共用的 WOFF2 子集。
- GitHub 仓库入口使用 [Octicons 的 mark-github-16](https://github.com/primer/octicons/blob/main/icons/mark-github-16.svg)，随站点分发 [MIT 声明](../scripts/licenses/Octicons-MIT.txt)。
- [shadcn/ui](https://github.com/shadcn-ui/ui) 组件按当前界面定制，保留 [MIT 声明](../scripts/licenses/shadcn-MIT.txt)。Tailwind CSS、Radix Slot 及其依赖、clsx 和 tailwind-merge 使用 MIT 许可，class-variance-authority 使用 Apache-2.0 许可。声明由构建脚本汇总到 [notices.txt](../public/notices.txt)。
- React、React DOM、Scheduler、Three.js、meshoptimizer 解码器、Tauri API、Vite 预加载助手和 Rolldown 运行时代码保留适用的 MIT 声明。Lucide React 图标沿用 ISC 和所含 Feather 衍生部分的 MIT 声明。以[实际许可文本](../public/notices.txt)及锁定版本为准。页面页脚和[线上文本](https://microduckfarm.dev/notices.txt)均可访问。
- 依赖变更后检查实际产物和新增来源，用 `node scripts/notices.ts` 更新。每次 `pnpm build` 都运行 `--check`。Playwright、axe、渲染器与构建工具仅供开发测试。参考站截图仅在本机比对，不随产品发布。

## 原生和 Bridge

[依赖清单](evidence/native-inventory.json)含 Rust 不同目标的 Cargo 图、Linux arm64 Go Bridge 构建图、标准库和 WebView2 Loader，共 424 项。包含构建时依赖、平台相关依赖及未实际构建目标，不表示每个包都链接进入每个二进制。每项列出版本、目标、来源、可用的校验值与声明编号。去重的 278 份通知见[归档文本](evidence/THIRD-PARTY-NATIVE.txt.gz)。本机未压缩版为 `artifacts/THIRD-PARTY-NATIVE.txt`。少数 crates 发行包缺少上游授权文件，[attribution](attribution/)按对应源码提交和摘要补存。这些原文的语言和权利归属不作修改。

```sh
source scripts/tools.sh
cargo fetch --locked --manifest-path src-tauri/Cargo.toml
(cd bridge && go mod download)
pnpm run notices:native
```

需要 Python 3.11 及以上、完整 Rust 许可证目录与相应 Go 工具链。先获取已锁定依赖，再使用离线元数据核验。清单中含 MPL 组件，保留可获取对应版本的源码链接、许可原文及本地通知，不修改这些组件。Windows 本地交叉构建还将 Zig、MinGW、libunwind、NSIS 及 Modern UI 声明一并放入包内的 `THIRD-PARTY.txt`。WebView2Loader.dll 与 [Microsoft.Web.WebView2 1.0.3800.47](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47) 的 x64 文件逐字节核对，附 [SDK 许可](attribution/WebView2-LICENSE.txt)及[声明](attribution/WebView2-NOTICE.txt)。系统 WebView2 Runtime 由运行环境提供。交付其他本地包时一并附上界面与原生声明。商店签名、公证和向公众分发原生包仍需另行处理。

## 明确未分发

[Pollen 页面](https://pollen-robotics.com/microduck/)只作风格调研。[上游核查](UPSTREAM.md)记录兼容性、接口与版本依据。未打包 kissqy 的原中控、固件、安装器、原厂网格、Pollen 的站点素材、动作文件、训练资产、模型权重或音乐。参照 [kissqy 分项授权](https://github.com/kissqy/Microduck-kissqy/blob/main/LICENSE)、[软件和模型说明](https://github.com/kissqy/Microduck-kissqy/blob/main/microduck-hd1910/docs/SOFTWARE-MODEL-RIGHTS.md)及[模型来源说明](https://github.com/kissqy/Microduck-kissqy/blob/main/microduck-hd1910/docs/MODEL-PROVENANCE.md)。若未来计划引入任何一项，需就该文件、版本、修改和用途单独核实授权。

## Android 的主机端编译检查

[独立编译脚本](../scripts/android-kotlin.py)按[测试依赖摘要](../scripts/android-kotlin-lock.json)使用 Kotlin 编译器、AndroidX、Jackson 和 Robolectric 所提供的 Android 平台类。依赖从 [Maven Central](https://repo.maven.apache.org/maven2/) 与 [Google Maven](https://maven.google.com/) 取得，仅在开发机检查插件源码与签名。临时编译结果、JVM、测试类库及其压缩包不进入网页、Bridge 或本地交付包。正式 Android 应用的依赖以将来可发布的 Gradle 产物为准，分发前另行核验。
