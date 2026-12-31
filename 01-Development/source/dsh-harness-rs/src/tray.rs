#![allow(static_mut_refs)]

use crate::win32::*;
use std::path::PathBuf;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Resolve an installed browser executable for a standalone `--app` window.
pub fn find_app_browser() -> Option<std::path::PathBuf> {
    let candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ];
    for c in candidates {
        let p = std::path::PathBuf::from(c);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

pub fn open_in_app_window(url: &str) {
    let candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ];
    for c in candidates {
        if PathBuf::from(c).is_file() {
            let _ = std::process::Command::new(c)
                .arg(format!("--app={url}"))
                .arg("--window-size=1440,940")
                .arg("--new-window")
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn();
            return;
        }
    }
    unsafe {
        let verb = wide("open");
        let file = wide(url);
        ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL);
    }
}

#[allow(dead_code)]
pub fn show_error_message(title: &str, text: &str) {
    unsafe {
        MessageBoxW(std::ptr::null_mut(), wide(text).as_ptr(), wide(title).as_ptr(), MB_OK | MB_ICONERROR);
    }
}

pub fn acquire_single_instance_mutex(name: &str) -> bool {
    unsafe {
        let w = wide(name);
        let h = CreateMutexW(std::ptr::null_mut(), 1, w.as_ptr());
        if h.is_null() {
            return true;
        }
        GetLastError() != ERROR_ALREADY_EXISTS
    }
}

struct Callbacks {
    on_open: Box<dyn Fn() + Send>,
    on_shell: Box<dyn Fn() + Send>,
    on_restart: Box<dyn Fn() + Send>,
    on_quit: Box<dyn Fn() + Send>,
}

static mut CB: Option<Callbacks> = None;

unsafe fn invoke_menu_cmd(hwnd: HWND, cmd: u32) {
    if let Some(cb) = CB.as_ref() {
        match cmd {
            1001 => (cb.on_open)(),
            1002 => (cb.on_shell)(),
            1003 => (cb.on_restart)(),
            1004 => {
                (cb.on_quit)();
                DestroyWindow(hwnd);
                PostQuitMessage(0);
            }
            _ => {}
        }
    }
}

unsafe fn show_tray_menu(hwnd: HWND) {
    let menu = CreateMenu();
    if menu.is_null() {
        return;
    }
    let items = [
        (1001u32, "打开 DeepSeek Harness"),
        (1002u32, "打开 Rust 桌面控制台"),
        (1003u32, "重启 Host 运行时"),
        (1004u32, "退出"),
    ];
    for (id, label) in items {
        AppendMenuW(menu, MF_STRING, id as usize, wide(label).as_ptr());
    }
    let mut pt = POINT::default();
    GetCursorPos(&mut pt);
    let cmd = TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_RETURNCMD, pt.x, pt.y, 0, hwnd, std::ptr::null());
    DestroyMenu(menu);
    if cmd > 0 {
        invoke_menu_cmd(hwnd, cmd);
    }
}

unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if msg == WM_APP + 1 {
        let mouse_msg = lparam as u32;
        if mouse_msg == WM_RBUTTONUP {
            show_tray_menu(hwnd);
            return 0;
        }
        if mouse_msg == WM_LBUTTONDBLCLK {
            invoke_menu_cmd(hwnd, 1001);
            return 0;
        }
    }
    if msg == WM_COMMAND {
        invoke_menu_cmd(hwnd, (wparam & 0xffff) as u32);
        return 0;
    }
    if msg == WM_DESTROY {
        PostQuitMessage(0);
        return 0;
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

pub fn run_tray(
    on_open: impl Fn() + Send + 'static,
    on_shell: impl Fn() + Send + 'static,
    on_restart: impl Fn() + Send + 'static,
    on_quit: impl Fn() + Send + 'static,
) {
    unsafe {
        CB = Some(Callbacks {
            on_open: Box::new(on_open),
            on_shell: Box::new(on_shell),
            on_restart: Box::new(on_restart),
            on_quit: Box::new(on_quit),
        });
        let class_name = wide("DshRustShellTrayWindow");
        let wc = WNDCLASSW {
            lpfnWndProc: Some(wnd_proc),
            lpszClassName: class_name.as_ptr(),
            ..Default::default()
        };
        RegisterClassW(&wc);
        let hwnd = CreateWindowExW(
            0,
            class_name.as_ptr(),
            class_name.as_ptr(),
            WS_OVERLAPPED,
            0,
            0,
            0,
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        );
        if hwnd.is_null() {
            return;
        }
        let hicon = LoadIconW(std::ptr::null_mut(), 32512usize as *const u16);
        let mut tip = [0u16; 128];
        for (i, ch) in "DeepSeek Harness (Rust)".encode_utf16().enumerate().take(127) {
            tip[i] = ch;
        }
        let mut nid: NOTIFYICONDATAW = std::mem::zeroed();
        nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
        nid.hWnd = hwnd;
        nid.uID = 1;
        nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
        nid.uCallbackMessage = WM_APP + 1;
        nid.hIcon = hicon;
        nid.szTip = tip;
        Shell_NotifyIconW(NIM_ADD, &mut nid);

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        Shell_NotifyIconW(NIM_DELETE, &mut nid);
    }
}
