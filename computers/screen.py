"""One private desktop. No network listener, clipboard bridge or debugging socket."""
import base64
import fcntl
import io
import json
import os
from pathlib import Path
import re
import secrets
import signal
import stat
import subprocess as sp
import sys
import time
from PIL import ImageGrab

HOME = Path.home()
os.chdir(HOME)
os.umask(0o077)
SUFFIX = HOME.name.rsplit('-', 1)[0].removeprefix('pai')
ROLE = HOME.name.split('-')[-1]
if re.fullmatch(r'b[a-f0-9]{16}', ROLE):
    DISPLAY = ':' + str(1000 + os.getuid())
else:
    DISPLAY = ':' + str({'main': 81, 'scout': 82, 'shared': 83}[ROLE] + {'':0, '-test':10, '-preview':20}[SUFFIX])
AUTH = HOME / '.screen-auth'
PAUSED = HOME / '.manual'
SHARE = Path('/srv/personal-ai'+SUFFIX)
PAGE = 'file:///opt/personal-ai/start.html'
os.environ.update(DISPLAY=DISPLAY, XAUTHORITY=str(AUTH))
lock = open('.screen-lock', 'a')
fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
children = []


def launch(*args):
    child = sp.Popen(args, stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL,
                     start_new_session=True)
    children.append(child)
    return child


def run(*args, data=None, check=True):
    return sp.run(args, input=data or '', capture_output=True, text=True,
                  check=check, timeout=6).stdout.strip()


def x(*args, **kw):
    return run('xdotool', *args, **kw)


def wait(probe):
    for _ in range(120):
        value = probe()
        if value:
            return value
        time.sleep(.08)
    raise RuntimeError('window unavailable')


def find(app):
    matches = x('search', '--onlyvisible', '--class', '^'+app+'$', check=False)
    return matches.splitlines()[-1] if matches else None


def focus(app):
    opening=not find(app)
    if opening:
        if app == 'chromium':
            browser_command({'step':'start'})
        elif app in ('galculator','thunar','xterm'):
            launch(app)
        else:
            run('gsettings','set','org.xfce.mousepad.preferences.file','session-restore','never')
            (HOME/'Notes.txt').touch()
            launch('mousepad', '--disable-server', str(HOME/'Notes.txt'))
    window = wait(lambda: find(app))
    if opening:
        # GTK restores tabs asynchronously, before it applies the requested document.
        time.sleep(.65)
    x('windowactivate', '--sync', window)
    wait(lambda: x('getactivewindow',check=False)==window)
    return window


def frame():
    image = ImageGrab.grab(xdisplay=DISPLAY)
    out = io.BytesIO()
    image.save(out, 'JPEG', quality=76)
    return base64.b64encode(out.getvalue()).decode()


def publish(text):
    # Publish finalized, read-only snapshots, never overwrite a sibling's file.
    name = ROLE+'-'+secrets.token_hex(6)+'.txt'
    tmp = SHARE/('.'+name)
    with tmp.open('x') as out:
        out.write(text)
        out.flush()
        os.fsync(out.fileno())
        os.fchmod(out.fileno(),0o440)
    os.link(tmp,SHARE/name)
    tmp.unlink()
    return name


def files():
    return sorted(p.name for p in SHARE.iterdir()
                  if re.fullmatch(r'(main|scout|b[a-f0-9]{16})-[0-9a-f]{12}\.txt',p.name)
                  and stat.S_ISREG(p.lstat().st_mode))


def read(name):
    if name not in files():
        raise ValueError()
    with os.fdopen(os.open(SHARE/name,os.O_NOFOLLOW|os.O_NONBLOCK|os.O_RDONLY)) as f:
        if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
            raise ValueError()
        return f.read(16000)


def draft(app,text):
    window = focus(app)
    if app=='chromium':
        # Only enter bot text on a fresh local page, never the active login page.
        x('key','ctrl+t')
        x('type','--delay','1','--file','-',data=PAGE)
        x('key','Return')
        wait(lambda: x('getwindowname',window).startswith('Workspace notes'))
        time.sleep(.15)
    else:
        x('key','ctrl+n')
        wait(lambda: x('getwindowname',window).startswith('Untitled'))
        time.sleep(.12)
    if x('getactivewindow')!=window:
        raise RuntimeError()
    x('type','--delay','1','--file','-',data=text)


