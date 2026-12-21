"""Small, explicit Windows adapters. No user text is interpreted as code."""
import os
import re
import ctypes as c
from ctypes import wintypes as w
import subprocess
import json
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
WIN = Path(os.environ.get("SystemRoot", "C:/Windows"))
SYS = WIN / "System32"
PS = SYS / "WindowsPowerShell/v1.0/powershell.exe"
HOME = Path.home()
LOCAL = Path(os.environ.get("LOCALAPPDATA", HOME / "AppData/Local"))
PROGRAMS = [Path(os.environ.get("ProgramFiles", "C:/Program Files")),
            Path(os.environ.get("ProgramFiles(x86)", "C:/Program Files (x86)")), LOCAL, LOCAL / "Programs"]
APPS = {
    "Notepad": [SYS / "notepad.exe"],
    "Calculator": [SYS / "calc.exe"],
    "File Explorer": [WIN / "explorer.exe"],
    "Paint": [SYS / "mspaint.exe"],
    "Snipping Tool": [SYS / "SnippingTool.exe"],
    "VS Code": ["Microsoft VS Code/Code.exe", HOME / "AppData/Local/Programs/Microsoft VS Code/Code.exe"],
    "Google Chrome": ["Google/Chrome/Application/chrome.exe"],
    "Microsoft Edge": ["Microsoft/Edge/Application/msedge.exe"],
    "Brave": ["BraveSoftware/Brave-Browser/Application/brave.exe"],
    "Firefox": ["Mozilla Firefox/firefox.exe"],
    "VLC": ["VideoLAN/VLC/vlc.exe"],
    "Word": ["Microsoft Office/root/Office16/WINWORD.EXE"],
    "Excel": ["Microsoft Office/root/Office16/EXCEL.EXE"],
    "PowerPoint": ["Microsoft Office/root/Office16/POWERPNT.EXE"],
    "Outlook": ["Microsoft Office/root/Office16/OUTLOOK.EXE"],
    "LibreOffice": ["LibreOffice/program/soffice.exe"],
    "GitHub Desktop": ["GitHubDesktop/GitHubDesktop.exe"],
    "Obsidian": ["Obsidian/Obsidian.exe"],
    "Spotify": [Path(os.environ.get("APPDATA", HOME)) / "Spotify/Spotify.exe"],
}
ALIASES = {
    "VS Code": ["vscode", "code", "vs code", "visual studio code", "code editor"],
    "Google Chrome": ["chrome", "google chrome"],
    "Microsoft Edge": ["edge", "msedge"], "Brave": ["brave browser"],
    "Calculator": ["calc", "calculator app"], "File Explorer": ["explorer", "file manager", "files explorer"],
    "Settings": ["windows settings"], "Notepad": ["note pad"], "WhatsApp": ["whats app"],
    "Paint": ["ms paint", "mspaint"], "Snipping Tool": ["snippingtool"],
    "Word": ["ms word", "microsoft word", "winword"], "Excel": ["ms excel", "microsoft excel"],
    "PowerPoint": ["power point", "ppt", "powerpnt", "microsoft powerpoint"],
    "ChatGPT": ["chat gpt", "codex"], "Photos": ["microsoft photos"], "VLC": ["vlc media player"]
}
def key(value):
    return re.sub(r"[\W_]+", "", value.casefold())

