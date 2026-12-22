"""One private streaming generation. No HTTP listener or external inference."""
import json
import sys
from mlx_lm import load, stream_generate
from mlx_lm.sample_utils import make_sampler

model, tokenizer = load(sys.argv[1])
messages = json.load(sys.stdin)
tokens = tokenizer.apply_chat_template(messages, add_generation_prompt=True)
for chunk in stream_generate(model, tokenizer, prompt=tokens, max_tokens=384,
                             sampler=make_sampler(temp=0)):
    if chunk.text:
        print(json.dumps(chunk.text), flush=True)
print(json.dumps(dict(input=chunk.prompt_tokens, output=chunk.generation_tokens,
                      cached=0, truncated=chunk.finish_reason == "length")), flush=True)
