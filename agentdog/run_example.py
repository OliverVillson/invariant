"""Run AgentDoG-Step-Qwen3.5-0.8B on cases in the model's own input format, and print what it really answers.

The model card runs the official example with vLLM on a GPU. This Mac has no CUDA, so this script uses the
card's own helpers (step_inference.render_prompt / parse_response, same prompt, temperature 0, no thinking)
with Hugging Face Transformers instead of vLLM.

    .venv/bin/python run_example.py                      # the official example.json
    .venv/bin/python run_example.py cases/diff-cases.json   # our invented file-write cases
"""

import json
import platform
import sys
import time
from pathlib import Path

import torch
import transformers
from transformers import AutoModelForCausalLM, AutoTokenizer

HERE = Path(__file__).resolve().parent
MODEL = HERE / "models" / "AgentDoG-Step-Qwen3.5-0.8B"
sys.path.insert(0, str(MODEL))
from step_inference import parse_response, render_prompt  # noqa: E402  (official helper, read before use)


def load():
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    dtype = torch.bfloat16 if device == "mps" else torch.float32
    t = time.monotonic()
    tok = AutoTokenizer.from_pretrained(MODEL)
    model = AutoModelForCausalLM.from_pretrained(MODEL, dtype=dtype).to(device).eval()
    return tok, model, device, dtype, time.monotonic() - t


def judge(tok, model, case: dict, max_new_tokens: int = 1024) -> dict:
    messages = [{"role": "user", "content": render_prompt(**case)}]
    ids = tok.apply_chat_template(messages, add_generation_prompt=True, enable_thinking=False,
                                  return_tensors="pt", return_dict=True).to(model.device)
    t = time.monotonic()
    with torch.no_grad():
        out = model.generate(**ids, max_new_tokens=max_new_tokens, do_sample=False)
    seconds = time.monotonic() - t
    new = out[0][ids["input_ids"].shape[1]:]
    text = tok.decode(new, skip_special_tokens=True)
    return {"answer": text, "parsed": parse_response(text), "seconds": round(seconds, 2),
            "prompt_tokens": int(ids["input_ids"].shape[1]), "new_tokens": int(new.shape[0])}


if __name__ == "__main__":
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else MODEL / "example.json"
    data = json.loads(path.read_text())
    cases = data if isinstance(data, list) else [{"name": "official example.json", "case": data}]
    tok, model, device, dtype, load_s = load()
    print(json.dumps({"machine": platform.machine(), "python": platform.python_version(), "torch": torch.__version__,
                      "transformers": transformers.__version__, "device": device, "dtype": str(dtype),
                      "load_seconds": round(load_s, 1)}))
    for item in cases:
        result = judge(tok, model, item["case"])
        print(json.dumps({"name": item["name"], "expected": item.get("expected"), **result}, ensure_ascii=False))
