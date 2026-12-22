"""Owner-only broker installed in the dedicated Lima guest. No agent receives Docker access."""
import base64, json, os, pathlib, re, subprocess, sys
from pathlib import Path

def docker(*args, data=None, check=True):
    return subprocess.run(['docker',*args],input=data,stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE,timeout=22,check=check)

def perform(r):
    key=r['key']
    assert re.fullmatch('[a-f0-9]{24}',key)
    box='pai-box-'+key
    base=Path('/var/lib/pai-boxes')
    base.mkdir(mode=0o700,exist_ok=True)
    inputs=base/key
    inputs.mkdir(mode=0o755,exist_ok=True)
    inputs.chmod(0o755)
    op=r['op']
    running=docker('inspect','--format','{{.State.Running}}',box,check=False).stdout.strip()==b'true'
    if op=='reset':
        result=docker('rm','-f',box,check=False)
        if result.returncode and b'No such container' not in result.stderr: raise ValueError()
        for f in inputs.iterdir(): f.unlink()
        inputs.rmdir()
        return {'running':False,'files':[]}
    if op=='start' and not running:
        docker('run','--rm','-d','--name',box,'--network','none','--read-only',
               '--security-opt','no-new-privileges','--cap-drop','ALL','--user','1000:1000',
               '--memory','256m','--memory-swap','256m','--cpus','0.75','--pids-limit','64',
               '--ulimit','nofile=256:256','--log-driver','none','--init',
               '--mount',f'type=bind,src={inputs},dst=/input,readonly',
               '--tmpfs','/work:rw,exec,nosuid,nodev,size=64m,uid=1000,gid=1000',
               '--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=16m',
               '-e','HOME=/work','-e','PATH=/work/packages/usr/bin:/usr/local/bin:/usr/bin:/bin',
               '-w','/work','node:22-bookworm-slim','sleep','infinity')
        running=True
    if op not in ['start','status'] and not running: raise ValueError()
    name=r.get('name','')
    if op in ['upload','download','install','unmount']:
        if not re.fullmatch('[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}',name): raise ValueError()
    if op=='upload':
        data=base64.b64decode(r['data'],validate=True)
        if len(data)>1048576 or len(list(inputs.iterdir()))>=12: raise ValueError()
        with (inputs/name).open('xb') as f: f.write(data)
        (inputs/name).chmod(0o444)
    if op=='unmount': (inputs/name).unlink()
    if op=='download':
        # Read within the sandbox. Never follow a guest-provided path on the host.
        data=docker('exec',box,'/usr/bin/timeout','4','/usr/bin/head','-c','1048577','--','/work/'+name).stdout
        if len(data)>1048576: raise ValueError()
        return {'data':base64.b64encode(data).decode()}
    result={'running':running,'files':sorted(f.name for f in inputs.iterdir())}
    if op in ['run','install']:
        args=['/bin/sh','-c',r.get('command','')]
        if op=='install':
            if not name.endswith('.deb') or not (inputs/name).is_file(): raise ValueError()
            args=['/usr/bin/dpkg-deb','-x','/input/'+name,'/work/packages']
        # Limit the combined output before it crosses the container boundary.
        script='set -o pipefail; /usr/bin/timeout -k 1 10 "$@" 2>&1 | /usr/bin/head -c 32768'
        p=docker('exec',box,'/bin/bash','-c',script,'pai',*args,check=False)
        result.update(output=p.stdout.decode(errors='replace'),code=p.returncode)
    return result

try:
    print(json.dumps(perform(json.load(sys.stdin))))
except Exception:
    print(json.dumps({'error':'Check the sandbox, file name, size and available space. Names must be unique.'}))
