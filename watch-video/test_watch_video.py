"""watch-video with fake agy, yt-dlp and speech: nothing is uploaded or downloaded."""

import contextlib
import importlib.machinery
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

HERE = Path(__file__).resolve().parent
loader = importlib.machinery.SourceFileLoader("watch_video", str(HERE / "watch-video"))
spec = importlib.util.spec_from_loader("watch_video", loader)
tool = importlib.util.module_from_spec(spec)
loader.exec_module(tool)
PROBE = tool.probe

# Records its arguments and the span its hook sets, then plays the scenario for this call.
AGY = """#!{python}
import json, os, pathlib, subprocess, sys, time
log = pathlib.Path({log!r})
hook = json.loads(pathlib.Path(".agents/hooks.json").read_text())["only-video"]["PreToolUse"][0]
video = [p for p in os.listdir(".") if p.startswith("video")][0]
number = len(list(log.parent.glob(log.name + ".*")))
step = {scenario!r}.split(",")[number] if "," in {scenario!r} else {scenario!r}
entry = {{"argv": sys.argv[1:], "files": sorted(os.listdir(".")), "cwd": os.getcwd()}}
if step == "invalid":
    print("error: INVALID_ARGUMENT (code 400): malformed", file=sys.stderr)
elif step == "quota":
    print("error: RESOURCE_EXHAUSTED (code 429): quota", file=sys.stderr)
elif step != "unopened":
    call = {{"toolCall": {{"name": "read_file", "args": {{"Path": os.path.join(os.getcwd(), video)}}}}}}
    done = subprocess.run(hook["hooks"][0]["command"], shell=True, input=json.dumps(call), capture_output=True, text=True)
    entry["options"] = json.loads(done.stdout)["overwrite"]["VideoOptions"]
if step == "badpart" and entry["options"]["StartTime"]:
    print("error: RESOURCE_EXHAUSTED (code 429): quota", file=sys.stderr)
    step = "quota"
pathlib.Path(f"{{log}}.{{time.time_ns()}}.{{os.getpid()}}").write_text(json.dumps(entry))
if step in ("invalid", "quota"):
    sys.exit(3)
watched = "nothing" if step == "blind" else "picture and sound"
answer = f"00:01 a red square\\n\\nWATCHED: {{watched}}"
print(json.dumps({{"result": {{"status": "SUCCESS", "response": answer + "\\nhook text\\n" + answer}}}}))
"""


