"""night-queue against a throwaway git repository, fake probes and trivial commands."""

from datetime import datetime
import importlib.machinery
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
loader = importlib.machinery.SourceFileLoader("night_queue", str(HERE / "night-queue"))
spec = importlib.util.spec_from_loader("night_queue", loader)
nq = importlib.util.module_from_spec(spec)
loader.exec_module(nq)

NIGHT = datetime(2026, 12, 18, 3, 0)
CONFIG = {"window": ["01:00", "07:00"], "idle_minutes": 20}


def probes(now=NIGHT, ac=True, cool=True, idle=3600.0):
    return nq.Probes(
        now=lambda: now,
        on_ac=lambda: ac,
        thermal_nominal=lambda: cool,
        idle_seconds=lambda: idle,
    )


def commit(repo: Path, name: str) -> None:
    (repo / name).write_text(name)
    subprocess.run(["git", "-C", repo, "add", name], check=True)
    subprocess.run(
        [
            "git",
            "-C",
            repo,
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-qm",
            name,
        ],
        check=True,
    )


class QueueTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp()).resolve()
        self.repo = self.tmp / "demo"
        self.repo.mkdir()
        subprocess.run(["git", "init", "-q", self.repo], check=True)
        commit(self.repo, "a")
        allow = self.tmp / "allowlists"
        allow.mkdir()
        (allow / "demo.txt").write_text("# comment\ntrue\npython3 -c\nbun run doctor\n")
        self.queue = nq.Queue(self.tmp / "state", allow)

    def add(self, *argv: str) -> dict:
        return self.queue.enqueue(self.repo, list(argv), "test", NIGHT)

    def test_refuses_command_outside_allowlist(self):
        for argv in (["rm", "-rf", "/"], ["bun", "run", "doctor;"], ["bun", "run"]):
            with self.assertRaises(PermissionError):
                self.add(*argv)
        self.assertEqual(self.queue.jobs(), [])

    def test_records_job_and_longest_prefix(self):
        job = self.add("bun", "run", "doctor", "--plan")
        self.assertEqual(job["prefix"], "bun run doctor")
        self.assertEqual(job["head_enqueued"], nq.git(self.repo, "rev-parse", "HEAD"))
        self.assertEqual((job["caller"], job["state"]), ("test", "queued"))

    def test_worktree_shares_allowlist(self):
        wt = self.tmp / "demo-wt" / "branch"
        subprocess.run(
            ["git", "-C", self.repo, "worktree", "add", "-q", wt], check=True
        )
        job = self.queue.enqueue(wt, ["true"], "test", NIGHT)
        self.assertEqual(job["repo"], str(wt))

    def test_moved_head_runs_and_records_both_commits(self):
        job = self.add("true")
        commit(self.repo, "b")
        self.assertEqual(nq.run(self.queue, CONFIG, probes(), log=lambda _: None), 1)
        done = self.queue.jobs()[0]
        self.assertEqual((done["state"], done["exit_code"]), ("done", 0))
        self.assertTrue(done["head_moved"])
        self.assertNotEqual(done["head_run"], job["head_enqueued"])
        self.assertEqual(done["head_enqueued"], job["head_enqueued"])
        self.assertIn("head", nq.report_lines(self.queue.jobs(), None)[0])

    def test_logs_output_and_failure(self):
        self.add("python3", "-c", "import sys; print('hello'); sys.exit(3)")
        nq.run(self.queue, CONFIG, probes(), log=lambda _: None)
        job = self.queue.jobs()[0]
        self.assertEqual((job["state"], job["exit_code"]), ("failed", 3))
        self.assertIn("hello", Path(job["log"]).read_text())

    def test_missing_worktree_is_skipped(self):
        self.add("true")
        subprocess.run(["rm", "-rf", self.repo / ".git"], check=True)
        nq.run(self.queue, CONFIG, probes(), log=lambda _: None)
        job = self.queue.jobs()[0]
        self.assertEqual((job["state"], job["reason"]), ("skipped", "worktree gone"))

    def test_gate_blocks_run(self):
        self.add("true")
        msgs = []
        self.assertEqual(
            nq.run(self.queue, CONFIG, probes(idle=60), log=msgs.append), 0
        )
        self.assertEqual(self.queue.jobs()[0]["state"], "queued")
        self.assertIn("idle", msgs[-1])

    def test_rechecks_before_each_job(self):
        self.add("true")
        self.add("true")
        calls = iter([True, False])
        p = probes()
        p.on_ac = lambda: next(calls)
        self.assertEqual(nq.run(self.queue, CONFIG, p, log=lambda _: None), 1)
        self.assertEqual([j["state"] for j in self.queue.jobs()], ["done", "queued"])

    def test_cancel_and_clear(self):
        self.add("true")
        self.assertEqual(nq.cancel(self.queue, 1), "canceled 1")
        self.assertEqual(nq.run(self.queue, CONFIG, probes(), log=lambda _: None), 0)
        self.assertEqual(nq.clear_finished(self.queue), 1)
        self.assertEqual(self.queue.jobs(), [])

    def test_stale_running_job_is_interrupted(self):
        self.add("true")
        nq.update(self.queue, 1, state="running")
        nq.run(self.queue, CONFIG, probes(), log=lambda _: None)
        self.assertEqual(self.queue.jobs()[0]["state"], "interrupted")


