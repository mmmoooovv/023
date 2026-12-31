//! Minimal Win32 FFI declarations using classic `.a` import libraries.
//! Avoids `raw-dylib`/`dlltool` so builds only need `rust-mingw` (no `as.exe`).

#![allow(non_camel_case_types, non_snake_case, dead_code)]

use std::os::raw::c_void;

pub type HANDLE = *mut c_void;
pub type HWND = *mut c_void;
pub type HMENU = *mut c_void;
pub type HICON = *mut c_void;
pub type HCURSOR = *mut c_void;
pub type HINSTANCE = *mut c_void;
pub type HBRUSH = *mut c_void;
pub type LPVOID = *mut c_void;
pub type LPCWSTR = *const u16;
pub type BOOL = i32;
pub type DWORD = u32;
pub type UINT = u32;
pub type WORD = u16;
pub type WPARAM = usize;
pub type LPARAM = isize;
pub type LRESULT = isize;

pub const ERROR_ALREADY_EXISTS: DWORD = 183;
pub const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x00000002;

pub const NIF_MESSAGE: u32 = 0x1;
pub const NIF_ICON: u32 = 0x2;
pub const NIF_TIP: u32 = 0x4;
pub const NIM_ADD: u32 = 0x0;
pub const NIM_DELETE: u32 = 0x2;

pub const WM_DESTROY: u32 = 0x0002;
pub const WM_COMMAND: u32 = 0x0111;
pub const WM_LBUTTONDBLCLK: u32 = 0x0203;
pub const WM_RBUTTONUP: u32 = 0x0205;
pub const WM_APP: u32 = 0x8000;

pub const MF_STRING: u32 = 0x0000;
pub const TPM_RIGHTBUTTON: u32 = 0x0002;
pub const TPM_RETURNCMD: u32 = 0x0100;
pub const WS_OVERLAPPED: u32 = 0x00000000;
pub const MB_OK: u32 = 0x0000;
pub const MB_ICONERROR: u32 = 0x0010;
pub const SW_SHOWNORMAL: i32 = 1;

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct POINT {
    pub x: i32,
    pub y: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct MSG {
    pub hwnd: HWND,
    pub message: u32,
    pub wParam: WPARAM,
    pub lParam: LPARAM,
    pub time: DWORD,
    pub pt: POINT,
    pub lPrivate: DWORD,
}
impl Default for MSG {
    fn default() -> Self {
        unsafe { std::mem::zeroed() }
    }
}

pub type WNDPROC = Option<unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT>;

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct WNDCLASSW {
    pub style: u32,
    pub lpfnWndProc: WNDPROC,
    pub cbClsExtra: i32,
    pub cbWndExtra: i32,
    pub hInstance: HINSTANCE,
    pub hIcon: HICON,
    pub hCursor: HCURSOR,
    pub hbrBackground: HBRUSH,
    pub lpszMenuName: LPCWSTR,
    pub lpszClassName: LPCWSTR,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct NOTIFYICONDATAW {
    pub cbSize: DWORD,
    pub hWnd: HWND,
    pub uID: UINT,
    pub uFlags: UINT,
    pub uCallbackMessage: UINT,
    pub hIcon: HICON,
    pub szTip: [u16; 128],
    pub dwState: DWORD,
    pub dwStateMask: DWORD,
    pub szInfo: [u16; 256],
    pub uVersion: UINT,
    pub szInfoTitle: [u16; 64],
    pub dwInfoFlags: DWORD,
    pub guidItem: [u8; 16],
    pub hBalloonIcon: HICON,
}

#[link(name = "kernel32")]
extern "system" {
    pub fn CreateMutexW(attrs: LPVOID, initial_owner: BOOL, name: LPCWSTR) -> HANDLE;
    pub fn GetLastError() -> DWORD;
    pub fn GetConsoleWindow() -> HWND;
    pub fn GetConsoleProcessList(lpdwProcessList: *mut DWORD, dwProcessCount: DWORD) -> DWORD;
}

#[link(name = "bcrypt")]
extern "system" {
    pub fn BCryptGenRandom(h_alg: *mut c_void, buf: *mut u8, len: u32, flags: u32) -> i32;
}

#[link(name = "shell32")]
extern "system" {
    pub fn ShellExecuteW(hwnd: HWND, op: LPCWSTR, file: LPCWSTR, params: LPCWSTR, dir: LPCWSTR, show: i32) -> *mut c_void;
    pub fn Shell_NotifyIconW(message: u32, data: *mut NOTIFYICONDATAW) -> BOOL;
}

#[link(name = "user32")]
extern "system" {
    pub fn MessageBoxW(hwnd: HWND, text: LPCWSTR, caption: LPCWSTR, utype: u32) -> i32;
    pub fn AppendMenuW(hmenu: HMENU, flags: u32, item: usize, text: LPCWSTR) -> BOOL;
    pub fn CreateMenu() -> HMENU;
    pub fn DestroyMenu(hmenu: HMENU) -> BOOL;
    pub fn CreateWindowExW(
        exstyle: u32,
        class_name: LPCWSTR,
        window_name: LPCWSTR,
        style: u32,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        parent: HWND,
        menu: HMENU,
        instance: HINSTANCE,
        param: LPVOID,
    ) -> HWND;
    pub fn DefWindowProcW(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT;
    pub fn DestroyWindow(hwnd: HWND) -> BOOL;
    pub fn DispatchMessageW(msg: *const MSG) -> LRESULT;
    pub fn GetCursorPos(pt: *mut POINT) -> BOOL;
    pub fn GetMessageW(msg: *mut MSG, hwnd: HWND, min: u32, max: u32) -> BOOL;
    pub fn LoadIconW(instance: HINSTANCE, name: LPCWSTR) -> HICON;
    pub fn PostQuitMessage(exit_code: i32);
    pub fn RegisterClassW(wc: *const WNDCLASSW) -> u16;
    pub fn TrackPopupMenu(hmenu: HMENU, flags: u32, x: i32, y: i32, rsv: i32, hwnd: HWND, rect: *const c_void) -> u32;
    pub fn TranslateMessage(msg: *const MSG) -> BOOL;
    pub fn ShowWindow(hwnd: HWND, cmd_show: i32) -> BOOL;
}
