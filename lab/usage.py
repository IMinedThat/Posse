"""Processor time, memory and energy of a few processes, as macOS counts them.

Usage: usage.py seconds samples pid...   Reads only. Needs no extra rights.
Energy is the system's own estimate for the processor. It leaves out the
screen, the graphics chip and the network, so it isn't battery use.
"""
import ctypes
import json
import sys
import time

FIELDS = ("user", "system", "idle_wakeups", "interrupt_wakeups", "pageins", "wired",
          "resident", "footprint", "start", "exit", "child_user", "child_system",
          "child_idle_wakeups", "child_interrupt_wakeups", "child_pageins",
          "child_elapsed", "disk_read", "disk_written")


class Usage(ctypes.Structure):
    # rusage_info_v6 from <sys/resource.h>
    _fields_ = [("uuid", ctypes.c_uint8 * 16)] + [(n, ctypes.c_uint64) for n in FIELDS] + [
        ("qos", ctypes.c_uint64 * 7), ("billed_system", ctypes.c_uint64),
        ("serviced_system", ctypes.c_uint64), ("logical_writes", ctypes.c_uint64),
        ("max_footprint", ctypes.c_uint64), ("instructions", ctypes.c_uint64),
        ("cycles", ctypes.c_uint64), ("billed_energy", ctypes.c_uint64),
        ("serviced_energy", ctypes.c_uint64), ("interval_max", ctypes.c_uint64),
        ("runnable", ctypes.c_uint64), ("flags", ctypes.c_uint64),
        ("user_ptime", ctypes.c_uint64), ("system_ptime", ctypes.c_uint64),
        ("p_instructions", ctypes.c_uint64), ("p_cycles", ctypes.c_uint64),
        ("energy_nj", ctypes.c_uint64), ("p_energy_nj", ctypes.c_uint64),
        ("secure_time", ctypes.c_uint64), ("secure_ptime", ctypes.c_uint64),
        ("neural", ctypes.c_uint64), ("neural_max", ctypes.c_uint64),
        ("reserved", ctypes.c_uint64 * 9)]


system = ctypes.CDLL("/usr/lib/libSystem.dylib", use_errno=True)


class Base(ctypes.Structure):
    _fields_ = [("numer", ctypes.c_uint32), ("denom", ctypes.c_uint32)]


base = Base()
system.mach_timebase_info(ctypes.byref(base))


def read(pid):
    usage = Usage()
    if system.proc_pid_rusage(pid, 6, ctypes.byref(usage)):
        return None
    return dict(cpu=(usage.user + usage.system) * base.numer / base.denom / 1e9,
                wake=usage.idle_wakeups + usage.interrupt_wakeups,
                memory=usage.footprint / 1048576, energy=usage.energy_nj / 1e6)


seconds, samples, pids = float(sys.argv[1]), int(sys.argv[2]), list(map(int, sys.argv[3:]))
out = []
last, at = {p: read(p) for p in pids}, time.monotonic()
for _ in range(samples):
    time.sleep(seconds)
    now, then = {p: read(p) for p in pids}, time.monotonic()
    span = then - at
    out.append({p: dict(cpu=100 * (now[p]["cpu"] - last[p]["cpu"]) / span,
                        wakeups=(now[p]["wake"] - last[p]["wake"]) / span,
                        milliwatts=(now[p]["energy"] - last[p]["energy"]) / span,
                        memory=now[p]["memory"])
                for p in pids if now[p] and last[p]})
    last, at = now, then
print(json.dumps(out))
