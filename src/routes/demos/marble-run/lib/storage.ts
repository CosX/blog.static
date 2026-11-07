// Local persistence: autosave of the current run plus named slots. Browser
// storage can be unavailable (private mode, blocked site data), so every
// access is guarded and the editor works without it.

import { deserialize, serialize, type Layout } from './track';

const AUTOSAVE = 'marble-run:autosave';
const SLOTS = 'marble-run:slots';

function get(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function set(key: string, value: string): boolean {
	try {
		localStorage.setItem(key, value);
		return true;
	} catch {
		return false;
	}
}

export function loadAutosave(): Layout | null {
	const t = get(AUTOSAVE);
	if (!t) return null;
	try {
		return deserialize(t);
	} catch {
		return null;
	}
}

export function autosave(l: Layout): boolean {
	return set(AUTOSAVE, serialize(l));
}

export interface SlotInfo {
	name: string;
	saved: number;
	pieces: number;
}

function readSlots(): Record<string, { saved: number; data: string }> {
	try {
		return JSON.parse(get(SLOTS) ?? '{}') ?? {};
	} catch {
		return {};
	}
}

export function listSlots(): SlotInfo[] {
	const s = readSlots();
	return Object.entries(s)
		.map(([name, v]) => {
			let pieces = 0;
			try {
				pieces = deserialize(v.data).pieces.length;
			} catch {
				/* skip */
			}
			return { name, saved: v.saved, pieces };
		})
		.sort((a, b) => b.saved - a.saved);
}

export function saveSlot(name: string, l: Layout): boolean {
	const s = readSlots();
	s[name] = { saved: Date.now(), data: serialize({ ...l, name }) };
	return set(SLOTS, JSON.stringify(s));
}

export function loadSlot(name: string): Layout | null {
	const v = readSlots()[name];
	if (!v) return null;
	try {
		return deserialize(v.data);
	} catch {
		return null;
	}
}

export function deleteSlot(name: string): void {
	const s = readSlots();
	delete s[name];
	set(SLOTS, JSON.stringify(s));
}

export function download(name: string, data: Uint8Array | string, type: string) {
	const blob = new Blob([typeof data === 'string' ? data : (data as BlobPart)], { type });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 2000);
}
