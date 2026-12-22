//! 极简 Win32 FFI 封装：桌面（WorkerW）嵌入、前台全屏检测、电源状态、圆角/暗色标题。
//!
//! 全部使用裸 FFI，避免额外依赖，Windows Only。

#![allow(non_snake_case, non_camel_case_types, dead_code)]

pub type Hwnd = isize;

#[repr(C)]
#[derive(Default, Clone, Copy, Debug)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn width(&self) -> i32 {
        self.right - self.left
    }
    pub fn height(&self) -> i32 {
        self.bottom - self.top
    }
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
pub struct SystemPowerStatus {
    pub ACLineStatus: u8,
    pub BatteryFlag: u8,
    pub BatteryLifePercent: u8,
    pub SystemStatusFlag: u8,
    pub BatteryLifeTime: u32,
    pub BatteryFullLifeTime: u32,
}

pub const GWL_STYLE: i32 = -16;
pub const WS_CHILD: isize = 0x4000_0000;
pub const WS_POPUP: isize = 0x8000_0000;
pub const HWND_BOTTOM: Hwnd = 1;
pub const SWP_NOSIZE: u32 = 0x0001;
pub const SWP_NOMOVE: u32 = 0x0002;
pub const WS_CAPTION: isize = 0x00C0_0000;
pub const WS_THICKFRAME: isize = 0x0004_0000;
pub const GW_HWNDNEXT: u32 = 2;
pub const SWP_NOACTIVATE: u32 = 0x0010;
pub const SWP_FRAMECHANGED: u32 = 0x0020;
pub const SWP_SHOWWINDOW: u32 = 0x0040;
pub const SWP_NOZORDER: u32 = 0x0004;
pub const HWND_TOP: Hwnd = 0;
pub const RDW_INVALIDATE: u32 = 0x0001;
pub const GWL_EXSTYLE: i32 = -20;
pub const WS_EX_TRANSPARENT: isize = 0x0000_0020;
pub const WS_EX_LAYERED: isize = 0x0008_0000;
pub const WS_EX_NOREDIRECTIONBITMAP: isize = 0x0020_0000;
pub const LWA_ALPHA: u32 = 0x0000_0002;
pub const CLR_NONE: u32 = 0xFFFF_FFFF;
pub const RDW_ERASE: u32 = 0x0004;
pub const RDW_ALLCHILDREN: u32 = 0x0080;
pub const RDW_UPDATENOW: u32 = 0x0100;
pub const SMTO_NORMAL: u32 = 0x0000;
pub const SW_HIDE: i32 = 0;
pub const WM_CLOSE: u32 = 0x0010;
pub const WM_QUIT: u32 = 0x0012;
pub const WM_SPAWN_WORKER: u32 = 0x052C;
pub const WH_MOUSE_LL: i32 = 14;
pub const WM_MOUSEWHEEL: usize = 0x020A;
pub const WM_MOUSEHWHEEL: usize = 0x020E;
pub const VK_CONTROL: i32 = 0x11;
pub const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x0000_0002;
pub const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
pub const INVALID_HANDLE_VALUE: isize = -1;
pub const COINIT_MULTITHREADED: u32 = 0x0;
pub const CLSCTX_ALL: u32 = 0x17;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Guid {
    pub data1: u32,
    pub data2: u16,
    pub data3: u16,
    pub data4: [u8; 8],
}

#[repr(C)]
pub struct ProcessEntry32W {
    pub dwSize: u32,
    pub cntUsage: u32,
    pub th32ProcessID: u32,
    pub th32DefaultHeapID: usize,
    pub th32ModuleID: u32,
    pub cntThreads: u32,
    pub th32ParentProcessID: u32,
    pub pcPriClassBase: i32,
    pub dwFlags: u32,
    pub szExeFile: [u16; 260],
}

#[repr(C)]
#[derive(Default)]
pub struct Msg {
    pub hwnd: Hwnd,
    pub message: u32,
    pub wParam: usize,
    pub lParam: isize,
    pub time: u32,
    pub pt: Point,
    pub lPrivate: u32,
}

#[repr(C)]
pub struct MsllHookStruct {
    pub pt: Point,
    pub mouseData: u32,
    pub flags: u32,
    pub time: u32,
    pub dwExtraInfo: usize,
}

#[derive(Clone, Copy, Debug)]
pub struct WheelEvent {
    pub horizontal: bool,
    pub x: i32,
    pub y: i32,
    pub delta: i32,
}

// SHQueryUserNotificationState 返回值
pub const QUNS_NOT_PRESENT: u32 = 1;
pub const QUNS_BUSY: u32 = 2;
pub const QUNS_RUNNING_D3D_FULL_SCREEN: u32 = 3;
pub const QUNS_PRESENTATION_MODE: u32 = 4;

pub const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
pub const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
pub const DWMWCP_ROUND: u32 = 2;

#[link(name = "user32")]
extern "system" {
    pub fn FindWindowW(lpClassName: *const u16, lpWindowName: *const u16) -> Hwnd;
    pub fn FindWindowExW(
        hWndParent: Hwnd,
        hWndChildAfter: Hwnd,
        lpszClass: *const u16,
        lpszWindow: *const u16,
    ) -> Hwnd;
    pub fn EnumWindows(
        lpEnumFunc: extern "system" fn(Hwnd, isize) -> i32,
        lParam: isize,
    ) -> i32;
    pub fn GetWindow(hWnd: Hwnd, uCmd: u32) -> Hwnd;
    pub fn GetParent(hWnd: Hwnd) -> Hwnd;
    pub fn SetParent(hWndChild: Hwnd, hWndNewParent: Hwnd) -> Hwnd;
    pub fn IsWindow(hWnd: Hwnd) -> i32;
    pub fn IsWindowVisible(hWnd: Hwnd) -> i32;
    pub fn IsZoomed(hWnd: Hwnd) -> i32;
    pub fn IsIconic(hWnd: Hwnd) -> i32;
    pub fn GetWindowRect(hWnd: Hwnd, lpRect: *mut Rect) -> i32;
    pub fn GetClientRect(hWnd: Hwnd, lpRect: *mut Rect) -> i32;
    pub fn SetWindowPos(
        hWnd: Hwnd,
        hWndInsertAfter: Hwnd,
        X: i32,
        Y: i32,
        cx: i32,
        cy: i32,
        uFlags: u32,
    ) -> i32;
    pub fn GetForegroundWindow() -> Hwnd;
    pub fn GetWindowLongPtrW(hWnd: Hwnd, nIndex: i32) -> isize;
    pub fn SetWindowLongPtrW(hWnd: Hwnd, nIndex: i32, dwNewLong: isize) -> isize;
    fn GetLastInputInfo(info: *mut LastInputInfo) -> i32;
    pub fn GetCursorPos(lpPoint: *mut Point) -> i32;
    fn WindowFromPoint(point: Point) -> Hwnd;
    fn GetAsyncKeyState(key: i32) -> i16;
    pub fn SendMessageTimeoutW(
        hWnd: Hwnd,
        Msg: u32,
        wParam: usize,
        lParam: isize,
        fuFlags: u32,
        uTimeout: u32,
        lpdwResult: *mut usize,
    ) -> isize;
    pub fn GetClassNameW(hWnd: Hwnd, lpClassName: *mut u16, nMaxCount: i32) -> i32;
    pub fn ShowWindow(hWnd: Hwnd, nCmdShow: i32) -> i32;
    pub fn EnumChildWindows(
        hWndParent: Hwnd,
        lpEnumFunc: extern "system" fn(Hwnd, isize) -> i32,
        lParam: isize,
    ) -> i32;
    pub fn RedrawWindow(hWnd: Hwnd, lpRect: *const Rect, hrgnUpdate: isize, flags: u32) -> i32;
    pub fn SendMessageW(hWnd: Hwnd, Msg: u32, wParam: usize, lParam: isize) -> isize;
    pub fn PostMessageW(hWnd: Hwnd, Msg: u32, wParam: usize, lParam: isize) -> i32;
    pub fn GetWindowThreadProcessId(hWnd: Hwnd, lpdwProcessId: *mut u32) -> u32;
    pub fn DestroyWindow(hWnd: Hwnd) -> i32;
    pub fn SetLayeredWindowAttributes(hwnd: Hwnd, crKey: u32, bAlpha: u8, dwFlags: u32) -> i32;
    pub fn SetWindowsHookExW(
        idHook: i32,
        lpfn: extern "system" fn(i32, usize, isize) -> isize,
        hmod: isize,
        dwThreadId: u32,
    ) -> isize;
    pub fn UnhookWindowsHookEx(hhk: isize) -> i32;
    pub fn CallNextHookEx(hhk: isize, nCode: i32, wParam: usize, lParam: isize) -> isize;
    pub fn GetMessageW(lpMsg: *mut Msg, hWnd: Hwnd, wMsgFilterMin: u32, wMsgFilterMax: u32) -> i32;
    pub fn PostThreadMessageW(idThread: u32, Msg: u32, wParam: usize, lParam: isize) -> i32;
}

