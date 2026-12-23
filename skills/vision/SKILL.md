---
name: vision
description: >-
  Write or update a project's vision, a one-page note that decides which changes fit. Draft it from
  the history, then test it with hard yes-or-no cases that the owner answers. Use for "write a
  vision", "what is this project for", or when agents keep asking which direction to take. Not for
  a roadmap, a task list or a single decision.
---

# Vision

A vision lets an agent choose between two options, or turn a change down, without asking the owner.
It holds what stays true. Tasks, plans and features belong in their own notes.

Adapted from Kun Chen's [vision skill](https://github.com/kunchenguid/vision) ([MIT](LICENSE)).

## 1. Find the owner note

Search the root and `docs/` for a vision, strategy or direction note. If one exists, update it. Do not
write a second one. Otherwise use `docs/Vision.md` when the project keeps its notes in `docs/`,
else `VISION.md` at the root. Follow the format of the notes beside it.

## 2. Collect evidence

Read the README, the recorded decisions and the refusals in them. Then read 30 to 100 commit or
pull request titles, and the full text of the 8 to 15 that show a choice. Look for what gets built,
what gets removed and what gets refused.

Write down each value with its source. If the history is too thin to show one, ask. Never invent it.

## 3. Draft it in 40 to 60 lines

- **Opening:** why the project exists, for whom, and the one thing it owns.
- **3 to 6 principles:** a short heading and testable statements in the present tense.
- **Not this:** concrete things that the project refuses.
- **Two tests:** "A change fits when …" and "Turn a change down when …".

Trace each line to the evidence. Drop a line that could describe any project.

## 4. Test it with 8 to 12 cases

Write concrete proposals that someone could plausibly make next month. Aim at the places where two
principles collide, where a useful feature leaves the scope, or where one step invites the next.
Replace a case if you can predict the answer.

Ask with the question tool, in rounds of at most four. Each question stands alone: the proposal in one
or two sentences, then the best reason for and against it. Offer "Fits", "Does not fit" and "Only if …" with
its condition. The owner's reason matters more than the choice, so ask for it when an answer surprises you.

## 5. Finish

1. Change the draft for each answer. Put the reason into the text, not the case or the answer.
2. Show the owner the full text and what each answer changed. Only the owner approves it.
   Until then, the note says `draft` at the top.
3. Link the note from `AGENTS.md`, so that agents find it:
   "Use the vision to choose between options and to rank open work. Ask only when it does not decide."

Done when a reader who saw none of the cases can judge a new change from the note alone.
