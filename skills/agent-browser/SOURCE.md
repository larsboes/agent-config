# Source

`SKILL.md` is based on the stub in
[vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser/tree/main/skills/agent-browser),
under the [Apache-2.0 licence](LICENSE). The description, the rules for sessions and domains and the
note about a missing guide are changed.

## Update the guide

`agent-browser skills get core` reads `~/.agent-browser/skill-data`. The standalone binary does not
include that folder. After `agent-browser` updates, replace it with the same tag's `skill-data/` folder:

```sh
v=$(agent-browser --version | awk '{print $2}'); tmp=$(mktemp -d)
gh api "repos/vercel-labs/agent-browser/tarball/v$v" | tar -xz -C "$tmp"
rm -rf ~/.agent-browser/skill-data && cp -R "$tmp"/*/skill-data ~/.agent-browser/
echo "$v" > ~/.agent-browser/skill-data/.version
```
