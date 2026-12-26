"""Looks after one bot's home inside the private Linux guest. Sent there for
each request and run as root, like screen.py is for a display. It never runs on
the Mac except in checks, which name their own disposable folders.

Anything inside a home is written by that bot, so root never packs, unpacks or
follows it. Only the account itself reads and writes its files."""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess as sp
import sys
import time
import zlib

CHECK = len(sys.argv) == 3
if not CHECK and (sys.argv != ['-c'] or sys.platform != 'linux' or os.getuid() != 0):
    raise SystemExit(1)
HOMES = Path(sys.argv[1] if CHECK else '/home')
STORE = Path(sys.argv[2] if CHECK else '/var/lib/pai-snapshots')
KEEP = 5       # saved by a person
SPARE = 2      # saved by Posse before a restore or reset
LARGEST = 4 * 1024**3
ROOM = 64 * 1024**2 if CHECK else 1024**3
# What belongs to a running display, and what a browser downloads again.
LEFT_OUT = ['./.screen-lock', './.screen-auth', './.manual', './.shared-owner', './.cache',
            './browser/*/Cache', './browser/*/Code Cache', './browser/*/GPUCache']


class Problem(Exception):
    pass


def owner(account):
    if CHECK:
        return os.getuid(), os.getgid()
    import pwd
    try:
        user = pwd.getpwnam(account)
    except KeyError:
        return None
    if user.pw_uid < 1000 or user.pw_dir != '/home/'+account:
        raise Problem('unsafe')
    return user.pw_uid, user.pw_gid


def as_account(account, *args):
    return list(args) if CHECK else ['runuser', '-u', account, '--', *args]


def sound(path, uid):
    """A real folder that belongs to the account and nobody else can read."""
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != uid or stat.S_IMODE(info.st_mode) != 0o700:
        raise Problem('unsafe')
    return True


