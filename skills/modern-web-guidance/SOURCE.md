# Source

[GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) supplies the
guides and the original skill, under the [Apache-2.0 licence](LICENSE).

`SKILL.md` is modified: it reads local files instead of running the latest npm CLI, and it omits the
CLI's legacy scan. The guides are not in this repository. [install.sh](install.sh) pins the revision,
checks that the licence is unchanged and copies the guides into the ignored `guides/` folder. It
refuses to overwrite different guide files.

## Update

1. Review the upstream skill, the guide diff and the licence.
2. Do not adopt instructions that execute downloads or install packages.
3. Move the old `guides/` folder aside. Change the pin in `install.sh` and run it.
4. Compare the guides before you discard the old copy.
