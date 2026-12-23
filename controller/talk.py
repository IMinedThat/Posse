"""Keeps one local model ready during a voice call, so answers start quickly.

Reads one JSON request per line and streams the answer back. No HTTP listener
or external inference. Closing standard input ends it.
"""
import json
import sys
import threading
from queue import Queue
from mlx_lm import load, stream_generate
from mlx_lm.sample_utils import make_sampler

model, tokenizer = load(sys.argv[1])
work = Queue()
stopped = set()


def listen():
    for line in sys.stdin:
        request = json.loads(line)
        if "stop" in request:
            stopped.add(request["stop"])
        else:
            work.put(request)
    work.put(None)


def say(**value):
    print(json.dumps(value), flush=True)


threading.Thread(target=listen, daemon=True).start()
say(ready=True)
while (request := work.get()) is not None:
    name = request["id"]
    tokens = tokenizer.apply_chat_template(request["messages"], add_generation_prompt=True)
    for chunk in stream_generate(model, tokenizer, prompt=tokens, max_tokens=request["limit"],
                                 sampler=make_sampler(temp=0)):
        if name in stopped:
            break
        if chunk.text:
            say(id=name, text=chunk.text)
    stopped.discard(name)
    say(id=name, done=True)
