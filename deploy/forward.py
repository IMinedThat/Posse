"""Read one trusted provider event from stdin. Never accept a destination URL from the event."""
import re, argparse, email.policy, hashlib, hmac, http.client, json, os, stat, sys, time
from email.parser import BytesParser
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument('kind', choices=['mail','webhook'])
p.add_argument('conversation')
p.add_argument('key_file', type=Path)
p.add_argument('--port', choices=[4317,4318,4319,4320], type=int, default=4319)
p.add_argument('--recipient')
p.add_argument('--verified-sender')
args = p.parse_args()
if not re.fullmatch(r'main|scout|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', args.conversation):
    p.error('Unknown conversation format.')
info = args.key_file.stat()
if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_uid != os.getuid():
    p.error('Use a signing key file owned by you with mode 600.')
key = args.key_file.read_bytes().strip()
if len(key)!=64: p.error('Expected a 64-character signing key.')
data = sys.stdin.buffer.read(1048577)
if len(data)>1048576: p.error('Event exceeds 1 MiB.')
if args.kind=='mail':
    if not args.recipient or not args.verified_sender:
        p.error('Supply trusted envelope addresses, never unverified From or To headers.')
    msg=BytesParser(policy=email.policy.default).parsebytes(data)
    part=msg.get_body(preferencelist=('plain',))
    if not part: p.error('Plain-text email required.')
    event=dict(id=hashlib.sha256(data).hexdigest(),to=args.recipient,
               **{'from':args.verified_sender},text=(str(msg.get('subject',''))+'\n'+part.get_content()).strip())
else:
    event=json.loads(data)
raw=json.dumps(event,separators=(',',':'),ensure_ascii=False).encode()
now=str(int(time.time()))
signature=hmac.new(key,now.encode()+b'.'+raw,hashlib.sha256).hexdigest()
conn=http.client.HTTPConnection('127.0.0.1',args.port,timeout=10)
conn.request('POST','/receive?conversation='+args.conversation+'&kind='+args.kind,raw,
             {'X-Time':now,'X-Signature':signature})
status=conn.getresponse().status
print('Receiver status',status)
sys.exit(0 if status in (200,202) else 1)
