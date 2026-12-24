import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { decide as agy } from "./agy-hook.ts";
import { decide as claude } from "./claude-hook.ts";
import { gatedPath, loadVault, vaultDenial } from "./vault.ts";

test("the vault gate works from nested sessions and through linked parents", () => {
  const root = mkdtempSync(join(tmpdir(), "vault-guard-"));
  const vault = { root, protected: ["notes/inbox/sealed", "private"], addresses: [] };
  try {
    const notes = join(root, "Notes");
    mkdirSync(notes);
    symlinkSync(notes, join(root, "alias"));
    for (const path of ["Inbox/Sealed/new", "@Inbox/Sealed", "../alias/inbox/SEALED/new", "../Private",
      pathToFileURL(join(notes, "Inbox/Sealed/file")).href]) {
      expect(gatedPath(path, notes, vault), path).toBe(true);
    }
    expect(gatedPath("Inbox/Sealed-notes", notes, vault)).toBe(false);
    expect(vaultDenial("ls Inbox/Sealed", notes, vault)).toBeTruthy();
    expect(vaultDenial("ls Inbox/Sealed-notes", notes, vault)).toBeUndefined();
    expect(vaultDenial("cat 'My Folder/Notes/Inbox/Sealed/a'", "/tmp", vault)).toBeTruthy();
    expect(vaultDenial(`cat ${root}/Private/a`, "/tmp", vault)).toBeTruthy();
    expect(vaultDenial("ls /private/tmp", "/tmp", vault)).toBeUndefined();
    for (const command of ["rm -r build", "git clean -fd", "find . -delete", "/bin/rm -rf build", "command rm -r build",
      "sleep 1 & rm -r build", "echo $(rm -r build)", "find . -exec rm {} +", "find . -name .DS_Store -delete",
      "git -C sub clean -fd", "FOO=1 rm -r build", "ls | xargs rm -r", "osascript -e 'x & rm -r build'"]) {
      expect(vaultDenial(command, notes, vault), command).toBeTruthy();
      expect(vaultDenial(command, root + "-other", vault), command).toBeUndefined();
    }
    for (const command of ["rm note.md", "rm -- -r", "git status", "find . -name '*.md'", "npm run dev & ls"]) {
      expect(vaultDenial(command, notes, vault), command).toBeUndefined();
    }
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("the rules come from guard.json in the private overlay, and a broken file blocks", () => {
  const overlay = mkdtempSync(join(tmpdir(), "overlay-"));
  const saved = process.env.AGENT_CONFIG_PRIVATE;
  process.env.AGENT_CONFIG_PRIVATE = overlay;
  try {
    expect(loadVault()).toBeUndefined();
    expect(gatedPath("/notes/Inbox/Sealed", "/tmp")).toBe(false);
    writeFileSync(join(overlay, "guard.json"), '{"vault": "/notes", "protected": ["Inbox/Sealed/"]}');
    expect(loadVault()).toEqual({ root: "/notes", protected: ["inbox/sealed"], addresses: [] });
    expect(gatedPath("/notes/Inbox/Sealed/a", "/tmp")).toBe(true);
    expect(claude({ tool_name: "Bash", tool_input: { command: "ls /notes/Inbox/Sealed" }, cwd: "/tmp" }))
      .toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    expect(agy({ toolCall: { name: "view_file", args: { AbsolutePath: "/notes/Inbox/Sealed/a" } }, cwd: "/tmp" }))
      .toMatchObject({ decision: "deny" });
    for (const broken of ["{", '{"vault": 1}', '{"vault": "/notes", "protected": ["/"]}',
      '{"vault": "/notes", "addresses": ["notes.example/people"]}', '{"vault": "/notes", "addresses": ["https://notes.example/"]}']) {
      writeFileSync(join(overlay, "guard.json"), broken);
      expect(() => gatedPath("/tmp/a", "/tmp")).toThrow();
    }
    const hook = Bun.spawnSync([process.execPath, join(import.meta.dir, "agy-hook.ts")], {
      stdin: Buffer.from('{"toolCall": {"name": "view_file", "args": {"AbsolutePath": "/tmp/a"}}}'),
      env: { ...process.env, AGENT_CONFIG_PRIVATE: overlay },
    });
    expect(JSON.parse(hook.stdout.toString())).toMatchObject({ decision: "deny" });
  } finally {
    if (saved === undefined) delete process.env.AGENT_CONFIG_PRIVATE;
    else process.env.AGENT_CONFIG_PRIVATE = saved;
    rmSync(overlay, { recursive: true });
  }
});

test("a web client cannot open a protected address, and other work with its text goes on", () => {
  const vault = { root: "/notes", protected: [], addresses: [new URL("https://notes.example:8443/people"), new URL("https://notes.example:8443/api/people")] };
  const denied = (command: string) => vaultDenial(command, "/tmp", vault);
  for (const command of ["curl -s https://notes.example:8443/people", "curl https://NOTES.example:8443/people/12?a=1", "curl \"$URL/api/people\"",
    "curl -s ${URL}/people | jq .", "curl -s $(cat ~/url)/api/people", "U=x; for i in 1; do curl $U/people; done", "/usr/bin/curl `cat url`/people",
    "interceptor open https://notes.example:8443/people", "interceptor run - <<'X'\nopen \"https://notes.example:8443/people\"\nX"]) {
    expect(denied(command), command).toBeTruthy();
  }
  for (const command of ["curl https://notes.example:8443/places", "curl https://notes.example:8443/peoples", "curl https://other.example/people",
    "curl $URL/api/places", "rg '/api/people' src", "cat > page.ts <<'X'\nfetch(`${origin}/people`)\nX", "git log -- routes/people", "tools/move people --import"]) {
    expect(denied(command), command).toBeUndefined();
  }
});
