# LumaWall · Windows 动态壁纸引擎

支持 **视频 / 网页 / 场景动画 / 图片** 四类动态壁纸，壁纸嵌在桌面图标之下（WorkerW/Progman 层级），
图标、右键菜单、任务栏照常使用。可直接导入 Wallpaper Engine 的视频类与网页类工程。

![LumaWall 中文壁纸库与八款内置场景](docs/ui/library-zh.png)

技术栈：Tauri 2（Rust + WebView2）+ React 19 + Tailwind 4 + 自研 WebGL/Canvas 场景引擎。

---

## 功能

### 壁纸类型

| 类型 | 说明 | 入口 |
| --- | --- | --- |
| 场景 | 内置 8 个着色器/粒子场景，可调色、速度、浓度等参数 | 壁纸库 → 场景卡片 / 场景参数面板 |
| 视频 | mp4 / webm / mkv / mov，循环播放，可带声音、可调音量 | 拖入窗口 / 添加壁纸 → 导入文件 |
| 网页 | 本地 HTML 工程或在线网址（iframe 嵌入，可跑 WebGL/JS） | 拖入文件夹 / 添加壁纸 → 文件夹 / 网页地址 |
| 图片 | jpg / png / webp / gif / avif，静态兜底 | 拖入窗口 |

### Wallpaper Engine 导入

- **视频类**：读 `project.json` 的 `file` 字段定位视频，自动带 `preview.jpg` 作为缩略图
- **网页类**：读 `project.json` 的 `file`（如 `web/index.html`），把其所在目录作为允许访问的根
- **场景类（.pkg）**：不解析，导入时会明确报错 —— 用内置场景引擎替代
- **应用类**：不支持

### 桌面行为

- 每块显示器一个独立渲染窗口，逐屏分配不同壁纸
- 全屏程序 / 独占全屏 / 演示模式时自动暂停渲染（`SHQueryUserNotificationState` + 前台窗口矩形判定）
- 帧率上限 30 / 60 / 120 / 不限；电池供电自动降帧或暂停
- 开机自启、托盘常驻、关闭窗口即隐藏到托盘
- 「还原桌面」一键撤掉壁纸窗口，恢复系统原生壁纸

---

## 高分屏场景画质

「设置 → 性能与画质 → 抗锯齿」控制内置场景的空间超采样。桌面版从 Windows 读取每块屏幕的物理像素，125%、150%、200% 等缩放不会降低基础渲染分辨率。控制面板的缩略图单独限制为最高 2 倍设备像素比。

| 档位 | 2560×1440 屏幕的绘制尺寸 | 3840×2160 屏幕的绘制尺寸 |
| --- | --- | --- |
| 原生 | 2560×1440 | 3840×2160 |
| 轻度 | 2880×1620 | 4320×2430 |
| 精细 | 3200×1800 | 4800×2700 |
| 极致 | 3840×2160 | 5461×3072 |

额外采样限制在约 1678 万像素和单边 8192 像素以内，保留屏幕原生尺寸下限。旧版配置键 none、msaa2、msaa4、msaa8 按顺序映射到以上四档。4K 建议先用原生，GPU 占用偏高时可降低场景帧率上限。视频、图片、网页不受该选项影响。

[查看同一时刻的场景局部对比](docs/scene-quality/index.html)

## 界面语言

进入「设置 → 外观与主题 → 界面语言」切换简体中文、繁體中文、English 或日本語。也可以按 Ctrl + 逗号，搜索 Language、语言、語言、言語或具体语言名称。

默认跟随 WebView 的系统语言偏好，依次匹配支持的语言。中文繁体地区（台湾、香港、澳门）及 Hant 使用繁體中文，找不到受支持的语言时显示英文。手动选择保存在本机 WebView 的 lumawall.language 中。切换立即更新控制面板与托盘菜单。内置场景的默认名称随语言显示，自定义名称和原文件路径保持原样。

| 英文壁纸库 | 日语设置 |
| --- | --- |
| ![英文壁纸库](docs/languages/library-en.png) | ![日语设置](docs/languages/settings-ja.png) |

开发时在 src/lib/messages.json 维护词表，键为简体中文原文，数组依次为繁体中文、英文、日文。动态参数使用 {0}、{1} 等占位符。通过 node scripts/check-i18n.mjs 校验译文、占位符、界面调用和托盘词条。增加语言时同步更新 src/lib/i18n.ts 和 src-tauri/src/lib.rs 中的语言映射。

## 控制面板操作

按 **F1** 打开快捷键清单。快捷键只在控制面板内生效。

