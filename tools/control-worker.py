"""One short-lived, consented control session. Only the parent process uses this pipe."""
import hashlib
import io
import json
import os
import secrets
import struct
import sys
import time

COARSE_RGB = bytes(i & 0xf0 for i in range(256))
POINTERS = ("click", "scroll", "hover")


class Refused(Exception):
    pass


def require(value, message="The window is unavailable or lost focus. Refresh the frame."):
    if not value:
        raise Refused(message)


def consent(preview_only=False):
    import tkinter as tk
    from tkinter import messagebox

    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    try:
        message = (
            "Allow Mygent to list window titles locally, focus one window you "
            "select and capture one frame for a visual check? No input actions. "
            "Hide private content first."
            if preview_only else
            "Allow local Mygent to see your window titles and "
            "capture and control one window you select?\n\n"
            "Typing and clicks affect real data. Avoid windows with "
            "passwords or other secrets. To stop, press Stop "
            "in Mygent or Ctrl+C in the server console."
        )
        approved = messagebox.askyesno(
            "Mygent · One preview" if preview_only else "Mygent · Allow for 5 minutes",
            message,
            parent=root, default=messagebox.NO,
        )
        require(approved, "Permission declined.")
    finally:
        root.destroy()


class Windows:
    def __init__(self):
        import ctypes as ct
        import win32api
        import win32gui
        import win32process
        import win32ui

        self.gui, self.api, self.ui = win32gui, win32api, win32ui
        self.pid = win32process.GetWindowThreadProcessId
        self.user = ct.windll.user32
        self.user.SetThreadDpiAwarenessContext(ct.c_void_p(-4))
        self.user.PrintWindow.argtypes = [ct.c_void_p, ct.c_void_p, ct.c_uint]

        # INPUT contains a union as large as MOUSEINPUT, including pointer alignment.
        class Mouse(ct.Structure):
            _fields_ = [("x", ct.c_long), ("y", ct.c_long), ("data", ct.c_ulong),
                        ("flags", ct.c_ulong), ("time", ct.c_ulong), ("extra", ct.c_size_t)]

        class Key(ct.Structure):
            _fields_ = [("vk", ct.c_ushort), ("scan", ct.c_ushort), ("flags", ct.c_ulong),
                        ("time", ct.c_ulong), ("extra", ct.c_size_t)]

        class Event(ct.Union):
            _fields_ = [("key", Key), ("mouse", Mouse)]

        class Input(ct.Structure):
            _fields_ = [("kind", ct.c_ulong), ("event", Event)]

        def send(*events):
            inputs = (Input * len(events))(*[
                Input(1, Event(key=e)) if isinstance(e, Key) else Input(0, Event(mouse=e))
                for e in events
            ])
            require(self.user.SendInput(len(inputs), inputs, ct.sizeof(Input)) == len(inputs),
                    "Windows rejected input.")
        self.send, self.Key, self.Mouse = send, Key, Mouse

    def windows(self):
        result = []
        g = self.gui

        def collect(h, _):
            if g.IsWindowVisible(h) and not g.IsIconic(h):
                title = g.GetWindowText(h)
                if title and g.GetClassName(h) not in ("Progman", "WorkerW", "Shell_TrayWnd"):
                    result.append(((h, self.pid(h)), title))
            return True
        g.EnumWindows(collect, None)
        return result

    def focus(self, target):
        h, identity = target
        require(self.pid(h) == identity and not self.gui.IsIconic(h))
        try:
            self.gui.SetForegroundWindow(h)
        except self.gui.error:
            pass  # Windows can deny focus stealing. Never bypass its policy.

    def foreground(self, target):
        h, identity = target
        return self.gui.GetForegroundWindow() == h and self.pid(h) == identity and not self.gui.IsIconic(h)

    def ready(self):
        require(not any(self.api.GetAsyncKeyState(k) & 0x8000 for k in (16, 17, 18, 27, 91, 92)),
                "Release modifier keys and refresh the frame.")

    def bounds(self, target):
        h = target[0]
        return (*self.gui.ClientToScreen(h, (0, 0)), *self.gui.GetClientRect(h)[2:])

    def capture(self, target, w, h):
        # Render just the client area into private memory. No desktop fallback.
        handle = target[0]
        dc = self.gui.GetDC(handle)
        src = self.ui.CreateDCFromHandle(dc)
        dest = src.CreateCompatibleDC()
        bitmap = self.ui.CreateBitmap()
        try:
            bitmap.CreateCompatibleBitmap(src, w, h)
            dest.SelectObject(bitmap)
            require(self.user.PrintWindow(handle, dest.GetSafeHdc(), 3), "Windows could not capture this window.")
            return Image.frombytes("RGB", (w, h), bitmap.GetBitmapBits(True), "raw", "BGRX")
        finally:
            dest.DeleteDC()
            src.DeleteDC()
            self.gui.ReleaseDC(handle, dc)
            self.gui.DeleteObject(bitmap.GetHandle())

    def pointer(self, target, point, a):
        require(not any(self.api.GetAsyncKeyState(k) & 0x8000 for k in (1, 2, 4, 5, 6)),
                "Release mouse buttons and refresh the frame.")
        hit = self.gui.WindowFromPoint(point)
        require(hit and self.gui.GetAncestor(hit, 2) == target[0] and self.foreground(target))
        self.api.SetCursorPos(point)
        hit = self.gui.WindowFromPoint(point)
        require(hit and self.gui.GetAncestor(hit, 2) == target[0] and self.foreground(target))
        require(self.api.GetCursorPos() == point)
        if a["type"] == "hover":
            return
        if a["type"] == "scroll":
            self.send(self.Mouse(0, 0, -120 * a["dy"], 0x800))
        else:
            down = 8 if a.get("button") == "right" else 2
            self.send(*([self.Mouse(flags=down), self.Mouse(flags=down * 2)] * a.get("count", 1)))

    def key(self, name):
        codes = dict(enter=13, tab=9, backspace=8, delete=46, escape=27, space=32,
                     up=38, down=40, left=37, right=39, home=36, end=35, pageup=33,
                     pagedown=34, shift=16, ctrl=17)
        keys = [codes[k] if k in codes else ord(k.upper()) for k in name.split("+")]
        self.send(*(self.Key(k, 0, flags | int(33 <= k <= 46))
                    for flags, seq in ((0, keys), (2, reversed(keys))) for k in seq))

    def text(self, value):
        import array
        units = array.array("H", value.encode("utf-16-le"))
        self.send(*(self.Key(0, unit, flags) for unit in units for flags in (4, 6)))


