import { describe, expect, test } from "bun:test";
import { type AskQuestion, type AskResult, askReport, askWidget, parseHostAsk, validateAsk } from "../src/ask.ts";
import { KEY, mount } from "./harness.ts";

const questions: AskQuestion[] = [
	{
		id: "layout",
		title: "Layout",
		prompt: "Where should the package live?",
		options: [
			{ label: "Own repo", consequence: "One more repo to maintain." },
			{ label: "Inside Learn", consequence: "Learn ships it.", preview: "learn/\n  pi/" },
		],
		recommendedIndex: 0,
	},
	{
		id: "visibility",
		prompt: "Public or private?",
		options: [{ label: "Public" }, { label: "Private" }, { label: "Local" }],
		recommendedIndex: 0,
		allowNote: false,
	},
];

describe("ask widget", () => {
	test("Enter accepts the focused recommendation; an empty note is fine", () => {
		const w = mount(askWidget("Round 1", questions));
		w.press(KEY.enter, KEY.enter); // choose, then submit an empty note
		w.press(KEY.enter); // allowNote: false records directly
		const r = w.result as AskResult;
		expect(r.cancelled).toBe(false);
		expect(r.answers.map((a) => [a.id, a.label, a.note, a.followedRecommendation])).toEqual([
			["layout", "Own repo", null, true],
			["visibility", "Public", null, true],
		]);
		expect(r.unresolvedIds).toEqual([]);
	});

	test("a note and an overruled recommendation are reported", () => {
		const w = mount(askWidget("Round 1", questions));
		w.press(KEY.down, KEY.enter, "ships with the plugin", KEY.enter, "2");
		w.press(KEY.enter);
		const r = w.result as AskResult;
		expect(r.answers[0]).toMatchObject({ selectedIndex: 1, label: "Inside Learn", note: "ships with the plugin", followedRecommendation: false });
		expect(r.answers[1]).toMatchObject({ label: "Private", followedRecommendation: false });
		const report = askReport(questions, r);
		expect(report).toContain("2 overruled your recommendation");
		expect(report).toContain("overruled your recommendation: Own repo");
		expect(report).toContain("note: ships with the plugin");
	});

	test("digits focus without answering", () => {
		const w = mount(askWidget("Round 1", questions));
		w.press("2");
		expect(w.result).toBeUndefined();
		expect(w.screen()).toContain("> 2. Inside Learn");
		expect(w.screen()).toContain("│ learn/"); // the preview follows the focus
	});

	test("o records free text as an answer, not a skip", () => {
		const w = mount(askWidget("Round 1", questions));
		w.press("o", KEY.enter); // an empty free answer is ignored
		expect(w.result).toBeUndefined();
		w.press("a monorepo", KEY.enter, "s");
		const r = w.result as AskResult;
		expect(r.answers[0]).toMatchObject({ freeText: "a monorepo", skipped: false, selectedIndex: null });
		expect(r.answers[1]).toMatchObject({ skipped: true });
		expect(r.unresolvedIds).toEqual(["visibility"]);
		expect(askReport(questions, r)).toContain("NONE OF THE OPTIONS. The answer is: a monorepo");
	});

	test("Esc in an editor returns to the options; Esc there ends the round", () => {
		const w = mount(askWidget("Round 1", questions));
		w.press(KEY.enter, "draft", KEY.escape);
		expect(w.result).toBeUndefined();
		expect(w.screen()).toContain("Enter choose");
		w.press(KEY.escape);
		expect(w.result).toMatchObject({ cancelled: true, answers: [], unresolvedIds: ["layout", "visibility"] });
	});

	test("b goes back and restores the previous note", () => {
		const w = mount(askWidget("Round 1", questions));
		w.press(KEY.down, KEY.enter, "first thought", KEY.enter);
		w.press("b");
		expect(w.screen()).toContain("1/2");
		expect(w.screen()).toContain("> 2. Inside Learn");
		w.press(KEY.enter); // the note editor opens with the old note
		expect(w.screen()).toContain("first thought");
		w.press(KEY.enter, KEY.enter);
		expect((w.result as AskResult).answers.map((a) => a.id)).toEqual(["layout", "visibility"]);
	});

	test("an abort ends the round as cancelled", () => {
		const controller = new AbortController();
		const w = mount(askWidget("Round 1", questions, controller.signal));
		controller.abort();
		expect(w.result).toMatchObject({ cancelled: true });
	});

	test("a long round scrolls inside the frame", () => {
		const long: AskQuestion[] = [
			{ id: "q", prompt: "Pick", context: "x ".repeat(400), options: Array.from({ length: 9 }, (_, i) => ({ label: `opt ${i}`, consequence: "c" })) },
		];
		const w = mount(askWidget("Long", long), 20);
		const lines = w.screen().split("\n");
		expect(lines.length).toBeLessThanOrEqual(14);
		expect(lines[0]).toContain("▼");
		w.press(KEY.ctrlD);
		expect(w.screen().split("\n")[0]).toContain("▲");
	});
});

describe("validateAsk", () => {
	test("rejects duplicate ids and an out-of-range recommendation", () => {
		expect(() => validateAsk([questions[0], questions[0]])).toThrow("duplicate question id");
		expect(() => validateAsk([{ ...questions[0], recommendedIndex: 5 }])).toThrow("out of range");
	});
});

describe("parseHostAsk", () => {
	const reply = (answers: unknown[], extra: object = {}) => ({ answers, cancelled: false, ...extra });
	const good = {
		id: "layout",
		selectedIndex: 1,
		label: "Inside Learn",
		freeText: null,
		note: "n",
		followedRecommendation: false,
		skipped: false,
	};

	test("accepts a consistent answer and fills the title from the question", () => {
		const r = parseHostAsk("t", questions, reply([good]));
		expect(r.cancelled).toBe(false);
		expect(r.answers[0]).toMatchObject({ ...good, title: "Layout" });
		expect(r.unresolvedIds).toEqual(["visibility"]);
	});

	test.each([
		["a label that is not the option's", { ...good, label: "Own repo" }],
		["a wrong recommendation flag", { ...good, followedRecommendation: true }],
		["an unknown id", { ...good, id: "nope" }],
		["an index out of range", { ...good, selectedIndex: 7 }],
		["a skip with a note", { ...good, selectedIndex: null, label: null, followedRecommendation: null, skipped: true }],
	])("rejects %s as a cancelled round", (_name, answer) => {
		const r = parseHostAsk("t", questions, reply([answer]));
		expect(r).toMatchObject({ cancelled: true, answers: [] });
	});

	test("rejects a duplicate answer and malformed replies", () => {
		expect(parseHostAsk("t", questions, reply([good, good])).cancelled).toBe(true);
		expect(parseHostAsk("t", questions, "nope").cancelled).toBe(true);
		expect(parseHostAsk("t", questions, undefined).cancelled).toBe(true);
	});

	test("keeps a valid draft and reports it as no decision", () => {
		const draft = { id: "visibility", phase: "note", optionIndex: 1, text: "hm" };
		const r = parseHostAsk("t", questions, reply([good], { cancelled: true, draft }));
		expect(r.draft).toEqual(draft as never);
		expect(askReport(questions, r)).toContain("Unsubmitted draft (not a decision)");
	});
});