| 按键 | 操作 |
| --- | --- |
| Ctrl + 1 / 2 / 3 | 壁纸库、显示器、设置 |
| Ctrl + K / Ctrl + 逗号 | 搜索壁纸、搜索设置 |
| Ctrl + Shift + P | 暂停或继续桌面壁纸 |
| ↓ | 从搜索框进入结果 |
| 方向键、Home、End | 在卡片、分段选项或菜单中移动 |
| Enter / Ctrl + Enter | 焦点在壁纸预览上时，打开详情或应用到快捷目标 |
| F | 焦点在壁纸预览上时，收藏或取消收藏 |
| Esc | 取消当前编辑、返回上一层 |

在「设置 → 交互与预览」中可调节界面动效、悬停预览、视频预览延迟和卡片密度。开启减少动效时仍可在详情中手动播放场景。设置页支持按关键词搜索，顶部可撤销最近一次支持撤销的更改，离开设置页后撤销记录清空。

收藏、排序和交互偏好保存在本机控制面板的 WebView 存储中，不随 library.json 迁移。

## 架构

```
src/                      前端（React）
├─ App.tsx                控制面板外壳、状态与事件流
├─ components/            壁纸库 / 显示器 / 设置 / 详情面板 / UI 原子 / 图标
├─ scene/                 场景引擎（纯 TS，零依赖）
│  ├─ engine.ts           WebGL2→WebGL1→Canvas2D 三级回退、rAF 与 fps 控制
│  ├─ presets.ts          8 个预设（6 个 GLSL + 2 个 Canvas2D）
│  └─ types.ts            公共类型与预设查询
├─ wallpaper/WallpaperRoot.tsx   壁纸窗口渲染器（场景/视频/网页）
└─ lib/api.ts             Tauri 命令桥接（浏览器里自动走 mock，便于纯前端调试）

src-tauri/src/            Rust 后端
├─ win32.rs               裸 FFI：WorkerW/Progman 嵌入、全屏检测、电源、DWM 圆角
├─ desktop.rs             每屏一个壁纸窗口的创建/定位/重挂载/销毁
├─ media.rs               本地 HTTP 媒体服务（Range + CORS，带随机 token）
├─ we.rs                  Wallpaper Engine 工程解析
├─ store.rs               壁纸库持久化（JSON 原子写）
└─ lib.rs                 命令层、托盘、运行时看门狗
```

### 几个关键实现决定

1. **桌面嵌入（核心，踩了很多坑）**：壁纸窗口必须挂到 Windows 专门用来
   绘制桌面背景的那个 **`WorkerW`**（`Progman` 的最后一个子窗口，可见、覆盖整个
   虚拟桌面、内部不含 `SHELLDLL_DefView`），**绝不能**挂到 `SHELLDLL_DefView`
   或它的图标控件上。原因见下条。
   - `0x052C` 触发的 WorkerW 是**异步出现**的：发完消息立刻枚举通常看不到新窗口。
     必须轮询等待（每条消息组合后等最多约 1.5 秒），这是"壁纸完全不显示"的直接原因。
   - 系统里另有 20 来个 136×39 的隐藏 `WorkerW`（任务栏/搜索等），
     必须用"可见 + 尺寸覆盖桌面 80% 以上"筛掉，否则会挂到错误的小窗口上。
2. **为什么不能碰图层容器 / 图标控件**：这类机器上桌面由
   `SHELLDLL_DefView`（`WS_EX_LAYERED`）+ `SysListView32` 组成，
   而 **Coodesker（酷呆桌面）等桌面整理软件正是在这一层做收纳**。
   早期版本把壁纸挂进 `SHELLDLL_DefView` 并改了图标控件样式，
   结果是：整理软件的收纳失效、桌面原始图标全部散落出来、壁纸也不显示。
   挂到 `WorkerW` 后与 Wallpaper Engine 处于同一层级，天然与桌面整理软件共存。
3. **不要给壁纸窗口加 `WS_EX_LAYERED`**：Lively 用这个方案（它走 CEF + DirectComposition），
   但 WebView2 作为分层子窗口不会呈现内容 —— 实测表现为桌面全黑。
4. **第一帧画好之前不显示窗口**：窗口创建时尺寸/位置是占位的，WebView 也还是空白页，
   若此时就 `SWP_SHOWWINDOW`，桌面左侧会闪一下白底。
   正确顺序是：先 `SetParent` + 定位（不显示）→ 前端 `requestAnimationFrame` 两次后
   回调 `wallpaper_ready` → 后端 `show_child` 才显示；另有 4 秒兜底，防止页面异常时永不显示。
   同时给窗口设置深色 `background_color` 兜底。