class Mac:
    def __init__(self):
        import Quartz as q
        import AppKit
        import ApplicationServices as ax
        self.q, self.app, self.ax = q, AppKit, ax

    def windows(self):
        q = self.q
        require(self.ax.AXIsProcessTrusted() and q.CGPreflightScreenCaptureAccess(),
                "Grant Python Screen Recording and Accessibility permissions on macOS.")
        info = q.CGWindowListCopyWindowInfo(q.kCGWindowListOptionOnScreenOnly, 0)
        self.rects = {}
        for row in info:
            if row["kCGWindowLayer"] != 0:
                continue
            key = (int(row["kCGWindowNumber"]), int(row["kCGWindowOwnerPID"]))
            rect = row["kCGWindowBounds"]
            self.rects[key] = tuple(int(rect[k]) for k in ("X", "Y", "Width", "Height"))
            title = row.get("kCGWindowName") or row.get("kCGWindowOwnerName")
            if title:
                yield key, str(title)

    def focus(self, target):
        require(target in dict(self.windows()))
        app = self.app.NSRunningApplication.runningApplicationWithProcessIdentifier_(target[1])
        require(app)
        app.activateWithOptions_(self.app.NSApplicationActivateIgnoringOtherApps)

    def foreground(self, target):
        return next(self.windows(), (None,))[0] == target

    def bounds(self, target):
        return self.rects[target]

    def capture(self, target, w, h):
        q = self.q
        img = q.CGWindowListCreateImage(q.CGRectNull, q.kCGWindowListOptionIncludingWindow,
                                        target[0], q.kCGWindowImageBoundsIgnoreFraming |
                                        q.kCGWindowImageNominalResolution)
        require(img and q.CGImageGetBitsPerPixel(img) == 32)
        data = q.CGDataProviderCopyData(q.CGImageGetDataProvider(img))
        size = (q.CGImageGetWidth(img), q.CGImageGetHeight(img))
        return Image.frombytes("RGB", size, bytes(data), "raw", "BGRX", q.CGImageGetBytesPerRow(img))

    def post(self, event):
        self.q.CGEventPost(self.q.kCGHIDEventTap, event)

    def pointer(self, target, point, a):
        q = self.q
        ax = self.ax
        require(not any(q.CGEventSourceButtonState(q.kCGEventSourceStateCombinedSessionState, i)
                        for i in range(5)), "Release mouse buttons and refresh the frame.")
        err, element = ax.AXUIElementCopyElementAtPosition(ax.AXUIElementCreateSystemWide(), *point, None)
        require(not err and ax.AXUIElementGetPid(element, None) == (0, target[1]))
        self.post(q.CGEventCreateMouseEvent(None, q.kCGEventMouseMoved, point, 0))
        if a["type"] == "hover":
            return
        if a["type"] == "scroll":
            self.post(q.CGEventCreateScrollWheelEvent(None, q.kCGScrollEventUnitLine, 1, -a["dy"]))
            return
        button = int(a.get("button") == "right")
        for count in range(1, a.get("count", 1) + 1):
            for kind in (1 + 2 * button, 2 + 2 * button):
                event = q.CGEventCreateMouseEvent(None, kind, point, button)
                q.CGEventSetIntegerValueField(event, q.kCGMouseEventClickState, count)
                self.post(event)

    def key(self, name):
        q = self.q
        codes = dict(enter=36, tab=48, backspace=51, delete=117, escape=53, space=49,
                     up=126, down=125, left=123, right=124, home=115, end=119, pageup=116,
                     pagedown=121, a=0, c=8, v=9, x=7, y=16, z=6, f=3)
        mod, _, key = name.rpartition("+")
        for down in (True, False):
            event = q.CGEventCreateKeyboardEvent(None, codes[key], down)
            q.CGEventSetFlags(event, {"ctrl": q.kCGEventFlagMaskCommand,
                                      "shift": q.kCGEventFlagMaskShift, "": 0}[mod])
            self.post(event)

    def text(self, value):
        q = self.q
        for down in (True, False):
            event = q.CGEventCreateKeyboardEvent(None, 0, down)
            q.CGEventKeyboardSetUnicodeString(event, len(value.encode("utf-16-le")) // 2, value)
            self.post(event)


class X11:
    def __init__(self):
        require(os.environ.get("DISPLAY") and os.environ.get("XDG_SESSION_TYPE") != "wayland",
                "Linux requires X11. Wayland is unsupported.")
        from Xlib import X, XK, display, protocol
        from Xlib.ext import xtest
        self.X, self.XK, self.protocol, self.xtest = X, XK, protocol, xtest
        self.d = display.Display()
        self.root = self.d.screen().root
        require(self.d.has_extension("XTEST"), "The XTEST extension is required.")

    def prop(self, window, name):
        prop = window.get_full_property(self.d.intern_atom(name), self.X.AnyPropertyType)
        return prop.value if prop else []

    def windows(self):
        for wid in self.prop(self.root, "_NET_CLIENT_LIST_STACKING"):
            w = self.d.create_resource_object("window", wid)
            if w.get_attributes().map_state == self.X.IsViewable:
                label = self.prop(w, "_NET_WM_NAME")
                title = bytes(label).decode("utf-8", "replace") if len(label) else w.get_wm_name()
                if title:
                    yield (w, tuple(self.prop(w, "_NET_WM_PID"))), title

    def focus(self, target):
        w, pid = target
        require(tuple(self.prop(w, "_NET_WM_PID")) == pid)
        msg = self.protocol.event.ClientMessage(window=w, client_type=self.d.intern_atom("_NET_ACTIVE_WINDOW"),
                                                data=(32, [2, self.X.CurrentTime, 0, 0, 0]))
        self.root.send_event(msg, event_mask=self.X.SubstructureRedirectMask | self.X.SubstructureNotifyMask)
        self.d.flush()

    def foreground(self, target):
        w, pid = target
        return (tuple(self.prop(self.root, "_NET_ACTIVE_WINDOW")) == (w.id,) and
                tuple(self.prop(w, "_NET_WM_PID")) == pid and
                w.get_attributes().map_state == self.X.IsViewable)

    def bounds(self, target):
        w = target[0]
        rect = w.get_geometry()
        point = self.root.translate_coords(w, 0, 0)
        return (point.x, point.y, rect.width, rect.height)

    def capture(self, target, w, h):
        require(sys.byteorder == "little")
        reply = target[0].get_image(0, 0, w, h, self.X.ZPixmap, 0xffffffff)
        require(reply and reply.depth in (24, 32) and len(reply.data) == w * h * 4)
        return Image.frombytes("RGB", (w, h), reply.data, "raw", "BGRX")

    def pointer(self, target, point, a):
        buttons = (self.X.Button1Mask | self.X.Button2Mask | self.X.Button3Mask |
                   self.X.Button4Mask | self.X.Button5Mask)
        require(not self.root.query_pointer().mask & buttons, "Release mouse buttons and refresh the frame.")
        self.xtest.fake_input(self.d, self.X.MotionNotify, x=point[0], y=point[1])
        window = self.root.query_pointer().child
        while window and window != target[0]:
            window = window.query_pointer().child
        require(window and self.foreground(target))
        if a["type"] == "hover":
            return
        if a["type"] == "scroll":
            button, count = (5 if a["dy"] > 0 else 4), abs(a["dy"])
        else:
            button, count = (3 if a.get("button") == "right" else 1), a.get("count", 1)
        for _ in range(count):
            self.xtest.fake_input(self.d, self.X.ButtonPress, button)
            self.xtest.fake_input(self.d, self.X.ButtonRelease, button)
        self.d.sync()

    def press(self, codes):
        require(all(codes))
        for code in codes:
            self.xtest.fake_input(self.d, self.X.KeyPress, code)
        for code in reversed(codes):
            self.xtest.fake_input(self.d, self.X.KeyRelease, code)
        self.d.sync()

    def key(self, name):
        symbols = dict(enter="Return", backspace="BackSpace", pageup="Prior", pagedown="Next",
                       shift="Shift_L", ctrl="Control_L", space="space")
        self.press([self.d.keysym_to_keycode(self.XK.string_to_keysym(symbols.get(k, k.title() if len(k)>1 else k)))
                    for k in name.split("+")])

    def text(self, value):
        # Never rewrite the global keyboard map or user's clipboard.
        events = []
        for char in value:
            symbol = ord(char) if ord(char) <= 255 else ord(char) | 0x01000000
            code = self.d.keysym_to_keycode(symbol)
            require(code and symbol in (self.d.keycode_to_keysym(code, 0), self.d.keycode_to_keysym(code, 1)),
                    "Character missing from the base X11 layout.")
            shift = self.d.keycode_to_keysym(code, 0) != symbol
            events.append(([self.d.keysym_to_keycode(self.XK.XK_Shift_L)] if shift else []) + [code])
        for codes in events:
            self.press(codes)


class Session:
    def __init__(self, desktop):
        self.desktop = desktop
        self.targets = {}
        self.target = self.rect = None
        self.signature = None
        self.hovered = None

    def start(self, preview_only=False):
        self.preview_only = preview_only
        if preview_only:
            consent(True)
        else:
            consent()
        targets = []
        for identity, title in self.desktop.windows():
            key = secrets.token_hex(12)
            self.targets[key] = identity
            targets.append({"id": key, "title": title[:180]})
            if len(targets) == 128:
                break
        return {"targets": targets}, b""

    def focus(self):
        if self.desktop.foreground(self.target):
            return
        self.desktop.focus(self.target)
        for _ in range(150):
            time.sleep(.02)
            if self.desktop.foreground(self.target):
                return
        raise Refused("The system blocked activation. Bring the target window to the foreground.")

    def guard(self):
        require(time.monotonic() - self.issued < 30, "Refresh the frame before acting.")
        require(self.desktop.foreground(self.target) and self.desktop.bounds(self.target) == self.rect,
                "Focus or window geometry changed. Refresh the frame.")

    @staticmethod
    def scene(image):
        # Fingerprint 16 × 12 tiles with four samples per tile. Ignore low
        # colour bits to tolerate small changes. Do not retain a second image.
        thumb = image.resize((32, 24), Image.Resampling.NEAREST).tobytes()
        samples = thumb.translate(COARSE_RGB)
        return tuple(hash(samples[p:p+6] + samples[p+96:p+102])
                     for y in range(0, 24, 2) for p in range(y*96, (y+1)*96, 6))

    @staticmethod
    def grid(image):
        # A small changed button can be invisible to the whole-window test.
        # Keep salted tile hashes only. Sample directly from the OS image, so
        # the checks need neither a JPEG round trip nor a full-size copy.
        cols = min(96, (image.width + 15) // 16)
        rows = min(72, (image.height + 15) // 16)
        data = image.resize((cols * 4, rows * 4), Image.Resampling.NEAREST).tobytes()
        return cols, rows, data.translate(COARSE_RGB)

    @staticmethod
    def fingerprints(grid):
        # Each tile is four rows of four RGB pixels. Unpack the scanlines
        # in C and group by column instead of slicing every pixel in Python.
        cols, _, data = grid
        lines = struct.iter_unpack("12s" * cols, data)
        return tuple(hash(tile) for block in zip(lines, lines, lines, lines)
                     for tile in zip(*block))

    @staticmethod
    def tile(grid, index):
        cols, _, data = grid
        y, x = divmod(index, cols)
        stride = cols * 12
        offset = y * 4 * stride + x * 12
        return hash(tuple(data[p:p+12] for p in range(offset, offset+4*stride, stride)))

    def check_scene(self, w, h, pointers, partial):
        image = self.desktop.capture(self.target, w, h)
        self.guard()
        current = self.scene(image)
        changed = sum(a != b for a, b in zip(current, self.scene_id)) * 6 >= len(current)
        if pointers and not changed:
            grid = self.grid(image)
            cols, rows, _ = grid
            changed = (cols, rows) != self.grid_size
            for a in pointers:
                x = int((a["x"] + .5) * w / self.size[0]) * cols // w
                y = int((a["y"] + .5) * h / self.size[1]) * rows // h
                index = y * cols + x
                if changed or self.tile(grid, index) != self.tiles[index]:
                    changed = True
                    break
        if changed:
            self.rect = None
            raise Refused("Window changed during input. Inspect partial results and refresh."
                          if partial else "Window contents changed. Refresh and review before acting.")
        self.guard()

    def frame(self, key, reuse=False, settle=False):
        target = self.targets[key]
        require(self.target is None or self.target == target)
        self.target = target
        self.issued = time.monotonic()
        hover = self.hovered
        self.hovered = None
        if settle or hover is not None:
            # Never steal focus back after an action opens another window.
            require(self.desktop.foreground(target))
        else:
            self.focus()
        self.rect = self.desktop.bounds(target)
        _, _, w, h = self.rect
        require(0 < w <= 16384 and 0 < h <= 16384 and w * h <= 33554432,
                "Unsupported window size.")
        # A change in highlight alone is too early to observe a delayed menu.
        # Only an explicit hover waits, charging any host round trip to the delay.
        if hover is not None:
            remaining = hover + .550 - time.monotonic()
            if remaining > 0:
                time.sleep(remaining)
            self.guard()
        # A changed preview can return immediately. A slow repaint gets a
        # short, bounded backoff. Retain no raw pixels between requests.
        started = time.monotonic()
        deadline = started + .220
        for offset in (0, .016, .048, .112):
            if offset:
                now = time.monotonic()
                if not settle or now >= deadline:
                    break
                # Charge capture and scaling time against the repaint delay.
                if now < started + offset:
                    time.sleep(started + offset - now)
                self.guard()
            image = self.desktop.capture(target, w, h)
            self.guard()
            scene = self.scene(image)
            grid = self.grid(image)
            image.thumbnail((1600, 1200), Image.Resampling.BILINEAR)
            signature = (self.rect, image.size, hashlib.sha256(image.tobytes()).digest())
            if not reuse or signature != self.signature:
                break
        self.size = image.size
        if reuse and signature == self.signature:
            return {"width": image.width, "height": image.height, "unchanged": True}, b""
        self.scene_id = scene
        self.grid_size = grid[:2]
        self.tiles = self.fingerprints(grid)
        self.signature = signature
        data = io.BytesIO()
        image.save(data, "JPEG", quality=82)
        return {"width": image.width, "height": image.height}, data.getvalue()

    def act(self, actions):
        require(not self.preview_only, "Read-only window check.")
        require(self.rect is not None, "Refresh the frame before acting.")
        require(all(a["type"] in (*POINTERS, "text", "key") for a in actions))
        require(len(actions) == 1 or not any(a["type"] == "hover" for a in actions),
                "Review the result of hovering before another action.")
        self.focus()
        self.guard()
        x, y, w, h = self.rect
        pointers = [a for a in actions if a["type"] in POINTERS]
        self.check_scene(w, h, pointers, partial=False)
        next_action = 0
        for i, a in enumerate(actions):
            # Pace start-to-start, accounting for time spent inside OS calls.
            remaining = next_action - time.monotonic()
            if remaining > 0:
                time.sleep(remaining)
            self.guard()
            next_action = time.monotonic() + .016
            if i and a["type"] in POINTERS:
                self.check_scene(w, h, [a], partial=True)
            if isinstance(self.desktop, Windows):
                self.desktop.ready()
            if a["type"] in POINTERS:
                point = (x + int((a["x"] + .5) * w / self.size[0]),
                         y + int((a["y"] + .5) * h / self.size[1]))
                self.desktop.pointer(self.target, point, a)
                if a["type"] == "hover":
                    self.hovered = time.monotonic()
            elif a["type"] == "key":
                self.desktop.key(a["key"])
            elif a["type"] == "text":
                for offset in range(0, len(a["text"]), 10):
                    self.guard()
                    self.desktop.text(a["text"][offset:offset + 10])
        self.rect = None
        return {}, b""

    def act_frame(self, key, actions):
        require(self.target is not None and self.targets.get(key) == self.target)
        self.act(actions)
        return self.frame(key, reuse=True, settle=True)


def reply(header, data=b""):
    stream = sys.stdout.buffer
    stream.write(json.dumps(dict(header, size=len(data))).encode("ascii") + b"\n")
    stream.write(data)
    stream.flush()


if __name__ == "__main__":
    session = None
    for line in sys.stdin.buffer:
        try:
            request = json.loads(line)
            if request["op"] == "start" and session is None:
                from PIL import Image
                session = Session({"win32": Windows, "darwin": Mac, "linux": X11}[sys.platform]())
                reply(*session.start(request.get("previewOnly") is True))
            elif request["op"] == "frame":
                reply(*session.frame(request["target"], request.get("reuse"), request.get("settle")))
            elif request["op"] == "act":
                reply(*session.act(request["actions"]))
            elif request["op"] == "act_frame":
                reply(*session.act_frame(request["target"], request["actions"]))
        except Refused as error:
            reply({"error": str(error)})
        except ImportError:
            reply({"error": "Install Tkinter and the dependencies in tools/control-requirements.txt."})
        except Exception:
            reply({"error": "Check window access and system permissions. Refresh the frame before retrying."})
