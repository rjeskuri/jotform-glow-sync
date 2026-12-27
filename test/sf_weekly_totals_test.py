#!/usr/bin/env python3
"""
WeekTotalsDocs (ticket #274, epic #68; Ryan, 2026-12-07): D1's weekly table and its report "GLOW Club Each Week" show
the week totals (`Week_1_Total__c` to `Week_5_Total__c`) in place of each week's first entry (`Week_1__c` to
`Week_5__c`); the five totals add a week's entries (vi) and (vii) too; the interactive dashboard's weekly tile reads
the totals. Deployed 2026-12-07 (deploy 0Afj20000008qXhCAI) and read back.

Salesforce metadata is not in git, so what this repository holds is the docs: the plan, the RUNBOOK's two sections and
a DECISIONS entry. The ids and figures here are the rollout's record (the ticket's comment of 2026-12-07), not read
from the docs under test. The wording is free: each fact is looked for as a claim, not denied and not history.
"""
import glob
import os
import re
import sys
import unittest

# first: importing helpers.common puts the repository root and tools/ on sys.path
from helpers.common import REPO, flat, read, sentences
# the modules, not their classes: their TestCases run once, in their own module
import sf_monthly_dashboards_test as dash
import sf_us_monthly_totals_test as us


class WeekTotalsDocs(unittest.TestCase):
    longMessage = False         # the messages say what to fix
    DAY, DEPLOY_ID, COPY_ID = "2026-12-07", "0Afj20000008qXhCAI", "00Oj2000000L7BNEA0"
    FOLDER = "data/sf_weekly_totals_2026-12-07/"
    SUMS = {2026: (51800, 52694), 2025: (65378, 66352)}     # Monthly Max summed, before and after
    FIVE = {f"Week_{n}_Total__c" for n in range(1, 6)}
    # the signals' answers over the old columns (2026-10-24)
    OLD_ANSWER = re.compile(r"\b36 records\b|\b2,428\b|\b60, 61, 60, 25\b")
    T274 = re.compile(r"(?<![\w#])#274\b")

    _N = r"(?:[1-5Nn]|<\w+>)"
    TOTAL_FIELD = re.compile(rf"Week_{_N}_Total__c")
    COLUMNS = re.compile(r"Week_1_Total__c\b[^|]*?Week_5_Total__c")
    OLD_WEEKS = re.compile(rf"Week_{_N}__c(?:\W{{1,8}}(?:(?:to|and|through)\W{{1,3}})?Week_{_N}__c)*")
    VI = re.compile(rf"Week_{_N}_attended_vi__c")
    VII = re.compile(rf"Week_{_N}_attended_vii__c")
    FIRST_ENTRY = re.compile(r"(?i)\bfirst\s+entr|\b(entry|session)\s+\(i\)")
    SHOWN = re.compile(r"(?i)\b(item\s+4|tables?|columns?|show\w*|sum\w*|reads?)\b")
    BACK = re.compile(r"(?i)(?<!read )\bback\b")
    SEVEN = re.compile(r"(?i)\b(seven|7)\s+(\w+\s+){0,2}?(entries|sessions|counts)\b|"
                       r"\(?\bi\)?\s*(to|through|-|–)\s*\(?vii\b")
    ADDS = re.compile(r"(?i)\b(add(s|ed|ing)?|sum(s|med)?|plus)\b|\s\+\s")
    LEFT_OUT = re.compile(r"(?i)\b(until|before)\s+#274\b.*\b(left|leaving|without|missed)\b")
    MONTHLY_MAX = re.compile(r"Monthly_Total__c|\bMonthly Max\b")
    LARGEST = re.compile(r"(?i)\b(largest|highest|biggest|greatest|maximum)\b[^.;]*\bweek")
    NOT_SUM = re.compile(r"(?i)\b(not|never|no|nor|rather than|instead of)\b[^.;]{0,30}?\b(sum|add)(s|med|ed|ing)?\b")
    EACH_WEEK = re.compile(r"\bGLOW Club Each Week\b|00ORP000005ufOz")
    D1 = re.compile(r"\bD1\b|01ZRP000006iWqL|(?i:\bdashboard\b)")
    FRESH = re.compile(r"(?i)\bfresh\s+retriev")
    PUT_BACK = re.compile(r"(?i)\b(put|edit|set|chang|add|turn)\w*\b[^.;]{0,90}?\bback\b")
    NO_COPY = re.compile(r"(?i)\bno\s+([\w-]+\s+){0,2}?copy\b|\bwithout\s+a\s+copy\b|\brefus\w*|"
                         r"\b(not|never|cannot)\s+(be\s+)?(copy|copied)\b")
    ORDER = re.compile(r"(?<![\w#])#274\b.*?(?<![\w#])#270\b.*?(?<![\w#])#267\b.*?(?<![\w#])#209\b")
    # a person where a request or a review is credited: "review (<Name>, Nov 6", "<Name>'s comment", "<Name> (GLOW)"
    _NAME = (r"(?!(?:Ryan|Claude|Salesforce|Jotform|The|Monthly|January|February|March|April|May|June|July|August|"
             r"September|October|November|December|Nov|Dec)\b)[A-Z][a-z]+")
    PERSON = re.compile(rf"\b(?:review|comments?|questions?|feedback|asked|raised)\s*(?:by\s|from\s|\()\s*{_NAME}|"
                        rf"\b{_NAME}(?:['’]s\s+(?:review|comment|question|feedback|request|message|note)|\s+\(GLOW\))|"
                        rf"\({_NAME},\s+(?:\d{{4}}-\d\d-\d\d|(?:Nov|Dec)[a-z]*\.?\s+\d)")

    @classmethod
    def setUpClass(cls):
        us.UsMonthlyTotalsDocs.setUpClass()
        dash.GlowReviewAttendanceDocs.setUpClass()
        cls.b = us.UsMonthlyTotalsDocs()            # #267's helpers: norm, chunks, monthly; .u #209's, .r #79's, .t #78's
        cls.g = dash.GlowReviewAttendanceDocs()     # #196's helpers: history, prose; .a #75's: part, units, statements
        cls.monthly_at = f"RUNBOOK section {cls.b.MONTHLY[3:]!r}"
        cls.part_at = f"RUNBOOK {dash.AttendanceDashboardDocs.PART!r}"
        cls.inter_at = f"RUNBOOK section {cls.b.d.INTERACTIVE[3:]!r}"

    # --- reading the docs ---------------------------------------------------------------------------------------

    def chunks(self, text):
        """`text`'s list items, paragraphs and table rows, normed; "..." is an ellipsis, not three sentence ends."""
        return self.b.chunks(text.replace("...", "…"))

    def cl(self, text):
        """The sentences of `text`, SOQL taken out: a query is a check, not a claim."""
        return [self.g.prose(s) for c in self.chunks(text) for s in sentences(c, ".;")]

    def said(self, s, rx):
        """`rx` claimed in `s`: not denied before it, and not history ("until", "was") in its own clause."""
        return any(not self.b.d.locally_denied(s, m) and not self.b.HIST.search(
            re.split(r"[,:—–(]|\b(?:now|since)\b", s[:m.start()])[-1]) for m in rx.finditer(s))

    def plan_path(self):
        sys.path.insert(0, os.path.join(REPO, "scripts"))
        import docs_index
        found = [p for p in sorted(glob.glob(os.path.join(REPO, "docs", "plans", "*.md")))
                 if re.search(r"\bticket #274\b", " ".join(docs_index.frontmatter(read(p))[0].values()))]
        self.assertEqual(len(found), 1, "docs/plans/: one plan whose frontmatter names \"ticket #274\" (found "
                                        f"{[os.path.basename(p) for p in found]})")
        return found[0]

    def decision(self):
        entries = re.split(r"(?m)^(?=### )", read(self.b.DECISIONS))[1:]
        new = [e for e in entries if e[4:14] >= self.DAY and re.match(r"### \d{4}-\d\d-\d\d — .*\(#274\)", e)]
        self.assertTrue(new, f"docs/DECISIONS.md: no entry headed `### {self.DAY} — … (#274)`, or later")
        return new[0]

    def runbook_rollback(self):
        m = re.search(r"(?ms)^([-*] )?(?:\*\*)?Rollback of #274\b.*?(?=\n\n(?!\s*(?:[-*]|\d+\.) )|\n#+ |\Z)",
                      self.b.monthly())
        self.assertTrue(m, f"{self.monthly_at}: no paragraph or list item starting `Rollback of #274`")
        return re.split(r"\n[-*] ", m.group(0))[0] if m.group(1) else m.group(0)

    # --- the facts more than one doc states ---------------------------------------------------------------------

    def assertSums(self, text, where):
        """Each year's Monthly Max before and after, beside its own year: `2026 51,800 -> 52,694`, `52,694 (was
        51,800) in 2026`, or a table row."""
        num = {n: self.b.t.num(n).pattern for pair in self.SUMS.values() for n in pair}
        for year, (a, z) in self.SUMS.items():
            other = next(y for y in self.SUMS if y != year)
            pair = (rf"(?:{num[a]}(?:#\d+|[^\d.;]){{1,40}}?{num[z]}|"
                    rf"{num[z]}[^\d.;]{{0,15}}\b(?:was|were|from|against)\b[^\d.;]{{0,15}}{num[a]})")
            rx = (rf"\b{year}\b(?!-\d)(?:(?!\b{other}\b(?!-\d))[^.;])*?{pair}|{pair}[^.;,\d]{{0,20}}\b{year}\b(?!-\d)")
            self.assertRegex(self.b.norm(text), rx, f"{where}: give {year}'s Monthly Max summed before and after #274, "
                                                    f"beside the year: {year} {a:,} -> {z:,}")

    def assertWeekTotal(self, text, where):
        """What a week total adds, what #274 added to it, and that Monthly Max is the largest week, not a sum."""
        cl = self.cl(text)
        self.assertTrue([s for s in cl if self.TOTAL_FIELD.search(s) and self.ADDS.search(s) and self.said(s, self.SEVEN)],
                        f"{where}: say `Week_N_Total__c` adds a week's seven entries, (i) to (vii), in one sentence")
        self.assertTrue([s for c in self.chunks(text) if self.T274.search(c) for s in sentences(c, ".;")
                         if self.VI.search(s) and self.VII.search(s)
                         and (self.said(s, self.ADDS) or self.LEFT_OUT.search(s))],
                        f"{where}: say #274 added `Week_N_attended_vi__c` and `Week_N_attended_vii__c` to the week total "
                        "(both fields in one sentence, #274 in it or in its paragraph)")
        self.assertTrue([x for x in map(self.b.norm, self.b.r.blocks(text)) if self.NOT_SUM.search(self.g.prose(x))
                         and any(self.MONTHLY_MAX.search(s) and self.said(s, self.LARGEST) for s in sentences(x, ".;"))],
                        f"{where}: say Monthly Max (`Monthly_Total__c`) is the largest week total, not a sum of weeks, "
                        "in one list item, row or paragraph")

    def assertNoOldWeeks(self, text, where):
        """`Week_1__c` to `Week_5__c` stand only as history, as what a rollback puts back, or as what they are (a
        week's first entry), never as what is shown or read today."""
        for s in self.cl(text):
            for m in self.OLD_WEEKS.finditer(s):
                near = s[max(0, m.start() - 50):m.end() + 40]
                shown = self.SHOWN.search(re.split(r"[,:;(|]", s[:m.start()])[-1])
                self.assertTrue(self.g.history(s, m) or self.BACK.search(near)
                                or (self.FIRST_ENTRY.search(s) and not shown),
                                f"{where}: since #274 the week totals are read, not {m.group(0)!r}; name those only as "
                                f"history (\"until #274\", \"in place of\"): {near!r}")

    # --- the tests ----------------------------------------------------------------------------------------------

    def test_the_plan_is_done_and_its_result_records_the_deploy_and_the_sums(self):
        path = self.plan_path()
        import docs_index
        name, text = os.path.relpath(path, REPO), read(path)
        self.assertNotIn("-sf-us-monthly", name, f"{name}: another name, `*-sf-us-monthly*.md` is #267's plan")
        keys, _ = docs_index.frontmatter(text)
        self.assertEqual(docs_index.status_of(keys.get("status", "")), ("done", None), f"{name}: `status: done`")
        self.assertEqual(keys.get("done", "").partition("#")[0].strip(), self.DAY, f"{name}: `done: {self.DAY}`")
        self.assertRegex(text, r"(?ms)^## Rollout\b.*^## Rollback\b.*^## Result\b",
                         f"{name}: Rollout, Rollback and Result, in that order")
        self.assertIn(self.FOLDER, text, f"{name}: name the work folder `{self.FOLDER}`, whose `before/` is D1's rollback")
        self.assertWeekTotal(text, name)
        result = flat(self.b.r.plan_part(path, "## Result", 15))
        self.assertIn(self.DEPLOY_ID, result, f"{name}, Result: record the deploy `{self.DEPLOY_ID}`")
        steps = re.findall(r"(?i)check-only(?:\s+deploy\w*)?|\bdeploy\w*", result.split(self.DEPLOY_ID)[0])
        self.assertTrue(steps and steps[-1].lower().startswith("deploy"),
                        f"{name}, Result: `{self.DEPLOY_ID}` is the deploy's id, not the check-only's: say so before it")
        self.assertSums(result, f"{name}, Result")

    def test_item_4_and_the_one_partner_check_sum_the_week_totals(self):
        part = self.g.a.part()
        text = flat(part)
        rows = [u for u in self.g.a.units(part) if re.match(r"\|\s*4\s*\|", u)]
        self.assertEqual(len(rows), 1, f"{self.part_at}: one table row for item 4 (`| 4 | …`)")
        self.assertTrue(self.said(self.g.prose(rows[0]), self.COLUMNS),
                        f"{self.part_at}, item 4's row: its week columns are `Week_1_Total__c` to `Week_5_Total__c`")
        weekly = {q: set(re.findall(r"(?i)\bSUM\(\s*(Week_\w+)\s*\)", q)) for q in self.g.a.statements(text)}
        weekly = {q: fields for q, fields in weekly.items() if fields and self.g.a.complete(q)}
        partner = re.compile(r"Account__r\.Name\s*=\s*'")
        for what, found in (("item 4's row: its SOQL signal", [q for q in weekly if q in rows[0]]),
                            ("the check of one partner's month", [q for q in weekly if partner.search(q)])):
            self.assertTrue(found, f"{self.part_at}, {what}: a `SELECT` that sums the week columns")
            for q in found:
                self.assertEqual(weekly[q], self.FIVE, f"{self.part_at}, {what} sums `Week_1_Total__c` to "
                                                       f"`Week_5_Total__c` and no other week field: {q[:200]!r}")
                self.assertNotRegex(text.split(q, 1)[1][:60], self.OLD_ANSWER,
                                    f"{self.part_at}, {what}: the answer beside it is the old columns'; give the new one")
        self.assertNoOldWeeks(part, self.part_at)

    def test_the_runbook_says_what_a_week_total_and_monthly_max_are(self):
        self.assertWeekTotal(self.b.monthly(), self.monthly_at)

    def test_the_interactive_dashboards_weekly_tile_reads_the_week_totals(self):
        section = self.b.d.interactive()
        cl = self.cl(section)
        totals = re.compile(self.TOTAL_FIELD.pattern + r"|\bweek(ly)? totals\b")
        self.assertTrue([s for s in cl if "getWeeklyAttendanceTotals" in s and self.T274.search(s) and self.said(s, totals)],
                        f"{self.inter_at}: say `getWeeklyAttendanceTotals` reads the week totals since #274 (one sentence)")
        self.assertNoOldWeeks(section, self.inter_at)
        status = [b for b in self.b.r.blocks(section) if b.startswith("- **Status:**")]
        self.assertEqual(len(status), 1, f"{self.inter_at}: one `- **Status:**` line")
        self.assertRegex(status[0], self.T274, f"{self.inter_at}, Status: say #274 changed it ({self.DAY})")
        self.assertNotRegex(status[0], r"(?i)\b(unchanged|untouched|not\s+(been\s+)?changed)\s+(by|in|from)\s+this\s+repo\w*"
                                       r"(?!\W+(until|before)\b)|\bthis\s+repo\w*\s+has\s+(not|never)\s+changed\b",
                            f"{self.inter_at}, Status: #274 changed it from this repository")
        unseen = re.compile(r"(?i)\b(not|never|nobody|no\s+one)\b[^.;]{0,30}?\b(check|verif|open|seen|view|look|test)\w*|"
                            r"\bun(checked|verified|seen|tested)\b")
        self.assertTrue([s for s in cl if re.search(r"(?i)\bbrowser\b", s) and unseen.search(s)
                         and re.search(r"(?i)\btiles?\b|glowTileWeeklyAttendance|\bdashboard\b", s)],
                        f"{self.inter_at}: say the weekly tile was not checked in a browser after #274 (one sentence)")
        count = [b for b in self.b.r.blocks(section) if "Partner-Month count" in b]
        self.assertTrue([b for b in count if re.search(r"GlowTilesController\.cls:157[-–]164\b", b)],
                        f"{self.inter_at}: the Partner-Month count is at `GlowTilesController.cls:157-164` since #274")
        self.assertNotRegex(section, r"cls:156[-–]163\b", f"{self.inter_at}: `:156-163` moved one line down with #274")

    def test_the_rollback_puts_274_back_first(self):
        u, runbook, plan = self.b.u, self.runbook_rollback(), self.plan_path()
        for raw, where in ((runbook, f"{self.monthly_at}, Rollback of #274"),
                           (self.b.r.plan_part(plan, "## Rollback", 15), f"{os.path.relpath(plan, REPO)}, Rollback")):
            blocks, cl = [self.b.norm(x) for x in self.b.r.blocks(raw)], self.cl(raw)
            self.assertTrue([x for x in blocks if self.said(x, self.FRESH) and self.PUT_BACK.search(x)],
                            f"{where}: from a fresh retrieve with only #274's lines put back (one list item or paragraph)")
            self.assertTrue([s for s in cl if self.said(s, u.CHECK)], f"{where}: after a check-only")
            self.assertTrue([s for s in cl if self.said(s, u.GO)], f"{where}: on Ryan's go")
            self.assertTrue([x for x in blocks if self.D1.search(x) and self.NO_COPY.search(x) and "before/" in x],
                            f"{where}: say D1 has no copy and `before/` is its rollback (one list item or paragraph)")
            self.assertTrue([s for s in cl if self.COPY_ID in s and self.said(s, re.compile(r"(?i)\bcopy\b"))
                             and (self.EACH_WEEK.search(s) or re.search(r"(?i)\breport\b", s))],
                            f"{where}: name the report's copy, `{self.COPY_ID}` (one sentence)")
            self.assertRegex(raw, self.EACH_WEEK, f"{where}: name \"GLOW Club Each Week\", which all four tickets changed")
            self.assertTrue([s for s in cl for m in self.ORDER.finditer(s) if u.ORDER_WORD.search(s)
                             and not u.REVERSED.search(m.group(0)) and not self.b.d.locally_denied(s, m)],
                            f"{where}: give the order in one sentence: #274 first, then #270, then #267, then #209")

    def test_a_decision_records_why_what_was_rejected_and_the_sums(self):
        e = self.decision()
        where = f"docs/DECISIONS.md {e[4:14]} (#274)"
        for part in ("**Why", "**Rejected", "**Consequences", f"plans/{os.path.basename(self.plan_path())}"):
            self.assertIn(part, e, f"{where}: no `{part}`")
        why = self.b.norm(re.split(r"\*\*(?:Rejected|Consequences)", e.split("**Why", 1)[1])[0])
        self.assertTrue(self.MONTHLY_MAX.search(why) and re.search(r"(?i)\bweek", why),
                        f"{where}, Why: Monthly Max did not match the weeks beside it")
        separate = re.compile(r"(?i)\b(separate|second|another|extra|new|additional)\s+([\w\"“”-]+\s+){0,4}?dashboard\b")
        rejected = self.cl(re.split(r"\*\*(?:Why|Consequences)", e.split("**Rejected", 1)[1])[0])
        self.assertTrue([s for s in rejected if self.said(s, separate)
                         and re.search(r"(?i)\b(previous|old|older|former|prior|earlier)\b", s)],
                        f"{where}, Rejected: a separate dashboard with the previous way of counting (one sentence)")
        self.assertSums(e.split("**Consequences", 1)[1], f"{where}, Consequences")

    def test_the_new_docs_name_no_person(self):
        """The repository is public: a request is GLOW's or Ryan's, never a staff member's by name."""
        for s in ("GLOW's review (Amara, Nov 6 and Dec 4)", "Amara's comment", "asked by Amara", "Amara (GLOW)"):
            self.assertRegex(s, self.PERSON, "this test's own guard: a fictional name must be caught")
        for s in ("(Ryan, 2026-12-07)", "GLOW's review (November 6 and December 4)", "Ryan's request"):
            self.assertNotRegex(s, self.PERSON, "this test's own guard: no staff member is named here")
        runbook = [s for t in (self.b.monthly(), self.b.d.interactive()) for s in self.cl(t) if self.T274.search(s)]
        self.assertTrue(runbook, "docs/RUNBOOK.md: no sentence names #274")
        for text, where in ((" ".join(runbook), "docs/RUNBOOK.md, on #274"), (self.runbook_rollback(), "its rollback"),
                            (read(self.plan_path()), "#274's plan"), (self.decision(), "#274's DECISIONS entry")):
            for rx in (self.PERSON, self.b.EMAIL):
                m = rx.search(flat(text))
                self.assertIsNone(m, f"{where}: names a person ({m and m.group(0)!r}): say \"GLOW's review\"")


if __name__ == "__main__":
    unittest.main(verbosity=1)