# Only send fixed labels to the recorder. Never read field values or
# serialize arbitrary accessibility text, window titles, URLs or clipboard data.
# Typing is only reported as "typed". What was typed is never looked at here.
SENSITIVE=r'passw|passcode|passkey|\bsign[ -]?(?:in|on|up)\b|\blog[ -]?[io]n\b|checkout|payment|verif|2fa|one[ -]time|\bpin\b|\botp\b|\bcvc\b|\bcvv\b|security code|card number|\biban\b|social security|\bssn\b|secret|api[ -]?key|token'
def teaching(data):
    import pyatspi as at
    window=x('getactivewindow')
    if window not in (find('chromium'),find('mousepad'),find('galculator')):
        return 'pause'
    if re.search(SENSITIVE,x('getwindowname',window),re.I):
        return 'pause'
    typing=data.get('kind')=='text'
    target=None
    labels={'export','download','open','save','copy','next','back','search','filter','reports','print','cancel','close','settings','refresh'}
    todo=list(at.Registry.getDesktop(0))
    for _ in range(600):
        if not todo:
            break
        node=todo.pop()
        if not node:
            continue
        role=node.getRoleName()
        if role=='frame' and not node.getState().contains(at.STATE_ACTIVE):
            continue
        if node.getState().contains(at.STATE_SHOWING):
            if 'password' in role:
                return 'pause'
            # The field's own label, never its value.
            if typing and node.getState().contains(at.STATE_FOCUSED) and re.search(SENSITIVE,node.name or '',re.I):
                return 'pause'
            if data.get('kind')=='click' and role in ('push button','menu item','toggle button','link'):
                rect=node.queryComponent().getExtents(at.DESKTOP_COORDS)
                if rect.x<=data['x']<rect.x+rect.width and rect.y<=data['y']<rect.y+rect.height:
                    name=(node.name or '').strip().lower()
                    if name in labels:
                        target=name.capitalize()
                    elif re.search(r'pay|sign|log.?in|account|pass|purchase|verify',name):
                        return 'pause'
        todo.extend(list(node)[:100])
    if todo or window!=x('getactivewindow'):
        return 'pause'
    return 'typed' if typing else target or 'position'


def manual(data):
    kind=data['kind']
    if kind=='click':
        a,b=int(data['x']),int(data['y'])
        if not (0<=a<1024 and 0<=b<680):
            raise ValueError()
        x('mousemove',str(a),str(b),'click',str(data['button']) if data.get('button') in (3,4,5) else '1')
    elif kind=='key':
        key=data['key']
        if not re.fullmatch(r'(?:(?:ctrl|alt|shift)\+){0,3}(?:[a-z0-9]|Return|BackSpace|Tab|Escape|Delete|Left|Right|Up|Down|Home|End|Page_Up|Page_Down|F[1-9]|F1[0-2])',key):
            raise ValueError()
        x('key',key)
    elif kind=='text' and 0<len(data['text'])<=256:
        x('type','--delay','1','--file','-',data=data['text'])
    else:
        raise ValueError()


browser = None
editor = None

def browser_command(d):
    global browser
    if d['step']=='start':
        cmd=['node','-e',base64.b64decode(BROWSER_SOURCE).decode()] if 'BROWSER_SOURCE' in globals() else ['node','/opt/personal-ai/browser.cjs']
        browser=sp.Popen(cmd,cwd='/opt/personal-ai',stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.DEVNULL,text=True,start_new_session=True)
        children.append(browser)
    if browser is None or browser.poll() is not None:
        if d['step']=='freeze':
            return True
        raise RuntimeError()
    browser.stdin.write(json.dumps(d)+'\n')
    browser.stdin.flush()
    return json.loads(browser.stdout.readline())['value']


def native_view(click=None):
    import pyatspi as at
    text=[]
    buttons=[]
    window=x('getactivewindow')
    calculator=window==find('galculator')
    todo=list(at.Registry.getDesktop(0))
    for _ in range(400):
        if not todo:
            break
        node=todo.pop()
        if not node:
            continue
        role=node.getRoleName()
        if role=='frame' and not node.getState().contains(at.STATE_ACTIVE):
            continue
        if 'password' in role:
            continue
        if node.getState().contains(at.STATE_SHOWING):
            if calculator and role in ('push button','toggle button') and re.fullmatch(r'[0-9+*/=.−-]|AC|CE',node.name):
                buttons.append(node)
            if role in ('text','entry','paragraph'):
                text.append(node.queryText().getText(0,1800))
            elif node.name and role in ('label','icon','table cell','list item'):
                text.append(node.name[:120])
        todo.extend(list(node)[:100])
    if window!=x('getactivewindow'):
        raise RuntimeError()
    if click is not None:
        node=buttons[click['index']]
        if node.name!=click['text'] or not node.queryAction().doAction(0):
            raise RuntimeError()
        return True
    return dict(title=x('getactivewindow','getwindowname'),text='\n'.join(text)[:3000],
                controls=[dict(kind='button',name=node.name) for node in buttons])