2. **远端解析坐标**：子窗口坐标相对父窗口，因此用「显示器左上角 − 父窗口 rect 原点」计算偏移。
5. **本地媒体 HTTP 服务**：视频需要 Range 请求，网页壁纸需要同源相对路径解析，
   缩略图截图需要 CORS 让画布不被污染，因此没有走 `asset://` 协议。
   服务只监听 `127.0.0.1:随机端口`，路径带 128 位随机 token，
   网页壁纸被限制在自己的根目录内（含符号链接逃逸检查）。
6. **窗口创建不能在主线程同步调用** `WebviewWindowBuilder::build()`：
   它要等待 WebView2 的 COM 初始化回调，主线程被占住会导致整个进程死锁
   （表现为 UI 无响应、连 IPC 都不返回）。因此同步逻辑放在独立线程串行执行。
7. **场景引擎的 WebGL 上下文**：`preserveDrawingBuffer: true`（缩略图捕获需要），
   且 `destroy()` 时**绝不调用** `loseContext()` —— 同一个 canvas 的上下文丢失后不可恢复，
   组件重新挂载会永久黑屏。
8. **鼠标视差**：壁纸窗口收不到鼠标事件（点击被上层桌面图标窗口接走），
   因此由 Rust 侧 5Hz 轮询全局光标位置，换算成各屏归一化坐标再推给渲染器。
9. **z 序**：挂在 `WorkerW` 里时壁纸放在该层最上即可 —— 整层本就位于图标层之下。
   只有在回退路径（父窗口是 DefView/Progman）才需要与图标控件竞争 z 序。
10. **退出/还原即恢复系统壁纸**：销毁壁纸窗口后主动
    `RedrawWindow(Progman, RDW_INVALIDATE|RDW_ERASE|RDW_ALLCHILDREN|RDW_UPDATENOW)`，
    让 Explorer 立即重绘，不留黑底残影。
11. **多显示器 DPI**：副屏 125%/150% 缩放时，子窗口 `SetWindowPos` 的物理尺寸会被
    父窗口 DPI 上下文折算（请求 1440 → 得到 1152）。实测规律：请求 1800 才能得到 1440。
    因此 `fit_window_rect` 按「目标 ÷ 实测」的比例反推请求值，看门狗每 ~2s 复测兜底。
    注意 `WRY_WEBVIEW` 内层仍会保留自己的逻辑尺寸，判断窗口是否正确要看
    外层 `Tauri Window` 的物理矩形。
12. **实测验证方法**（本机踩坑总结）：
    - `EnumChildWindows(Progman)` 会递归枚举，WorkerW 内的窗口也会在 Progman 下再出现一次，
      不要误判为"两组窗口"。
    - 判断壁纸层是否正确：`WorkerW` 是本进程窗口的父窗口，且尺寸 = 显示器物理分辨率。
    - 判断图标是否安全：`SHELLDLL_DefView` / `SysListView32` 完全没被动过。

---

## 开发
```bash
npm install
npm run tauri:dev          # 开发模式
npm run build              # 仅前端（tsc + vite）
npm run tauri:build        # 出安装包（NSIS）
```

在普通浏览器里打开 `http://127.0.0.1:5183` 也能看到完整控制面板（走 mock 数据，
不能真正接管桌面），方便做 UI 走查。


## 数据目录

`%APPDATA%\com.lumawall.app\`

- `library.json` —— 壁纸库、显示器分配、设置
- `thumbs\` —— 壁纸缩略图（导入 WE 工程时复制预览图；场景/视频由壁纸窗口首帧自动截图）

## 已知边界

- 不解析 Wallpaper Engine 的场景包（`.pkg`），场景动画由内置引擎提供
- 在壁纸层上无法接收鼠标/键盘输入（点击归桌面图标层），场景的指针交互由 Rust 侧光标广播模拟
- 网页壁纸的键盘焦点、全屏 API 等受 iframe 限制
- 依赖 Windows 提供 `WorkerW` 桌面背景层：正常情况下 `0x052C` 会触发创建；
  少数环境（远程会话、被其它软件改动过桌面层级）可能创建失败，此时会明确报错而不是
  偷偷挂到图标层——挂错层会破坏桌面整理软件（如 Coodesker）的收纳逻辑
- 桌面整理软件（Coodesker / 酷呆桌面等）：壁纸挂在 `WorkerW`，与 Wallpaper Engine
  处于同一层级，实测可共存；但若整理软件本身被设为"接管整个桌面层"，
  仍可能与本程序竞争，此时可调整两者的启动顺序
- 副屏高 DPI 缩放下的窗口尺寸靠周期纠偏，切换分辨率/缩放后需要等一个看门狗周期（约 2s）稳定
- Explorer 重启后会自动重挂载（3 秒看门狗），但正在播放的视频会从头开始
