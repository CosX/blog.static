// Rule-string parser for the 3D cellular-automata engine.
//
// Format:  B<ranges>/S<ranges>[/<states>][/<M|N>]
//   B<ranges>  birth   neighbour counts (dead -> alive)
//   S<ranges>  survive neighbour counts (alive stays alive)
//   <ranges>   comma list of ints / inclusive ranges over the neighbour count,
//              e.g. "4", "5-7", "5-7,9"
//   <states>   total states, default 2. >2 adds dying/refractory states
//              (state 2..states-1 decay one step per tick, counted as NOT alive).
//   <M|N>      neighbourhood: M = Moore (26, default), N = von Neumann (6).
//
// Examples: "B4/S4/5/M", "B5-7/S6/2/M", "B6-8/S5-6/3/N"
//
// Birth/survive are compiled to boolean[27] lookup tables indexed by the alive
// neighbour count (0..26). Moore tops out at 26, von Neumann at 6; the table is
// always length 27 so both fit.

export type Neighbourhood = 'M' | 'N';

export interface Rule {
	birth: boolean[]; // length 27, indexed by alive-neighbour count
	survive: boolean[]; // length 27
	states: number; // >= 2
	neighbourhood: Neighbourhood;
	source: string; // normalised string the rule was parsed from
}

const MAX_NEIGHBOURS = 26;

function parseRanges(spec: string): boolean[] {
	const table = new Array<boolean>(MAX_NEIGHBOURS + 1).fill(false);
	const body = spec.trim();
	if (body === '') return table; // empty list is valid (never matches)

	for (const rawToken of body.split(',')) {
		const token = rawToken.trim();
		if (token === '') throw new Error(`empty value in "${spec}"`);

		const dash = token.indexOf('-');
		if (dash === -1) {
			const n = toCount(token, spec);
			table[n] = true;
		} else {
			const lo = toCount(token.slice(0, dash), spec);
			const hi = toCount(token.slice(dash + 1), spec);
			if (lo > hi) throw new Error(`range "${token}" is reversed`);
			for (let n = lo; n <= hi; n++) table[n] = true;
		}
	}
	return table;
}

function toCount(s: string, spec: string): number {
	const t = s.trim();
	if (!/^\d+$/.test(t)) throw new Error(`"${t}" in "${spec}" is not a number`);
	const n = Number(t);
	if (n > MAX_NEIGHBOURS) throw new Error(`neighbour count ${n} exceeds ${MAX_NEIGHBOURS}`);
	return n;
}

/**
 * Parse a rule string into a {@link Rule}. Throws on malformed input.
 */
export function parseRule(input: string): Rule {
	const trimmed = input.trim();
	if (trimmed === '') throw new Error('empty rule string');

	const parts = trimmed.split('/').map((p) => p.trim());

	let birth: boolean[] | null = null;
	let survive: boolean[] | null = null;
	let states: number | null = null;
	let neighbourhood: Neighbourhood | null = null;

	for (const part of parts) {
		if (part === '') throw new Error('empty section (stray "/")');

		if (/^[mn]$/i.test(part)) {
			if (neighbourhood) throw new Error('neighbourhood given twice');
			neighbourhood = part.toUpperCase() as Neighbourhood;
		} else if (/^\d+$/.test(part)) {
			if (states !== null) throw new Error('states given twice');
			states = Number(part);
		} else if (part[0].toLowerCase() === 'b') {
			if (birth) throw new Error('birth section given twice');
			birth = parseRanges(part.slice(1));
		} else if (part[0].toLowerCase() === 's') {
			if (survive) throw new Error('survive section given twice');
			survive = parseRanges(part.slice(1));
		} else {
			throw new Error(`unrecognised section "${part}"`);
		}
	}

	if (!birth) throw new Error('missing birth (B...) section');
	if (!survive) throw new Error('missing survive (S...) section');

	if (states === null) states = 2;
	if (states < 2) throw new Error('states must be >= 2');
	if (states > 256) throw new Error('states must be <= 256');

	if (!neighbourhood) neighbourhood = 'M';

	return { birth, survive, states, neighbourhood, source: trimmed };
}

