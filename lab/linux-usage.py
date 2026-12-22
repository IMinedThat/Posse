"""Check the real streaming runner against llama.cpp's nonstreaming counters."""
import runpy
import sys
from unittest import TestCase

runner = runpy.run_path("controller/linux.py")
check = TestCase()
model = runner["MeteredLlama"](model_path=sys.argv[1], n_ctx=4096, n_threads=2,
                              verbose=False, chat_format="chatml")
system = {"role": "system", "content": "Answer concisely."}
for text, limit in [("Say hello.", 80), ("Count to one hundred.", 2),
                    ("Translate good morning to Spanish.", 80)]:
    messages = [system, {"role": "user", "content": text}]
    parts = list(runner["stream"](model, messages, limit))
    actual = parts.pop()
    full = model.create_chat_completion(messages=messages, temperature=0,
                                        max_tokens=limit, stream=False)
    usage = full["usage"]
    check.assertEqual("".join(parts), full["choices"][0]["message"]["content"])
    check.assertEqual(actual["input"], usage["prompt_tokens"])
    check.assertEqual(actual["output"], usage["completion_tokens"])
    check.assertEqual(actual["cached"], 0)
    check.assertEqual(actual["truncated"], limit == 2)
    print("Matched", actual)