def powershell(file, value="", timeout=24):
    # The script is supplied with this project. Only its stdin carries data.
    script = (HERE / "windows" / file).read_text(encoding="utf-8")
    result = subprocess.run([str(PS), "-NoLogo", "-NoProfile", "-NonInteractive", "-STA",
                             "-Command", script], input=value.encode("utf-8"),
                            capture_output=True, timeout=timeout,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if result.returncode:
        raise RuntimeError("Windows could not complete the requested operation.")
    return result.stdout.decode("utf-8-sig", errors="replace").strip()

def roots():
    options = {}
    for label, csidl in (("Desktop", 16), ("Documents", 5), ("Music", 13), ("Pictures", 39), ("Videos", 14), ("Downloads", None)):
        p = HOME / label
        if os.name == "nt" and csidl is not None:
            buf = c.create_unicode_buffer(1024)
            if c.windll.shell32.SHGetFolderPathW(None, csidl, None, 0, buf) == 0:
                p = Path(buf.value)
        if p.is_dir() and not str(p).startswith("\\\\"):
            options[label] = p.resolve()
    return options

def installed():
    result = {}
    for name, paths in APPS.items():
        for part in paths:
            candidates = [part] if isinstance(part, Path) else [x / part for x in PROGRAMS]
            path = next((p for p in candidates if p.is_file()), None)
            if path:
                result[name] = ("exe", str(path))
                break
    if os.name == "nt":
        result["Settings"] = ("uri", "ms-settings:")
    return result

def accept_app(name):
    return (0 < len(name) <= 72 and not re.search(
        r"(?i)uninstall|remove |administrat|setup|installer|command prompt|terminal|powershell|registry editor|cmd\.exe|script host|regedit|server manager|developer shell|control panel|wscript|mshta|rundll|[<>]", name))

class Catalog:
    def __init__(self, scan=True):
        self.apps = installed()
        self.loading = False
        self.warning = ""
        self.lock = threading.Lock()
        if scan:
            self.refresh()

    def refresh(self):
        with self.lock:
            if self.loading:
                return
            self.loading = True
        threading.Thread(target=self._load, daemon=True).start()

    def _load(self):
        try:
            items = json.loads(powershell("catalog.ps1", timeout=75) or "[]")
            fresh = installed()
            seen = {key(k) for k in fresh} | {key(a) for n in fresh for a in ALIASES.get(n, [])}
            for item in items:
                name = item["name"].strip()
                target = item["target"]
                if key(name) in seen or not accept_app(name):
                    continue
                if item["kind"] == "store" and re.fullmatch(r"[\w.-]+_[\w]+![\w.-]+", target):
                    fresh[name] = ("store", target)
                elif (item["kind"] == "exe" and accept_app(Path(target).name)
                      and Path(target).suffix.lower()==".exe" and Path(target).is_file()
                      and any(Path(target).resolve().is_relative_to(root.resolve()) for root in PROGRAMS[:2]+[LOCAL / "Programs"])):
                    fresh[name] = ("exe", target)
                else:
                    continue
                seen.add(key(name))
            self.apps = fresh
            self.warning = ""
        except Exception:
            self.warning = "Start menu discovery is unavailable. Showing standard apps only."
        finally:
            self.loading = False

    def resolve(self, text):
        norm = key(text)
        if not norm:
            return None
        apps = self.apps
        for name in apps:
            if norm in {key(name), *[key(a) for a in ALIASES.get(name, [])]}:
                return name
        matches = [n for n in apps if len(norm) >= 4 and (key(n).startswith(norm) or key(n).endswith(norm))]
        return matches[0] if len(matches)==1 else None

    def browse(self,name,expected,url):
        if (name not in ("Google Chrome","Microsoft Edge","Brave","Firefox") or
            self.apps.get(name)!=expected or expected[0]!="exe" or not url.startswith("https://")):
            raise ValueError("Choose an installed browser and an HTTPS website.")
        subprocess.Popen([expected[1],url],cwd=str(Path(expected[1]).parent),
                         stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)

    def launch(self, name, expected, project=None):
        if self.apps.get(name) != expected:
            raise ValueError("The app list has changed. Please choose the app again.")
        kind, target = expected
        if project and not ((name=="VS Code" and project.is_dir()) or
                            (name=="Notepad" and project.suffix==".txt" and project.is_file())):
            raise ValueError("Unsupported file or project.")
        if kind == "exe":
            if not Path(target).is_file():
                raise ValueError("App moved or removed. Refresh your application list.")
            subprocess.Popen([target] + ([str(project)] if project else []), cwd=str(Path(target).parent),
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        elif kind == "store":
            subprocess.Popen([str(WIN / "explorer.exe"), "shell:AppsFolder\\" + target])
        elif kind == "uri" and target == "ms-settings:":
            os.startfile(target)
        else:
            raise ValueError("Unsupported app type.")

MEDIA={"play pause":0xB3,"toggle playback":0xB3,"play or pause":0xB3,"next track":0xB0,
       "previous track":0xB1,"toggle mute":0xAD,"volume down":0xAE,"volume up":0xAF}

def media(name):
    vk=MEDIA[name]
    u,_=user32()
    u.keybd_event(vk,0,0,0)
    u.keybd_event(vk,0,2,0)
    return "Media key sent. Playback depends on the active player."

def user32():
    u = c.windll.user32
    k = c.windll.kernel32
    u.IsWindowVisible.argtypes = [w.HWND]
    u.GetWindowTextW.argtypes = [w.HWND, w.LPWSTR, c.c_int]
    u.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
    k.OpenProcess.restype = w.HANDLE
    k.CloseHandle.argtypes = [w.HANDLE]
    k.QueryFullProcessImageNameW.argtypes = [w.HANDLE, w.DWORD, w.LPWSTR, c.POINTER(w.DWORD)]
    return u,k

def windows():
    if os.name != "nt":
        return []
    u,k = user32()
    found = []
    @c.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
    def visit(hwnd, extra):
        if not u.IsWindowVisible(hwnd):
            return True
        text = c.create_unicode_buffer(500)
        u.GetWindowTextW(hwnd,text,500)
        if not text.value or text.value in ("Program Manager","Windows Input Experience"):
            return True
        pid = w.DWORD()
        u.GetWindowThreadProcessId(hwnd,c.byref(pid))
        h = k.OpenProcess(0x1000, False, pid)
        if not h:
            return True
        try:
            buf,size = c.create_unicode_buffer(2048),w.DWORD(2048)
            if not k.QueryFullProcessImageNameW(h,0,buf,c.byref(size)):
                return True
            proc = Path(buf.value).stem
        finally:
            k.CloseHandle(h)
        if proc.lower() in ("shellexperiencehost","searchhost","startmenuexperiencehost","textinputhost","lockapp","widgets","securityhealthsystray","consent"):
            return True
        found.append({"id":f"{hwnd}-{pid.value}", "title":text.value[:180], "app":proc})
        return True
    u.EnumWindows(visit,0)
    return found

def control(item, action):
    current = next((x for x in windows() if x["id"]==item["id"]),None)
    if not current or current["app"]!=item["app"] or (action=="close" and current["title"]!=item["title"]):
        raise ValueError("This window changed or closed. Choose the window again.")
    hwnd = w.HWND(int(item["id"].split("-")[0]))
    u,_ = user32()
    if action == "close":
        if not u.PostMessageW(hwnd,0x0010,0,0):
            raise ValueError("Windows declined the close request.")
        return "Close requested. Check the app for a save prompt."
    if action in ("minimize","maximize","restore","focus","left","right"):
        if action == "minimize":
            u.ShowWindowAsync(hwnd,6)
            return "Minimize requested."
        if action=="maximize":
            u.ShowWindowAsync(hwnd,3)
        elif action!="focus" or u.IsIconic(hwnd):
            u.ShowWindowAsync(hwnd,9)
        if action in ("left","right"):
            time.sleep(.12)
            class Monitor(c.Structure):
                _fields_=[("size",w.DWORD),("bounds",w.RECT),("work",w.RECT),("flags",w.DWORD)]
            u.MonitorFromWindow.restype=w.HANDLE
            info=Monitor()
            info.size=c.sizeof(info)
            if not u.GetMonitorInfoW(w.HANDLE(u.MonitorFromWindow(hwnd,2)),c.byref(info)):
                raise ValueError("Windows could not determine the desktop size.")
            r=info.work
            mid=(r.left+r.right)//2
            if not u.SetWindowPos(hwnd,0,r.left if action=="left" else mid,r.top,
                                  mid-r.left if action=="left" else r.right-mid,r.bottom-r.top,0x4004):
                raise ValueError("This window cannot be moved.")
        if not u.SetForegroundWindow(hwnd) and action=="focus":
            return "Windows kept focus on the current app. Select the highlighted taskbar button."
        return "Window command sent."
    raise ValueError("Unsupported window command.")
