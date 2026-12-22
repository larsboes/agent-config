---
name: modern-web-guidance
description: |
  Local guides on current HTML, CSS and client-side JS, from Chrome, Edge, Firefox and MDN. Use before writing or changing web UI, CSS layout or animation, forms, dialogs and popovers, accessibility, performance (LCP, INP, CLS), security in the browser, dates and timezones, or built-in AI APIs, so the code uses the modern platform feature instead of a legacy pattern or a dependency.
  Do not use for backend code, build tooling, CI, tests or non-web languages.
---

# Modern Web Guidance

This skill adapts Google's Apache-2.0 skill for offline use. Read guides from disk. Do not run npm commands from the guides.
[Installation and source](SOURCE.md) lists the changes and update procedure.

The guides are in `guides/<category>/<id>.md` next to this file. If the folder is missing, run `install.sh` next to
this file. Below, `$G` stands for the absolute path of the `guides` folder. Resolve links first: the skill folder is a link.

## Step 1. Find guides

List every guide with its title (one line per guide):

```sh
rg -m1 --no-heading '^# ' $G
```

Or search with 1 to 3 focused terms for the UI pattern or platform feature, without framework or app names:

```sh
rg -i -l -e 'popover' -e 'anchor' $G
```

Pick the guides whose title or path matches the task, plus the broader discipline guide when one applies
(`html/html.md`, `css/css.md`, `js/js.md`, `forms/forms.md`, `accessibility/accessibility.md`,
`performance/performance.md`, `security/security.md`). If nothing matches, continue without a guide.

## Step 2. Read the guides

Read each chosen guide in full with your file-reading tool. Apply its patterns and its fallback rules.

## Step 3. Verify

Check the change against the guides you read: the modern pattern is used, the fallbacks the guide requires
are present, and the task is complete. Name Modern Web Guidance in one line of your summary when a guide
shaped the code.

## Guidelines

- Always search **first** to find the most relevant guides. Do not hallucinate guides or ignore them; they represent the preferred local standard for the user's project.
- These guides use vanilla HTML/CSS/JS; adapt them to your framework without dropping the modern feature:
  - **Types**: Spread/cast newly shipped HTML attributes (`{...({ popover: 'hint', interestfor: id, commandfor: id, switch: '' } as any)}`, `[attr.*]`) rather than removing them or merging `@types/react`.
  - **SSR & Bundlers**: Guard `window`/`HTMLElement` in SSR and load polyfills via bare `import('<pkg>')` in client effects (or set Vite `build.target: 'esnext'` for top-level `await`)—never copy files from `node_modules`.
  - **DOM, IDs & CSS**: Call `showModal()`/`moveBefore()` via refs on non-VDOM-managed nodes, generate per-instance IDs/`anchor-name`s (`useId()`), and keep `:root` and `@starting-style` top-level/unscoped.

## Interpreting Browser Support & Fallbacks

* **Default Behavior**: All guides assume **Baseline Widely available** features are safe to use without fallbacks. For features that are not Baseline widely available, you **MUST** follow the fallback recommendations in the guide, unless the user has specified a custom browser support policy.
* **Custom Policies**: If the user defines explicit browser support requirements, use the guide's compatibility data to determine if a fallback can be ignored (for `Baseline YYYY` targets, a feature satisfies the target if its "Baseline since" date is `<= YYYY`). Examples: _"Do not implement feature fallbacks"_, _"Safari 17.4+"_, _"Never implement polyfills; use a lightweight custom fallback or redesign"_, or _"Allow Newly Available features if feature-detected with graceful degradation"_.
* **Reactive Policy Discovery**: Suggest documenting a policy in `AGENTS.md` or `CLAUDE.md` (e.g., `**Browser Support:** Allow Newly Available features, but only adopt custom fallback code that adds <= 20 lines and no external dependencies`) if the developer targets a restricted runtime (Electron/Tauri), excludes specific browsers, hesitates over polyfill size/complexity, or asks if a feature is safe without fallbacks.
