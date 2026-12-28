// Human-readable companion to acceptance.json, derived from the same validated run.
import type { Acceptance, Stats } from './report'
const when = (value: string) => value.replace('T', ' ').replace(/Z$/, '')
const period = (start: string, end: string) =>
  when(start) + '–' + (start.slice(0, 10) === end.slice(0, 10) ? when(end).slice(11) : when(end))
const windowOf = (x: { start: string; end: string }) => period(x.start, x.end)
const spread = (s: Stats | null) => (s ? s.min + '–' + s.max : '无数据')
const p95 = (s: Stats) => s.p95 + ' / ' + s.max
const row = (...items: (string | number)[]) => '| ' + items.join(' | ') + ' |'
const title = { local: '本机', preview: '预览', production: '生产' }

export function measurements(a: Acceptance) {
  const { production: p, browser: b, soak: s, guard: g, rtc, coldLoad: cold, gallery, native } = a
  const stages = Object.keys(title) as (keyof typeof title)[]
  const paths = [
    ['直连', rtc.host],
    ['本地 TURN', rtc.localTurn],
  ] as const
  const checks = [
    ['客户端失联，含迟到输入', g.expiredZeroMs, g.expiredExitMs],
    ['模拟进程被终止', g.killZeroMs, g.killExitMs],
    ['Go 监护心跳超时', g.goHeartbeatZeroMs, g.goHeartbeatExitMs],
    ['Go 监护检测到主进程退出', g.goKillZeroMs, g.goKillExitMs],
  ] as const
  const timing = (x: Stats) => x.min + ' / ' + p95(x)
  const engine: Record<string, string> = { chromium: 'Chromium', webkit: 'WebKit' }
  const ios = native.ios.device
  return `# MicroDuck Farm 本轮验收数据

[官网](${p.address}/) · [玩法](${p.address}/#play) · [自主踢球](${p.address}/app/demo?panel=football) · [模拟控制台](${p.address}/app/demo) · [真实列表](${p.address}/app) · [操作指南](${p.address}/docs)

**本轮通过的是模拟预览。** 真实运动写入关闭，硬件仍需现场验收。本表根据 acceptance.json 生成，时间均为 UTC。本次更新重跑了网页、客户端、进程监护和三端争抢。独立 WebRTC、30 分钟连续驾驶、Linux 服务与 Android 编译记录来自同日的前序基线，按各自时间列出。按样本从小到大排列，P95 取第 ⌈0.95 × n⌉ 个值。

## 发布与浏览器

- 生产部署 ${p.deployment} 于 ${when(p.created)} 生效，流量 ${p.percent}%。版本为 ${p.version}。
- 预览部署 ${a.preview.deployment}，版本为 ${a.preview.version}。
- 两次发布使用相同的网页、共享协议、Worker 源码与配置。构建 SHA-256 为 ${p.build}。
- 生产与预览均核对 TLS、静态文件字节、未知路径、WebSocket 101 和模拟房间撤销。表内计入最终通过的分组，组内无重试或跳过。此前的限流和发布传播问题见仓库内的 docs/TESTS.md。自动无障碍扫描未报违规，范围仅限实际扫描的页面状态。

| 环境 | 双引擎检查起止 | 通过 | HTTP 含预期 404 | 逐字节核对的资源 | axe 状态 / 通过检查 | 原图 |
|---|---|---:|---:|---:|---:|---:|
${stages
  .map((stage) => {
    const x = b[stage]
    return row(
      title[stage],
      period(x.browserStarted, x.browserFinished),
      x.passed + '/' + x.passed,
      x.checks,
      x.assets,
      x.axeViews + ' / ' + x.axePasses,
      x.shots,
    )
  })
  .join('\n')}

生产两次真实过期码用例分别用时 ${b.production.expiryCaseMs.join('、')} ms，含申请与校验。各环境的切鸭、断网、页面冻结和三端争抢各做 20 轮。争抢每轮只允许一个有效运动源，另外两端的越权写入均遭拒。旧输入重放和无授权运动均为零。

在 Web Audio 增益节点旁接 AnalyserNode，观察合唱的两种音色。下表给出浮点波形峰值，依次为正弦波和三角波。主动开启前 450 ms 以及静音后 800 ms 内新增音符都为零。未使用麦克风，未测扬声器音量或真实 BLE。

| 环境 | Chromium | WebKit |
|---|---|---|
${stages.map((stage) => row(title[stage], ...Object.keys(engine).map((browser) => '[' + b[stage].score[browser].join(' / ') + '](evidence/audio-' + stage + '-' + browser + '.json)'))).join('\n')}

| 环境 | 切鸭确认 | 断网确认 | 页面冻结至归零 | 三端争抢后断开驾驶端至自主退出 |
|---|---:|---:|---:|---:|
${stages
  .map((stage) => {
    const x = b[stage]
    return row(
      title[stage],
      p95(x.switchAckMs),
      p95(x.offlineAckMs),
      p95(x.browserFreezeToZeroMs),
      p95(x.competitionExitMs),
    )
  })
  .join('\n')}

表中数字为 P95 / 最大值，单位 ms。前两列计到浏览器观测到停止确认，后两列核对模拟设备事件。网页冻结使用 Chromium 的页面生命周期控制。系统级后台切换在后面的原生端记录中单列。

## 连接、首帧与独立监护

${windowOf(rtc)}，同机独立 Pion peer 与 Chrome 经本地 Worker 信令协商。计时起点为已配对客户端开始连接，终点为首个有效状态或实际呈现的首帧。路径按 WebRTC stats 已选择候选记录，画龄由视频中的时间标记测量。

| 路径与候选 | 次数 | 首状态，ms | 首帧，ms | 解码帧数 | 各轮画龄 P95 范围，ms |
|---|---:|---:|---:|---:|---:|
${paths.map(([name, x]) => row(name + ' · ' + x.path.join('、'), x.stateMs.n, timing(x.stateMs), timing(x.firstFrameMs), x.decoded, spread(x.perSessionAgeP95Ms))).join('\n')}

首状态和首帧列为最小值 / P95 / 最大值。真实互联网、家庭路由、蜂窝和 Cloudflare TURN 未实测，不能用本地结果判断跨网 8 秒目标。

${windowOf(g)}，独立监护实测手动、探索、追光、人物及踢球五类输入。另以 Go 进程独立重复验证。下表每格为样本数 / P95 / 最大值，时间单位 ms。

| 故障 | 手动速度归零 | 自主行为退出请求 |
|---|---:|---:|
${checks.map(([name, z, e]) => row(name, z.n + ' / ' + p95(z), e.n + ' / ' + p95(e))).join('\n')}

计时从最后一次有效输入或心跳开始。软件请求均在手动 300 ms、自主 1000 ms 内发出。实际机械停止距离、姿态和时间均未知。

## 三鸭三端连续驾驶基线

${windowOf(s)}，实际连续 ${s.seconds} 秒，${s.samples} 个逐秒样本。Pip 一路视频并低速驾驶，Echo 和 Dot 在线传输遥测，每只鸭由独立进程服务一个浏览器会话。

| 鸭子 | 姿态 Hz | 摘要 Hz | 有效状态 | 过期 | 最长间隔 ms | CPU 均值，单核 % | RSS 起始 / 结束 / 峰值 MiB | 模拟温度 °C |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
${s.simulators.map((x) => row(x.name, x.hz, x.summaryHz, x.states, x.stale, x.longestGapMs, x.cpuPercentSingleCore, [x.rssStartMiB, x.rssLastMiB, x.peakRssMiB].join(' / '), x.simulatedC)).join('\n')}

- 接受 ${s.acceptedDrives} 次驾驶输入，最大间隔 ${s.peakInputGapMs} ms，意外中断 ${s.interruptions} 次。每秒采样间隔为 ${spread(s.tickGapMs)} ms。
- 视频解码 ${s.decoded} 帧，呈现 ${s.framesPresented} 帧。画龄 P95 为 ${s.frameAgeP95Ms} ms，最大 ${s.peakFrameAgeMs} ms。接收约 ${s.mbps} Mb/s。WebRTC 计数器记录丢弃 ${s.dropped} 帧，丢失 ${s.lostPackets} 个数据包。
- CPU 和内存来自宿主机中的模拟进程。帧呈现回调和 WebRTC 累计计数器各自采样。单次半小时运行无法排除更长时间的内存增长，也无法判断 ZERO 温度。

## 生产加载

${windowOf(cold)}，${cold.contexts} 个全新浏览器上下文，默认动效，五种视口，未限速。每项为五次样本的最小至最大值，单位 ms。就绪以对应页面的实际内容和操作条件为准。没有测量系统 DNS 和 CDN 缓存的冷启动。

| 浏览器 | 路由 | 首字节 | 首次内容绘制 | 最大内容绘制 | 页面就绪 | 首页进入找球 |
|---|---|---:|---:|---:|---:|---:|
${Object.entries(cold.results)
  .flatMap(([name, rows]) =>
    Object.entries(rows).map(([route, x]) =>
      row(
        engine[name],
        route,
        spread(x.ttfbMs),
        spread(x.firstContentMs),
        spread(x.largestContentMs),
        spread(x.readyMs),
        route === '/' ? spread(x.demoOpenMs) : '—',
      ),
    ),
  )
  .join('\n')}

## 原生软件与证据范围

- macOS Apple Silicon 本地包通过启动与代码签名检查。相同资源的独立 Tauri 测试窗口完成 ${native.mac.checks} 项断言。${ios.model}、${ios.platform} ${ios.os} 后台返回 ${native.ios.backgroundReturns} 次均回到只读。原生端和双浏览器离线画廊共 ${gallery.total} 张原图。
- Linux ARM64 隔离虚拟机验证 ${native.linuxArm64.checks} 项，Bridge 进程中止 ${native.linuxArm64.bridgeRestartMs.n} 次，重启用时 ${spread(native.linuxArm64.bridgeRestartMs)} ms。服务重启时间与运动归零时间分开记录。
- 本地验证覆盖 Windows x64 交叉构建和包校验、Android Rust 检查、Kotlin 插件 JVM 编译与接口检查。iOS 设备包未签名。Windows、Android 和 iOS 真机运行与商店分发未验证。远端构建与 Android 调试包校验见 [GitHub Actions](TESTS.md#github-actions)。
`
}
