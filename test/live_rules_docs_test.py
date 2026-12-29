#!/usr/bin/env python3
"""
What CLAUDE.md and the skills must keep saying about the live systems, whatever the permission rules are:
rule 12 keeps "VPN off" and a clause that names the connector with "main session" and "Ryan's go" (no
hook and no permission rule sees what a connector writes), in a CLAUDE.md of at most 73 lines; and the
VPN check is named where a session reads it - rule 12, the salesforce skill, the live-systems skill.
(Until 2026-12-28 this file also held the live gate's documentation tests; DECISIONS 2026-12-28.)
"""
import os
import re
import unittest

# first: importing helpers.common puts the repository root and tools/ on sys.path
from helpers.common import REPO, flat, md_part, read, sentences

CLAUDE_MD = os.path.join(REPO, "CLAUDE.md")
CLAUDE_MD_LINES = 73        # CLAUDE.md's length on 2026-10-26: no longer than it
# review 1 of PR #154, F3: the connector clause of rule 12 loosened
CONNECTOR_LOOSENED = re.compile(r"\bno longer\b|\bnot\b[^.;]{0,30}\bmain session\b|\bwithout\b[^.;]{0,20}\bRyan\b|n't\b"
                                r"|\bany session\b", re.I)


def statements(text):
    return sentences(text, ends=".;")


class LiveRulesDocs(unittest.TestCase):
    def test_claude_md_rule_12_keeps_the_vpn_and_the_connector_clause(self):
        # F3: the write connector is seen by no hook, so its writes stay main-session only, on Ryan's
        # go - said in rule 12 itself, beside the VPN; CLAUDE.md grows no line for it
        part = md_part(CLAUDE_MD, "## Things Claude gets wrong")
        m = re.search(r"^12\. .*?(?=^13\. |\Z)", part, re.S | re.M)
        self.assertIsNotNone(m, "no rule 12 in CLAUDE.md's Things Claude gets wrong")
        rule = flat(m.group(0))
        self.assertIn("VPN off", rule, f"rule 12 no longer says VPN off: {rule}")
        connector = [s for s in statements(rule) if re.search(r"\bconnectors?\b", s, re.I)]
        self.assertTrue(connector, f"rule 12 has no clause on the connector: {rule}")
        kept = [s for s in connector if re.search(r"\bmain[- ]session\b", s, re.I) and re.search(r"\bRyan['’]s go\b", s)
                and not CONNECTOR_LOOSENED.search(s)]
        self.assertTrue(kept, f"no clause of rule 12 says connector writes are main session only, on Ryan's go: {connector}")
        self.assertLessEqual(len(read(CLAUDE_MD).splitlines()), CLAUDE_MD_LINES, "CLAUDE.md grew")

    # ---- ticket #251: the VPN check a session runs as its own call before any sf command is named where
    # a session reads rule 12 - CLAUDE.md's rule itself (in its 73 lines, test above) and the salesforce
    # and live-systems skills. What they say of it, and of one live command per call and the read paths,
    # is the reviewer's to judge
    def test_rule_12_and_the_salesforce_and_live_systems_skills_name_the_vpn_check(self):
        part = md_part(CLAUDE_MD, "## Things Claude gets wrong")
        m = re.search(r"^12\. .*?(?=^13\. |\Z)", part, re.S | re.M)
        self.assertIsNotNone(m, "no rule 12 in CLAUDE.md's Things Claude gets wrong")
        skills = os.path.join(REPO, ".claude", "skills")
        for where, text in (("CLAUDE.md rule 12", m.group(0)),
                            ("the salesforce skill", read(os.path.join(skills, "salesforce", "SKILL.md"))),
                            ("the live-systems skill", read(os.path.join(skills, "live-systems", "SKILL.md")))):
            with self.subTest(where):
                self.assertTrue("scripts/vpn_check.sh" in text, f"{where} does not name scripts/vpn_check.sh")


if __name__ == "__main__":
    unittest.main(verbosity=1)