#[link(name = "bcrypt")]
extern "system" {
    pub fn BCryptGenRandom(
        hAlgorithm: isize,
        pbBuffer: *mut u8,
        cbBuffer: u32,
        dwFlags: u32,
    ) -> i32;
}

#[link(name = "shell32")]
extern "system" {
    pub fn SHQueryUserNotificationState(pquns: *mut u32) -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    pub fn GetSystemPowerStatus(lpSystemPowerStatus: *mut SystemPowerStatus) -> i32;
    pub fn GetTickCount64() -> u64;
    pub fn CreateToolhelp32Snapshot(dwFlags: u32, th32ProcessID: u32) -> isize;
    pub fn Process32FirstW(hSnapshot: isize, lppe: *mut ProcessEntry32W) -> i32;
    pub fn Process32NextW(hSnapshot: isize, lppe: *mut ProcessEntry32W) -> i32;
    pub fn CloseHandle(hObject: isize) -> i32;
    pub fn GetLastError() -> u32;
    pub fn GetCurrentThreadId() -> u32;
    pub fn GetModuleHandleW(lpModuleName: *const u16) -> isize;
}

#[link(name = "winhttp")]
extern "system" {
    pub fn WinHttpOpen(
        pszAgentW: *const u16,
        dwAccessType: u32,
        pszProxyW: *const u16,
        pszProxyBypassW: *const u16,
        dwFlags: u32,
    ) -> *mut std::ffi::c_void;
    pub fn WinHttpSetTimeouts(
        hInternet: *mut std::ffi::c_void,
        nResolveTimeout: i32,
        nConnectTimeout: i32,
        nSendTimeout: i32,
        nReceiveTimeout: i32,
    ) -> i32;
    pub fn WinHttpConnect(
        hSession: *mut std::ffi::c_void,
        pswzServerName: *const u16,
        nServerPort: u16,
        dwReserved: u32,
    ) -> *mut std::ffi::c_void;
    pub fn WinHttpOpenRequest(
        hConnect: *mut std::ffi::c_void,
        pwszVerb: *const u16,
        pwszObjectName: *const u16,
        pwszVersion: *const u16,
        pwszReferrer: *const u16,
        ppwszAcceptTypes: *const *const u16,
        dwFlags: u32,
    ) -> *mut std::ffi::c_void;
    pub fn WinHttpAddRequestHeaders(
        hRequest: *mut std::ffi::c_void,
        lpszHeaders: *const u16,
        dwHeadersLength: u32,
        dwModifiers: u32,
    ) -> i32;
    pub fn WinHttpSendRequest(
        hRequest: *mut std::ffi::c_void,
        lpszHeaders: *const u16,
        dwHeadersLength: u32,
        lpOptional: *mut std::ffi::c_void,
        dwOptionalLength: u32,
        dwTotalLength: u32,
        dwContext: usize,
    ) -> i32;
    pub fn WinHttpReceiveResponse(
        hRequest: *mut std::ffi::c_void,
        lpReserved: *mut std::ffi::c_void,
    ) -> i32;
    pub fn WinHttpQueryHeaders(
        hRequest: *mut std::ffi::c_void,
        dwInfoLevel: u32,
        pwszName: *const u16,
        lpBuffer: *mut std::ffi::c_void,
        lpdwBufferLength: *mut u32,
        lpdwIndex: *mut u32,
    ) -> i32;
    pub fn WinHttpQueryDataAvailable(
        hRequest: *mut std::ffi::c_void,
        lpdwNumberOfBytesAvailable: *mut u32,
    ) -> i32;
    pub fn WinHttpReadData(
        hRequest: *mut std::ffi::c_void,
        lpBuffer: *mut std::ffi::c_void,
        dwNumberOfBytesToRead: u32,
        lpdwNumberOfBytesRead: *mut u32,
    ) -> i32;
    pub fn WinHttpCloseHandle(hInternet: *mut std::ffi::c_void) -> i32;
}

#[link(name = "ole32")]
extern "system" {
    pub fn CoInitializeEx(pvReserved: *mut std::ffi::c_void, dwCoInit: u32) -> i32;
    pub fn CoUninitialize();
    pub fn CoCreateInstance(
        rclsid: *const Guid,
        pUnkOuter: *mut std::ffi::c_void,
        dwClsContext: u32,
        riid: *const Guid,
        ppv: *mut *mut std::ffi::c_void,
    ) -> i32;
}

#[link(name = "dwmapi")]
extern "system" {
    pub fn DwmSetWindowAttribute(
        hwnd: Hwnd,
        dwAttribute: u32,
        pvAttribute: *const std::ffi::c_void,
        cbAttribute: u32,
    ) -> i32;
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

struct FindCtx {
    worker: Hwnd,
}

extern "system" fn enum_cb(hwnd: Hwnd, lparam: isize) -> i32 {
    unsafe {
        let ctx = &mut *(lparam as *mut FindCtx);
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let def_view = wide("SHELLDLL_DefView");
        if FindWindowExW(hwnd, 0, def_view.as_ptr(), std::ptr::null()) != 0 {
            // 图标层所在窗口之后（z 序更低）的那一层才是可用的绘制层。
            // 没有 sibling 就留空 —— 绝不能把 Progman/容器自身当候选，
            // 否则它"铺满桌面"会被误判为可用壁纸层，结果壁纸被背景墙住。
            let sibling = GetWindow(hwnd, GW_HWNDNEXT);
            if sibling != 0 {
                ctx.worker = sibling;
            }
            return 0;
        }
        1
    }
}

fn class_name(hwnd: Hwnd) -> String {
    unsafe {
        let mut buf = [0u16; 256];
        let n = GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if n <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..n as usize])
    }
}

