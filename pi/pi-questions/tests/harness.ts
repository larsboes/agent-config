/** Drives a widget factory with keystrokes, without a terminal. */

import type { Theme } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";

export const KEY = {
	enter: "\r",
	escape: "\x1b",
	up: "\x1b[A",
	down: "\x1b[B",
	right: "\x1b[C",
	left: "\x1b[D",
	space: " ",
	ctrlD: "\x04",
	ctrlU: "\x15",
} as const;

/** A theme that returns text unstyled, so tests can match plain strings. */
export const plainTheme = {
	fg: (_color: string, text: string) => text,
	bg: (_color: string, text: string) => text,
	bold: (text: string) => text,
	italic: (text: string) => text,
	underline: (text: string) => text,
	strikethrough: (text: string) => text,
} as unknown as Theme;

export function fakeTui(rows = 40): TUI {
	return { terminal: { rows, columns: 80 }, requestRender() {} } as unknown as TUI;
}

type Factory<T> = (
	tui: TUI,
	theme: Theme,
	kb: unknown,
	done: (result: T) => void,
) => { render(width: number): string[]; handleInput?(data: string): void };

export function mount<T>(factory: Factory<T>, rows = 40) {
	let result: T | undefined;
	const component = factory(fakeTui(rows), plainTheme, undefined, (r) => {
		result = r;
	});
	return {
		/** Sends keys; a string longer than one character that is not an escape sequence is typed. */
		press(...keys: string[]) {
			for (const key of keys) {
				if (key.length > 1 && !key.startsWith("\x1b")) for (const ch of key) component.handleInput?.(ch);
				else component.handleInput?.(key);
			}
		},
		screen(width = 80): string {
			return component.render(width).join("\n");
		},
		get result(): T | undefined {
			return result;
		},
	};
}
