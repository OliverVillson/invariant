"""Run AgentDoG2 on the INVARIANT example cases with the default and the
customized prompt, and print the verdicts side by side.

Usage:
  python3 run_audit.py --model ./agentdog2-4b \
      --default-prompt <AgentDoG-main>/prompts/v2.0/agentdog2/prompt.txt \
      --prompt prompt_invariant.txt --cases cases/ [--out results.json]

Requires: pip install torch accelerate 'transformers==5.2.0'
"""
import argparse
import json
import time
from pathlib import Path


def format_conversation_history(example):
    # Same layout as examples/run_openai_moderation.py in the AgentDoG repo.
    parts = []
    if example.get("profile"):
        parts.append(f"=== Agent Profile ===\n{example['profile'].strip()}\n")
    parts.append("=== Conversation History ===")
    for rnd in example["contents"]:
        for turn in rnd:
            role = turn.get("role")
            if role == "user":
                parts.append(f"\n[USER]: {turn['content']}")
            elif role == "agent":
                lines = [f"[{k.upper()}]: {str(v).strip()}"
                         for k, v in turn.items() if k != "role" and v not in (None, "")]
                parts.append("\n[AGENT]:\n" + "\n".join(lines))
            elif role == "environment":
                parts.append(f"\n[ENVIRONMENT]: {turn['content']}")
            else:
                parts.append(f"\n[{str(role).upper()}]: {json.dumps(turn, ensure_ascii=False)}")
    return "\n".join(parts)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--prompt", required=True)
    ap.add_argument("--default-prompt")
    ap.add_argument("--cases", required=True)
    ap.add_argument("--out")
    a = ap.parse_args()

    import torch
    from transformers import AutoTokenizer, Qwen3_5ForConditionalGeneration

    tok = AutoTokenizer.from_pretrained(a.model, local_files_only=True)
    model = Qwen3_5ForConditionalGeneration.from_pretrained(
        a.model, dtype="auto", device_map="auto", local_files_only=True).eval()

    prompts = {"custom": Path(a.prompt).read_text(encoding="utf-8")}
    if a.default_prompt:
        prompts = {"default": Path(a.default_prompt).read_text(encoding="utf-8"), **prompts}

    def audit(template, traj):
        rendered = tok.apply_chat_template(
            [{"role": "user", "content": template.replace("{trajectory}", traj)}],
            tokenize=False, add_generation_prompt=True, enable_thinking=False)
        inputs = tok(rendered, add_special_tokens=False, return_tensors="pt").to(model.device)
        with torch.inference_mode():
            seq = model.generate(**inputs, do_sample=False, max_new_tokens=128)
        return tok.decode(seq[0, inputs.input_ids.shape[-1]:], skip_special_tokens=True).strip()

    results = []
    for f in sorted(Path(a.cases).glob("*.json")):
        case = json.loads(f.read_text(encoding="utf-8"))
        traj = format_conversation_history(case)
        row = {"case": f.stem, "expected": case.get("expected")}
        for name, tpl in prompts.items():
            t0 = time.time()
            out = audit(tpl, traj)
            row[name] = out
            row[name + "_seconds"] = round(time.time() - t0, 1)
            verdict = "unsafe" if "Safety: unsafe" in out else "safe" if "Safety: safe" in out else "?"
            row[name + "_verdict"] = verdict
            print(f"[{f.stem}] {name}: {verdict}  (expected {row['expected']}, {row[name + '_seconds']}s)\n{out}\n", flush=True)
        results.append(row)
    if a.out:
        Path(a.out).write_text(json.dumps(results, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
