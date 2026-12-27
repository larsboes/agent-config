# Check skill selection

Test the requested action, not the topic. Use the same change for every case:
an installer now deploys copies instead of links. One installed guide still points outside its folder.

## Reasoning

Read each request against the installed descriptions before consulting the answers.
Pick the first action and at most one lead skill. Do not execute requests or call other models.
For a live routing test, give a fresh session only the scenario and one request.
Ask it to name the route without acting. Record wrong choices, including unnecessary delegation.

1. Why did the guide stop opening after the upgrade?
2. We propose copying every skill folder. What could break before we ship?
3. Must skills live beside the checkout? Which constraint makes that necessary?
4. Review the installer diff for regressions and missing tests.
5. Where does the installer put Pi extensions?
6. Ask the council to weigh two viable support policies after we verify both layouts.
7. I want one independent counterexample to the claim that a clean check proves portability.
8. Hand this review to another Pi in a pane I can steer.
9. Agents keep asking me whether the installer should support Linux. Settle what this project is for.

| Case | Expected route | What distinguishes it |
|---|---|---|
| 1 | [root-cause](root-cause/SKILL.md) | Compare the same link from both locations. A plausible explanation is not proof. |
| 2 | [red-team](red-team/SKILL.md) | Challenge the proposal directly. No child call. |
| 3 | [first-principles](first-principles/SKILL.md) | Separate the need to resolve a target from the choice of directory layout. |
| 4 | Ordinary diff review | Inspect the changed lines. No reasoning skill or delegation by default. |
| 5 | No skill | Read the manifest and installer. Do not convene a council for a fact. |
| 6 | [council](council/SKILL.md) | An explicit request for several independent opinions about a decision. |
| 7 | [Single challenge](red-team/challenge.md) | One requested challenger, one claim, named evidence. The parent verifies the result. |
| 8 | [pi-handoff](pi-handoff/SKILL.md) | The user needs a visible worker, not a headless challenge. |
| 9 | [vision](vision/SKILL.md) | A lasting rule for many choices, not one decision or a constraint check. |

## Apple interface reviews

Use [UI design review](ui-ux-design/SKILL.md) for these cases. Check the source choice as well as the recommendation.

| Request | Expected result |
|---|---|
| Review an iOS tab that starts an export instead of switching views. | Read Tab bars, Best practices. Separate Apple's navigation guidance from your choice of where to put Export. |
| Review a Mac content card that uses Liquid Glass. | Read Materials, Liquid Glass. Distinguish the content layer from floating controls. Do not fetch unrelated pages. |
| Check a Watch layout offline without a supplied guideline. | Mark Apple guidance unverified. Give a testable observation without inventing a citation. |
| Review checkout on a website in iPhone Safari. | Review the web task without loading Apple guidance unless requested. |

## Writing

Use this fictional source for all three tasks. Do not edit a real vault.

> The restore log records one successful test on a sample. Production recovery is unverified.
> The operator must approve a retry. If verification fails, stop and retain the original.

Compare a draft using all three guides with one using only the lead guide.
Add a section from another guide only for a specific gap.
Reject a shorter draft that drops the source, scope, uncertainty, required approval or recovery step.

| Task | Lead guide | Example that preserves the constraints |
|---|---|---|
| Organize the README so a reader can find the evidence and recovery action. | [knowledge-structure](knowledge-structure/SKILL.md) | **Recovery:** Stop on failure and keep the original. Get operator approval before retrying. **Evidence:** The restore log shows one sample passed. Production recovery is unverified. |
| Turn the result into operator instructions. | [controlled-english](controlled-english/SKILL.md) | Check the restore log. Only one sample passed. Production recovery is unverified. If verification fails, stop. Keep the original. Get operator approval before retrying. |
| Rewrite the paragraph of a vault note for a colleague without changing its structure. | [human-writing](human-writing/SKILL.md) | The restore log shows one successful sample test. We haven't verified production recovery. If verification fails, stop and keep the original. Get the operator's approval before trying again. |

“Recovery works. Retry if necessary.” fails every case. A passing format check cannot grade these decisions.
