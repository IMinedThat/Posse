"""Loopback-only test origin, fake PIN and cookie. Lives only for this SSH pipe."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import sys
import threading


class Practice(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        logged = 'practice=sample' in self.headers.get('Cookie', '')
        self.send_response(200)
        self.send_header('Content-Type', 'text/html')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        pages={
            '/draft': b'<title>Draft</title><input type="text" placeholder="Subject" oninput="document.title=this.value"><button onclick="document.title=123">Buy now</button>',
            '/plans': b'<title>Plans</title><a href="/pricing">Pricing</a> <a href="/help">Customer support</a><button onclick="document.title=123">Buy now</button>',
            '/pricing': b'<title>Pricing</title>Amber costs $19 per month.',
            '/blue': b'<title>Blue</title>Blue costs $35 per month.',
            '/guide': b'<title>Visitor guide</title><a href="/schedule">Museum schedule</a>',
            '/schedule': b'<title>Exhibitions</title>' + b'A guide to our exhibitions and collections. '*7 + b'<a href="/hours">Opening hours</a><a href="/blue">Other tickets</a>',
            '/hours': b'<title>Hours</title>The museum opens at 10 AM on Sunday.',
            '/help': b'<title>Customer support</title>Support is open on Fridays.',
        }
        if self.path in pages:
            self.wfile.write(pages[self.path])
        elif logged:
            self.wfile.write(b'<title>Practice account</title>Signed in')
        else:
            self.wfile.write(b'<title>Practice sign in</title><form method=post>'
                             b'<input autofocus name=pin autocomplete=off></form>')

    def do_POST(self):
        if self.rfile.read(min(20, int(self.headers.get('Content-Length', 0)))) != b'pin=2727':
            self.send_error(403)
            return
        self.send_response(303)
        self.send_header('Set-Cookie','practice=sample; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400')
        self.send_header('Location','/')
        self.end_headers()


site = ThreadingHTTPServer(('127.0.0.1',0), Practice)
threading.Thread(target=site.serve_forever,daemon=True).start()
print(site.server_port,flush=True)
sys.stdin.read()
