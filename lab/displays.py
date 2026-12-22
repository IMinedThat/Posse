"""Disposable Linux VM only. Two X servers, one Unix account, no personal data."""
import os
import subprocess as sp
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait


@contextmanager
def process(*args, env=None):
    child = sp.Popen(args, env=env, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
    try:
        yield child
    finally:
        child.terminate()
        try:
            child.wait(timeout=2)
        except sp.TimeoutExpired:
            child.kill()
            child.wait()


class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(b'<body onclick="document.getElementsByTagName(&quot;input&quot;)[0].focus()" style="background:#c9ebe1"><h1>Travel notes</h1>'
                         b'<input autofocus style="font-size:30px;width:95%"></body>')


class Screen:
    def __init__(self, number, directory):
        self.env = dict(os.environ, DISPLAY=f":{number}")
        self.profile = directory / str(number)
        self.lock = threading.Lock()
        self.epoch = 0
        self.manual = False

    def switch(self, manual):
        with self.lock:
            self.epoch += 1
            self.manual = manual
            return self.epoch

    def type(self, epoch, text):
        with self.lock:
            if self.manual or epoch != self.epoch:
                return False
            sp.run(["xdotool", "type", "--delay", "40", text],
                   env=self.env, check=True)
            return True

    def browser(self):
        opts = webdriver.ChromeOptions()
        opts.binary_location = "/usr/bin/chromium"
        for flag in ["--disable-background-networking", "--no-first-run",
                     "--disable-dev-shm-usage", "--window-size=960,640",
                     "--window-position=0,0", f"--user-data-dir={self.profile}"]:
            opts.add_argument(flag)
        return webdriver.Chrome(options=opts, service=Service(
            executable_path="/usr/bin/chromedriver", env=self.env))


def value(driver):
    return driver.find_element(By.TAG_NAME, "input").get_attribute("value")


def main():
    with ExitStack() as stack:
        root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        site = ThreadingHTTPServer(("127.0.0.1", 0), Page)
        threading.Thread(target=site.serve_forever, daemon=True).start()
        stack.callback(site.shutdown)
        url = f"http://127.0.0.1:{site.server_port}/"
        a, b = [Screen(n, root) for n in (71, 72)]
        for s in (a, b):
            stack.enter_context(process("Xvfb", s.env["DISPLAY"], "-screen",
                                        "0", "960x640x24", "-nolisten", "tcp"))
        time.sleep(0.5)
        # Native application, same filesystem, different X focus.
        with ExitStack() as windows:
            for s in (a,b):
                windows.enter_context(process("xterm", "-e", "sh", "-c",
                    f"read line; echo \"$line\" > {s.profile}.txt", env=s.env))
            time.sleep(0.7)
            def native(s, text):
                sp.run(["xdotool", "search", "--class", "XTerm", "windowfocus"],
                       env=s.env, check=True)
                s.type(0, text)
                sp.run(["xdotool", "key", "Return"], env=s.env, check=True)
            with ThreadPoolExecutor(2) as pool:
                list(pool.map(native, [a,b], ["island", "forest"]))
            time.sleep(0.3)
            assert [s.profile.with_suffix(".txt").read_text().strip()
                    for s in (a,b)] == ["island","forest"]
            print("native simultaneous input passed", flush=True)
        with a.browser() as first:
            first.get(url)
            first.add_cookie({"name":"lab", "value":"june",
                              "expiry":int(time.time())+600})
        left, right = [stack.enter_context(s.browser()) for s in (a,b)]
        for driver in (left,right):
            driver.get(url)
            driver.find_element(By.TAG_NAME,"input").click()
        assert left.get_cookie("lab")["value"] == "june"
        assert not right.get_cookie("lab")
        with ThreadPoolExecutor(2) as pool:
            list(pool.map(lambda s,t:s.type(0,t), [a,b], ["june","finn"]))
        assert [value(left),value(right)] == ["june","finn"]
        print("Chromium restart, private profile and concurrent input passed",flush=True)
        # Local test display only. Reconnect on policy changes to gate input server-side.
        stack.enter_context(process("websockify","--web=/usr/share/novnc",
                                    "127.0.0.1:16080","127.0.0.1:15971"))
        time.sleep(0.6)
        for manual in (False,True):
            if manual:
                a.switch(True)
                assert not a.type(0,"stale")
            with process("x11vnc","-display",":71","-localhost","-rfbport",
                         "15971","-nopw","-forever","-noxdamage",
                         *([] if manual else ["-viewonly"])):
                time.sleep(0.6)
                right.get("http://127.0.0.1:16080/vnc.html?autoconnect=true&resize=scale")
                WebDriverWait(right,12).until(lambda d:d.execute_script(
                    "return !!document.querySelector('canvas')?.width && "
                    "document.documentElement.classList.contains('noVNC_connected')"))
                time.sleep(0.6)
                canvas = right.find_element(By.TAG_NAME,"canvas")
                assert canvas.size["width"] > 400
                if not manual:
                    # Prove frame updates by changing a large region of the source.
                    def red():
                        return right.execute_script(
                            "const c=document.querySelector('canvas');"
                            "return c.getContext('2d').getImageData(500,500,1,1).data[0]")
                    before = red()
                    left.execute_script("document.body.style.background='#164b39'")
                    WebDriverWait(right, 5).until(lambda _: red() < before - 70)
                    print("live pixel change passed", flush=True)
                webdriver.ActionChains(right).move_to_element(canvas).click().send_keys("x").perform()
                time.sleep(0.4)
                print("remote input",manual,value(left),flush=True)
                assert value(left)==("junex" if manual else "june")
                right.get("about:blank")
        fresh=a.switch(False)
        assert not a.type(0,"stale")
        assert a.type(fresh,"z") and value(left)=="junexz"
        print("noVNC view-only, takeover, stale input rejection and resume passed")


if __name__ == "__main__":
    main()
