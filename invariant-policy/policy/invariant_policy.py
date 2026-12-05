"""Python client for the INVARIANT Prolog policy engine.

The app calls PolicyEngine.decide(...). This module:
  * starts SWI-Prolog once, with the host-controlled facts file,
  * sends each request as ONE line of JSON (data, never Prolog source),
  * returns a Decision; any problem (timeout, crash, bad reply) is a deny.

There is deliberately no method that runs an arbitrary Prolog query.

Path canonicalization is NOT done here. Sven's canonicalizer must turn the
agent's raw path into a CanonicalTarget first (see INTERFACE.md).
"""
from __future__ import annotations

import json
import queue
import shutil
import subprocess
import threading
from dataclasses import dataclass, field
from pathlib import Path

ENGINE_PL = Path(__file__).with_name("policy_engine.pl")
OPS = {"read", "write", "create", "delete", "rename"}


@dataclass(frozen=True)
class CanonicalTarget:
    """Output contract of the canonicalizer (owned by Sven).

    components: path relative to the workspace root, split into components,
                after resolving '.', '..', separators and Unicode NFC.
    symlink:    True if ANY component on the path is a symlink/junction/
                reparse point.
    ambiguous:  True if the canonicalizer could not decide one meaning
                (e.g. escapes the root, case collision, mixed separators,
                8.3 short names, unresolvable path).
    """
    components: tuple[str, ...]
    symlink: bool
    ambiguous: bool

    def to_json(self) -> dict:
        return {"components": list(self.components),
                "symlink": bool(self.symlink),
                "ambiguous": bool(self.ambiguous)}


@dataclass(frozen=True)
class Decision:
    decision: str                 # "allow" | "deny" | "review_required"
    reasons: list[str] = field(default_factory=list)
    policy_revision: int | str | None = None

    @property
    def allowed(self) -> bool:
        return self.decision == "allow"


def _deny(reason: str) -> Decision:
    return Decision("deny", [reason], None)


class PolicyEngine:
    def __init__(self, facts_file: str | Path, timeout_s: float = 2.0,
                 swipl: str | None = None):
        self.facts_file = str(Path(facts_file).resolve())
        self.timeout_s = timeout_s
        self.swipl = swipl or shutil.which("swipl") or "swipl"
        self._lock = threading.Lock()
        self._proc: subprocess.Popen | None = None
        self._start()

    # -- process management -------------------------------------------------
    def _start(self) -> None:
        self._proc = subprocess.Popen(
            [self.swipl, "-q", "-g", "invariant_policy:main", "-t", "halt",
             str(ENGINE_PL), "--", "--facts", self.facts_file],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, encoding="utf-8", bufsize=1)

    def close(self) -> None:
        p, self._proc = self._proc, None
        if p is None:
            return
        if p.poll() is None:
            p.kill()
        for f in (p.stdin, p.stdout):
            try:
                f.close()
            except Exception:
                pass
        p.wait(timeout=5)

    def reload(self) -> None:
        """Host-only: restart the engine so it re-reads the facts file
        (e.g. after a human revokes an agent or presses stop)."""
        with self._lock:
            self.close()
            self._start()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    # -- the only query ---------------------------------------------------------
    def decide(self, agent: str, workspace: str, op: str,
               target: CanonicalTarget,
               destination: CanonicalTarget | None = None) -> Decision:
        try:
            if op not in OPS or not isinstance(target, CanonicalTarget):
                return _deny("malformed_request")
            req = {"agent": agent, "workspace": workspace, "op": op,
                   "target": target.to_json()}
            if destination is not None:
                if not isinstance(destination, CanonicalTarget):
                    return _deny("malformed_request")
                req["destination"] = destination.to_json()
            line = json.dumps(req, ensure_ascii=False)
            if "\n" in line or "\r" in line:          # json.dumps escapes these; belt and braces
                return _deny("malformed_request")
            with self._lock:
                return self._roundtrip(line)
        except Exception:
            return _deny("engine_error")

    def _roundtrip(self, line: str) -> Decision:
        p = self._proc
        if p is None or p.poll() is not None:
            self._start()
            p = self._proc
        p.stdin.write(line + "\n")
        p.stdin.flush()
        out: queue.Queue = queue.Queue()
        t = threading.Thread(target=lambda: out.put(p.stdout.readline()), daemon=True)
        t.start()
        try:
            reply = out.get(timeout=self.timeout_s)
        except queue.Empty:
            self.close()                               # stuck engine: kill, deny
            return _deny("engine_timeout")
        try:
            data = json.loads(reply)
            d = data["decision"]
            reasons = data["reasons"]
            if d not in ("allow", "deny", "review_required") or not isinstance(reasons, list):
                return _deny("engine_error")
            if d != "allow" and not reasons:
                return _deny("engine_error")
            return Decision(d, [str(r) for r in reasons], data.get("policy_revision"))
        except Exception:
            return _deny("engine_error")


def lexical_split(path: str) -> tuple[str, ...]:
    """Tiny helper for demos and tests ONLY. It does no filesystem checks
    (symlinks, case collisions, NFC). Use Sven's canonicalizer in the app."""
    parts = [p for p in path.replace("\\", "/").split("/") if p not in ("", ".")]
    return tuple(parts)
