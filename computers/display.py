"""systemd Accept=yes. Read only a fixed role before dropping privileges."""
import os
import pwd
import re
import signal
import stat
import subprocess

signal.alarm(10)
role = bytearray()
while len(role) < 32:
    part = os.read(0, 1)
    if not part:
        raise SystemExit(1)
    if part == b"\n":
        break
    role.extend(part)
signal.alarm(0)
if not re.fullmatch(rb"main|scout|shared|b[0-9a-f]{16}", role):
    raise SystemExit(1)
account = "pai-" + role.decode("ascii")
try:
    user = pwd.getpwnam(account)
except KeyError:
    if not role.startswith(b"b"):
        raise
    subprocess.run(["/usr/sbin/useradd", "-K", "SUB_UID_COUNT=0", "-K", "SUB_GID_COUNT=0",
                    "-K", "HOME_MODE=0700", "--create-home", "--user-group", "--groups",
                    "pai-files", "--shell", "/usr/sbin/nologin", account], check=True)
    user = pwd.getpwnam(account)
home = "/home/" + account
info = os.lstat(home)
if (user.pw_uid < 1000 or user.pw_dir != home or user.pw_shell != "/usr/sbin/nologin"
        or not stat.S_ISDIR(info.st_mode) or info.st_uid != user.pw_uid
        or stat.S_IMODE(info.st_mode) != 0o700):
    raise SystemExit(1)
os.initgroups(account, user.pw_gid)
os.setgid(user.pw_gid)
os.setuid(user.pw_uid)
os.chdir(home)
os.execve("/usr/bin/dbus-run-session", ["dbus-run-session", "--", "/usr/bin/python3", "-I",
          "/opt/personal-ai/screen.py"], {"HOME": home, "USER": account, "LOGNAME": account,
          "LANG": "C.UTF-8", "PATH": "/usr/bin:/bin"})
