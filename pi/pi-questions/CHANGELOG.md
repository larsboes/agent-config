# Changelog

## [0.1.0] - 2026-12-16

First release as its own package. Before this, `questions.ts` was part of
[obsidian-pi-learn](https://github.com/larsboes/obsidian-config/tree/main/plugins/pi-learn).

- A Pi package: a `pi` manifest, and the host packages as `peerDependencies`.
- The tools register at `session_start`, so a second copy loads without a conflict error.
- `ask`: `b` goes back to the previous question and restores its note. An empty free-text answer is ignored.
- `quiz` and `narrow` close when the tool call is aborted. Host clients use the abortable `input` dialog for every widget.
- Every widget reports Pi as blocked on a question (OSC 7501) while it waits.
- The schemas enforce option counts and integer indexes. Without a terminal, a tool returns `isError`.
- `quiz` shows its `purpose` in the header.
- Fixed: the `narrow` description said Enter finishes. `d` finishes; Enter keeps.
- Removed `recall`, `spot` and `order`. They only work inside Learn, and Learn now ships them.