class OrderTest(unittest.TestCase):
    def job(self, id, prefix, state="queued", **kw):
        return {"id": id, "prefix": prefix, "state": state, **kw}

    def test_fifo_without_durations(self):
        jobs = [self.job(1, "b"), self.job(2, "a")]
        self.assertEqual(nq.next_job(jobs)["id"], 1)

    def test_shortest_known_first_then_unknown(self):
        jobs = [
            self.job(1, "slow", "done", duration=900.0, finished="2026-12-17T02:00:00"),
            self.job(2, "fast", "done", duration=30.0, finished="2026-12-17T03:00:00"),
            self.job(3, "new"),
            self.job(4, "slow"),
            self.job(5, "fast"),
        ]
        self.assertEqual(nq.next_job(jobs)["id"], 5)
        jobs[4]["state"] = "done"
        self.assertEqual(nq.next_job(jobs)["id"], 4)

    def test_latest_duration_wins(self):
        jobs = [
            self.job(1, "x", "done", duration=10.0, finished="2026-12-17T02:00:00"),
            self.job(2, "x", "failed", duration=99.0, finished="2026-12-17T04:00:00"),
        ]
        self.assertEqual(nq.known_durations(jobs), {"x": 99.0})


class GateTest(unittest.TestCase):
    def test_window(self):
        self.assertTrue(nq.in_window(NIGHT, "01:00", "07:00"))
        self.assertFalse(nq.in_window(NIGHT.replace(hour=7), "01:00", "07:00"))
        self.assertTrue(nq.in_window(NIGHT.replace(hour=23), "22:00", "06:00"))
        self.assertFalse(nq.in_window(NIGHT.replace(hour=12), "22:00", "06:00"))

    def test_each_gate(self):
        self.assertEqual(nq.blockers(CONFIG, probes()), [])
        self.assertIn(
            "outside window", nq.blockers(CONFIG, probes(now=NIGHT.replace(hour=14)))[0]
        )
        self.assertEqual(nq.blockers(CONFIG, probes(ac=False)), ["on battery"])
        self.assertEqual(
            nq.blockers(CONFIG, probes(cool=False)), ["thermal state not nominal"]
        )
        self.assertIn("idle", nq.blockers(CONFIG, probes(idle=19 * 60))[0])

    def test_window_override_applies_to_its_night_only(self):
        at = NIGHT.replace(hour=2, minute=30)
        evening = (at - nq.timedelta(hours=12)).date().isoformat()
        config = {
            **CONFIG,
            "window": ["02:00", "06:00"],
            "window_overrides": {evening: ["03:00", "06:00"]},
        }
        self.assertIn(
            "outside window 03:00-06:00", nq.blockers(config, probes(now=at))[0]
        )
        self.assertEqual(nq.blockers(config, probes(now=at + nq.timedelta(days=1))), [])

    def test_parsers(self):
        self.assertTrue(
            nq.parse_on_ac("Now drawing from 'AC Power'\n -InternalBattery-0")
        )
        self.assertFalse(nq.parse_on_ac("Now drawing from 'Battery Power'\n"))
        self.assertEqual(
            nq.parse_idle_seconds('  "HIDIdleTime" = 1500000000000'), 1500.0
        )
        self.assertTrue(
            nq.parse_therm_nominal("Note: No thermal warning level has been recorded")
        )
        self.assertFalse(nq.parse_therm_nominal("CPU_Speed_Limit \t= 70"))

    def test_since(self):
        self.assertEqual(nq.parse_since("12h", NIGHT), NIGHT.replace(hour=15, day=17))
        self.assertEqual(nq.parse_since("2026-12-17", NIGHT), datetime(2026, 12, 17))


class ConfigTest(unittest.TestCase):
    def test_shipped_config_and_allowlists_parse(self):
        config = json.loads((HERE / "config.json").read_text())
        self.assertEqual(len(config["window"]), 2)
        examples = list((HERE.parent / "example/night-queue/allowlists").glob("*.txt"))
        self.assertTrue(examples)
        for path in examples:
            self.assertTrue(nq.load_allowlist(path), path)


if __name__ == "__main__":
    unittest.main()
