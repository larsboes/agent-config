---
name: first-principles
description: Break a problem down to what it is made of, sort every constraint into hard (physics, math, verified fact), soft (a choice someone can change) or assumption (untested), then rebuild the solution from the hard constraints only. Use when the owner says "first principles", "is that a real constraint", "rebuild from scratch", "why do we do it this way", or when a cost, a design or a "we can't" is accepted without evidence. Use for questioning a constraint, not for diagnosing a failure, reviewing a diff or implementing a fix.
---

# First principles

Reasoning by analogy copies what others did and inherits their assumptions. This skill
separates what cannot change from what was only inherited, then rebuilds from the part that
cannot change. Method adapted from the LifeOS FirstPrinciples skill by Daniel Miessler ([MIT](LICENSE-LifeOS)),
[source](https://github.com/danielmiessler/LifeOS/tree/main/LifeOS/install/skills/FirstPrinciples).

## Steps

1. **Deconstruct.** State the irreducible job as an outcome, not a mechanism ("get the right
   note in front of me when I need it", not "a search index"). List the parts and their real
   values: measured cost, size, time. Mark each part as serving the job or not.
2. **Challenge.** Classify every constraint:

   | Type | Test | Can change? |
   |---|---|---|
   | Hard | Would breaking it break physics, math or a verified fact? | No |
   | Soft | Could someone decide otherwise (policy, tool choice, convention, budget)? | Yes |
   | Assumption | Has it been tested? What is the evidence? | Maybe false |

   Give the evidence for each "hard". A market price, a best practice or "how everyone does
   it" is soft, never hard.
3. **Reconstruct.** Build the solution from the hard constraints alone. Compare it with the
   current approach. Name the one assumption that limited the current approach.

Run the three in order for a full analysis. Run one alone when its input is already known.

## Output

For a quick pass: the job, the classification with evidence, the key insight, in a few lines.
For a full pass:

```markdown
## First principles: <topic>
**Job:** <the outcome>
| Constraint | Type | Evidence | If removed |
|---|---|---|---|
**Rebuilt solution:** <from hard constraints only>, compared with <current approach>
**Key insight:** <the assumption that limited us>
```

Do not fix or implement during the analysis. Hand the result to the owner or the next step.
