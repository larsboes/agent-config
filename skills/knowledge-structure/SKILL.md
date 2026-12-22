---
name: knowledge-structure
description: >-
  Structure, link and cite a note, README, ADR, plan or knowledge base so that a reader can find
  each fact once, check it at its source and act on it. Use before you create or restructure a
  document, a set of notes, a template or an agent instruction file, and when you deduplicate
  rules. Use with controlled-english and human-writing for wording. Do not use for source code
  layout.
---

# Knowledge structure

The goal is a body of documents where each fact has one owner, every other place links to that
owner, and a reader can check each claim from the text. Wording rules are in
`controlled-english` and `human-writing`. This skill owns where a fact goes, how documents link, and how a claim shows
its evidence.

## 1. Find the owner before you write

1. Read the owner and its neighbours. Identify the reader, their first task and the evidence they need.
   In a repository, check relevant issues and recent changes. Respect local access rules.
2. Extend before you create. A new note, file, section or **vocabulary** is earned only when
   nothing already owns the idea. A second name for something already defined is the expensive
   version of this mistake.
3. State each fact once. Other places link to the heading that owns it. When you find the same
   fact in two places, keep the better owner and replace the other copy with a link.
4. When you move a fact, update every link to it in the same change.

## 2. Give a new reader a route through the project

Start at the existing entry point. Assume the reader has the files, but no chat history.
Can they find the first useful action, recognise success and recover from the likely failure?
Link the next step where the reader needs it. Use a table only when it makes a choice easier.

Keep a short explanation beside the action. Split a section when it serves another task or changes independently.
Do not create a second index just to connect two notes.

| Reader needs | Use | Avoid |
|---|---|---|
| A stable route | A descriptive link to the owning section | A file inventory or “see here” |
| A changing collection | A native query or generated view over existing records | A second list to maintain |
| A setting or total | A link to its definition or a read-only command | A copied value that can drift |
| A procedure | The supported command, expected result and recovery step | A transcript of the session that found it |

In Obsidian, reuse properties and backlinks before adding structure. Use a Base for a filtered or sorted collection.
Embed a section when readers need the same wording in two contexts. Link it when the detail is optional.
Keep a direct link to the owner or governing rule for readers without the view.
For example, let a task note own its status. Filter the open view by that status.
Check that completing the task removes it from the view without a second edit.

**Maintenance test:** if one fact changes, where must someone edit it? If the answer names two places,
link to the owner or derive the second view. Keep ordinary prose when automation would need more maintenance.

## 3. Open each document with the point

- Give the answer in one self-contained sentence.
  "The export runs nightly at 02:00 and takes four minutes" beats "Notes on the export".
- The body opens with the decision, the mechanism or the next action. Terms and parts follow.
- Headings state claims or actions. Use only the sections the document needs.
- A dashboard or hub shows the key facts, the open checks and the links. The content stays in
  the linked documents.
- A document that guides an action (a day plan, a procedure, a checklist) addresses the reader
  as "you". Each step gives the action first, then the reason, then the fallback. Put the
  fallback next to the step it replaces.

## 4. Cite the source at the claim

Write the way an academic paper does. **A claim a reader cannot check from the text carries a
pointer to where it stays checkable.** Extract the relevant fact and cite its source.

1. Link the words that name the evidence or action. Link directly to the passage that supports the claim.
   A source list helps discovery. It does not show which source supports a claim.
   For example, link [how to mark an unsettled fact](#5-show-how-sure-each-fact-is) rather than the top of this skill.
2. Cite the durable source: the specification, the operator's page, the upstream repo, the
   reviewed pin. Never the PDF in Downloads, the chat that mentioned it, or a local clone path.
3. Paraphrase. Do not paste.
4. Before you state how the owner's own systems behave, read them. Cite the file, not a memory
   of the file.

| What you write | Where the pointer goes |
|---|---|
| A note | A link at the claim: upstream URL, repo path, or the applicable constraint |
| A repo document | A relative Markdown link to a heading or definition. Pin the revision for historical evidence. |
| An external project | The repo's pin or review note (`upstreams.toml`, `FORK.md`) first, the upstream URL second |
| Code | A comment that names the spec, issue or upstream line the decision follows |
| A project constraint | The governing note, issue or change. Retain formal approval records where required. |

## 5. Show how sure each fact is

Write current guidance in neutral terms. Explain what the constraint prevents and why it matters.
Omit decision stamps such as “chosen by … on …”. Do not invent a reason to replace a name.
Keep dates that change meaning: measurements, deadlines, effective dates and checks of changing external facts.
Keep required approvals and attribution intact. Never rewrite a quotation or historical record to hide a date.

| Kind of statement | Example |
|---|---|
| Current rule | “Keep the original until a restore succeeds.” |
| Proposal | “Test whether local OCR reduces review time.” |
| Observation | “On 4 December, both test restores matched the originals.” Link the dated result. |
| Configuration | “The job is scheduled nightly.” A schedule does not prove a successful run. |

- Mark what is not settled: "not confirmed", "estimate", "unverified", "not measured".
  An assertion with no pointer and no such marker is a defect.
- Label order-of-magnitude numbers.
- Never shorten a hedge into a fact.

## Check before you deliver

- [ ] Each new fact has one owner, and the other places link to it.
- [ ] A new reader can follow the entry point without the chat or a generated view.
- [ ] Each moved heading has working inbound links. Report any scope you could not check.
- [ ] The summary and the first lines state the point.
- [ ] Each checkable claim has a pointer or a marker.
- [ ] `controlled-english` and `human-writing` ran on the prose.
