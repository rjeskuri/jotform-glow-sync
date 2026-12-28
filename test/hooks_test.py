#!/usr/bin/env python3
"""
.claude/settings.json - the permission rules and the hooks a Claude Code session works under - read as
Claude Code reads them. Since 2026-12-28 (DECISIONS) they are the harness's default with this project's
own commands; until then a hook, live_gate.sh, judged every Bash command. Now:

  - what deletes asks Ryan, in the shapes sessions use: --prune or --remove with --apply, sf_dupes.py
    merge and cleanup with --apply, sf data delete, sf project delete source, a deploy that names its
    destructive changes, an HTTP DELETE, gh variable delete, a script named delete_<what>.py, a uv run
    whose command says delete, the Salesforce write connector's delete tools; and so does a change of a
    secret;
  - a live write, a dry run, a read and a local command ask nothing, however they are written (behind a
    cd or an assignment, in a pipe, through uv);
  - no hook runs on a Bash command; the two edit hooks stay wired (protected_paths.sh is tested in
    test/hooks_protected_paths_test.py);
  - the Read ask rules stand only on the personal-data exports in data/ and on backups/, never on a
    Salesforce plan's before/, build/ or after/ (Ryan's ruling, 2026-11-05), and HARNESS_SENSITIVE_PATHS
    marks the same;
  - a headless run may take every backup and run the VPN check, each allowed alone (#146, #251);
  - no rule names a file that is gone, or is spelt so that it never matches (#173).
"""
import fnmatch
import json
import os
import re
import unittest

# first: importing helpers.common (through helpers.hooks) puts the repository root and tools/ on sys.path
from helpers.common import REPO
from helpers.hooks import HOOKS, SETTINGS


