# Upstream

Source: [nicobailon/pi-web-access](https://github.com/nicobailon/pi-web-access) by Nico Bailon, [MIT](LICENSE).

Base commit: `4427fb2044adcd176ced091dc82ff787f3b039ff`

## Local changes

- **Cookie consent.** In [the consent policy](gemini-web-config.ts), `allowBrowserCookies: false`
  stops consent prompts that a tool starts, and keeps browser profile names out of setup hints.
  An environment opt-in or a session grant still takes precedence.
  [Test](test/browser-cookie-consent.test.mjs).
- **Exa retry.** Keyless Exa retries a filtered search on the basic MCP tool only if Exa reports that
  the advanced tool is missing. Rate limits and other failures do not trigger the retry.
  [Test](test/exa-mcp-replies.test.mjs).
- **Dependencies.** The [manifest](package.json) raises the minimum Undici version to 8.14.1 for its
  [security fixes](https://github.com/nodejs/undici/releases/tag/v8.14.1), raises linkedom to 0.18.15 for
  css-what 8.1.0, and updates defuddle, the MCP SDK, TypeBox, TypeScript and the Pi packages used for tests.
- **Docs.** The README and changelog describe the consent change.
- **Left out.** `.github/`, `banner.png` and `pi-web-fetch-demo.mp4`. `package.json` still names the
  two media files, so that updates merge cleanly.

## Bring in a newer version

1. Review the upstream changes between the base commit and the new commit, the lockfile included.
2. Commit or set aside other work. From the root of this repository, run:

   ```sh
   pi/update-web-access <full commit hash>
   ```

   The script fetches both commits, applies the difference with a three-way merge and records the
   new base commit above. It does not commit.
3. Resolve each conflict. Keep the local changes listed above unless upstream now covers them.
4. Check the result in this folder:

   ```sh
   npm ci --ignore-scripts --no-audit --no-fund
   npm audit
   npm run typecheck
   npm test
   ```

5. Start a fresh Pi session and test one search and one fetch. Then commit.

To go back, revert the commit and run `npm ci` again.

`npm audit` covers known advisories in the dependencies. It does not review the source. Pi
extensions run with your user's permissions.
