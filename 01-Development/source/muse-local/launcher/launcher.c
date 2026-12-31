// Muse 本地版 — 桌面启动器（无控制台窗口）
// 定位同目录 app\server.mjs，用 Node 启动本地服务并打开独立应用窗口。
#include <windows.h>
#include <stdio.h>
#include <string.h>

static int expandExists(const char *pattern, char *out, DWORD outSize) {
    char expanded[MAX_PATH * 2];
    DWORD n = ExpandEnvironmentStringsA(pattern, expanded, sizeof(expanded));
    if (!n || n > sizeof(expanded)) return 0;
    if (GetFileAttributesA(expanded) == INVALID_FILE_ATTRIBUTES) return 0;
    lstrcpynA(out, expanded, outSize);
    return 1;
}

static int findNode(char *out, DWORD outSize) {
    char buf[MAX_PATH * 2];
    DWORD n = SearchPathA(NULL, "node.exe", NULL, MAX_PATH * 2, buf, NULL);
    if (n > 0 && n < MAX_PATH * 2) {
        lstrcpynA(out, buf, outSize);
        return 1;
    }
    const char *cands[] = {
        "%ProgramFiles%\\nodejs\\node.exe",
        "%ProgramFiles(x86)%\\nodejs\\node.exe",
        "%LOCALAPPDATA%\\Programs\\nodejs\\node.exe",
        "%USERPROFILE%\\tools\\node\\node.exe",
        "%USERPROFILE%\\.volta\\bin\\node.exe",
        "%APPDATA%\\nvm\\current\\node.exe",
        NULL
    };
    for (int i = 0; cands[i]; i++) {
        if (expandExists(cands[i], out, outSize)) return 1;
    }
    return 0;
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE hPrev, LPSTR lpCmd, int nShow) {
    (void)hInst; (void)hPrev; (void)lpCmd; (void)nShow;

    char exePath[MAX_PATH];
    if (!GetModuleFileNameA(NULL, exePath, MAX_PATH)) return 1;
    char dir[MAX_PATH];
    lstrcpynA(dir, exePath, sizeof(dir));
    char *slash = strrchr(dir, '\\');
    if (slash) *slash = 0;

    char script[MAX_PATH * 2];
    _snprintf(script, sizeof(script) - 1, "%s\\app\\server.mjs", dir);
    script[sizeof(script) - 1] = 0;
    if (GetFileAttributesA(script) == INVALID_FILE_ATTRIBUTES) {
        MessageBoxA(NULL,
            "找不到 app\\server.mjs。\n请保持 Muse-Local 目录结构完整（MuseLocal.exe 与 app 文件夹在同一目录）。",
            "Muse 本地版", MB_ICONERROR | MB_OK);
        return 1;
    }

    char node[MAX_PATH * 2];
    if (!findNode(node, sizeof(node))) {
        MessageBoxA(NULL,
            "未检测到 Node.js 运行时（需要 Node 18 及以上）。\n\n请安装 Node.js 后重试，或直接双击同目录下的 MuseLocal.cmd。",
            "Muse 本地版", MB_ICONERROR | MB_OK);
        return 1;
    }

    char cmd[MAX_PATH * 4];
    _snprintf(cmd, sizeof(cmd) - 1, "\"%s\" \"%s\" --open", node, script);
    cmd[sizeof(cmd) - 1] = 0;

    STARTUPINFOA si;
    ZeroMemory(&si, sizeof(si));
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi;
    if (!CreateProcessA(NULL, cmd, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, dir, &si, &pi)) {
        MessageBoxA(NULL, "启动 Muse 本地版失败。", "Muse 本地版", MB_ICONERROR | MB_OK);
        return 1;
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return 0;
}