class ProjectSettings(unittest.TestCase):
    """The rules as Claude Code matches them (code.claude.com/docs/en/permissions): deny, then ask, then
    allow, the first that matches; Bash(x:*) is Bash(x *), which needs a word break after x - x alone or x,
    a space and anything (Bash(gh api repos/:*) never matched a real call, nor Bash(npm run clasp:*) npm run
    clasp:push); any other * stands for any text; a rule without * is the whole command. An ask rule is
    matched against every part of a compound command, past the assignments in front, prompts in every mode,
    auto mode included, and is refused where nobody can answer (a headless run)."""

    @classmethod
    def setUpClass(cls):
        with open(SETTINGS, encoding="utf-8") as f:
            cls.settings = json.load(f)
        cls.permissions = cls.settings["permissions"]

    @staticmethod
    def matches(rule, command):
        if not (rule.startswith("Bash(") and rule.endswith(")")):
            return rule == "Bash"
        body = rule[5:-1]
        if body.endswith(":*"):                                        # the legacy spelling of " *"
            body = body[:-2] + " *"
        if "*" not in body:
            return command == body
        if body.endswith(" *") and body.count("*") == 1 and command == body[:-2]:
            return True
        return re.fullmatch(".*".join(re.escape(part) for part in body.split("*")), command, re.S) is not None

    def covering(self, kind, command):
        return [rule for rule in self.permissions.get(kind, []) if self.matches(rule, command)]

    def asked(self, command):
        """The ask rules on a command: on each part of a compound one, without the assignments in front
        (none of the commands below holds a ; | or & inside quotes and depends on it)."""
        parts = [re.sub(r"^(\w+=\S*\s+)+", "", part) for part in re.split(r"\s*(?:&&|\|\||[;|\n])\s*", command)]
        return sorted({rule for part in parts for rule in self.covering("ask", part)})

    def tool_asked(self, tool):
        """The ask rules on a connector's tool: a rule without parentheses is a glob on the whole name."""
        return [rule for rule in self.permissions["ask"] if "(" not in rule and fnmatch.fnmatchcase(tool, rule)]

    # ---- what asks: the deletes and the secrets (Ryan: a write runs without asking, a delete of a live
    # record and a change of a secret ask), and nothing else
    UV = "uv --directory ../jotform-glow-sync run --env-file .env python "
    DELETES = [
        # --prune deletes questions: either flag first, through python3 or uv, behind a cd, in a pipe
        "python3 sync_attendance_form.py roster.csv --roster --region Africa --form 1 --prune --apply",
        "python3 sync_attendance_form.py roster.csv --apply --roster --region Africa --form 1 --prune",
        UV + "sync_attendance_form.py roster.csv --roster --partners partners.csv --form 1 --prune --disabled-ok --apply",
        "cd tools && python3 ../sync_attendance_form.py roster.csv --form 1 --prune --apply | tail -20",
        # --remove takes an element or a field off a form
        "python3 tools/add_feedback_link.py --form 1 --remove --apply",
        "python3 tools/add_session_notes.py --form 1 --apply --remove",
        # a merge deletes the losing contact, a cleanup the extra affiliations
        "python3 tools/sf_dupes.py merge data/sf_dupes_x/merge_plan.json --vpn-off --apply",
        "scripts/vpn_check.sh && " + UV + "tools/sf_dupes.py cleanup data/sf_dupes_x/merge_plan.json --vpn-off --apply",
        # Salesforce, raw
        "sf data delete record -s Contact -i 003000000000001", "sf data delete bulk -s Contact -f ids.csv -o glow",
        "sf project delete source -m ApexClass:GlowSync -o glow",
        "sf project deploy start -x package.xml --post-destructive-changes destructiveChanges.xml -o glow",
        "sf api request rest /services/data/v62.0/sobjects/Contact/003000000000001 -X DELETE -o glow",
        # an HTTP DELETE
        "curl -sS -X DELETE https://api.jotform.com/form/1/question/2",
        "curl --request=DELETE https://api.jotform.com/submission/1",
        "gh api -X DELETE repos/o/r/actions/variables/SF_SYNC",
        # a one-off script that deletes is named so (CLAUDE.md rule 1), whichever Python runs it. Ryan's own
        # settings allow uv whole, so through uv no check but this one sees it
        "python3 data/sf_x/delete_test_batches.py --apply", ".venv/bin/python3 data/sf_x/delete_test_batches.py --apply",
        "cd data/sf_x && python3 delete_test_batches.py --apply",
        "python3 data/sf_x/delete_test_batches.py",                     # its dry run too: a rule sees the name only
        UV + "scratch/sheet-edit/delete_blank_row.py --apply",
        "uv run python data/sf_x/delete_test_batches.py --apply",
        UV + "-c \"urlopen(Request('https://api.jotform.com/submission/1', method='DELETE'))\"",
        # the sync's switches
        "gh variable delete SF_SYNC", "gh variable remove AUTO_SYNC_APPLY", "gh -R o/r variable delete SF_SYNC",
        "gh variable -R o/r delete SF_SYNC", "gh -R o/r variable remove SF_SYNC",
    ]
    # gh takes its -R before "secret" and after it; the API sets one with a PUT
    SECRETS = ["gh secret set JOTFORM_API_KEY", "gh secret delete GLOW_SA_JSON", "gh secret remove GLOW_SA_JSON",
               "gh -R o/r secret set GLOW_SA_JSON", "gh -R o/r secret delete GLOW_SA_JSON",
               "gh -R o/r secret remove GLOW_SA_JSON",
               "gh secret -R o/r set GLOW_SA_JSON", "gh secret --repo o/r delete GLOW_SA_JSON",
               "gh api -X PUT repos/o/r/actions/secrets/GLOW_SA_JSON --input body.json",
               "gh api repos/o/r/actions/secrets/GLOW_SA_JSON --method PUT --input body.json"]
    CONNECTOR = "mcp__claude_ai_Global_Glow_Full_Access__"                # writes Salesforce, one record per call
    CONNECTOR_DELETES = ["deleteSobjectRecord", "deleteRelatedRecord"]
    ASK_RULES = [
        "Bash(*--prune*--apply*)", "Bash(*--apply*--prune*)", "Bash(*--remove*--apply*)", "Bash(*--apply*--remove*)",
        "Bash(*sf_dupes* merge *--apply*)", "Bash(*sf_dupes* cleanup *--apply*)",
        "Bash(*python* *delete_*.py*)", "Bash(uv *run *delete*)", "Bash(uv *run *DELETE*)", "Bash(curl *DELETE*)",
        "Bash(gh api *DELETE*)", "Bash(sf data delete:*)", "Bash(sf project delete source:*)",
        "Bash(sf project deploy *destructive*)", "Bash(sf api *DELETE*)", "Bash(gh variable *delete *)",
        "Bash(gh variable *remove *)", "Bash(gh secret *set *)", "Bash(gh secret *delete *)", "Bash(gh secret *remove *)",
        "Bash(gh -* variable *delete *)", "Bash(gh -* variable *remove *)", "Bash(gh -* secret *set *)",
        "Bash(gh -* secret *delete *)", "Bash(gh -* secret *remove *)", "Bash(gh api *PUT*secrets/*)",
        "Bash(gh api *secrets/*PUT*)",
        "mcp__claude_ai_Global_Glow_Full_Access__delete*"]

    def test_every_delete_and_every_change_of_a_secret_asks(self):
        for command in self.DELETES + self.SECRETS:
            with self.subTest(command=command):
                self.assertTrue(self.asked(command), f"no ask rule for {command!r}")
                self.assertEqual(self.covering("deny", command), [])
        for tool in self.CONNECTOR_DELETES:
            with self.subTest(tool=tool):
                self.assertTrue(self.tool_asked(self.CONNECTOR + tool), "the connector would delete a record unasked")

    def test_nothing_else_asks(self):
        ask = self.permissions["ask"]
        # (the Read rules: test_reading_a_plan_folder_asks_nothing_and_the_personal_data_still_asks)
        self.assertEqual(sorted(rule for rule in ask if not rule.startswith("Read(")), sorted(self.ASK_RULES),
                         "an ask rule prompts Ryan in every mode: one more is his decision")
        self.assertEqual(len(ask), len(set(ask)), "a rule listed twice")
        for rule in self.ASK_RULES:                                     # each one is needed, by a command above
            with self.subTest(rule=rule):
                self.assertTrue([c for c in self.DELETES + self.SECRETS if rule in self.asked(c)]
                                or [t for t in self.CONNECTOR_DELETES if rule in self.tool_asked(self.CONNECTOR + t)],
                                "no command needs it")
        # the connector's reads and writes: a write is on Ryan's go in the conversation, not on a prompt
        for tool in ("soqlQuery", "getObjectSchema", "createSobjectRecord", "updateSobjectRecord", "updateRelatedRecord"):
            with self.subTest(tool=tool):
                self.assertEqual(self.tool_asked(self.CONNECTOR + tool), [])

    # ---- what asks nothing
    WRITES = [
        "python3 sync_attendance_form.py roster.csv --roster --region Africa --form 1 --apply",
        UV + "sync_attendance_form.py roster.csv --roster --region Africa --form 1 --apply",
        "python3 tools/add_feedback_link.py --form 1 --apply", "python3 tools/deactivate_clubs.py --apply",
        "python3 tools/sf_dupes.py merge data/sf_dupes_x/merge_plan.json --vpn-off --rehearse",
        "python3 tools/sf_dupes.py rename data/sf_dupes_x/merge_plan.json --vpn-off --apply",
        "python3 tools/sf_backfill.py merge --vpn-off --limit 1 --apply",
        UV + "tools/sf_partner_monthly.py --month 2026-10 --vpn-off --apply",
        "gh variable set SF_SYNC --body apply", "gh workflow run auto-sync.yml -f apply=true",
        "gh workflow enable auto-sync.yml", "gh workflow disable auto-sync.yml", "gh run rerun 1234",
        "npx clasp push -f", "npm run clasp:push", "npm run clasp:push -- --force",
        "sf project deploy start --source-dir data/sf_x/after -o glow",
        "sf project deploy quick --job-id 0Af000000000001 -o glow",
        "sf apex run --file data/sf_x/fix.apex -o glow",
        "sf data create record -s Account -v \"Name='Sunrise Club'\" -o glow",
        "sf data update record -s Account -i 001000000000001 -v \"Name=X\"",
        "sf data upsert bulk -s Contact -f data/sf_x/after/contacts.csv -i Id",
        "sf data import tree -f data/sf_x/after/accounts.json"]
    # a dry run of a delete changes nothing
    DRY_RUNS = ["python3 sync_attendance_form.py roster.csv --roster --region Africa --form 1 --prune",
                UV + "sync_attendance_form.py roster.csv --roster --region Africa --form 1 --prune > out.txt",
                UV + "sync_attendance_form.py roster.csv --form 1 --prune | grep -c DELETE",
                "python3 tools/add_feedback_link.py --form 1 --remove",
                "python3 tools/sf_dupes.py merge data/sf_dupes_x/merge_plan.json --vpn-off",
                "python3 tools/auto_sync.py", "sf project deploy validate --source-dir data/sf_x/after -o glow",
                "sf project deploy start --dry-run --source-dir data/sf_dash_x/build/force-app -o glow"]
    # how a command is written is no reason to ask: what the live gate asked on most in December 2026
    WRITTEN = ["cd appsscript && npx clasp push", "sf data query -q 'SELECT Id FROM Account' -o glow --json | jq .result",
               "sf api request rest /services/data/v62.0/analytics/dashboards/01Z5g000000AbCdEAF -X PUT -b '{}' -o glow | head -5",
               "set -a; . ./.env; set +a; python3 tools/form_status.py --form 1", "X=1 python3 tools/auto_sync.py --apply",
               "gh api graphql -f query='query { viewer { login } }'", "grep -n -- '--apply' docs/RUNBOOK.md | head",
               "git commit -F message.txt", "git fetch --prune", "gh pr edit 36 --remove-label x --add-label y"]
    # local, and undone with git
    LOCAL = ["git tag -l 'appsscript-deployed-*'", "git tag appsscript-deployed-2026-12-28 1a2b3c4", "make fixtures",
             "python3 test/fixtures/make_fixture.py --write", "git status", "make check", "scripts/verify.sh"]
    # the harness's reads among them: one that asked would stall a dispatched run (Ryan, 2026-10-14)
    READS = ["gh api --paginate repos/o/r/pulls/36/reviews", "gh api repos/o/r/pulls/36/reviews/7/comments",
             "gh api repos/o/r/actions/variables", "gh api user", "gh pr view 36 --json state", "gh issue list",
             "gh run list", "gh variable list", "gh variable get SF_SYNC -R o/r", "gh secret list", "gh secret -R o/r list",
             "gh api repos/o/r/actions/secrets", "gh workflow view auto-sync.yml",
             "gh pr create --title x --body-file -", "gh issue comment 36 --body x", "harness-board show 36 --markdown",
             # text that only speaks of a secret or a variable
             "gh issue comment 36 --body 'The secret GLOW_SA_JSON is set on GitHub'",
             "gh pr edit 36 --body 'The variable SF_SYNC: delete it later'",
             "sf org list", "sf project retrieve start -m ApexClass:GlowSync",
             "sf api request rest /services/data/v60.0/analytics/dashboards/01Z5g000000AbCdEAF/status -o glow",
             "sf project deploy report --job-id 0Af000000000001",
             "sf project deploy preview --source-dir force-app -o glow"]

    def test_a_write_a_dry_run_a_read_and_a_local_command_ask_nothing(self):
        for command in self.WRITES + self.DRY_RUNS + self.WRITTEN + self.LOCAL + self.READS:
            with self.subTest(command=command):
                self.assertEqual(self.asked(command), [], f"{command!r} would prompt Ryan")
                self.assertEqual(self.covering("deny", command), [], f"a deny rule on {command!r}")

    # ---- the allow list: the harness's default (its templates/settings.json, 2026-12-28), and this
    # project's own checks, reads and backups. Auto mode judges what no rule names
    HARNESS_DEFAULT = ["Bash(scripts/verify.sh)", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)",
                       "Bash(git add:*)", "Bash(git commit:*)", "Bash(git push:*)", "Bash(git fetch:*)",
                       "Bash(git worktree:*)", "Bash(gh issue:*)", "Bash(gh pr:*)", "Bash(gh api:*)", "Bash(harness-pr:*)",
                       "Bash(harness-board:*)", "Bash(harness-work:*)", "Bash(harness-red:*)", "Bash(harness-scaffold:*)",
                       "Bash(harness-digest:*)", "Bash(harness-standup:*)", "Bash(harness-projects:*)",
                       "Bash(harness-worklog:*)"]
    VPN_CHECK_RULE = "Bash(scripts/vpn_check.sh)"
    # in dontAsk (a headless run) only allow-listed commands run, so the backups have rules (#146)
    BACKUP_RULES = ["Bash(python3 backup_forms.py:*)", "Bash(python3 tools/sheets_client.py export:*)",
                    "Bash(python3 tools/sheets_client.py export-all:*)", "Bash(python3 tools/github_switches.py backup)",
                    "Bash(sf project retrieve start:*)"]
    OWN = ["Bash(make check)", "Bash(make test)", "Bash(make py)", "Bash(make gs)", "Bash(make secrets)",
           "Bash(make docs-links)", "Bash(make fixtures-check)", "Bash(make lint)", "Bash(make help)", "Bash(npm test)",
           "Bash(npm run check)", "Bash(node test/*)", "Bash(node scripts/check_gs.js)", "Bash(python3 scripts/check_*)",
           "Bash(.venv/bin/python3 scripts/check_*)", "Bash(python3 test/fixtures/make_fixture.py --check)",
           "Bash(git show:*)", "Bash(git ls-files:*)", "Bash(git check-ignore:*)", "Bash(git branch:*)",
           "Bash(git blame:*)", "Bash(python3 tools/form_status.py:*)", "Bash(python3 tools/add_translations.py --audit:*)",
           "Bash(python3 tools/sheets_client.py tabs)", "Bash(python3 tools/sheets_client.py whoami)", "Bash(ls:*)",
           "Bash(wc:*)", "Bash(which:*)"]
    BACKUPS = ["python3 tools/github_switches.py backup",
               "python3 tools/sheets_client.py export-all data/sheet_2026-10-26",
               "sf project retrieve start -m Report:Attendance --target-dir data/sf_x/before -o glow",
               "sf project retrieve start -o glow --target-dir data/sf_tiles/before",
               "python3 backup_forms.py --form 261234567890123",
               "python3 tools/sheets_client.py export Roster data/sheet_2026-10-26/Roster.csv"]

    def test_the_allow_list_is_the_harness_default_with_this_project_s_own_commands(self):
        allow = self.permissions["allow"]
        self.assertEqual(sorted(allow), sorted(self.HARNESS_DEFAULT + self.OWN + self.BACKUP_RULES + [self.VPN_CHECK_RULE]))
        self.assertEqual(len(allow), len(set(allow)), "a rule listed twice")
        for command in self.BACKUPS:
            with self.subTest(command=command):
                self.assertTrue(self.covering("allow", command), f"no allow rule lets a headless run take {command!r}")
                self.assertEqual(self.asked(command), [], "an ask rule would stall a headless backup")
        # an allow rule skips auto mode's check, so none covers a live write or a delete (gh api: the
        # harness reads with it, and its DELETE asks)
        for command in self.WRITES + self.DELETES + self.SECRETS:
            if not command.startswith("gh api"):
                with self.subTest(command=command, check="no allow"):
                    self.assertEqual(self.covering("allow", command), [], f"an allow rule covers the live {command!r}")

    def test_no_rule_names_a_file_that_is_gone_or_can_never_match(self):
        # #173: a rule for a deleted tool, and a :* after a / or a _ (it needs a word break: Bash(node test/:*)
        # never matched node test/x_test.js, nor Bash(python3 scripts/check_:*) scripts/check_py.py)
        for kind in ("allow", "ask", "deny"):
            for rule in self.permissions[kind]:
                with self.subTest(kind=kind, rule=rule):
                    body = rule[rule.index("(") + 1:-1] if "(" in rule else rule
                    self.assertNotRegex(body, r"(^|[^A-Za-z0-9.*]):\*$", "a :* that follows no whole word")
                    if rule.startswith("Bash("):
                        for path in re.findall(r"(?<![\w*./-])(?:\w[\w.-]*/)*\w[\w-]*\.(?:py|js|sh)\b", body):
                            self.assertTrue(os.path.exists(os.path.join(REPO, path)), f"{path} is not in the repository")

    # ---- the hooks, the environment and the secrets
    DENY = ["Read(./credentials/service-account.json)", "Read(./credentials/config.json)", "Read(./.env)",
            "Read(./.env.local)", "Read(./.claude/settings.local.json)", "Read(~/.clasprc.json)", "Read(~/.config/gcloud/**)"]

    @staticmethod
    def edit_hook(name, seconds):
        command = f'"$CLAUDE_PROJECT_DIR"/.claude/hooks/{name}'
        return [{"matcher": "Edit|Write|MultiEdit", "hooks": [{"type": "command", "command": command, "timeout": seconds}]}]

    def test_the_two_edit_hooks_are_wired_and_nothing_else_runs_on_a_tool(self):
        # the whole entries: a hook wired from a folder that is gone does not run, and nothing says so
        self.assertEqual(self.settings["hooks"], {"PreToolUse": self.edit_hook("protected_paths.sh", 5),
                                                  "PostToolUse": self.edit_hook("secret_scan.sh", 10)})
        self.assertEqual(sorted(os.listdir(HOOKS)), ["protected_paths.sh", "secret_scan.sh"], "a hook that is not wired, or one gone")
        for name in os.listdir(HOOKS):
            self.assertTrue(os.access(os.path.join(HOOKS, name), os.X_OK), f"{name} cannot be run")

    def test_the_secrets_stay_denied_and_the_environment_is_the_harness_s(self):
        # no other key: disableAllHooks would switch the edit hooks off, a defaultMode change what asks
        self.assertEqual(sorted(self.settings), ["$schema", "env", "hooks", "permissions"])
        self.assertEqual(sorted(self.permissions), ["allow", "ask", "deny"])
        self.assertEqual(self.permissions["deny"], self.DENY)
        # (HARNESS_SENSITIVE_PATHS: test_the_harness_sensitive_paths_agree_with_the_read_rules)
        self.assertEqual({k: v for k, v in self.settings["env"].items() if k != "HARNESS_SENSITIVE_PATHS"}, {
            "CLAUDE_VERIFY_CMD": "scripts/verify.sh",
            "CLAUDE_VERIFY_TIMEOUT": "600",                             # the whole suite, on a busy Mac too
            "HARNESS_TEST_CMD": "scripts/harness_tests.sh {files}",
            "HARNESS_WORKTREE_SETUP": "test -d ../../../.venv && ln -sfn ../../../.venv .venv || true",
            "HARNESS_ULTRAREVIEW": "off"})                              # it bills usage credits (2026-10-26)

    # ticket #251: the VPN check a session runs as its own call before an sf command (read-only: route and
    # ifconfig) - allowed alone, so it never prompts, in a headless run neither; the rule is the whole
    # command, so nothing chained to it, no flag and no look-alike rides on it
    def test_the_vpn_check_runs_without_a_prompt_and_nothing_rides_on_its_rule(self):
        self.assertIn(self.VPN_CHECK_RULE, self.permissions["allow"])
        self.assertTrue(self.covering("allow", "scripts/vpn_check.sh"), "no allow rule for scripts/vpn_check.sh")
        self.assertEqual(self.covering("ask", "scripts/vpn_check.sh"), [], "an ask rule would prompt the VPN check")
        self.assertEqual(self.covering("deny", "scripts/vpn_check.sh"), [])
        for command in ("scripts/vpn_check.sh && sf data delete record -s Contact -i 003000000000001 -o glow",
                        "scripts/vpn_check.sh; python3 -", "scripts/vpn_check.sh > out.txt",
                        "scripts/vpn_check.sh --anything", "scripts/vpn_check_old.sh", "scripts/vpn_check.sh.bak"):
            with self.subTest(command=command):
                self.assertEqual([r for r in self.covering("allow", command) if "vpn_check" in r], [],
                                 f"the VPN check's rule covers {command!r}")

    # ---- the Read rules (#204, Ryan's ruling of 2026-11-05): a Salesforce plan's before/, build/ and
    # after/ - what a session retrieves, builds and deploys - ask nothing; the personal-data exports still
    # ask: every file at the top of data/ (an export no rule names yet too), a file in any folder of data/
    # that is no plan's before/, build/ or after/ (a folder no rule names yet too), all of the folders
    # that hold personal data, and all of backups/
    PLAN_READS = [
        "data/sf_dashboard_x/build/x.dashboard-meta.xml",
        "data/sf_tiles_2026-11-19/build/force-app/main/default/dashboards/Glow/Attendance.dashboard-meta.xml",
        "data/sf_region_filter/build/package.xml",
        "data/sf_x/before/Attendance.report-meta.xml",
        "data/sf_x/before/main/default/reports/Glow/Attendance.report-meta.xml",
        "data/sf_girls_present_2026-11/before/Attendance_Batch__c.csv",
        "data/sf_x/after/package.xml",
        "data/sf_x/after/main/default/reports/Glow/Attendance.report-meta.xml",
        # the folders themselves (ls, diff -r)
        "data/sf_dashboard_x/build/", "data/sf_x/before/", "data/sf_x/after/",
    ]
    PERSONAL_READS = [
        # the top-level exports: enrollment, roster, partners, needs-attention, audit, form log, review
        # queue, feedback, club registry - and one no rule has heard of yet
        "data/enrollment_2026-08-24.csv", "data/roster.csv", "data/roster_2026-11-01.csv", "data/partners.csv",
        "data/needs_attention.json", "data/audit_2026-10-30.json", "data/formlog.csv", "data/reviewqueue.csv",
        "data/feedback_2026-10.csv", "data/clubregistry.json", "data/new_export_2026-11-19.xlsx",
        # a file in a folder of data/ that is no plan's before/, build/ or after/
        "data/new_dump/rows.csv", "data/sf_dupes_2026-10-26/merge_plan.json", "data/backfill_2026-09/ledger.csv",
        # the folders that hold personal data, at any depth
        "data/backfill_2026-09/batches/2026-09-03.json", "data/auto_sync/run.log", "data/auto_sync/2026-11-18/Africa.json",
        "data/live_2026-10-13/forms/questions.json", "data/reconcile_2026-10/matches/clubs.csv",
        "data/deactivate_clubs/plan.csv", "data/deactivate_clubs/2026-10-20/rows.csv", "data/outreach_2026-10/sent/list.csv",
        "data/_from_worktree_t-36/forms/questions.json", "data/clear_2026-10/before/rows.csv",
        "data/module_fix_2026-10/before/batches.csv", "data/rename_club/2026-10-20/Roster.csv",
        "data/retire_2026-10/before/rows.csv", "data/reviewqueue_2026-10/before/rows.csv", "data/roster_2026-11/africa/rows.csv",
        "data/sheet_2026-10-26/tabs/Roster.csv", "data/sf_dupes_2026-10-26/club/merge_plan.json",
        # backups/, whole
        "backups/262382821971058/questions-latest.json", "backups/github/switches-2026-10-26T090000.json",
        "backups/all-forms/2026-11-19/properties.json", "backups/notes.txt",
    ]
    # ... and what the Harness keeps secret whatever the settings say: still marked sensitive
    SECRET_READS = ["credentials/service-account.json", "credentials/config.json", ".env", ".env.local", "tools/.env"]

    @staticmethod
    def gitignore(pattern):
        """(regex, folders only) of one gitignore pattern as node-ignore reads it (Claude Code's Read and
        Edit rules follow the gitignore specification): a / at its start or inside anchors it to the
        project, else it matches at any depth; * and ? never cross a /; [...] is one character ([!...]
        one of none of them); a leading **/ any folders, a trailing /** everything inside, /**/ any
        folders between; a trailing / matches folders only."""
        folders = pattern.endswith("/")
        body = pattern.rstrip("/")
        anchored = "/" in body
        body = body.lstrip("/")
        out, i = [], 0
        while i < len(body):
            if body.startswith("**/", i):
                out.append("(?:[^/]*/)*")
                i += 3
            elif body.startswith("/**", i) and i + 3 == len(body):
                out.append("/.+")
                i += 3
            elif body.startswith("**", i):
                out.append(".*")
                i += 2
            elif body[i] == "*":
                out.append("[^/]*")
                i += 1
            elif body[i] == "?":
                out.append("[^/]")
                i += 1
            elif body[i] == "[" and "]" in body[i + 2:]:
                end = body.index("]", i + 2)
                chars = body[i + 1:end].replace("\\", "\\\\").replace("^", "\\^")
                out.append("[^/" + chars[1:] + "]" if chars.startswith("!") else "[" + chars + "]")
                i = end + 1
            else:
                out.append(re.escape(body[i]))
                i += 1
        return re.compile(("" if anchored else "(?:.*/)?") + "".join(out), re.S), folders

    def read_asks(self, path, through_folders):
        """The Read ask rules that cover `path` (from the project; a trailing / marks a folder): each
        whose pattern matches it - and, with through_folders, each that matches a folder above it, which
        node-ignore counts too (what is in an excluded folder is excluded)."""
        folder = path.endswith("/")
        path = path.rstrip("/")
        above = ["/".join(path.split("/")[:n]) for n in range(1, path.count("/") + 1)]
        found = []
        for rule in self.permissions["ask"]:
            if not (rule.startswith("Read(") and rule.endswith(")")):
                continue
            pattern = rule[len("Read("):-1]
            pattern = pattern[2:] if pattern.startswith("./") else pattern
            rx, folders_only = self.gitignore(pattern)
            if (rx.fullmatch(path) and (folder or not folders_only)) or (
                    through_folders and any(rx.fullmatch(f) for f in above)):
                found.append(rule)
        return found

    def test_reading_a_plan_folder_asks_nothing_and_the_personal_data_still_asks(self):
        # deny > ask > allow: no allow rule opens a plan folder under a broad ask, so the ask list itself
        # is narrowed. A personal-data path is matched by a rule itself (so it asks whether or not the
        # folders above count); a plan folder's path by none, nor through a folder above it
        rx = self.gitignore
        self.assertTrue(rx("data/**")[0].fullmatch("data/sf_x/build/a.xml"), "the model: data/** covers below data/")
        self.assertFalse(rx("data/*.*")[0].fullmatch("data/sf_x"), "the model: * matches within one folder")
        self.assertTrue(rx("*.csv")[0].fullmatch("data/sf_x/before/a.csv"), "the model: no / matches at any depth")
        reads = [rule for rule in self.permissions["ask"] if rule.startswith("Read(")]
        self.assertTrue(reads, "no Read ask rule left: the personal data would not ask")
        for rule in reads:
            self.assertTrue(rule.startswith(("Read(./data/", "Read(./backups/")) and rule.endswith(")"),
                            f"{rule}: a Read ask rule is on data/ or backups/, spelt ./ from the project")
        for path in self.PLAN_READS:
            with self.subTest(path=path, side="a plan's before/, build/ or after/"):
                self.assertEqual(self.read_asks(path, through_folders=True), [], f"reading {path} would ask")
        for path in self.PERSONAL_READS:
            with self.subTest(path=path, side="personal data"):
                self.assertTrue(self.read_asks(path, through_folders=False), f"reading {path} would not ask")
        covered = [self.read_asks(path, through_folders=False) for path in self.PERSONAL_READS]
        for rule in reads:                                              # so that dropping any one is noticed
            with self.subTest(rule=rule):
                self.assertIn([rule], covered, "no path above is covered by this rule alone")

    @staticmethod
    def harness_match(pattern, path):
        """The Harness's glob_match (harness_lib/settings.py), which judges HARNESS_SENSITIVE_PATHS: split
        on /, ** any number of segments (none too), each other segment by fnmatchcase; a pattern with no
        / matches the base name; a folder above does not count."""
        pattern = pattern.strip()
        if not pattern:
            return False
        if "/" not in pattern:
            return fnmatch.fnmatchcase(path.rsplit("/", 1)[-1], pattern)

        def match(pats, parts):
            if not pats:
                return not parts
            if pats[0] == "**":
                return any(match(pats[1:], parts[i:]) for i in range(len(parts) + 1))
            return bool(parts) and fnmatch.fnmatchcase(parts[0], pats[0]) and match(pats[1:], parts[1:])
        return match(pattern.split("/"), path.split("/"))

    def test_the_harness_sensitive_paths_agree_with_the_read_rules(self):
        # HARNESS_SENSITIVE_PATHS (#218, #220) keeps the Harness's read-only allow off a sensitive path
        # (a plain ls or cat of it still prompts) and its snapshots of one in the project. It marks what
        # the Read rules ask on - the personal data, backups/ - and credentials/ and .env, and no plan's
        # before/, build/ or after/, nor a file in one
        pats = [p.strip() for p in self.settings["env"]["HARNESS_SENSITIVE_PATHS"].split(",") if p.strip()]
        self.assertTrue(self.harness_match("data/**", "data/sf_x/build/a.xml"), "the model: ** spans folders")
        self.assertFalse(self.harness_match("data/*.*", "data/sf_x/build/a.xml"), "the model: * is one segment")
        for path in self.PERSONAL_READS + self.SECRET_READS:
            with self.subTest(path=path, side="sensitive"):
                self.assertTrue(any(self.harness_match(p, path) for p in pats), f"{path} is not marked sensitive")
        marked = [[p for p in pats if self.harness_match(p, path)] for path in self.PERSONAL_READS + self.SECRET_READS]
        for pattern in pats:
            with self.subTest(pattern=pattern):
                self.assertIn([pattern], marked, "no path above is marked by this pattern alone")
        for path in self.PLAN_READS:
            with self.subTest(path=path, side="a plan's before/, build/ or after/"):
                self.assertEqual([p for p in pats if self.harness_match(p, path.rstrip("/"))], [],
                                 f"{path} is marked sensitive: the read-only allow withholds itself on it")


if __name__ == "__main__":
    unittest.main(verbosity=1)