def command(d):
    global editor
    op=d['op']
    holder=HOME/'.shared-owner'
    if op=='claim' and ROLE=='shared' and re.fullmatch(r'(main|scout|[a-f0-9-]{36})', d['name']):
        if holder.exists() and holder.read_text()!=d['name']:
            return False
        holder.write_text(d['name'])
        return True
    if op=='release' and ROLE=='shared' and not PAUSED.exists():
        holder.unlink()
        return True
    if op=='state':
        return PAUSED.exists()
    if op=='frame':
        return frame()
    if op=='pause':
        editor = None
        PAUSED.touch()
        browser_command({'step':'freeze'})
        return True
    if op=='resume':
        frame()  # A dead display stays paused.
        PAUSED.unlink(missing_ok=True)
        return True
    if op in ('tabs','activate','selection') and PAUSED.exists() and ROLE!='shared':
        if op=='selection' and x('getactivewindow')!=find('chromium'):
            raise RuntimeError()
        result=browser_command(dict(step=op,tab=d.get('tab'),title=x('getactivewindow','getwindowname')))
        if op=='activate':
            focus('chromium')
        return result
    if op in ('input','checkStep') and PAUSED.exists():
        result=True
        if d.get('teaching') or op=='checkStep':
            try:
                result=teaching(d) if ROLE!='shared' else 'pause'
            except Exception:
                result='pause'
        if op=='input':
            manual(d)
        return result
    if op=='list':
        return files()
    if op=='read':
        return read(d['name'])
    if PAUSED.exists():
        raise PermissionError()
    if op=='automate':
        step=d['step']
        if step=='launch' and d['text'] in ('chromium','mousepad','galculator','thunar','xterm'):
            focus(d['text'])
            return True
        if step=='calculate' and re.fullmatch(r'[0-9+*/(). -]{1,60}',d['text']):
            window=focus('galculator')
            x('key','Escape')
            x('type','--delay','25','--file','-',data=d['text'])
            x('key','Return')
            return True
        if step=='freeze':
            editor=None
            return browser_command(d)
        if step=='navigate':
            focus('chromium')
        if step in ('observe','follow') and x('getactivewindow')!=find('chromium'):
            return native_view(d if step=='follow' else None)

        if d['step']=='editor' and ROLE!='shared':
            window=focus('mousepad')
            x('key','ctrl+n')
            wait(lambda: x('getwindowname',window).startswith('Untitled'))
            time.sleep(.12)
            editor=window
            return True
        if d['step']=='type' and ROLE!='shared':
            if not editor or x('getactivewindow')!=editor or not x('getwindowname',editor).lstrip('*').startswith('Untitled'):
                raise RuntimeError()
            if not 0<len(d['text'])<=64 or re.search(r'[\x00-\x09\x0b-\x1f\x7f]', d['text']):
                raise ValueError()
            x('type','--delay','1','--file','-',data=d['text'])
            return True
        if x('getactivewindow')!=find('chromium'):
            raise RuntimeError()
        d['title']=x('getactivewindow','getwindowname')
        return browser_command(d)
    if op=='publish' and ROLE!='shared' and 0<len(d['text'])<=16000:
        return publish(d['text'])
    if op in ('open','draft') and d['app'] in ('chromium','mousepad'):
        if op=='open':
            focus(d['app'])
        elif 0<len(d['text'])<=1600 and ROLE!='shared':
            draft(d['app'],d['text'])
        else:
            raise ValueError()
        return True
    raise ValueError()


def main():
    AUTH.touch(mode=0o600)
    run('xauth','-q',data='add '+DISPLAY+' . '+secrets.token_hex(16)+'\n')
    launch('Xvfb',DISPLAY,'-screen','0','1024x680x24','-auth',str(AUTH),'-nolisten','tcp','-noreset')
    wait(lambda: run('xdpyinfo',check=False))
    launch('openbox','--sm-disable')
    wait(lambda: 'Openbox' in run('xprop','-root','_OB_VERSION',check=False) or
         'window id #' in run('xprop','-root','_NET_SUPPORTING_WM_CHECK',check=False))
    import pyatspi as at
    at.Registry.getDesktop(0)
    focus('chromium')
    for line in sys.stdin:
        try:
            response={'value':command(json.loads(line))}
        except Exception:
            response={'error':True}
        print(json.dumps(response,separators=(',',':')),flush=True)


if __name__=='__main__':
    signal.signal(signal.SIGTERM,lambda *_:sys.exit(0))
    try:
        main()
    finally:
        # A SIGTERM alone can discard Chromium's pending cookie transaction.
        # Ask the window manager to close browser windows before stopping X.
        try:
            for window in x('search','--onlyvisible','--class','^chromium$',check=False).splitlines():
                run('wmctrl','-i','-c',window,check=False)
            for child in children:
                if child is browser:
                    child.wait(4)
        except (OSError,sp.SubprocessError):
            pass
        for child in reversed(children):
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(3)
                except sp.TimeoutExpired:
                    os.killpg(child.pid,signal.SIGKILL)
