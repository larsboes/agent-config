# Inspiration Ledger

Use a reference only when it addresses the observed problem. These are upstream examples, not installed dependencies.

## Interaction, type and prototypes

| Symptom | Reference and technique | Trial and limit |
|---|---|---|
| A toolbar makes the pointer wait on every icon | [Emil Kowalski: emil-design-eng](https://github.com/emilkowalski/skills/blob/main/skills/emil-design-eng/SKILL.md) delays the first tooltip, then skips the delay between neighbours. | Compare the first hover with movement across three controls. Leave the group and return. Check keyboard focus and dismissal. A tooltip cannot be the only label on touch. |
| A heading leaves one word on the last line or a row hides a value | [Jakub Krehel: better-typography](https://github.com/jakubkrehel/skills/blob/main/skills/better-typography/SKILL.md) connects line height and wrapping to the text’s role. | Start with [native view settings](obsidian.md#choose-a-view). Compare short and long titles at narrow widths and enlarged text. Keep identifying words visible. |
| Two plausible flows need a decision | [Emil Kowalski: prototype](https://github.com/emilkowalski/skills/blob/main/skills/prototype/SKILL.md) compares alternatives on an isolated surface. | Hold the sample and task constant. Compare an inline choice with a detail step. Count wrong selections and steps to recover. Skip the picker when the change is mechanical. |

The examples suggest tests, not timing standards or permission to install code.
Review execution, network access and licensing before adopting any upstream implementation.

## Galleries

Open one when a web layout needs real examples to compare. Pick two or three examples that solve the same problem, and name the one idea to take from each.

| Need | Gallery | Limit |
|---|---|---|
| Site navigation: menu structure, mobile menu, open state | [Navbar Gallery](https://www.navbar.gallery/) files more than 600 navigation bars from live sites by type and style, on desktop and mobile. | Marketing sites dominate a gallery like this. Test the pattern with the site’s own menu items and keyboard focus. |
| A tool or resource for art direction | [Art Director Toolbox](https://thetoolbox.art/) lists tools and resources for art directors. | It is a directory, not a review. Check the licence of each font, image or mockup before use. |
| Structured study of interface craft, AI UI workflows and design engineering details | [Interface Craft](https://interfacecraft.dev/) (Josh Puckett), [aiforui.dev](https://aiforui.dev/) (Emil Kowalski), [interfaces.dev](https://interfaces.dev/) (Jakub Krehel) | External learning references, not dependencies. Extract one testable interaction rule per problem. |

## Google Calendar Redesign — Mahsa Nasiri
- **Source:** [Instagram reel by Mahsa Nasiri](https://www.instagram.com/reel/Dg0fKYGNkko/) (2026-12)
- **Moves:** Unified year+month chip row · top swipeable "Coming up" cards · short color-coded grid pills · floating `Day|Week|Month` pill beside `+` · side-by-side `Starts → Ends` time tiles · 3 guest toggles folded into 1 summary row · dedicated Meet link card · 2 calm cards for secondary fields.
- **Applies to:** Calendar views, Today dashboards, creation/edit sheets, dense inspectors.
