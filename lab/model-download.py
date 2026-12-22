"""Exercise deploy/model.sh on Linux with real curl and disposable loopback data."""
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import re
import subprocess
import tempfile
import threading

chunk = 16777216
payload = b"a" * chunk + b"last chunk"
requests = []
mode = "ignore"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        start, end = map(int, self.headers["Range"].split("=")[1].split("-"))
        requests.append(start)
        if start and mode == "ignore":
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            return
        data = payload[start:end+1]
        if start and mode == "corrupt":
            data = b"x" * len(data)
        self.send_response(206)
        self.send_header("Content-Range", f"bytes {start}-{end}/{len(payload)}")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


with tempfile.TemporaryDirectory() as work, ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    # Only replace the fixture source and its expected size and digest.
    script = Path("deploy/model.sh").read_text()
    for key, value in (("url", f"http://127.0.0.1:{server.server_port}/model"),
                       ("bytes", len(payload)), ("digest", sha256(payload).hexdigest())):
        script = re.sub(rf"    {key}=[^\s]+", f"    {key}={value}", script, count=1)
    assert f"url=http://127.0.0.1:{server.server_port}/model" in script
    models = Path(work, ".lab/models")
    target = models / "qwen.gguf"

    def run(offline=False, success=True):
        requests.clear()
        result = subprocess.run(["sh", "-ec", script], cwd=work, capture_output=True, timeout=30,
                                env={"PATH": "/usr/bin:/bin", "PAI_OFFLINE": str(int(offline))})
        assert (result.returncode == 0) == success, result.stderr
        assert target.exists() == success
        assert not list(models.glob("*.tmp"))
        return result

    run(offline=True, success=False)
    assert not requests
    failure = run(success=False)
    assert b"range support" in failure.stderr and sorted(requests) == [0, chunk]
    assert [p.name for p in models.glob("*.part*")] == ["qwen.part00"]
    mode = "corrupt"
    run(success=False)
    assert requests == [chunk] and not list(models.glob("*.part*"))
    mode = "ok"
    run()
    assert sorted(requests) == [0, chunk] and target.read_bytes() == payload
    run(offline=True)
    assert not requests
    server.shutdown()
    print("Range refusal, partial retry, corrupt model rejection and offline reuse passed")