class Home:
    def __init__(self, account):
        if not re.fullmatch(r'pai(-test|-preview)?-(main|scout|b[a-f0-9]{16})', account):
            raise Problem('unsafe')
        self.account = account
        self.path = HOMES/account
        self.next = HOMES/('.'+account+'-next')
        self.old = HOMES/('.'+account+'-old')
        self.saved = STORE/account
        self.ids = owner(account)

    def recover(self):
        """Finish or undo what a power cut left between two renames."""
        if not self.ids:
            return
        for path in (self.path, self.next, self.old):
            sound(path, self.ids[0])
        if not os.path.lexists(self.path) and self.old.exists():
            self.old.rename(self.path)
        for left in (self.next, self.old):
            if left.exists():
                shutil.rmtree(left)
        for part in self.saved.glob('*.part'):
            part.unlink()

    def screen_lock(self, home, seconds=0):
        """The lock a running display holds. Whoever has it owns the home."""
        fd = os.open(home/'.screen-lock', os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            os.close(fd)
            raise Problem('unsafe')
        info = os.fstat(fd)
        if info.st_nlink != 1 or info.st_uid not in (os.getuid(), self.ids[0]):
            os.close(fd)
            raise Problem('unsafe')
        os.fchown(fd, *self.ids)
        until = time.monotonic()+seconds
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return fd
            except OSError:
                if time.monotonic() >= until:
                    os.close(fd)
                    raise Problem('running')
                time.sleep(.2)

    def quiet(self):
        """Nothing of this bot is running and nobody left the screen paused."""
        lock = self.screen_lock(self.path, 1 if CHECK else 20)
        if os.path.lexists(self.path/'.manual'):
            os.close(lock)
            raise Problem('paused')
        if not CHECK:
            for _ in range(20):
                if sp.run(['pgrep', '-u', str(self.ids[0])], stdout=sp.DEVNULL).returncode == 1:
                    break
                time.sleep(.2)
            else:
                os.close(lock)
                raise Problem('running')
        return lock

    def size(self):
        out = sp.run(as_account(self.account, 'du', '-sk', str(self.path)), stdin=sp.DEVNULL,
                     stdout=sp.PIPE, stderr=sp.DEVNULL, text=True, timeout=60).stdout
        return int(out.split()[0])*1024 if out.strip() else 0

    def snapshots(self):
        found = []
        for note in self.saved.glob('*.json'):
            with contextlib.suppress(ValueError, KeyError, OSError):
                data = json.loads(note.read_text())
                if note.with_suffix('.pack').is_file() and data['id'] == note.stem:
                    found.append(data)
        return sorted(found, key=lambda s: s['created'], reverse=True)

    def forget(self, id):
        # The note goes first, so a half-deleted snapshot is never offered.
        (self.saved/(id+'.json')).unlink(missing_ok=True)
        (self.saved/(id+'.pack')).unlink(missing_ok=True)

    def save(self, name, auto=False):
        mine = [s for s in self.snapshots() if s['auto'] == auto]
        if not auto and len(mine) >= KEEP:
            raise Problem('full')
        if shutil.disk_usage(STORE).free < self.size()+ROOM:
            raise Problem('space')
        id = secrets.token_hex(8)
        part = self.saved/(id+'.part')
        pack = zlib.compressobj(1, wbits=31)
        digest = hashlib.sha256()
        total = 0
        args = ['tar', '-C', str(self.path)]
        for what in LEFT_OUT:
            args += ['--exclude', what]
        tar = sp.Popen(as_account(self.account, *args, '-cf', '-', '.'),
                       stdin=sp.DEVNULL, stdout=sp.PIPE, stderr=sp.DEVNULL)
        try:
            with part.open('xb') as out:
                def put(data):
                    digest.update(data)
                    out.write(data)
                while chunk := tar.stdout.read(1 << 20):
                    total += len(chunk)
                    if total > LARGEST:
                        raise Problem('large')
                    put(pack.compress(chunk))
                put(pack.flush())
                out.flush()
                os.fsync(out.fileno())
            if tar.wait(30):
                raise Problem('failed')
            data = dict(id=id, name=name, created=int(time.time()*1000), auto=auto,
                        size=part.stat().st_size, sha256=digest.hexdigest())
            part.rename(self.saved/(id+'.pack'))
            note = self.saved/(id+'.json.part')
            note.write_text(json.dumps(data))
            note.rename(self.saved/(id+'.json'))
        except BaseException:
            tar.kill()
            part.unlink(missing_ok=True)
            raise
        if auto:
            for old in mine[SPARE-1:]:
                self.forget(old['id'])
        return data

    def stage(self):
        self.next.mkdir(mode=0o700)
        os.chown(self.next, *self.ids)
        self.next.chmod(0o700)

    def unpack(self, snapshot):
        """Prove the copy is whole before a single file of the home changes."""
        source = self.saved/(snapshot['id']+'.pack')
        digest = hashlib.sha256()
        with source.open('rb') as data:
            while chunk := data.read(1 << 20):
                digest.update(chunk)
        if digest.hexdigest() != snapshot['sha256']:
            raise Problem('damaged')
        self.stage()
        tar = sp.Popen(as_account(self.account, 'tar', '-C', str(self.next), '-xf', '-'),
                       stdin=sp.PIPE, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
        try:
            unpack = zlib.decompressobj(wbits=31)
            with source.open('rb') as data:
                while chunk := data.read(1 << 20):
                    while chunk:
                        tar.stdin.write(unpack.decompress(chunk, 1 << 22))
                        chunk = unpack.unconsumed_tail
            tar.stdin.write(unpack.flush())
            tar.stdin.close()
            if tar.wait(120):
                raise Problem('failed')
        except OSError:
            raise Problem('failed')
        finally:
            if tar.poll() is None:
                tar.kill()
                tar.wait()
        self.next.chmod(0o700)

    def swap(self):
        # A display that starts now has to wait for this lock, not the old one.
        lock = self.screen_lock(self.next)
        self.path.rename(self.old)
        try:
            self.next.rename(self.path)
        except OSError:
            self.old.rename(self.path)
            os.close(lock)
            raise
        try:
            shutil.rmtree(self.old)
        except OSError:
            os.close(lock)
            raise Problem('leftover')
        return lock


def about():
    if CHECK:
        return dict(free=shutil.disk_usage(STORE).free)
    result = {}
    with contextlib.suppress(OSError):
        found = re.search(r'^PRETTY_NAME="?([^"\n]{1,80})', Path('/etc/os-release').read_text(), re.M)
        result['system'] = found and found[1]
    with contextlib.suppress(OSError, sp.SubprocessError):
        version = sp.run(['dpkg-query', '-W', '-f', '${Version}', 'chromium'], stdin=sp.DEVNULL,
                         stdout=sp.PIPE, stderr=sp.DEVNULL, text=True, timeout=10).stdout
        result['browser'] = re.split(r'[-~+]', version)[0][:40] or None
    with contextlib.suppress(OSError, ValueError):
        result['updates'] = json.loads((STORE/'updates.json').read_text())
    result['free'] = shutil.disk_usage(STORE).free
    return result


def check_updates():
    """Look only. Nothing is installed."""
    if CHECK:
        raise Problem("updates")
    env = dict(os.environ, LC_ALL='C', DEBIAN_FRONTEND='noninteractive')
    def apt(*args):
        done = sp.run(['apt-get', *args], env=env, stdin=sp.DEVNULL, stdout=sp.PIPE,
                      stderr=sp.DEVNULL, text=True, timeout=150)
        if done.returncode:
            raise Problem('updates')
        return done.stdout
    try:
        apt('-qq', '-o', 'APT::Update::Error-Mode=any', 'update')
        waiting = [line for line in apt('-s', 'dist-upgrade').splitlines() if line.startswith('Inst ')]
    except (OSError, sp.SubprocessError):
        raise Problem('updates')
    data = dict(checked=int(time.time()*1000), count=len(waiting),
                security=sum('Debian-Security' in line for line in waiting),
                browser=any(line.startswith('Inst chromium ') for line in waiting))
    part = STORE/(secrets.token_hex(8)+'.part')
    part.write_text(json.dumps(data))
    part.rename(STORE/'updates.json')


def shown(home, made):
    if not made:
        return dict(exists=False, snapshots=[], about=about())
    return dict(exists=True, size=home.size(), about=about(),
                snapshots=[{k: s[k] for k in ('id', 'name', 'created', 'auto', 'size')}
                           for s in home.snapshots()])


def perform(r):
    if CHECK and not r['account'].startswith('pai-test-'):
        raise Problem('unsafe')
    home = Home(r['account'])
    os.umask(0o077)
    STORE.mkdir(mode=0o700, exist_ok=True)
    sound(STORE, os.getuid())
    home.saved.mkdir(mode=0o700, exist_ok=True)
    sound(home.saved, os.getuid())
    with (home.saved/'.lock').open('w') as turn:
        try:
            fcntl.flock(turn, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise Problem('busy')
        home.recover()
        made = bool(home.ids) and sound(home.path, home.ids[0])
        op = r['op']
        if op == 'updates':
            check_updates()
        elif op == 'delete':
            if not re.fullmatch('[a-f0-9]{16}', r['id']):
                raise Problem('missing')
            home.forget(r['id'])
        elif op in ('save', 'restore', 'reset', 'erase'):
            if not made:
                raise Problem('missing')
            snapshot = None
            if op == 'restore':
                snapshot = next((s for s in home.snapshots() if s['id'] == r['id']), None)
                if not snapshot:
                    raise Problem('missing')
            locks = [home.quiet()]
            try:
                if op == 'save':
                    home.save(r['name'])
                elif op == 'restore':
                    # Both copies are complete before anything is replaced.
                    home.unpack(snapshot)
                    home.save('Before restore', auto=True)
                    locks.append(home.swap())
                elif op == 'reset':
                    home.save('Before reset', auto=True)
                    home.stage()
                    locks.append(home.swap())
                else:
                    home.stage()
                    locks.append(home.swap())
                    for pattern in ('*.json', '*.pack'):
                        for left in home.saved.glob(pattern):
                            left.unlink()
            finally:
                for lock in locks:
                    os.close(lock)
                if home.next.exists():
                    shutil.rmtree(home.next)
        elif op != 'show':
            raise Problem('unsafe')
        return shown(home, made)


if __name__ == '__main__':
    try:
        print(json.dumps(perform(json.load(sys.stdin))))
    except Problem as e:
        print(json.dumps({'problem': str(e)}))
    except Exception:
        print(json.dumps({'problem': 'failed'}))
