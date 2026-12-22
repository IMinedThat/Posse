"""CPU-only Qwen runner in the Linux Compose workspace."""
import json
import sys
from llama_cpp import Llama, llama_model_get_vocab, llama_vocab_is_eog


class MeteredLlama(Llama):
    # Streaming chat responses in llama-cpp-python 0.3.16 omit usage. Count the
    # actual template tokens and generated IDs, excluding end-of-generation.
    def generate(self, tokens, *args, **kwargs):
        self.input_count = len(tokens)
        self.output_count = 0
        vocab = llama_model_get_vocab(self.model)
        for token in super().generate(tokens, *args, **kwargs):
            if not llama_vocab_is_eog(vocab, token):
                self.output_count += 1
            yield token


def stream(model, messages, limit=384):
    # Preserve the system prompt and current message when older turns do not fit.
    messages = list(messages)
    while len(messages) > 3 and sum(len(model.tokenize(m["content"].encode())) + 12
                                    for m in messages) > 3600:
        del messages[1:3]
    finish = None
    for chunk in model.create_chat_completion(messages=messages, temperature=0,
                                              max_tokens=limit, stream=True):
        choice = chunk["choices"][0]
        text = choice["delta"].get("content")
        if text:
            yield text
        if choice.get("finish_reason"):
            finish = choice["finish_reason"]
    if finish not in ("stop", "length"):
        raise RuntimeError("Incomplete local response")
    yield dict(input=model.input_count, output=model.output_count, cached=0,
               truncated=finish == "length")


if __name__ == "__main__":
    model = MeteredLlama(model_path=sys.argv[1], n_ctx=4096, n_threads=2, verbose=False,
                         chat_format="chatml")
    for value in stream(model, json.load(sys.stdin)):
        print(json.dumps(value), flush=True)