class WatchVideo(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.dir)
        self.bin = self.dir / "bin"
        self.bin.mkdir()
        self.overlay = self.dir / "overlay"
        self.overlay.mkdir()
        self.log = self.dir / "agy.json"
        self.video = self.dir / "clip.mov"
        self.video.write_bytes(b"video")
        env = {
            "PATH": f"{self.bin}:{os.environ['PATH']}",
            "AGENT_CONFIG_PRIVATE": str(self.overlay),
            "TMPDIR": str(self.dir),
        }
        patch = mock.patch.dict(os.environ, env)
        patch.start()
        self.addCleanup(patch.stop)
        self.addCleanup(setattr, tempfile, "tempdir", tempfile.tempdir)
        tempfile.tempdir = str(self.dir)
        self.script("yt-dlp", "#!/bin/sh\necho 'yt-dlp must not run' >&2\nexit 9\n")
        self.agy("ok")
        self.length(60)

    def length(self, seconds):
        patch = mock.patch.object(
            tool, "probe", lambda _: (seconds, {"video", "audio"})
        )
        patch.start()
        self.addCleanup(patch.stop)

    def script(self, name, text):
        path = self.bin / name
        path.write_text(text)
        path.chmod(0o755)
        return path

    def agy(self, scenario):
        self.script(
            "agy",
            AGY.format(python=sys.executable, log=str(self.log), scenario=scenario),
        )

    def calls(self):
        logs = sorted(self.dir.glob(self.log.name + ".*"))
        return [json.loads(log.read_text()) for log in logs]

    def forget(self):
        for log in self.dir.glob(self.log.name + ".*"):
            log.unlink()

    def run_tool(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = tool.main([str(a) for a in argv])
        return code, out.getvalue(), err.getvalue()

    def test_local_file_needs_a_destination(self):
        code, _, err = self.run_tool(self.video, "what?")
        self.assertEqual(code, 64)
        self.assertIn("--private", err)
        self.assertEqual(self.calls(), [])

    def test_online_answer_names_engine_and_blocks_tools(self):
        code, out, err = self.run_tool(
            self.video, "--online", "what colour?", "--start", "0:05"
        )
        self.assertEqual((code, err), (0, ""))
        self.assertIn("Sent to Google", out)
        self.assertIn("Received: picture and sound", out)
        self.assertEqual(out.count("a red square"), 1)
        self.assertNotIn("WATCHED", out)
        call = self.calls()[0]
        self.assertEqual(call["files"], [".agents", "video.mov"])
        settings = json.loads(call["argv"][call["argv"].index("--settings") + 1])
        self.assertIn("command(*)", settings["permissions"]["deny"])
        self.assertIn("what colour?", call["argv"][-1])
        self.assertIn("00:05 to 01:00 of a longer video", call["argv"][-1])
        self.assertEqual(call["options"]["StartTime"], 5000)
        self.assertEqual(call["options"]["EndTime"], 60000)
        self.assertEqual(self.video.read_bytes(), b"video")
        self.assertFalse(Path(call["cwd"]).exists())

    def test_gate_opens_only_the_video(self):
        gate = self.dir / "gate.py"
        gate.write_text(tool.GATE)

        def decide(text):
            result = subprocess.run(
                [
                    sys.executable,
                    "-I",
                    str(gate),
                    "/r/video.mp4",
                    "0",
                    "9",
                    self.dir / "m",
                ],
                input=text,
                capture_output=True,
                text=True,
            )
            return json.loads(result.stdout)["decision"]

        def call(name, **args):
            return json.dumps({"toolCall": {"name": name, "args": args}})

        self.assertEqual(decide(call("read_file", Path="/r/video.mp4")), "allow")
        self.assertEqual(decide(call("read_file", Path="/r/../etc/hosts")), "deny")
        self.assertEqual(
            decide(call("run_command", CommandLine="cat /r/video.mp4")), "deny"
        )
        self.assertEqual(decide(call("search_web", Path="/r/video.mp4")), "deny")
        self.assertEqual(decide("not json"), "deny")

    def test_retries_a_rejected_video_once(self):
        self.agy("invalid,ok")
        code, out, err = self.run_tool(self.video, "--online")
        self.assertEqual(code, 0)
        self.assertIn("trying once more", err)
        self.forget()
        self.agy("invalid,invalid,ok")
        self.assertEqual(self.run_tool(self.video, "--online")[0], 1)
        self.assertEqual(len(self.calls()), 2)

    def test_quota_failure_stops_without_another_engine(self):
        self.agy("quota,ok")
        code, out, err = self.run_tool(self.video, "--online")
        self.assertEqual((code, out), (1, ""))
        self.assertIn("RESOURCE_EXHAUSTED", err)
        self.assertEqual(len(self.calls()), 1)

    def test_drops_an_answer_given_without_opening_the_video(self):
        self.agy("unopened")
        code, out, err = self.run_tool(self.video, "--online")
        self.assertEqual((code, out), (1, ""))
        self.assertIn("without opening", err)

    def test_drops_an_answer_when_the_model_received_nothing(self):
        self.agy("blind")
        code, out, err = self.run_tool(self.video, "--online")
        self.assertEqual((code, out), (1, ""))
        self.assertIn("did not confirm", err)

    def test_long_video_is_watched_to_the_end_in_parts(self):
        self.length(3709.6)
        code, out, _ = self.run_tool(self.video, "--online")
        self.assertEqual(code, 0)
        spans = sorted(
            (c["options"]["StartTime"], c["options"]["EndTime"]) for c in self.calls()
        )
        self.assertEqual(len(spans), 7)
        self.assertEqual((spans[0][0], spans[-1][1]), (0, 3709600))
        for before, after in zip(spans, spans[1:]):
            self.assertEqual(before[1], after[0])
        self.assertIn("## 1:00:00 to 1:01:49", out)

    def test_missing_part_is_named_and_fails(self):
        self.length(1200)
        self.agy("badpart")
        code, out, _ = self.run_tool(self.video, "--online")
        self.assertEqual(code, 1)
        self.assertIn("a red square", out)
        self.assertIn("NOT WATCHED: agy: error: RESOURCE_EXHAUSTED", out)

    def test_split_joins_a_short_rest(self):
        self.assertEqual(tool.split(0, 620), [(0, 620)])
        self.assertEqual(tool.split(0, 631), [(0, 600), (600, 631)])

    def test_link_uses_yt_dlp_without_its_config(self):
        self.script(
            "yt-dlp",
            f'#!/bin/sh\necho "$@" > {self.dir}/yt.txt\nprintf x > download.mp4\n',
        )
        self.assertEqual(self.run_tool("https://video.example/1", "what?")[0], 0)
        self.assertIn("--ignore-config", (self.dir / "yt.txt").read_text())

    def test_overlay_names_the_downloader_for_a_host(self):
        got = self.script(
            "get",
            f'#!/bin/sh\necho "$1" > {self.dir}/got.txt\necho note\necho {self.video}\n',
        )
        (self.overlay / "watch-video.json").write_text(
            json.dumps({"downloaders": {"reels.example": [str(got)]}})
        )
        url = "https://www.reels.example/reel/1"
        self.assertEqual(self.run_tool(url)[0], 0)
        self.assertEqual((self.dir / "got.txt").read_text().strip(), url)
        self.assertTrue(self.video.exists())

    def test_never_falls_back_to_yt_dlp_for_a_named_host(self):
        stop = self.script("get", "#!/bin/sh\necho 'STOP: VPN is off' >&2\nexit 1\n")
        config = self.overlay / "watch-video.json"
        config.write_text(json.dumps({"downloaders": {"reels.example": [str(stop)]}}))
        _, _, err = self.run_tool("https://reels.example/1")
        self.assertIn("VPN is off", err)
        config.write_text("{broken")
        code, _, err = self.run_tool("https://reels.example/1")
        self.assertEqual(code, 1)
        self.assertIn("is invalid", err)
        self.assertEqual(self.calls(), [])

    def test_times(self):
        self.assertEqual(tool.seconds("1:02:03"), 3723)
        self.assertEqual(tool.clock(3723), "1:02:03")
        with self.assertRaises(tool.argparse.ArgumentTypeError):
            tool.seconds("soon")

    @unittest.skipUnless(
        shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs ffmpeg"
    )
    def test_private_makes_frames_and_transcript_without_agy(self):
        clip = self.dir / "real.mp4"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=d=6:s=320x240"]
            + ["-f", "lavfi", "-i", "sine=d=6", "-shortest", str(clip)],
            check=True,
            stdin=subprocess.DEVNULL,
        )
        speech = self.script(
            "speech",
            """#!/bin/sh\necho '{"start": 1.5, "text": "hello", "confidence": 0.2}'\n""",
        )
        with (
            mock.patch.object(tool, "speech_helper", lambda: str(speech)),
            mock.patch.object(tool, "probe", PROBE),
        ):
            code, out, _ = self.run_tool(
                clip, "--private", "--start", "2", "--end", "6", "--frames", "2"
            )
        self.assertEqual(code, 0)
        self.assertIn("frame-01-00-03.jpg", out)
        self.assertIn("frame-02-00-05.jpg", out)
        self.assertIn("[00:03] hello", out)
        self.assertIn("Low: check --language", out)
        self.assertEqual(self.calls(), [])

    @unittest.skipUnless(
        shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs ffmpeg"
    )
    def test_shrink_keeps_the_clock_and_blanks_the_rest(self):
        clip, small = self.dir / "white.mp4", self.dir / "small.mp4"
        subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=white:d=12:s=320x240"]
            + ["-f", "lavfi", "-i", "sine=d=12", "-shortest", str(clip)],
            check=True,
            stdin=subprocess.DEVNULL,
        )
        tool.shrink(clip, {"video", "audio"}, 5, 9, small)
        self.assertAlmostEqual(PROBE(small)[0], 9, delta=1)
        gray = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(small), "-vf", "scale=1:1"]
            + ["-f", "rawvideo", "-pix_fmt", "gray", "-"],
            capture_output=True,
            check=True,
            stdin=subprocess.DEVNULL,
        ).stdout
        self.assertLess(gray[2], 40)
        self.assertGreater(gray[7], 200)


if __name__ == "__main__":
    unittest.main()