/// 找到可以承载壁纸的桌面层：优先 0x052C 触发生成的空 WorkerW，其次 Progman。
pub fn ensure_wallpaper_parent() -> Result<Hwnd, String> {
    unsafe {
        let progman = FindWindowW(wide("Progman").as_ptr(), std::ptr::null());
        if progman == 0 {
            return Err("未找到 Progman（Explorer 未运行？）".into());
        }

        // 已经存在可用的壁纸层就直接复用
        if let Some(worker) = find_wallpaper_workerw(progman) {
            return Ok(worker);
        }

        // 让 Progman 分裂出专门绘制桌面背景的 WorkerW。
        // 这条消息是异步生效的：发完立刻枚举通常还看不到新窗口，
        // 必须轮询等待（这正是早先版本"壁纸不显示"的直接原因）。
        for (w, l) in [(0xDusize, 0x1isize), (0xD, 0x0), (0x1, 0x0), (0, 0)] {
            let mut res: usize = 0;
            SendMessageTimeoutW(progman, WM_SPAWN_WORKER, w, l, SMTO_NORMAL, 1000, &mut res);
            for _ in 0..30 {
                if let Some(worker) = find_wallpaper_workerw(progman) {
                    return Ok(worker);
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
        }

        Err("未能让 Explorer 创建桌面背景层（WorkerW）".into())
    }
}

/// 在 Progman 的子窗口里找「绘制桌面背景」的 WorkerW：
/// 必须是可见、尺寸覆盖整个虚拟桌面、且内部不含 SHELLDLL_DefView 的 WorkerW。
/// 系统里另有一堆 136x39 的隐藏 WorkerW（任务栏/搜索等），必须筛掉。
fn find_wallpaper_workerw(progman: Hwnd) -> Option<Hwnd> {
    struct Ctx {
        found: Hwnd,
        progman: Hwnd,
    }
    extern "system" fn cb(hwnd: Hwnd, lparam: isize) -> i32 {
        unsafe {
            let ctx = &mut *(lparam as *mut Ctx);
            if IsWindowVisible(hwnd) == 0 {
                return 1;
            }
            let mut buf = [0u16; 256];
            let n = GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            let name = String::from_utf16_lossy(&buf[..n.max(0) as usize]);
            if name != "WorkerW" {
                return 1;
            }
            let def_view = wide("SHELLDLL_DefView");
            if FindWindowExW(hwnd, 0, def_view.as_ptr(), std::ptr::null()) != 0 {
                return 1;
            }
            let mut r = Rect::default();
            let mut pr = Rect::default();
            if GetWindowRect(hwnd, &mut r) == 0 || GetWindowRect(ctx.progman, &mut pr) == 0 {
                return 1;
            }
            if r.width() as f32 >= pr.width() as f32 * 0.8
                && r.height() as f32 >= pr.height() as f32 * 0.8
            {
                ctx.found = hwnd;
            }
            1
        }
    }
    let mut ctx = Ctx { found: 0, progman };
    unsafe {
        EnumChildWindows(progman, cb, &mut ctx as *mut Ctx as isize);
    }
    if ctx.found != 0 { Some(ctx.found) } else { None }
}
pub fn attach_to_desktop(hwnd: Hwnd, mx: i32, my: i32, mw: i32, mh: i32) -> Result<(), String> {
    let parent = ensure_wallpaper_parent()?;
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        let new_style = (style | WS_CHILD) & !WS_POPUP & !WS_CAPTION & !WS_THICKFRAME;
        if new_style != style {
            SetWindowLongPtrW(hwnd, GWL_STYLE, new_style);
        }

        // 不加 WS_EX_LAYERED：WebView2 作为分层子窗口不会呈现内容（实测黑屏）。
        // 壁纸挂在系统给背景准备的 WorkerW 上，本来就不需要分层技巧。

        SetParent(hwnd, parent);

        let mut pr = Rect::default();
        GetWindowRect(parent, &mut pr);
        let x = mx - pr.left;
        let y = my - pr.top;
        let insert_after = z_insert_after(parent);
        SetWindowPos(
            hwnd,
            insert_after,
            x,
            y,
            mw,
            mh,
            SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
    // DPI 纠偏（副屏 125%/150% 缩放时子窗口尺寸会被折算）
    fit_window_rect(hwnd, mx, my, mw, mh);
    Ok(())
}
/// 显示已挂到桌面层的子窗口（等 WebView 画出第一帧后再调用，避免白屏闪烁）
/// 显示已挂到桌面层的子窗口（等 WebView 画出第一帧后再调用，避免白屏闪烁）。
/// 传入的是该窗口在虚拟桌面中的绝对矩形，内部换算成父窗口客户区坐标。
pub fn show_child(hwnd: Hwnd, mx: i32, my: i32, mw: i32, mh: i32) {
    unsafe {
        if IsWindow(hwnd) == 0 {
            return;
        }
        let parent = GetParent(hwnd);
        let mut pr = Rect::default();
        if parent != 0 {
            GetWindowRect(parent, &mut pr);
        }
        // 先按目标值放好并显示
        SetWindowPos(
            hwnd,
            z_insert_after(parent),
            mx - pr.left,
            my - pr.top,
            mw,
            mh,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
        // 然后立刻实测并按比例放大修正（125%/150% 缩放的副屏会折算尺寸），
        // 两轮足够收敛：[1440 → 1152]，再请求 1800 → 1440。
        for _ in 0..3 {
            let mut a = Rect::default();
            if GetWindowRect(hwnd, &mut a) == 0 {
                break;
            }
            let aw = a.width().max(1);
            let ah = a.height().max(1);
            if aw == mw && ah == mh {
                break;
            }
            let req_w = (mw as f64 * (mw as f64 / aw as f64)).round() as i32;
            let req_h = (mh as f64 * (mh as f64 / ah as f64)).round() as i32;
            SetWindowPos(
                hwnd,
                z_insert_after(parent),
                mx - pr.left,
                my - pr.top,
                req_w.max(1),
                req_h.max(1),
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }
}
/// 是否还挂在桌面层（Explorer 重启会打断）
pub fn is_attached(hwnd: Hwnd) -> bool {
    unsafe {
        if IsWindow(hwnd) == 0 {
            return false;
        }
        let parent = GetParent(hwnd);
        if parent == 0 {
            return false;
        }
        let cls = class_name(parent);
        matches!(cls.as_str(), "WorkerW" | "Progman" | "SHELLDLL_DefView")
    }
}

/// 收集直接子窗口 z 序（过滤掉孙子窗口，仅保留 parent 的直接子级）
pub fn child_z_order(parent: Hwnd) -> Vec<Hwnd> {
    struct Ctx {
        parent: Hwnd,
        list: Vec<Hwnd>,
    }
    extern "system" fn cb(hwnd: Hwnd, lparam: isize) -> i32 {
        unsafe {
            let ctx = &mut *(lparam as *mut Ctx);
            if GetParent(hwnd) == ctx.parent {
                ctx.list.push(hwnd);
            }
        }
        1
    }
    let mut ctx = Ctx {
        parent,
        list: Vec::new(),
    };
    unsafe {
        EnumChildWindows(parent, cb, &mut ctx as *mut Ctx as isize);
    }
    ctx.list
}

/// 桌面图标层（SHELLDLL_DefView）句柄
pub fn icon_layer(parent: Hwnd) -> Hwnd {
    unsafe {
        let cls = wide("SHELLDLL_DefView");
        FindWindowExW(parent, 0, cls.as_ptr(), std::ptr::null())
    }
}

/// 窗口是否覆盖整个虚拟桌面（用于筛掉系统里那些小尺寸隐藏 WorkerW）
fn covers_desktop(hwnd: Hwnd) -> bool {
    unsafe {
        let mut r = Rect::default();
        if GetWindowRect(hwnd, &mut r) == 0 {
            return false;
        }
        // 与 Progman 的矩形比较：至少覆盖 80% 宽和 80% 高
        let progman = FindWindowW(wide("Progman").as_ptr(), std::ptr::null());
        if progman == 0 {
            return r.width() > 800 && r.height() > 600;
        }
        let mut pr = Rect::default();
        GetWindowRect(progman, &mut pr);
        r.width() as f32 >= pr.width() as f32 * 0.8 && r.height() as f32 >= pr.height() as f32 * 0.8
    }
}

/// 图标控件（真正承载桌面图标的 SysListView32）句柄
pub fn icon_list(parent: Hwnd) -> Hwnd {
    unsafe {
        let cls = wide("SysListView32");
        FindWindowExW(parent, 0, cls.as_ptr(), std::ptr::null())
    }
}

/// 计算壁纸窗口应该插到谁之后（z 序更低 = 被它盖住）。
///
/// - 父窗口是 `SHELLDLL_DefView`（桌面画布）：插到图标控件 `SysListView32` 之后，
///   这样壁纸位于 DefView 背景之上、图标之下。
/// - 其他情况：插到图标层之后；没有图标层则沉底。
pub fn z_insert_after(parent: Hwnd) -> Hwnd {
    // 挂在 WorkerW（桌面背景层）里：放最上即可。整个 WorkerW 本来就位于
    // SHELLDLL_DefView 之下，因此既不会遮挡图标，也不会影响 Coodesker 等
    // 桌面整理软件的收纳窗口。
    if class_name(parent) == "WorkerW" {
        return HWND_TOP;
    }
    // 兜底：父窗口是 Shell 视图容器时排在图标控件之后，是 Progman 时排到 DefView 之后。
    if class_name(parent) == "SHELLDLL_DefView" {
        let list = icon_list(parent);
        return if list != 0 { list } else { HWND_BOTTOM };
    }
    let def_view = icon_layer(parent);
    if def_view != 0 {
        def_view
    } else {
        HWND_BOTTOM
    }
}
/// 保证壁纸窗口位于桌面图标层**之下**（图标必须显示在壁纸之上）。
/// 返回 true 表示做了一次 z 序调整。
pub fn ensure_below_icons(hwnd: Hwnd) -> bool {
    unsafe {
        if IsWindow(hwnd) == 0 {
            return false;
        }
        let parent = GetParent(hwnd);
        if parent == 0 {
            return false;
        }
        // 挂在 WorkerW 上时整层都在图标之下，无需竞争 z 序。
        if class_name(parent) == "WorkerW" {
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            if style & WS_CHILD == 0 {
                SetWindowLongPtrW(hwnd, GWL_STYLE, style | WS_CHILD);
            }
            return false;
        }
        let reference = z_insert_after(parent);
        if reference == 0 || reference == HWND_BOTTOM {
            SetWindowPos(
                hwnd,
                HWND_BOTTOM,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
            return true;
        }
        let order = child_z_order(parent);
        let mine = order.iter().position(|h| *h == hwnd);
        let target = order.iter().position(|h| *h == reference);
        match (mine, target) {
            (Some(m), Some(t)) if m < t => {
                SetWindowPos(
                    hwnd,
                    reference,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
                true
            }
            (None, _) => true,
            _ => false,
        }
    }
}
/// 枚举本进程**直接**挂在桌面层（Progman / WorkerW / SHELLDLL_DefView）下的顶层壁纸窗口。
///
/// 关键：`EnumChildWindows` 会递归遍历所有后代窗口（包括 WebView2 内部同进程的
/// `Chrome_WidgetWin_0` / `Chrome_WidgetWin_1` 子窗口）。必须校验 `GetParent(hwnd)`
/// 严格等于桌面层容器自身，绝不能把活跃壁纸窗口内部的 WebView2 子窗口误判为孤儿并关闭！
pub fn own_desktop_children() -> Vec<Hwnd> {
    struct Ctx {
        list: Vec<Hwnd>,
        pid: u32,
        direct_parents: Vec<Hwnd>,
    }
    extern "system" fn cb(hwnd: Hwnd, lparam: isize) -> i32 {
        unsafe {
            let ctx = &mut *(lparam as *mut Ctx);
            let parent = GetParent(hwnd);
            if !ctx.direct_parents.contains(&parent) {
                return 1;
            }
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == ctx.pid && !ctx.list.contains(&hwnd) {
                ctx.list.push(hwnd);
            }
            1
        }
    }
    let mut direct_parents = Vec::new();
    let progman = unsafe { FindWindowW(wide("Progman").as_ptr(), std::ptr::null()) };
    if progman == 0 {
        return Vec::new();
    }
    direct_parents.push(progman);
    let def_view = icon_layer(progman);
    if def_view != 0 {
        direct_parents.push(def_view);
    }
    if let Some(worker) = find_wallpaper_workerw(progman) {
        if !direct_parents.contains(&worker) {
            direct_parents.push(worker);
        }
    }
    let mut ctx = Ctx {
        list: Vec::new(),
        pid: std::process::id(),
        direct_parents,
    };
    unsafe {
        EnumChildWindows(progman, cb, &mut ctx as *mut Ctx as isize);
    }
    ctx.list
}

/// 使用 Windows CSPRNG 生成随机字节
pub fn random_bytes(buf: &mut [u8]) -> bool {
    unsafe {
        BCryptGenRandom(
            0,
            buf.as_mut_ptr(),
            buf.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        ) == 0
    }
}

/// 窗口当前是否可见
pub fn is_window_visible(hwnd: Hwnd) -> bool {
    unsafe { IsWindow(hwnd) != 0 && IsWindowVisible(hwnd) != 0 }
}

/// 同步隐藏并从桌面层（WorkerW / Progman）脱离，返回原父窗口句柄。
/// 在销毁窗口或进程退出前调用，可避免退出时 Explorer 窗口树异常并确保不触碰图标层。
pub fn detach_and_hide(hwnd: Hwnd) -> Option<Hwnd> {
    unsafe {
        if IsWindow(hwnd) == 0 {
            return None;
        }
        let parent = GetParent(hwnd);
        ShowWindow(hwnd, SW_HIDE);
        if parent != 0 {
            let cls = class_name(parent);
            if matches!(cls.as_str(), "WorkerW" | "Progman" | "SHELLDLL_DefView") {
                SetParent(hwnd, 0);
                return Some(parent);
            }
        }
        None
    }
}

/// 安全关闭孤儿窗口（支持跨线程调用：Win32 DestroyWindow 不可跨线程，改用先脱离再 PostMessage WM_CLOSE）
pub fn destroy_window(hwnd: Hwnd) {
    unsafe {
        if IsWindow(hwnd) != 0 {
            let _ = detach_and_hide(hwnd);
            PostMessageW(hwnd, WM_CLOSE, 0, 0);
        }
    }
}

/// 读取窗口当前宽高（用于尺寸纠偏与诊断）
pub fn window_size(hwnd: Hwnd) -> Option<(i32, i32)> {
    unsafe {
        let mut r = Rect::default();
        if GetWindowRect(hwnd, &mut r) == 0 {
            return None;
        }
        Some((r.width(), r.height()))
    }
}

/// 实测壁纸窗口尺寸并纠正（子窗口在副屏时 SetWindowPos 会按 125%/150%
/// DPI 上下文折算，导致实际尺寸比请求值小一圈，必须按实测比例纠偏）。
pub fn fit_window_rect(hwnd: Hwnd, mx: i32, my: i32, mw: i32, mh: i32) -> bool {
    unsafe {
        if IsWindow(hwnd) == 0 {
            return false;
        }
        let mut actual = Rect::default();
        if GetWindowRect(hwnd, &mut actual) == 0 {
            return false;
        }
        let aw = actual.width().max(1);
        let ah = actual.height().max(1);
        if aw == mw && ah == mh {
            return false;
        }
        let parent = GetParent(hwnd);
        let mut pr = Rect::default();
        if parent != 0 {
            GetWindowRect(parent, &mut pr);
        }
        // 实测结论：这个子窗口的尺寸请求会被父窗口 DPI 上下文折算，
        // 在 125% 缩放的副屏上「请求 1440 → 得到 1152」，而「请求 1800 → 得到 1440」。
        // 因此按「目标 / 实测」的比例放大后再请求一次，一步就能命中。
        let req_w = (mw as f64 * (mw as f64 / aw as f64)).round() as i32;
        let req_h = (mh as f64 * (mh as f64 / ah as f64)).round() as i32;
        SetWindowPos(
            hwnd,
            z_insert_after(parent),
            mx - pr.left,
            my - pr.top,
            req_w.max(1),
            req_h.max(1),
            SWP_NOACTIVATE,
        );
        true
    }
}

/// 仅重绘壁纸背景层（不含 SHELLDLL_DefView 的 WorkerW 自身，且绝不带 RDW_ALLCHILDREN）。
///
/// 说明：严禁对 Progman 或 SHELLDLL_DefView 调用带 RDW_ALLCHILDREN 的 RedrawWindow，
/// 否则会把 Coodesker / Fences 等桌面整理软件隐藏/接管的原生 SysListView32 杂乱图标
/// 强制刷到桌面上，导致需要点击或右击桌面才恢复收纳布局。
pub fn repaint_wallpaper_layers(parents: &[Hwnd]) {
    unsafe {
        let mut repainted = false;
        for &parent in parents {
            if parent == 0 || IsWindow(parent) == 0 {
                continue;
            }
            if class_name(parent) == "WorkerW" && icon_layer(parent) == 0 {
                RedrawWindow(
                    parent,
                    std::ptr::null(),
                    0,
                    RDW_INVALIDATE | RDW_ERASE | RDW_UPDATENOW,
                );
                repainted = true;
            }
        }
        if !repainted {
            repaint_desktop();
        }
    }
}

/// 让桌面壁纸背景层重绘（仅刷新独立的 WorkerW 背景层，绝不触碰图标层与桌面整理软件）
pub fn repaint_desktop() {
    unsafe {
        let progman = FindWindowW(wide("Progman").as_ptr(), std::ptr::null());
        if progman == 0 {
            return;
        }
        if let Some(worker) = find_wallpaper_workerw(progman) {
            if icon_layer(worker) == 0 {
                RedrawWindow(
                    worker,
                    std::ptr::null(),
                    0,
                    RDW_INVALIDATE | RDW_ERASE | RDW_UPDATENOW,
                );
            }
        }
    }
}

/// 桌面层父窗口是否还活着
pub fn desktop_parent_alive(hwnd: Hwnd) -> bool {
    unsafe {
        let parent = GetParent(hwnd);
        if parent == 0 {
            return false;
        }
        IsWindow(parent) != 0
    }
}

/// 找到承载桌面图标与桌面整理层的 SHELLDLL_DefView 句柄（兼容 Progman 与 WorkerW 两种层级）
fn find_desktop_def_view() -> Hwnd {
    unsafe {
        let progman = FindWindowW(wide("Progman").as_ptr(), std::ptr::null());
        if progman != 0 {
            let def = icon_layer(progman);
            if def != 0 {
                return def;
            }
        }
        struct Ctx {
            def: Hwnd,
        }
        extern "system" fn cb(hwnd: Hwnd, lparam: isize) -> i32 {
            unsafe {
                let ctx = &mut *(lparam as *mut Ctx);
                let def = icon_layer(hwnd);
                if def != 0 {
                    ctx.def = def;
                    return 0;
                }
                1
            }
        }
        let mut ctx = Ctx { def: 0 };
        EnumWindows(cb, &mut ctx as *mut Ctx as isize);
        ctx.def
    }
}

static ICON_OPACITY_TOUCHED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
static ADDED_DEFVIEW_LAYERED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
static CACHED_DEFVIEW: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

/// 缓存并验证 SHELLDLL_DefView 句柄，拖动滑块时避免每帧枚举窗口，耗时 < 0.05ms
fn cached_desktop_def_view() -> Hwnd {
    use std::sync::atomic::Ordering;
    let cached = CACHED_DEFVIEW.load(Ordering::Relaxed);
    if cached != 0 && unsafe { IsWindow(cached) != 0 } {
        return cached;
    }
    let fresh = find_desktop_def_view();
    CACHED_DEFVIEW.store(fresh, Ordering::Relaxed);
    fresh
}

/// 高频实时调节桌面图标不透明度（0.0..=100.0，映射到 0..=255 完整 256 级 DWM 混合精度）。
/// 无锁、无磁盘 I/O、无窗口枚举，可直接以显示器原生刷新率（60–144Hz+）丝滑跟随滑块。
pub fn set_desktop_icon_opacity_f32(pct: f32) {
    use std::sync::atomic::Ordering;
    let clamped = if pct.is_finite() {
        pct.clamp(0.0, 100.0)
    } else {
        100.0
    };
    let alpha = ((clamped * 2.55).round() as i32).clamp(0, 255) as u8;
    if alpha == 255 && !ICON_OPACITY_TOUCHED.load(Ordering::Relaxed) {
        return;
    }
    let def_view = cached_desktop_def_view();
    if def_view == 0 {
        return;
    }
    unsafe {
        let ex = GetWindowLongPtrW(def_view, GWL_EXSTYLE);
        if alpha == 255 {
            if ex & WS_EX_LAYERED != 0 {
                SetLayeredWindowAttributes(def_view, 0, 255, LWA_ALPHA);
                if ADDED_DEFVIEW_LAYERED.swap(false, Ordering::Relaxed) {
                    SetWindowLongPtrW(def_view, GWL_EXSTYLE, ex & !WS_EX_LAYERED);
                }
            }
            ICON_OPACITY_TOUCHED.store(false, Ordering::Relaxed);
        } else {
            if ex & WS_EX_LAYERED == 0 {
                SetWindowLongPtrW(def_view, GWL_EXSTYLE, ex | WS_EX_LAYERED);
                ADDED_DEFVIEW_LAYERED.store(true, Ordering::Relaxed);
            }
            SetLayeredWindowAttributes(def_view, 0, alpha, LWA_ALPHA);
            ICON_OPACITY_TOUCHED.store(true, Ordering::Relaxed);
        }
    }
}

/// 设置桌面图标不透明度（0..=100 整数版本）
pub fn set_desktop_icon_opacity(pct: u8) {
    set_desktop_icon_opacity_f32(pct.min(100) as f32);
}

/// 退出或还原桌面时恢复桌面图标 100% 不透明
pub fn restore_desktop_icon_opacity() {
    set_desktop_icon_opacity(100);
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ForegroundState {
    /// 被全屏程序覆盖的显示器 key 列表
    pub fullscreen_monitors: Vec<String>,
    /// 全屏原因（fullscreen / fullscreen-window / presentation / locked）
    pub fullscreen_reason: Option<String>,
    /// 前台是否存在普通最大化窗口
    pub maximized: bool,
}

// QUNS_BUSY 也会在桌面和普通窗口前台时出现，不能单独作为全屏证据。
// 只有锁屏、演示模式和无法定位屏幕的独占 D3D 全屏需要全屏幕回退。
fn fullscreen_state(
    monitors: &[(String, i32, i32, i32, i32)],
    state: u32,
    foreground: Option<Rect>,
) -> ForegroundState {
    let mut out = ForegroundState::default();
    if !matches!(state, QUNS_NOT_PRESENT | QUNS_PRESENTATION_MODE) {
        if let Some(r) = foreground {
            const TOL: i32 = 2;
            for (key, x, y, w, h) in monitors {
                if r.left <= x + TOL
                    && r.top <= y + TOL
                    && r.right >= x + w - TOL
                    && r.bottom >= y + h - TOL
                {
                    out.fullscreen_monitors.push(key.clone());
                }
            }
        }
        if !out.fullscreen_monitors.is_empty() {
            out.fullscreen_reason = Some(match state {
                QUNS_RUNNING_D3D_FULL_SCREEN => "fullscreen",
                _ => "fullscreen-window",
            }.into());
            return out;
        }
    }

    let reason = match state {
        QUNS_NOT_PRESENT => "locked",
        QUNS_PRESENTATION_MODE => "presentation",
        QUNS_RUNNING_D3D_FULL_SCREEN => "fullscreen",
        _ => return out,
    };
    out.fullscreen_reason = Some(reason.into());
    out.fullscreen_monitors = monitors.iter().map(|m| m.0.clone()).collect();
    out
}

/// 前台窗口遮挡检测（支持按显示器精确识别全屏窗口，及普通窗口最大化检测）
pub fn detect_foreground_state(
    monitors: &[(String, i32, i32, i32, i32)],
    check_fullscreen: bool,
    check_maximized: bool,
) -> ForegroundState {
    let mut out = ForegroundState::default();
    if !check_fullscreen && !check_maximized {
        return out;
    }
    unsafe {
        let fg = GetForegroundWindow();
        let mut fg_is_other_app = false;
        let mut fg_rect = Rect::default();
        let mut fg_has_rect = false;

        if fg != 0 && IsWindowVisible(fg) != 0 && IsIconic(fg) == 0 {
            let mut fg_pid: u32 = 0;
            GetWindowThreadProcessId(fg, &mut fg_pid);
            if fg_pid != std::process::id() {
                let cls = class_name(fg);
                if !matches!(
                    cls.as_str(),
                    "Progman"
                        | "WorkerW"
                        | "Shell_TrayWnd"
                        | "Shell_SecondaryTrayWnd"
                        | "Windows.UI.Core.CoreWindow"
                ) {
                    fg_is_other_app = true;
                    fg_has_rect = GetWindowRect(fg, &mut fg_rect) != 0;
                }
            }
        }

        if check_fullscreen {
            let mut state = 0;
            if SHQueryUserNotificationState(&mut state) != 0 {
                state = 0;
            }
            out = fullscreen_state(monitors, state, fg_has_rect.then_some(fg_rect));
        }

        if check_maximized && fg_is_other_app && IsZoomed(fg) != 0 {
            out.maximized = true;
        }
    }
    out
}

// ---------------------------------------------------------------- WASAPI 其他应用音频检测

struct ComPtr(*mut std::ffi::c_void);

impl Drop for ComPtr {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let vtbl = *(self.0 as *const *const *const std::ffi::c_void);
                let release: extern "system" fn(*mut std::ffi::c_void) -> u32 =
                    std::mem::transmute(*vtbl.add(2));
                release(self.0);
            }
        }
    }
}

/// 在当前线程初始化 COM（供 watchdog 线程启动时调用一次）
pub fn init_com_multithreaded() {
    unsafe {
        let _ = CoInitializeEx(std::ptr::null_mut(), COINIT_MULTITHREADED);
    }
}

/// 收集本进程及其全部后代进程 PID（排除 LumaWall 自身的 WebView2 子进程）
fn own_process_tree_pids() -> Vec<u32> {
    let my_pid = std::process::id();
    let mut parents: Vec<(u32, u32)> = Vec::new();
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE || snap == 0 {
            return vec![my_pid];
        }
        let mut entry: ProcessEntry32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<ProcessEntry32W>() as u32;
        if Process32FirstW(snap, &mut entry) != 0 {
            loop {
                parents.push((entry.th32ProcessID, entry.th32ParentProcessID));
                if Process32NextW(snap, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snap);
    }
    let mut owned = vec![my_pid];
    // 多轮扩展，覆盖 WebView2 嵌套子进程（lumawall -> msedgewebview2 -> audio utility）
    for _ in 0..4 {
        let mut added = false;
        for &(pid, ppid) in &parents {
            if owned.contains(&ppid) && !owned.contains(&pid) {
                owned.push(pid);
                added = true;
            }
        }
        if !added {
            break;
        }
    }
    owned
}

/// 检测是否有其他非 LumaWall 应用程序正在默认音频设备上输出声音（WASAPI Core Audio）
pub fn other_app_playing_audio() -> bool {
    const CLSID_MM_DEVICE_ENUMERATOR: Guid = Guid {
        data1: 0xBCDE0395,
        data2: 0xE52F,
        data3: 0x467C,
        data4: [0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E],
    };
    const IID_IMM_DEVICE_ENUMERATOR: Guid = Guid {
        data1: 0xA95664D2,
        data2: 0x9614,
        data3: 0x4F35,
        data4: [0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6],
    };
    const IID_IAUDIO_SESSION_MANAGER2: Guid = Guid {
        data1: 0x77AA99A0,
        data2: 0x1BD6,
        data3: 0x484F,
        data4: [0x8B, 0xC7, 0x2C, 0x65, 0x4C, 0x9A, 0x9B, 0x6F],
    };
    const IID_IAUDIO_SESSION_CONTROL2: Guid = Guid {
        data1: 0xBFB7FF88,
        data2: 0x7239,
        data3: 0x4FC9,
        data4: [0x8F, 0xA2, 0x07, 0xC9, 0x50, 0xBE, 0x9C, 0x6D],
    };
    const IID_IAUDIO_METER_INFO: Guid = Guid {
        data1: 0xC02216F6,
        data2: 0x8C67,
        data3: 0x4B5B,
        data4: [0x9D, 0x00, 0xD0, 0x08, 0xE7, 0x3E, 0x00, 0x64],
    };

    unsafe {
        let mut enum_raw: *mut std::ffi::c_void = std::ptr::null_mut();
        let hr = CoCreateInstance(
            &CLSID_MM_DEVICE_ENUMERATOR,
            std::ptr::null_mut(),
            CLSCTX_ALL,
            &IID_IMM_DEVICE_ENUMERATOR,
            &mut enum_raw,
        );
        if hr < 0 || enum_raw.is_null() {
            return false;
        }
        let dev_enum = ComPtr(enum_raw);

        // IMMDeviceEnumerator::GetDefaultAudioEndpoint (vtbl[4], eRender=0, eMultimedia=1)
        let mut dev_raw: *mut std::ffi::c_void = std::ptr::null_mut();
        let vtbl = *(dev_enum.0 as *const *const *const std::ffi::c_void);
        let get_default: extern "system" fn(
            *mut std::ffi::c_void,
            u32,
            u32,
            *mut *mut std::ffi::c_void,
        ) -> i32 = std::mem::transmute(*vtbl.add(4));
        if get_default(dev_enum.0, 0, 1, &mut dev_raw) < 0 || dev_raw.is_null() {
            return false;
        }
        let device = ComPtr(dev_raw);

        // IMMDevice::Activate (vtbl[3])
        let mut mgr_raw: *mut std::ffi::c_void = std::ptr::null_mut();
        let d_vtbl = *(device.0 as *const *const *const std::ffi::c_void);
        let activate: extern "system" fn(
            *mut std::ffi::c_void,
            *const Guid,
            u32,
            *mut std::ffi::c_void,
            *mut *mut std::ffi::c_void,
        ) -> i32 = std::mem::transmute(*d_vtbl.add(3));
        if activate(
            device.0,
            &IID_IAUDIO_SESSION_MANAGER2,
            CLSCTX_ALL,
            std::ptr::null_mut(),
            &mut mgr_raw,
        ) < 0
            || mgr_raw.is_null()
        {
            return false;
        }
        let mgr = ComPtr(mgr_raw);

        // IAudioSessionManager2::GetSessionEnumerator (vtbl[5])
        let mut se_raw: *mut std::ffi::c_void = std::ptr::null_mut();
        let m_vtbl = *(mgr.0 as *const *const *const std::ffi::c_void);
        let get_se: extern "system" fn(*mut std::ffi::c_void, *mut *mut std::ffi::c_void) -> i32 =
            std::mem::transmute(*m_vtbl.add(5));
        if get_se(mgr.0, &mut se_raw) < 0 || se_raw.is_null() {
            return false;
        }
        let se = ComPtr(se_raw);

        // IAudioSessionEnumerator::GetCount (vtbl[3]) & GetSession (vtbl[4])
        let se_vtbl = *(se.0 as *const *const *const std::ffi::c_void);
        let get_count: extern "system" fn(*mut std::ffi::c_void, *mut i32) -> i32 =
            std::mem::transmute(*se_vtbl.add(3));
        let get_session: extern "system" fn(
            *mut std::ffi::c_void,
            i32,
            *mut *mut std::ffi::c_void,
        ) -> i32 = std::mem::transmute(*se_vtbl.add(4));

        let mut count: i32 = 0;
        if get_count(se.0, &mut count) < 0 || count <= 0 {
            return false;
        }

        let owned_pids = own_process_tree_pids();

        for i in 0..count {
            let mut ctrl_raw: *mut std::ffi::c_void = std::ptr::null_mut();
            if get_session(se.0, i, &mut ctrl_raw) < 0 || ctrl_raw.is_null() {
                continue;
            }
            let ctrl = ComPtr(ctrl_raw);

            // IAudioSessionControl::GetState (vtbl[3]): 1 == AudioSessionStateActive
            let c_vtbl = *(ctrl.0 as *const *const *const std::ffi::c_void);
            let get_state: extern "system" fn(*mut std::ffi::c_void, *mut u32) -> i32 =
                std::mem::transmute(*c_vtbl.add(3));
            let mut state: u32 = 0;
            if get_state(ctrl.0, &mut state) < 0 || state != 1 {
                continue;
            }

            // QueryInterface -> IAudioSessionControl2 (vtbl[0])
            let qi: extern "system" fn(
                *mut std::ffi::c_void,
                *const Guid,
                *mut *mut std::ffi::c_void,
            ) -> i32 = std::mem::transmute(*c_vtbl);

            let mut ctrl2_raw: *mut std::ffi::c_void = std::ptr::null_mut();
            if qi(ctrl.0, &IID_IAUDIO_SESSION_CONTROL2, &mut ctrl2_raw) < 0 || ctrl2_raw.is_null() {
                continue;
            }
            let ctrl2 = ComPtr(ctrl2_raw);
            let c2_vtbl = *(ctrl2.0 as *const *const *const std::ffi::c_void);

            // IsSystemSoundsSession (vtbl[15]): S_OK (0) 表示系统提示音，忽略
            let is_sys: extern "system" fn(*mut std::ffi::c_void) -> i32 =
                std::mem::transmute(*c2_vtbl.add(15));
            if is_sys(ctrl2.0) == 0 {
                continue;
            }

            // GetProcessId (vtbl[14])
            let get_pid: extern "system" fn(*mut std::ffi::c_void, *mut u32) -> i32 =
                std::mem::transmute(*c2_vtbl.add(14));
            let mut pid: u32 = 0;
            if get_pid(ctrl2.0, &mut pid) < 0 || pid == 0 || owned_pids.contains(&pid) {
                continue;
            }

            // 进一步读取实时峰值，避免暂停的网页标签残留 Active 状态误判
            let mut meter_raw: *mut std::ffi::c_void = std::ptr::null_mut();
            if qi(ctrl.0, &IID_IAUDIO_METER_INFO, &mut meter_raw) >= 0 && !meter_raw.is_null() {
                let meter = ComPtr(meter_raw);
                let mt_vtbl = *(meter.0 as *const *const *const std::ffi::c_void);
                let get_peak: extern "system" fn(*mut std::ffi::c_void, *mut f32) -> i32 =
                    std::mem::transmute(*mt_vtbl.add(3));
                let mut peak: f32 = 0.0;
                if get_peak(meter.0, &mut peak) >= 0 {
                    if peak > 0.0005 {
                        return true;
                    }
                    continue;
                }
            }

            return true;
        }
        false
    }
}

pub fn on_battery() -> bool {
    unsafe {
        let mut st = SystemPowerStatus::default();
        if GetSystemPowerStatus(&mut st) == 0 {
            return false;
        }
        st.ACLineStatus == 0
    }
}

pub fn left_down() -> bool {
    unsafe { GetAsyncKeyState(1) < 0 }
}

pub fn ctrl_down() -> bool {
    unsafe { GetAsyncKeyState(VK_CONTROL) < 0 }
}

static WHEEL_ACTIVE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static WHEEL_THREAD_ID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static WHEEL_TX: std::sync::OnceLock<std::sync::mpsc::SyncSender<WheelEvent>> =
    std::sync::OnceLock::new();

extern "system" fn mouse_wheel_hook_proc(code: i32, wparam: usize, lparam: isize) -> isize {
    if code >= 0
        && WHEEL_ACTIVE.load(std::sync::atomic::Ordering::Relaxed)
        && (wparam == WM_MOUSEWHEEL || wparam == WM_MOUSEHWHEEL)
        && lparam != 0
    {
        unsafe {
            let info = &*(lparam as *const MsllHookStruct);
            let delta = ((info.mouseData >> 16) as i16) as i32;
            if delta != 0 {
                if let Some(tx) = WHEEL_TX.get() {
                    let _ = tx.try_send(WheelEvent {
                        horizontal: wparam == WM_MOUSEHWHEEL,
                        x: info.pt.x,
                        y: info.pt.y,
                        delta,
                    });
                }
            }
        }
    }
    unsafe { CallNextHookEx(0, code, wparam, lparam) }
}

pub fn set_wheel_hook_active(active: bool) {
    WHEEL_ACTIVE.store(active, std::sync::atomic::Ordering::Relaxed);
}

pub fn start_wheel_hook() -> Option<std::sync::mpsc::Receiver<WheelEvent>> {
    if WHEEL_TX.get().is_some() {
        return None;
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(64);
    if WHEEL_TX.set(tx).is_err() {
        return None;
    }
    if std::thread::Builder::new()
        .name("lumawall-wheel".into())
        .spawn(move || unsafe {
            let tid = GetCurrentThreadId();
            WHEEL_THREAD_ID.store(tid, std::sync::atomic::Ordering::SeqCst);
            let hmod = GetModuleHandleW(std::ptr::null());
            let hook = SetWindowsHookExW(WH_MOUSE_LL, mouse_wheel_hook_proc, hmod, 0);
            if hook != 0 {
                let mut msg = Msg::default();
                while GetMessageW(&mut msg, 0, 0, 0) > 0 {}
                UnhookWindowsHookEx(hook);
            }
            WHEEL_THREAD_ID.store(0, std::sync::atomic::Ordering::SeqCst);
        })
        .is_err()
    {
        return None;
    }
    Some(rx)
}

pub fn stop_wheel_hook() {
    WHEEL_ACTIVE.store(false, std::sync::atomic::Ordering::SeqCst);
    let tid = WHEEL_THREAD_ID.load(std::sync::atomic::Ordering::SeqCst);
    if tid != 0 {
        unsafe {
            PostThreadMessageW(tid, WM_QUIT, 0, 0);
        }
    }
}

// WindowFromPoint 排除普通窗口，UI Automation 区分桌面空白和列表中的图标。
// 只在按键边沿查询，跨进程查询期间不持有桌面窗口锁。
pub fn desktop_background((x, y): (i32, i32)) -> bool {
    use windows::Win32::{
        Foundation::POINT,
        System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
        UI::Accessibility::{
            CUIAutomation, IUIAutomation, UIA_ListControlTypeId, UIA_PaneControlTypeId,
        },
    };
    unsafe {
        let hit = WindowFromPoint(Point { x, y });
        if hit == 0 {
            return false;
        }
        let view = cached_desktop_def_view();
        if view == 0 {
            return false;
        }
        if hit == view || hit == GetParent(view) {
            return true;
        }
        if GetParent(hit) != view || class_name(hit) != "SysListView32" {
            return false;
        }
        let Ok(ui): windows::core::Result<IUIAutomation> =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
        else {
            return false;
        };
        let Ok(element) = ui.ElementFromPoint(POINT { x, y }) else {
            return false;
        };
        element
            .CurrentNativeWindowHandle()
            .is_ok_and(|h| h.0 as isize == hit)
            && element
                .CurrentControlType()
                .is_ok_and(|t| t == UIA_ListControlTypeId || t == UIA_PaneControlTypeId)
    }
}

#[repr(C)]
struct LastInputInfo {
    size: u32,
    time: u32,
}

pub fn last_input() -> Option<(u32, u32)> {
    let mut info = LastInputInfo {
        size: std::mem::size_of::<LastInputInfo>() as u32,
        time: 0,
    };
    unsafe {
        if GetLastInputInfo(&mut info) == 0 {
            return None;
        }
        Some((info.time, (GetTickCount64() as u32).wrapping_sub(info.time)))
    }
}

pub fn cursor_pos() -> Option<(i32, i32)> {
    unsafe {
        let mut p = Point::default();
        if GetCursorPos(&mut p) == 0 {
            return None;
        }
        Some((p.x, p.y))
    }
}

/// 控制面板窗口的现代化外观：Win11 圆角 + 暗色边框
pub fn style_as_app_window(hwnd: Hwnd) {
    unsafe {
        let dark: i32 = 1;
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &dark as *const i32 as *const std::ffi::c_void,
            std::mem::size_of::<i32>() as u32,
        );
        let corner: u32 = DWMWCP_ROUND;
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner as *const u32 as *const std::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
    }
}

struct HttpHandle(*mut std::ffi::c_void);
impl Drop for HttpHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                WinHttpCloseHandle(self.0);
            }
        }
    }
}

fn parse_http_url(raw: &str) -> Result<(bool, String, u16, String), String> {
    let url = raw.trim();
    if url.is_empty() || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("更新地址格式不正确".into());
    }
    let (is_https, rest) = if let Some(r) = url.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (false, r)
    } else {
        return Err("更新地址仅支持 http:// 或 https://".into());
    };
    let (authority, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    let authority = authority.split('?').next().unwrap_or(authority);
    if authority.is_empty() {
        return Err("更新地址缺少主机名".into());
    }
    let default_port = if is_https { 443 } else { 80 };
    let (host, port) = if authority.starts_with('[') {
        let close = authority
            .find(']')
            .ok_or_else(|| "IPv6 地址格式不正确".to_string())?;
        let h = &authority[1..close];
        let tail = &authority[close + 1..];
        let p = if let Some(port_str) = tail.strip_prefix(':') {
            port_str
                .parse::<u16>()
                .map_err(|_| "端口号无效".to_string())?
        } else if tail.is_empty() {
            default_port
        } else {
            return Err("主机名格式不正确".into());
        };
        (h.to_string(), p)
    } else if let Some((h, port_str)) = authority.rsplit_once(':') {
        let p = port_str
            .parse::<u16>()
            .map_err(|_| "端口号无效".to_string())?;
        (h.to_string(), p)
    } else {
        (authority.to_string(), default_port)
    };
    if host.is_empty() {
        return Err("更新地址缺少主机名".into());
    }
    Ok((is_https, host, port, path.to_string()))
}

fn format_winhttp_error(action: &str, code: u32) -> String {
    match code {
        12002 => format!("{action}超时，请检查网络连接"),
        12007 => format!("{action}失败：无法解析服务器域名"),
        12029 => format!("{action}失败：无法连接到更新服务器"),
        12175 => format!("{action}失败：TLS/HTTPS 安全连接握手失败"),
        _ => format!("{action}失败 (WinHTTP {code})"),
    }
}

/// 通过 WinHTTP 发起同步 GET 请求并返回状态码与 UTF-8 响应正文
pub fn http_get_text(url: &str, user_agent: &str, max_bytes: usize) -> Result<(u16, String), String> {
    const WINHTTP_ACCESS_TYPE_DEFAULT_PROXY: u32 = 0;
    const WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY: u32 = 4;
    const WINHTTP_FLAG_REFRESH: u32 = 0x0000_0100;
    const WINHTTP_FLAG_SECURE: u32 = 0x0080_0000;
    const WINHTTP_ADDREQ_FLAG_ADD: u32 = 0x2000_0000;
    const WINHTTP_QUERY_STATUS_CODE: u32 = 19;
    const WINHTTP_QUERY_FLAG_NUMBER: u32 = 0x2000_0000;

    let (is_https, host, port, path) = parse_http_url(url)?;
    let agent_w = wide(user_agent);
    let host_w = wide(&host);
    let verb_w = wide("GET");
    let path_w = wide(&path);
    let headers_w = wide("Accept: application/vnd.github+json, application/json\r\n");

    unsafe {
        let mut session = WinHttpOpen(
            agent_w.as_ptr(),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            std::ptr::null(),
            std::ptr::null(),
            0,
        );
        if session.is_null() {
            session = WinHttpOpen(
                agent_w.as_ptr(),
                WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                std::ptr::null(),
                std::ptr::null(),
                0,
            );
        }
        if session.is_null() {
            return Err(format_winhttp_error("初始化网络会话", GetLastError()));
        }
        let _session_guard = HttpHandle(session);
        WinHttpSetTimeouts(session, 5000, 6000, 6000, 10000);

        let conn = WinHttpConnect(session, host_w.as_ptr(), port, 0);
        if conn.is_null() {
            return Err(format_winhttp_error("连接服务器", GetLastError()));
        }
        let _conn_guard = HttpHandle(conn);

        let flags = WINHTTP_FLAG_REFRESH | if is_https { WINHTTP_FLAG_SECURE } else { 0 };
        let req = WinHttpOpenRequest(
            conn,
            verb_w.as_ptr(),
            path_w.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null(),
            flags,
        );
        if req.is_null() {
            return Err(format_winhttp_error("创建请求", GetLastError()));
        }
        let _req_guard = HttpHandle(req);

        WinHttpAddRequestHeaders(req, headers_w.as_ptr(), u32::MAX, WINHTTP_ADDREQ_FLAG_ADD);

        if WinHttpSendRequest(req, std::ptr::null(), 0, std::ptr::null_mut(), 0, 0, 0) == 0 {
            return Err(format_winhttp_error("发送请求", GetLastError()));
        }
        if WinHttpReceiveResponse(req, std::ptr::null_mut()) == 0 {
            return Err(format_winhttp_error("接收响应", GetLastError()));
        }

        let mut status: u32 = 0;
        let mut status_len: u32 = std::mem::size_of::<u32>() as u32;
        if WinHttpQueryHeaders(
            req,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            std::ptr::null(),
            &mut status as *mut u32 as *mut std::ffi::c_void,
            &mut status_len,
            std::ptr::null_mut(),
        ) == 0
        {
            return Err(format_winhttp_error("读取响应状态", GetLastError()));
        }

        let mut body: Vec<u8> = Vec::new();
        loop {
            let mut avail: u32 = 0;
            if WinHttpQueryDataAvailable(req, &mut avail) == 0 {
                return Err(format_winhttp_error("读取响应数据", GetLastError()));
            }
            if avail == 0 {
                break;
            }
            let remaining = max_bytes.saturating_sub(body.len());
            if remaining == 0 {
                break;
            }
            let chunk_len = (avail as usize).min(remaining).min(65536);
            let mut chunk = vec![0u8; chunk_len];
            let mut read: u32 = 0;
            if WinHttpReadData(
                req,
                chunk.as_mut_ptr() as *mut std::ffi::c_void,
                chunk_len as u32,
                &mut read,
            ) == 0
            {
                return Err(format_winhttp_error("下载响应内容", GetLastError()));
            }
            if read == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..read as usize]);
        }

        Ok((status as u16, String::from_utf8_lossy(&body).into_owned()))
    }
}

