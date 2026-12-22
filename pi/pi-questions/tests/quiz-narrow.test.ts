import { describe, expect, test } from "bun:test";
import { dropVerdict, keepVerdict, type NarrowResult, narrowReport, narrowWidget, undecideVerdict } from "../src/narrow.ts";
import { type QuizQuestion, type QuizResult, quizReport, quizWidget, type ReviewResult, reviewReport, reviewWidget, validateQuiz } from "../src/quiz.ts";
import { renderInlineMath } from "../src/ui.ts";
import { KEY, mount } from "./harness.ts";

const quiz: QuizQuestion[] = [
	{ id: "q1", prompt: "2 + 2?", options: ["3", "4"], correctIndex: 1, explanation: "Arithmetic." },
	{ id: "q2", prompt: "Capital of France?", options: ["Paris", "Lyon"], correctIndex: 0 },
];

describe("quiz widget", () => {
	test("thinking and confidence are recorded before the reveal", () => {
		const w = mount(quizWidget("basics", "check", quiz));
		w.press("t", "carry the one", KEY.enter, KEY.right, KEY.right, "2");
		expect(w.screen()).toContain("✓ Correct");
		expect(w.screen()).toContain("check · basics");
		w.press(KEY.space, "3"); // q2: "I don't know"
		w.press(KEY.enter);
		const r = w.result as QuizResult;
		expect(r.answers[0]).toMatchObject({ correct: true, thinking: "carry the one", confidence: 60 });
		expect(r.answers[1]).toMatchObject({ idk: true, selectedIndex: null, correct: false });
		expect(quizReport(quiz, r)).toContain("Quiz complete: 1/2 correct.");
	});

	test("a contest with a reason reaches the report", () => {
		const w = mount(quizWidget("basics", undefined, quiz));
		w.press("1", "c", "n", "base 3", KEY.enter, KEY.escape);
		const r = w.result as QuizResult;
		expect(r.cancelled).toBe(true);
		expect(r.answers[0]).toMatchObject({ correct: false, contested: true, note: "base 3" });
		const report = quizReport(quiz, r);
		expect(report).toContain("CONTESTED");
		expect(report).toContain('mode: "review"');
	});

	test("validateQuiz rejects a correctIndex out of range", () => {
		expect(() => validateQuiz([{ ...quiz[0], correctIndex: 2 }])).toThrow("out of range");
	});
});

describe("quiz review", () => {
	const reviews = [{ id: "q1", prompt: "2 + 2?", chosen: "3", correct: "4", accepted: false, reason: "Base 10." }];

	test("push back carries the reply and keeps the contest open", () => {
		const w = mount(reviewWidget("basics", reviews));
		w.press("p", "but base 3", KEY.enter);
		const r = w.result as ReviewResult;
		expect(r.outcomes).toEqual([{ id: "q1", accepted: false, note: "but base 3" }]);
		expect(reviewReport(reviews, r)).toContain("Still contested");
	});

	test("Enter accepts", () => {
		const w = mount(reviewWidget("basics", reviews));
		w.press(KEY.enter);
		expect(reviewReport(reviews, w.result as ReviewResult)).toBe("Review: all 1 accepted.\nq1: accepted");
	});
});

describe("narrow widget", () => {
	const candidates = [
		{ id: "c1", oneLine: "Cache results", generator: "inversion" },
		{ id: "c2", oneLine: "Batch calls" },
		{ id: "c3", oneLine: "Drop the feature", firstTest: "ask users" },
	];

	test("Space and Enter keep and advance; d finishes", () => {
		const w = mount(narrowWidget("cost", candidates));
		w.press(KEY.space, KEY.enter, "x", "too risky", KEY.enter, "d");
		const r = w.result as NarrowResult;
		expect(r.cancelled).toBe(false);
		expect(r.verdicts).toEqual([
			{ id: "c1", kept: true, why: null },
			{ id: "c2", kept: true, why: null },
			{ id: "c3", kept: false, why: "too risky" },
		]);
		const report = narrowReport(candidates, r);
		expect(report).toContain("Narrowed: 2 kept, 1 dropped, 0 undecided.");
		expect(report).toContain("c3: Drop the feature, because too risky");
	});

	test("u undoes a verdict and s skips", () => {
		const w = mount(narrowWidget("cost", candidates));
		w.press(KEY.space, KEY.up, "u", "s", "s", "d");
		const r = w.result as NarrowResult;
		expect(r.verdicts).toEqual([]);
		expect(narrowReport(candidates, r)).toContain("Undecided, so not on the table: c1, c2, c3");
	});

	test("verdict helpers are pure and idempotent", () => {
		const kept = keepVerdict([], "a");
		expect(keepVerdict(kept, "a")).toEqual(kept);
		expect(dropVerdict(kept, "a", "  ")).toEqual([{ id: "a", kept: false, why: null }]);
		expect(undecideVerdict(kept, "a")).toEqual([]);
	});
});

describe("renderInlineMath", () => {
	test("renders math and leaves prices alone", () => {
		expect(renderInlineMath("costs $5 and $10")).toBe("costs $5 and $10");
		expect(renderInlineMath("$\\alpha$")).not.toContain("$");
	});
});
