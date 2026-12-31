using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class MuseWin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr h, IntPtr rgn, bool redraw);
  [DllImport("gdi32.dll")] static extern IntPtr CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int val, int size);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hh, bool repaint);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool ReleaseCapture();
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint a, uint b, out RECT r, uint c);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr val);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);

  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }

  static int radius = 18;
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
  static IntPtr find() {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
      var cls = new StringBuilder(256); GetClassName(h, cls, 256);
      string t = sb.ToString();
      if (cls.ToString() != "Chrome_WidgetWin_1" || t != "Muse") return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      try {
        var p = Process.GetProcessById((int)pid);
        if (!string.Equals(p.ProcessName, "msedge", StringComparison.OrdinalIgnoreCase)) return true;
      } catch { return true; }
      found = h; return false;
    }, IntPtr.Zero);
    return found;
  }
  static void fit(IntPtr h) {
    if (IsZoomed(h)) ShowWindow(h, 9);
    RECT wa; SystemParametersInfo(0x0030, 0, out wa, 0);
    int aw = wa.R - wa.L, ah = wa.B - wa.T;
    int w = Math.Min(1320, aw - 40), hh = Math.Min(880, ah - 40);
    int x = wa.L + (aw - w) / 2, y = wa.T + (ah - hh) / 2;
    SetWindowPos(h, IntPtr.Zero, x, y, w, hh, 0x0054);
  }
  static void round(IntPtr h) {
    RECT r; if (!GetWindowRect(h, out r)) return;
    RECT e; int insL = 0, tp = 0, rr = 0, bb = 0;
    if (DwmGetWindowAttribute(h, 9, out e, Marshal.SizeOf(typeof(RECT))) == 0) {
      int W0 = r.R - r.L, H0 = r.B - r.T;
      insL = e.L - r.L; tp = e.T - r.T; rr = W0 - (e.R - r.L); bb = H0 - (e.B - r.T);
    }
    int w = r.R - r.L, hh = r.B - r.T;
    int d = radius * 2;
    IntPtr rgn = CreateRoundRectRgn(insL, tp, w - rr + 1, hh - bb + 1, d, d);
    SetWindowRgn(h, rgn, true);
  }
  static void Main(string[] args) {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { try { SetProcessDPIAware(); } catch {} }
    string cmd = args.Length > 0 ? args[0] : "round";
    if (cmd == "loop") {
      IntPtr last = IntPtr.Zero;
      int waiting = 0, settle = 0;
      while (true) {
        IntPtr cur = find();
        if (cur == IntPtr.Zero) {
          if (last == IntPtr.Zero && waiting < 120) { waiting++; Thread.Sleep(250); continue; }
          break;
        }
        int pref = 2; try { DwmSetWindowAttribute(cur, 33, ref pref, 4); } catch {}
        if (cur != last) { last = cur; settle = 24; }
        if (settle > 0) { fit(cur); settle--; }
        round(cur);
        Thread.Sleep(250);
      }
      return;
    }
    IntPtr h = find();
    if (h == IntPtr.Zero) { Console.WriteLine("no-window"); return; }
    if (cmd == "info") {
      RECT wa; SystemParametersInfo(0x0030, 0, out wa, 0);
      Console.WriteLine("work=" + wa.L + "," + wa.T + " " + (wa.R - wa.L) + "x" + (wa.B - wa.T));
      Console.WriteLine("screen=" + GetSystemMetrics(0) + "x" + GetSystemMetrics(1));
    }
    if (cmd == "round") {
      int pref = 2; try { DwmSetWindowAttribute(h, 33, ref pref, 4); } catch {}
      round(h);
    } else if (cmd == "fit") {
      fit(h);
      int pref = 2; try { DwmSetWindowAttribute(h, 33, ref pref, 4); } catch {}
      round(h);
    } else if (cmd == "focus") {
      ShowWindow(h, 9); SetForegroundWindow(h);
    }
    Console.WriteLine("ok");
  }
}