#[cfg(test)]
mod fullscreen_tests {
    use super::*;

    fn detect(state: u32, rect: Option<Rect>) -> Vec<String> {
        let screens = [
            ("main".into(), 0, 0, 2560, 1440),
            ("side".into(), 2560, -588, 1440, 2560),
        ];
        fullscreen_state(&screens, state, rect).fullscreen_monitors
    }

    #[test]
    fn busy_desktop_and_window_do_not_pause_wallpapers() {
        assert!(detect(QUNS_BUSY, None).is_empty());
        let ordinary = Rect { left: 2579, top: 91, right: 3704, bottom: 900 };
        assert!(detect(QUNS_BUSY, Some(ordinary)).is_empty());
        let maximized = Rect { left: -8, top: -8, right: 2568, bottom: 1400 };
        assert!(detect(QUNS_BUSY, Some(maximized)).is_empty());
    }

    #[test]
    fn games_pause_only_the_covered_display() {
        let main = Rect { left: 0, top: 0, right: 2560, bottom: 1440 };
        let side = Rect { left: 2560, top: -588, right: 4000, bottom: 1972 };
        for state in [0, 5, QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN] {
            assert_eq!(detect(state, Some(main)), ["main"]);
            assert_eq!(detect(state, Some(side)), ["side"]);
        }
    }

    #[test]
    fn preserve_exclusive_game_lock_and_presentation_fallbacks() {
        for state in [QUNS_RUNNING_D3D_FULL_SCREEN, QUNS_NOT_PRESENT, QUNS_PRESENTATION_MODE] {
            assert_eq!(detect(state, None), ["main", "side"]);
        }
    }
}
