import { expect, test } from "bun:test";
import { parse, shellCommands } from "./shell.ts";

const words = (line: string) => shellCommands(line).map((c) => c.words.join(" "));

test("splits at separators outside quotes, comments and redirections", () => {
  expect(words("a 1 && b 2 || c; d & e | f\ng")).toEqual(["a 1", "b 2", "c", "d", "e", "f", "g"]);
  expect(words("a 'x; y' \"p && q\" r\\;s")).toEqual(["a x; y p && q r;s"]);
  expect(words("a 2>&1 >/dev/null &>log <in b")).toEqual(["a b"]);
  expect(words("a # don't; b\nc")).toEqual(["a", "c"]);
  expect(words("a \\\n  b")).toEqual(["a b"]);
  expect(words("a $'it\\'s; b' c")).toEqual(["a it's; b c"]);
});

test("finds commands inside substitutions, scripts and heredocs", () => {
  expect(words("a \"$(b 1; c)\" `d`")).toEqual(["b 1", "c", "d", "a $() $()"]);
  expect(words("a <(b)")).toEqual(["b", "a $()"]);
  expect(words("bash -lc 'a; b'")).toEqual(["bash -lc a; b", "a", "b"]);
  expect(words("cat <<'EOF'\ndon't $(x)\nEOF\nb")).toEqual(["cat", "b"]);
  expect(words("cat <<EOF\ndon't $(x)\nEOF\nb")).toEqual(["cat", "x", "b"]);
  expect(words("sh <<'EOF'\na\nEOF")).toEqual(["sh", "a"]);
});

test("looks through prefixes, paths and git's global options", () => {
  expect(words("FOO=1 /bin/a b")).toEqual(["a b"]);
  expect(words("if true; then a; fi")).toEqual(["true", "a"]);
  expect(words("env -i X=1 a b")).toEqual(["env -i X=1 a b", "a b"]);
  expect(words("xargs -0 -n 1 a -b")).toEqual(["xargs -0 -n 1 a -b", "a -b"]);
  expect(words("timeout -k 5 60 a")).toEqual(["timeout -k 5 60 a", "a"]);
  expect(words("git -C /r -c k=v --no-pager log -1")).toEqual(["git log -1"]);
});

test("names the variables a command expands, but not length or presence checks", () => {
  const names = (line: string) => shellCommands(line).flatMap((c) => c.expansions);
  expect(names("a $B \"${C}\" \"${D:-x}\" '$E' \\$F")).toEqual(["B", "C", "D"]);
  expect(names("a ${#B} ${C:+set} ${D+set}")).toEqual([]);
});

test("reports source that does not parse", () => {
  expect(parse("a 'b'").complete).toBe(true);
  for (const line of ["a 'b", "a \"b", "a $(b", "a `b", "cat <<EOF\nx"]) expect(parse(line).complete, line).toBe(false);
});
