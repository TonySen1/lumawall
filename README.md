# LumaWall

Windows 动态壁纸应用，内置《落雪静冬》《黑洞》《星尘粒子》《高山与云》4 款壁纸。你也可以将视频、图片或网页设为壁纸，为每台显示器单独选择背景。

![LumaWall 中文壁纸库与八款内置场景](docs/ui/library-zh.png)

[下载 Windows x64 安装包](https://github.com/TonySen1/lumawall/releases/latest)

## 使用

- 在壁纸库中选择场景，或将视频、图片拖入窗口。添加网页时，点击「添加壁纸」并输入网址。
- 在「显示器」中为每块屏幕分配壁纸，在「设置」中调整帧率、抗锯齿和界面语言。
- 在「设置 → 屏幕保护程序」选择壁纸并预览。自动屏保默认关闭，开启后需保持 LumaWall 运行。屏保不会锁定电脑。
- 本地网页壁纸通过 `localStorage` 保存的设置会按壁纸分别保留。内置《黑洞》的面板设置会在使用它的屏幕间同步。
- 按 `F1` 查看快捷键。关闭窗口后壁纸会继续运行，从系统托盘退出即可恢复原桌面。

Wallpaper Engine 仅支持导入视频和网页工程，不支持场景包（`.pkg`）或应用类工程。

## 从源码运行

在 Windows 上安装 Node.js、Rust（MSVC）、Visual Studio C++ 构建工具和 WebView2 运行时，然后在项目根目录执行以下命令。

```powershell
npm ci
npm run tauri:dev
```

运行 `npm run tauri:build` 生成安装包。

## 开源协议
[GNU GPL v3.0（仅限第 3 版）](LICENSE)
