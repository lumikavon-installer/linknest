"""Windows acceptance check using an isolated LinkNest profile and real windows."""
import ctypes as c
from ctypes import wintypes as w
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

user = c.WinDLL("user32", use_last_error=True)
user.SetProcessDpiAwarenessContext(c.c_void_p(-4))
user.GetWindowRect.argtypes = [w.HWND, c.POINTER(w.RECT)]
user.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
user.GetWindowTextW.argtypes = [w.HWND, w.LPWSTR, c.c_int]
user.IsWindowVisible.argtypes = [w.HWND]
user.IsIconic.argtypes = [w.HWND]
user.IsZoomed.argtypes = [w.HWND]
user.PostMessageW.argtypes = [w.HWND, w.UINT, w.WPARAM, w.LPARAM]
user.ShowWindow.argtypes = [w.HWND, c.c_int]
user.SetWindowPos.argtypes = [w.HWND, w.HWND, c.c_int, c.c_int, c.c_int, c.c_int, w.UINT]
enum_callback = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
user.EnumWindows.argtypes = [enum_callback, w.LPARAM]
user.RegisterHotKey.argtypes = [w.HWND, c.c_int, w.UINT, w.UINT]


def window(process_id):
    found = []

    @enum_callback
    def collect(handle, _):
        owner = w.DWORD()
        user.GetWindowThreadProcessId(handle, c.byref(owner))
        title = c.create_unicode_buffer(256)
        user.GetWindowTextW(handle, title, len(title))
        if owner.value == process_id and title.value == "我的导航 LinkNest":
            found.append(handle)
        return True

    user.EnumWindows(collect, 0)
    return found[0] if found else None


def bounds(handle):
    rect = w.RECT()
    assert user.GetWindowRect(handle, c.byref(rect))
    return (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top)


def await_value(check, message, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(0.05)
    raise AssertionError(message)


app = Path(sys.argv[1]).resolve()
cli = Path(sys.argv[2]).resolve()
root = Path(tempfile.mkdtemp(prefix="ln-window-", dir=Path(os.environ["LOCALAPPDATA"]) / "Temp" / "opencode"))
data = root / "data"
data.mkdir()
endpoint = root / "ipc" / "s"
document = {
    "schemaVersion": 1, "categories": [], "groups": [], "websites": [],
    "settings": {
        "theme": "light", "view": "grid", "density": "comfortable",
        "confirmBeforeDelete": True, "autoStart": False, "silentStart": False,
        "closeToTray": False, "toggleShortcut": "Alt+Shift+B",
    },
}
(data / "navigation.json").write_text(json.dumps(document), encoding="utf-8")
environment = {**os.environ, "LINKNEST_DATA_DIR": str(data), "LINKNEST_SOCKET": str(endpoint),
               "LINKNEST_SYNC_MANAGER_DIR": str(root / "manager")}
process = None
log = (root / "application.log").open("w", encoding="utf-8")
checks = []


def call(*arguments):
    result = subprocess.run([str(cli), "--socket", str(endpoint), *arguments],
                            capture_output=True, text=True, encoding="utf-8", timeout=10)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)["result"]


def launch(visible=True):
    global process
    process = subprocess.Popen([str(app)], env=environment, stdout=log, stderr=log)
    handle = await_value(lambda: window(process.pid), "Main window was not created")
    await_value(lambda: endpoint.exists(), "Socket was not created")
    assert call("status")["pid"] == process.pid
    if visible:
        await_value(lambda: user.IsWindowVisible(handle), "Window did not show")
    # Allow the embedded frontend to subscribe to close requests.
    time.sleep(1)
    return handle


def close(handle):
    user.PostMessageW(handle, 0x10, 0, 0)
    process.wait(timeout=15)
    await_value(lambda: not endpoint.exists(), "Socket was not removed")