/** Pack a boolean[27] table into a 32-bit mask (bit n set => count n matches). */
export function packMask(table: boolean[]): number {
	let mask = 0;
	for (let n = 0; n <= MAX_NEIGHBOURS; n++) {
		if (table[n]) mask |= 1 << n;
	}
	return mask >>> 0;
}

// A few known-interesting 3D rules for the preset menu.
//
// Conway 3D = Carter Bays' "5766" rule (B6/S5-7, Moore-26): the canonical 3D
// analogue of Conway's Life — it has gliders and oscillators. "4555" (B5/S4-5)
// is his other well-known 3D Life.
// `density` = the seed fill that makes each rule behave well: low-birth "growth"
// rules want a sparse seed so they expand from isolated points; high-count rules
// want a dense seed or they fizzle.
// `seed` = central seed-block fraction that suits the rule. Low-birth "growth"
// rules expand from a small central block (Softology look); dense rules want a
// full random grid (seed 1).
// `point: true` seeds a single centre cell instead of a random block — needed
// for the additive (B1) rules that grow self-similar Sierpinski fractals.
export const PRESETS: { name: string; rule: string; density: number; seed: number; point?: boolean }[] = [
	{ name: "Conway 3D — Bays 5766 (B6/S5-7)", rule: 'B6/S5-7/2/M', density: 0.38, seed: 1 },
	{ name: 'Bays 4555 (B5/S4-5)', rule: 'B5/S4-5/2/M', density: 0.2, seed: 1 },
	{ name: 'Pulse Waves (Generations)', rule: 'B1-3/S3/10/M', density: 0.04, seed: 0.15 },
	{ name: 'Diamond Growth (vN, 7 states)', rule: 'B1-3/S5-6/7/N', density: 0.05, seed: 0.1 },
	{ name: 'Amoeba (5 states)', rule: 'B5-7,12-13,15/S9-26/5/M', density: 0.09, seed: 0.5 },
	{ name: 'Clouds 1 (445 M)', rule: 'B4/S4/5/M', density: 0.3, seed: 1 },
	{ name: 'Pyroclastic', rule: 'B4-7/S6-8/10/M', density: 0.35, seed: 0.2 },
	{ name: 'Pyroclastic — Billows (8 states)', rule: 'B5-8/S5-9/8/M', density: 0.4, seed: 0.2 },
	{ name: 'Pyroclastic — Ash (12 states)', rule: 'B4-6/S5-7/12/M', density: 0.35, seed: 0.2 },
	{ name: 'Pyroclastic — Embers (chunky)', rule: 'B6-9/S7-10/6/M', density: 0.42, seed: 0.2 },
	{ name: 'Pyroclastic — Smoke (15 states)', rule: 'B5-7/S7-9/15/M', density: 0.4, seed: 0.2 },
	// Additive (B1) fractals — single centre seed, no survival, many states for
	// the layered decay trail. These grow Sierpinski solids from one cell.
	{ name: 'Fractal — Octahedron (B1/S vN, 24)', rule: 'B1/S/24/N', density: 0.5, seed: 0.05, point: true },
	{ name: 'Fractal — Cube (B1/S Moore, 24)', rule: 'B1/S/24/M', density: 0.5, seed: 0.05, point: true },
	{ name: 'Fractal — Octahedron stable (B1/S1 vN)', rule: 'B1/S1/2/N', density: 0.5, seed: 0.05, point: true }
];

// Grid shapes confine the live cells to a sub-volume of the N³ box (cells
// outside are always dead). `value` must match the uDomain branches in engine.ts.
export const GRID_SHAPES: { value: number; name: string }[] = [
	{ value: 0, name: 'Cube (full)' },
	{ value: 1, name: 'Sphere' },
	{ value: 2, name: 'Cylinder' },
	{ value: 3, name: 'Octahedron' },
	{ value: 4, name: 'Torus' },
	{ value: 5, name: 'Pyramid' }
];

// Open on the 3D analogue of Conway's Life, at its sensible seed density.
export const DEFAULT_RULE = 'B4-6/S5-7/12/M';
export const DEFAULT_DENSITY = 0.35;
