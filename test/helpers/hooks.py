"""
What the guardrail hook tests share (test/hooks_test.py, test/hooks_*_test.py): the Claude Code hooks, run
as Claude Code runs them: the tool input as JSON on standard input, the decision in the exit code (0: no
decision; 2: refused, with the reason on standard error).

The hooks are read from $GLOW_HOOKS_DIR (default .claude/hooks) and the settings from
$GLOW_SETTINGS_FILE, else $GLOW_SETTINGS_JSON (default .claude/settings.json), a relative path taken from
the directory the suite starts in, so a version staged elsewhere is proven here before it is installed.
HOOKS and SETTINGS below are the one place the tests read them. CLAUDE_PROJECT_DIR is a temporary folder.

  - HookFixture, the mixin a hook test borrows (class X(HookFixture, unittest.TestCase)): a temporary
    project per test, run_hook() and the batch runner (sixteen hooks at a time);
  - needs_bash: the skip of a test class when there is no /bin/bash to run the hooks with.
"""
import collections
import concurrent.futures
import json
import os
import subprocess
import tempfile
import unittest
import uuid

# first: importing helpers.common puts the repository root and tools/ on sys.path
from helpers.common import REPO

# absolute, from the directory the suite starts in: each hook runs with the temporary project as its
# working directory, where a relative GLOW_HOOKS_DIR (.guardrails/hooks) would name nothing
HOOKS = os.path.abspath(os.environ.get("GLOW_HOOKS_DIR") or os.path.join(REPO, ".claude", "hooks"))
SETTINGS = os.path.abspath(os.environ.get("GLOW_SETTINGS_FILE") or os.environ.get("GLOW_SETTINGS_JSON")
                           or os.path.join(REPO, ".claude", "settings.json"))
BASH = "/bin/bash"                  # the hooks' shebang
needs_bash = unittest.skipUnless(os.access(BASH, os.X_OK), "no /bin/bash to run the hooks with")

Run = collections.namedtuple("Run", "code err")


class HookFixture:
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        os.makedirs(os.path.join(self.tmp.name, ".claude"))

    def tearDown(self):
        self.tmp.cleanup()

    def run_hook(self, name, tool_input, tool="Bash", project=None):
        """The hook on one tool call, run in the project: exit code, stderr."""
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env["CLAUDE_PROJECT_DIR"] = folder = project or self.tmp.name
        data = self.pretooluse(tool, tool_input, folder)
        done = subprocess.run([os.path.join(HOOKS, name)], input=json.dumps(data), env=env, capture_output=True,
                              text=True, timeout=30, cwd=folder if os.path.isdir(folder) else None)
        return Run(done.returncode, done.stderr)

    @staticmethod
    def pretooluse(tool, tool_input, cwd):
        """The input as Claude Code sends it to a PreToolUse hook, for a fictional session:
        session_id, transcript_path, cwd, permission_mode, hook_event_name, tool_name, tool_input and
        tool_use_id."""
        session = str(uuid.uuid4())
        return {"session_id": session,
                "transcript_path": os.path.join(os.path.expanduser("~"), ".claude", "projects",
                                                "-Users-someone-jotform-glow-sync", session + ".jsonl"),
                "cwd": cwd, "permission_mode": "default", "hook_event_name": "PreToolUse", "tool_name": tool,
                "tool_input": dict(tool_input), "tool_use_id": "toolu_01" + uuid.uuid4().hex[:22].upper()}

    @staticmethod
    def all_of(fn, items):
        """fn over items, sixteen hooks at a time (each is a few short processes, mostly waiting on
        process start-up), results in order."""
        with concurrent.futures.ThreadPoolExecutor(16) as pool:
            return list(pool.map(fn, items))
