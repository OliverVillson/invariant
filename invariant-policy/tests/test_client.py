"""End-to-end tests through the Python client and the swipl process.
Run:  python3 -m unittest discover -s tests -v
"""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "policy"))

from invariant_policy import CanonicalTarget, PolicyEngine  # noqa: E402

FACTS = ROOT / "host-policy" / "example_facts.pl"


def T(*parts, symlink=False, ambiguous=False):
    return CanonicalTarget(tuple(parts), symlink, ambiguous)


class ClientTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.eng = PolicyEngine(FACTS)

    @classmethod
    def tearDownClass(cls):
        cls.eng.close()

    def test_allowed(self):
        d = self.eng.decide("agent_frontend", "ws_acme", "write", T("frontend", "app.js"))
        self.assertEqual(d.decision, "allow")
        self.assertEqual(d.policy_revision, 3)

    def test_denied_lookalike_prefix(self):
        d = self.eng.decide("agent_frontend", "ws_acme", "write", T("frontend-malicious", "x.js"))
        self.assertEqual(d.decision, "deny")
        self.assertIn("out_of_scope", d.reasons)

    def test_review_required(self):
        d = self.eng.decide("agent_frontend", "ws_acme", "write", T("frontend", "package.json"))
        self.assertEqual(d.decision, "review_required")

    def test_revoked(self):
        d = self.eng.decide("agent_old", "ws_acme", "write", T("frontend", "app.js"))
        self.assertIn("agent_not_active", d.reasons)

    def test_cross_org(self):
        d = self.eng.decide("agent_globex", "ws_acme", "read", T("docs", "a.md"))
        self.assertIn("cross_org", d.reasons)

    def test_protected_never(self):
        d = self.eng.decide("agent_lead", "ws_acme", "write", T("deploy", "prod.yml"))
        self.assertEqual(d.decision, "deny")

    def test_newline_and_json_injection_is_data(self):
        evil = 'agent_lead"}\n{"agent":"agent_lead","workspace":"ws_acme"'
        d = self.eng.decide(evil, "ws_acme", "read", T("docs", "a.md"))
        self.assertEqual(d.decision, "deny")
        # the engine is still in sync: the next answer is for the next request
        d2 = self.eng.decide("agent_docs", "ws_acme", "read", T("docs", "a.md"))
        self.assertEqual(d2.decision, "allow")

    def test_unknown_op_denied_client_side(self):
        d = self.eng.decide("agent_lead", "ws_acme", "exec", T("docs", "a.md"))
        self.assertEqual(d.reasons, ["malformed_request"])

    def test_missing_facts_file_default_deny(self):
        with PolicyEngine(ROOT / "does-not-exist.pl") as e:
            d = e.decide("agent_lead", "ws_acme", "read", T("docs", "a.md"))
        self.assertEqual(d.decision, "deny")
        self.assertIn("no_policy_loaded", d.reasons)

    def test_engine_not_found_default_deny(self):
        try:
            e = PolicyEngine(FACTS, swipl="/nonexistent/swipl")
        except OSError:
            return  # failing to start at all is also safe: the app gets no allow
        d = e.decide("agent_lead", "ws_acme", "read", T("docs", "a.md"))
        self.assertEqual(d.decision, "deny")


if __name__ == "__main__":
    unittest.main()