try:
    handle = launch()
    assert not user.RegisterHotKey(None, 0x4C4E, 0x5, 0x42), "Application did not register Alt+Shift+B"
    checks.append("Alt+Shift+B is registered with Windows")
    expected = (271, 193, 1340, 940)
    assert user.SetWindowPos(handle, None, *expected, 0x14)
    await_value(lambda: bounds(handle) == expected, "Could not set custom geometry")
    call("window", "hide")
    assert not user.IsWindowVisible(handle)
    persisted = json.loads((data / "window-state.json").read_text())["main"]
    assert (persisted["x"], persisted["y"]) == expected[:2]
    call("window", "show")
    assert bounds(handle) == expected
    checks.append("custom size/position survive hide/show")

    call("window", "toggle")
    assert not user.IsWindowVisible(handle)
    call("window", "toggle")
    assert user.IsWindowVisible(handle) and bounds(handle) == expected
    checks.append("visible/hidden toggle")

    user.ShowWindow(handle, 6)
    await_value(lambda: user.IsIconic(handle), "Could not minimize")
    call("window", "toggle")
    await_value(lambda: not user.IsIconic(handle), "Minimized window did not restore")
    assert bounds(handle) == expected
    checks.append("minimized window restores")

    call("window", "hide")
    duplicate = subprocess.Popen([str(app)], env=environment, stdout=log, stderr=log)
    assert duplicate.wait(timeout=10) == 0
    await_value(lambda: user.IsWindowVisible(handle), "Duplicate launch did not activate the first instance")
    assert bounds(handle) == expected and call("status")["pid"] == process.pid
    checks.append("duplicate launch exits and activates existing instance")

    close(handle)
    handle = launch()
    assert bounds(handle) == expected, (bounds(handle), expected)
    checks.append("geometry survives application restart")

    user.ShowWindow(handle, 3)
    await_value(lambda: user.IsZoomed(handle), "Could not maximize")
    call("window", "hide")
    saved_maximized = json.loads((data / "window-state.json").read_text())["main"]
    assert (saved_maximized["x"], saved_maximized["y"]) == expected[:2], saved_maximized
    call("window", "show")
    assert user.IsZoomed(handle), "Hide/show lost maximized state"
    user.ShowWindow(handle, 6)
    await_value(lambda: user.IsIconic(handle), "Could not minimize the maximized window")
    call("window", "toggle")
    await_value(lambda: not user.IsIconic(handle), "Could not restore the minimized maximized window")
    assert user.IsZoomed(handle), "Minimize/restore lost maximized state"
    call("window", "hide")
    saved_maximized = json.loads((data / "window-state.json").read_text())["main"]
    assert (saved_maximized["x"], saved_maximized["y"]) == expected[:2], saved_maximized
    call("window", "show")
    user.ShowWindow(handle, 6)
    await_value(lambda: user.IsIconic(handle), "Could not minimize before restart")
    close(handle)
    handle = launch()
    assert user.IsZoomed(handle), "Restart lost maximized state"
    user.ShowWindow(handle, 9)
    await_value(lambda: not user.IsZoomed(handle) and bounds(handle) == expected,
                "Could not restore normal bounds after maximizing")
    assert bounds(handle) == expected, (bounds(handle), expected)
    checks.append("maximized state and normal bounds survive hide/show and restart")

    call("settings", "update", '{"closeToTray":true}')
    time.sleep(0.5)
    user.PostMessageW(handle, 0x10, 0, 0)
    await_value(lambda: not user.IsWindowVisible(handle), "Close-to-tray did not hide")
    assert process.poll() is None
    call("window", "show")
    assert bounds(handle) == expected
    call("settings", "update", '{"closeToTray":false,"silentStart":true}')
    time.sleep(0.5)
    user.ShowWindow(handle, 3)
    await_value(lambda: user.IsZoomed(handle), "Could not maximize before silent restart")
    close(handle)
    handle = launch(visible=False)
    assert not user.IsWindowVisible(handle), "Restoring maximized state broke silent start"
    call("window", "show")
    assert user.IsZoomed(handle)
    checks.append("close-to-tray saves geometry; silent start respects maximized state")
    call("settings", "update", '{"silentStart":false}')
    time.sleep(0.3)
    close(handle)

    saved = json.loads((data / "window-state.json").read_text())
    saved["main"].update(x=12000, y=-12000, width=6000, height=4000, maximized=False)
    (data / "window-state.json").write_text(json.dumps(saved), encoding="utf-8")
    handle = launch()
    rect = w.RECT()
    assert user.SystemParametersInfoW(0x30, 0, c.byref(rect), 0)
    x, y, width, height = bounds(handle)
    assert rect.left <= x and rect.top <= y and x + width <= rect.right and y + height <= rect.bottom
    checks.append("offscreen and oversized saved geometry fits current work area")
    close(handle)
    print(json.dumps({"passed": True, "checks": checks, "profile": str(root)}, ensure_ascii=False))
finally:
    if process and process.poll() is None:
        user.PostMessageW(window(process.pid), 0x10, 0, 0)
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.terminate()
    log.close()
