# 视觉研究与设计取舍

2026-12-22 使用 Playwright 驱动 Chrome 实际访问 [Pollen Robotics 的 Microduck 页面](https://pollen-robotics.com/microduck/)，分别滚动检查 1440×900 和 390×844 的首屏、影片过渡、机器人展示、选色和实景分区。截图只用于本地比对，不在项目中分发。

宽屏首屏以低视角运动镜头作底，暖灯照亮机器人，暗角和细扫描纹把文字托出来。标题 Anton 120px，黄字、黑色右下投影、窄青粉套印。短副题是高密度洋红字，正文采用系统无衬线与 DM Sans。大按钮方角、厚边、错版色阴影。首屏下缘在约 655px 处用倾斜黄带切入浅纸面。中段 84px 和 70.4px 标题、浅底网点、大幅留白、倾斜的黑色区块和放射底。模型旁用四个色块替代长说明，颜色切换伴随材质扫光。手机端收起链接，留约 20px 的边距，主按钮增宽，中段先排文字再给模型留出独立空间。

Farm 用原创机械鸭、工具台、相机环与小球建立自己的场景。官网沿用纸白 #FAF8F2、墨黑 #08080C、底黑 #101018、黄 #FFD23F、橙 #FF7A2F、洋红 #FF2FA8 和青 #2FF0E6。控制台压低投影，保留粗线、图标和数字基线。停止与故障单独用红色和文字，形状、文本共同表示可用性。控制台不使用持续移动的装饰。

## 模型与交互

[HOME 站姿三视图与关节编号](evidence/iterations/microduck-v377.jpg) · [坐下和起身的侧视分解图](evidence/iterations/microduck-v377-sit-stand.webp)

Pip、Echo 与 Dot 以 [kissqy Console Studio V377](https://github.com/kissqy/Microduck-kissqy/releases/tag/console-studio-v377) 的零位、HOME 站姿和各段尺寸为参照。拱形头罩、扁喙、双轴俯仰连杆、后折膝和脚板保持同一组比例。外壳分为暖白、青蓝、淡紫三色，深色面罩上保留单镜头，青色灯条、洋红刻线和金属轮缘点缀壳体。首页、选鸭头像和任务卡使用这套造型。控制台的可动模型用同一组关节轴，按 V377 的机械结构重做镜头、舵机外壳和护板，去掉灯条与装饰刻线，保留三种壳色。

[关节表](../src/core/joints.json) 同时供建模脚本、模拟器和前端读取。轴心以零位的毫米坐标记录，三个分量依次朝鸭的左侧、上方和正前方。GLB 用分米，转角用度。角度范围仅用于限制模拟动作，不能作为实机限位。[模型测试](../tests/rig.test.ts) 加载压缩后的交付文件，核对各轴心、转动正方向、父子关系、站姿尺寸和脚底接触。关节标记中的短轴指向转轴，圆环表示转动平面。

[动作曲线](../src/core/motion.ts) 参考 V377 的 HD1910 动作策略和 [Pollen 的 XL330 起坐策略](https://huggingface.co/pollen-robotics/microduck-policies/blob/main/manifest.json) 在本地物理仿真中的变化，按交付模型的脚底和膝部接触点调整。坐下时先后移，屈膝后脚尖抬起，支撑由脚底转到脚跟和膝部。坐稳时采用[官方坐姿基准](https://github.com/pollen-robotics/microduck_rl/blob/main/src/mjlab_microduck/tasks/microduck_sitstand_env_cfg.py#L93-L116)，两侧髋俯仰为 ±23.37°，膝为 ∓77.35°，髋横滚和踝回零。模型躯干原点离地约 64 mm。起身时先低头、前探，再伸膝站直。点头和转头可以在坐姿下单独进行。以上为显示模型的模拟结果，未经真机验证。

[Blender](../art/studio.py) 生成工作台和关节几何。[镜头参数](../art/stage.json) 对齐宽屏与手机场景。[模型着色](../src/web/views/model.ts) 用于头像和首屏。控制台使用[独立材质与灯光](../src/web/views/console-model.ts)，缺测关节变暗，选中关节带有转轴标记。[首屏交互](../src/web/site/stage.ts) 把指针位置转换成有角度限制的颈部和头部动作，离屏暂停。关闭动效、节省流量或无 WebGL 时保留首帧。斜带允许拖动、原生触屏滚动和方向键，暂停键同时管理前景与斜带。

[看向左边](evidence/production/chromium-look-left.jpg) · [看向右边](evidence/production/chromium-look-right.jpg) · [四种玩法](evidence/production/chromium-tour-1440-games.jpg) · [首次接入](evidence/production/chromium-tour-1440-start.jpg) · [已有邀请](evidence/production/chromium-tour-1440-invite-steps.jpg) · [发布状态](evidence/production/webkit-tour-390-downloads.jpg)

玩法入口只打开准备页。自主踢球中第一视角与俯视图共用球、鸭与球门坐标，横屏手机右侧显示比分、下一球与结束操作，STOP 常驻。点击分镜可进入控制台、跨网原理或手柄向导。AI Agent / MCP 不提供可用按钮。

## 并排检查与修改

- 在 1440×900 的首帧并排检查中，参考页由双层导航、移动影像、暖背景与斜带组成。Farm 合并成一层导航，两个单词分两行，主鸭右移，保留第二只鸭与键盘作为比例参照。镜头内的紫球和操作台与下一屏的任务呼应。原始渲染固定构图，让相机眼、颈部、机身、脚掌与按钮在同一屏可见。[桌面画面](evidence/preview/chromium-1440-home.jpg)
- 390×844 单独渲染一台竖版机位。参考页在运动近景上叠字，Farm 把整台机器人放在上部，文案和两个入口放在下部暗区，黄色斜带后还能看到演示起点。紧凑导航保留控制台入口。关闭媒体后仍有单鸭图、标题和入口。无麦克风、摄像头或登录提示。[移动画面](evidence/preview/webkit-390-home.jpg)
- 中段保留纸面网点、大型编号、放射底纹和交错分镜。选择器直接改变可驾驶的对象。小屏先看相机和姿态，驾驶横屏把转头、双摇杆与停止分开，菜单可以进入其他详情页。长名称、错误说明和第三只离线状态单独检查。[找球](evidence/preview/chromium-1440-demo.jpg) · [横屏驾驶](evidence/preview/webkit-844-drive.jpg) · [手机健康页](evidence/preview/webkit-390-health.jpg)
- 迭代中处理了手机横屏邀请面板高度、输入失焦、停止后的状态文字、手柄引导的多步滚动和小屏布局。WebKit 截图时强制关闭动画曾把锚点滚回上个章节，现使用浏览器减少动态效果偏好，巡览拍摄前等待可见图片解码，并按章节验证视口。按宽度检查页宽、内容裁切、焦点、手势取消和控件覆盖。
- [浏览器截图脚本](../tests/browser/site.spec.ts)遍历 390×844、844×390、768×1024、1440×900、1920×1080。[巡览脚本](../tests/browser/tour.spec.ts)覆盖导航、玩法、下载状态、三幅分镜、两种接入路径、安装、文档与隐私。用 `node scripts/contact.mjs production` 汇总，原始独立文件仍见[线上截图目录](evidence/production/)。

## 踢球准备弹窗

复查第一版[横屏弹窗](evidence/iterations/football-landscape-before.jpg)时发现 844×390 上接管键只露出上半截。原先 Playwright 点击会自动滚动，无法暴露这个问题。将短横屏中的预览和操作改为两列，并压缩小屏的行为选择。检查[修复后的准备页](evidence/production/chromium-soccer-setup.jpg)与[进球状态](evidence/production/webkit-soccer-goal.jpg)。[玩法用例](../tests/browser/missions.spec.ts)在 568×320、667×375 和 844×390 上先核对两侧球位、勾选框与接管键的完整可见性和四角命中，再运行开球、选脚、进球、重开及停止。

正式站另用 Chromium 与 WebKit 各检查 13 个横竖屏尺寸，涵盖 320×568、480×320 至 1440×900。准备接管、开始踢球与活动选择三种状态均核对面板的横向和纵向溢出、控件边界和命中位置。[78 组记录](evidence/pitch-layout.json)

## 玩法导航的定位

在模拟器加载期间，打开下载弹窗，再点击 Games，[旧版手机横屏](evidence/iterations/games-anchor-before.jpg)会把标题滚出屏幕。占位区域固定高度与实际面板不符，844×390 的章节顶部会移到 −102.375 px，720×360 又会移到 +268 px。现在加载前后按同一视口规则预留空间，并避免重复渲染。测试刻意延迟模拟器脚本 350 ms 再检查导航。[正式站横屏](evidence/production/chromium-tour-844-games.jpg)和[前后测量](evidence/games-anchor.json)显示，两个引擎各七种尺寸中，章节顶部与视口顶部的误差均小于 1 CSS px。

## 横屏与系统安全区

在[首版 844×390](evidence/first-release/chromium-844-chorus.jpg)中，结束合唱需要向下滚动。早期自动点击会先滚到目标，因此能通过。现在点击前先检查整个控件是否在视口内，再检查四角能否命中按钮。另在 568×320 上检查滚动前后「Stop all」的命中与回车操作。

原生端另有一组问题。[准备完成](evidence/iterations/ios-start-clipped.jpg)时开始按钮在弹窗外，[页面滚动后](evidence/iterations/ios-stop-clipped.jpg)系统状态栏压住控制栏。把开始和停止固定在弹窗顶部，控制栏随系统安全区移动。第一次修正后，[横屏单只退出](evidence/iterations/ios-leave-clipped.jpg)仍然被裁切。因此准备时列出所有已配对鸭，演出时只展示本场选择的鸭，横屏把动作按钮和声部信息放在模型旁边。停止后回到可核对的结果，重启需再次确认安全条件。

[竖屏准备](evidence/ios/chorus-ready.webp) · [横屏双声部](evidence/ios/chorus.webp) · [单只退出](evidence/ios/chorus-waiting.webp) · [结束](evidence/ios/chorus-stopped.webp) · [表格滚动后](evidence/ios/scrolled-controls.webp)

## 生产版本复核

在同一品牌下并排检查[桌面首屏](evidence/production/chromium-1440-home.jpg)、[手机首屏](evidence/production/webkit-390-home.jpg)、[横屏操纵](evidence/production/webkit-844-drive.jpg)、[关节详情](evidence/production/chromium-1440-joints.jpg)与[两鸭合唱](evidence/production/webkit-768-chorus.jpg)。实测记录包含预览与生产的两套浏览器画面，也有[前一版系统 Safari 实操](evidence/safari.json)与[默认动画下的加载](evidence/loading-production.json)。

[离线画廊](SCREENS.html)可以按来源、浏览器、尺寸与场景筛选。打开大图后支持方向键、Esc 和原图。画廊使用本地字体和图片，不请求外站。手机下拉控件最小高度 44 px，横屏压缩页头并默认显示 844 × 390。执行 `pnpm run test:gallery` 重新生成索引、核对图像尺寸并复测筛选、焦点和大图翻页。
