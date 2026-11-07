import { describe, expect, it } from 'vitest';
import { EXAMPLES } from './examples';
import { applyGroup, brokenJoints, checkGroup, connections, emptyLayout, moveGroup, occupancy, section, supportPlan, validate, type Layout } from './track';
import { HU, SUPPORT, profileFor } from './units';
import { PART_BY_ID, partGeometry } from './parts/catalog';
import { applyAffine, chainParts, checkPlacement, deserialize, floorShortfall, floorSlack, serialize, settleRuns, overlaps, pieceAffine, piecePorts, placementForExit, raiseToFit } from './track';
import { MIN_PORT_H } from './units';

const first = () => EXAMPLES[0].build();

describe('sections', () => {
	it('raising the whole run keeps every joint', () => {
		const l = first();
		const all = l.pieces.map((p) => p.uid);
		const moved = moveGroup(l, all, { dh: 5 });
		expect(checkGroup(l, moved).ok).toBe(true);
		const next = applyGroup(l, moved);
		expect(brokenJoints(l, next)).toBe(0);
		expect(next.pieces.every((p, i) => p.h === l.pieces[i].h + 5)).toBe(true);
	});

	it('turning and shifting the whole run keeps every joint', () => {
		const l = first();
		const all = l.pieces.map((p) => p.uid);
		for (let turn = 1; turn < 4; turn++) {
			const next = applyGroup(l, moveGroup(l, all, { turn, dx: 2, dz: -1 }));
			expect(brokenJoints(l, next)).toBe(0);
			expect(connections(next).linked.size).toBe(connections(l).linked.size);
		}
	});

	it('raising part of a run breaks the joint at its start', () => {
		const l = first();
		const tail = section(l, [l.pieces[2].uid], 'downstream');
		expect(tail.length).toBe(l.pieces.length - 2);
		const next = applyGroup(l, moveGroup(l, tail, { dh: 4 }));
		expect(brokenJoints(l, next)).toBe(1);
	});

	it('finds the connected run from any piece', () => {
		const l = first();
		const mid = l.pieces[Math.floor(l.pieces.length / 2)].uid;
		expect(section(l, [mid], 'run').length).toBe(l.pieces.length);
	});

	it('refuses to move a section into another piece or below the floor', () => {
		const l = first();
		const all = l.pieces.map((p) => p.uid);
		expect(checkGroup(l, moveGroup(l, all, { dh: -100 })).ok).toBe(false);
		const one = [l.pieces[1].uid];
		const onto = moveGroup(l, one, { dx: l.pieces[0].x - l.pieces[1].x, dz: l.pieces[0].z - l.pieces[1].z, dh: l.pieces[0].h - l.pieces[1].h });
		expect(checkGroup(l, onto).ok).toBe(false);
	});
});

describe('supports over a lower track', () => {
	// a straight run along X at z = 1, and a run along Z crossing over its middle
	const crossing = (upperH: number): Layout => ({
		...emptyLayout('x'),
		pieces: [
			{ uid: 1, part: 'straight', x: 0, z: 1, h: 8, rot: 0 },
			{ uid: 2, part: 'straight', x: 1, z: 1, h: 7, rot: 0 },
			{ uid: 3, part: 'straight', x: 2, z: 1, h: 6, rot: 0 },
			{ uid: 4, part: 'straight', x: 1, z: 0, h: upperH + 1, rot: 1 },
			{ uid: 5, part: 'straight', x: 1, z: 1, h: upperH, rot: 1 },
			{ uid: 6, part: 'straight', x: 1, z: 2, h: upperH - 1, rot: 1 }
		]
	});

	it('a bridge spans the lower track and carries the run above', () => {
		const l = crossing(24);
		const plan = supportPlan(l);
		expect(plan.missing).toEqual([]);
		expect(plan.bridges).toHaveLength(1);
		const b = plan.bridges[0];
		expect(b.piece).toBe(5);
		// the neighbours' pillars stood where the legs go: the beam carries them too
		expect(b.pegs).toHaveLength(3);
		expect(Math.min(...b.pegs.map((p) => p.rise))).toBe(0);
		// every node has at most one pillar, none inside the lower track's cells
		const keys = plan.pillars.map((p) => `${p.x},${p.z}`);
		expect(new Set(keys).size).toBe(keys.length);
		const legs = plan.pillars.filter((p) => p.top === b.top - SUPPORT.beamH);
		expect(legs).toHaveLength(2);
		for (const leg of legs) expect(Math.floor(leg.z / 40)).not.toBe(1);
		// the beam passes over the lower track with room for the ball
		const below = occupancy(l.pieces[1]);
		expect(Math.max(...below.map((c) => c.h1)) * HU + SUPPORT.beamClear).toBeLessThanOrEqual(b.top - SUPPORT.beamH);
		expect(validate(l).filter((i) => i.message.startsWith('No room'))).toEqual([]);
	});

	it('warns when the upper track is too low to bridge', () => {
		const l = crossing(13);
		expect(supportPlan(l).missing.length).toBeGreaterThan(0);
		expect(validate(l).some((i) => i.message.startsWith('No room'))).toBe(true);
	});
});

describe('bridges in random layouts', () => {
	// what each piece fills, from its real centerlines: plan distance ro around
	// the path, from its flat base up past a rolling ball
	type Solid = { uid: number; pts: [number, number, number][]; base: number };
	const solids = (l: Layout): Solid[] => {
		const prof = profileFor(l.settings);
		return l.pieces.map((p) => {
			const t = pieceAffine(p);
			const pts: [number, number, number][] = [];
			for (const path of PART_BY_ID[p.part].paths)
				for (let i = 0; i < path.count; i++) pts.push(applyAffine(t, [path.pts[i * 3], path.pts[i * 3 + 1], path.pts[i * 3 + 2]]));
			return { uid: p.uid, pts, base: Math.min(...pts.map((q) => q[1])) - prof.ro - SUPPORT.bossDepth };
		});
	};
	const hits = (sd: Solid, x: number, z: number, r: number, y0: number, y1: number, ballTop: number) =>
		sd.pts.some((q) => Math.hypot(q[0] - x, q[2] - z) < r && sd.base < y1 - 0.5 && q[1] + ballTop > y0 + 0.5);

	let seed = 7;
	const rnd = (n: number) => {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		return seed % n;
	};
	const kinds = ['straight', 'curve-r', 'curve-l', 'wide-curve-r', 's-bend-r', 'slope', 'long-slope'];

	it('legs, beams and pedestals stay clear of every track; pegs meet sockets', () => {
		const prof = profileFor(emptyLayout('x').settings);
		let bridges = 0;
		for (let n = 0; n < 300; n++) {
			const pieces: Layout['pieces'] = [];
			for (let k = 0; k < 6; k++) {
				const cand = { uid: k + 1, part: kinds[rnd(kinds.length)], x: rnd(4), z: rnd(4), h: 6 + rnd(30), rot: rnd(4) };
				if (pieces.some((q) => overlaps(occupancy(q), occupancy(cand)))) continue;
				pieces.push(cand);
			}
			const l: Layout = { ...emptyLayout('r'), pieces };
			const plan = supportPlan(l);
			const sds = solids(l);
			const sockets = l.pieces.flatMap((p) => partGeometry(PART_BY_ID[p.part], l.settings).supports.map((s) => ({ uid: p.uid, w: applyAffine(pieceAffine(p), [s.x, s.y, s.z]) })));
			for (const b of plan.bridges) {
				bridges++;
				const dx = Math.cos(b.angle),
					dz = Math.sin(b.angle);
				const legTop = b.top - SUPPORT.beamH;
				const carried = new Set<number>();
				for (const pg of b.pegs) {
					const x = b.x + dx * pg.at,
						z = b.z + dz * pg.at;
					const s = sockets.find((q) => Math.hypot(q.w[0] - x, q.w[2] - z) < 0.5 && Math.abs(q.w[1] - (b.top + pg.rise)) < 0.2);
					expect(s, `peg at ${x},${z} up to ${b.top + pg.rise}`).toBeDefined();
					carried.add(s!.uid);
					// pedestal column clear of every other piece
					for (const sd of sds) if (sd.uid !== s!.uid && pg.rise > 0) expect(hits(sd, x, z, prof.ro + 4, b.top, b.top + pg.rise, prof.rb + 1), `pedestal through piece ${sd.uid}`).toBe(false);
				}
				for (const sd of sds) {
					// legs clear of every piece (all of them stand above the legs' tops or aside)
					for (const sgn of [-1, 1]) expect(hits(sd, b.x + dx * sgn * b.span / 2, b.z + dz * sgn * b.span / 2, prof.ro + 5, 0, legTop, prof.rb + 1), `leg through piece ${sd.uid}`).toBe(false);
					if (carried.has(sd.uid)) continue;
					// beam clear of what it does not carry, with room for the ball underneath
					for (let t = -b.span / 2; t <= b.span / 2; t += 2)
						expect(hits(sd, b.x + dx * t, b.z + dz * t, prof.ro + SUPPORT.beamW / 2, legTop, b.top, prof.rb + 2), `beam through piece ${sd.uid}`).toBe(false);
				}
			}
		}
		expect(bridges).toBeGreaterThan(5);
	});
});

describe('building into the floor', () => {
	it('raises the whole run just enough, joints kept, new piece connects', () => {
		const l = chainParts(emptyLayout('x'), { part: 'hopper', x: 0, z: 0, h: 12, rot: 0 }, ['straight', 'slope', 'straight']);
		const last = l.pieces[l.pieces.length - 1];
		const exit = piecePorts(last).find((p) => p.kind === 'exit')!;
		const cand = { ...placementForExit(PART_BY_ID['steep'], exit)!, part: 'steep' };
		expect(checkPlacement(l, cand).ok).toBe(false);
		const short = floorShortfall(cand);
		expect(short).toBeGreaterThan(0);
		const r = raiseToFit(l, cand, last.uid);
		if (!r.ok) throw new Error(r.reason);
		expect(r.dh).toBe(short);
		expect(r.layout.pieces.every((p, i) => p.h === l.pieces[i].h + short)).toBe(true);
		expect(brokenJoints(l, r.layout)).toBe(0);
		expect(floorShortfall(r.cand)).toBe(0);
		// the lowest port of the new piece sits right on the floor limit
		expect(Math.min(r.cand.h, r.cand.h + PART_BY_ID['steep'].exits[0].h)).toBe(MIN_PORT_H);
		const next = { ...r.layout, pieces: [...r.layout.pieces, { ...r.cand, uid: 99 }] };
		expect(connections(next).linked.size).toBe(l.pieces.length);
	});

	it('leaves other runs where they are', () => {
		const l = chainParts(emptyLayout('x'), { part: 'hopper', x: 0, z: 0, h: 8, rot: 0 }, ['slope']);
		const other = { uid: 50, part: 'straight', x: 0, z: 3, h: 10, rot: 0 };
		const withOther = { ...l, pieces: [...l.pieces, other] };
		const last = l.pieces[l.pieces.length - 1];
		const exit = piecePorts(last).find((p) => p.kind === 'exit')!;
		const r = raiseToFit(withOther, { ...placementForExit(PART_BY_ID['steep'], exit)!, part: 'steep' }, last.uid);
		if (!r.ok) throw new Error(r.reason);
		expect(r.layout.pieces.find((p) => p.uid === 50)!.h).toBe(10);
	});
});

describe('fitted grades', () => {
	const ys = (l: Layout) =>
		l.pieces.flatMap((p) => {
			const path = PART_BY_ID[p.part].paths[0];
			const out: [number, number][] = [];
			for (let i = 0; i < path.count; i++) {
				const [x, y] = applyAffine(pieceAffine(p), [path.pts[i * 3], path.pts[i * 3 + 1], path.pts[i * 3 + 2]]);
				out.push([x, y]);
			}
			return out;
		});

	it('two slopes in a row make one straight line', () => {
		const l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 40, rot: 0 }, ['slope', 'slope', 'slope']);
		const mid = l.pieces[2];
		expect(mid.part).toBe('slope~300~300');
		// the middle slope is a straight line at its own grade
		const pts = ys({ ...l, pieces: [mid] });
		for (const [x, y] of pts) expect(y - pts[0][1]).toBeCloseTo(-0.3 * (x - pts[0][0]), 6);
		// joints with the hopper keep the port grade
		expect(l.pieces[1].part).toBe('slope~100~300');
	});

	it('level pieces stay dead flat between plain track', () => {
		const l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 40, rot: 0 }, ['straight', 'level', 'level', 'straight', 'catch']);
		for (const p of l.pieces.filter((q) => q.part.startsWith('level'))) {
			expect(p.part).toBe('level~0~0');
			const path = PART_BY_ID[p.part].paths[0];
			for (let i = 0; i < path.count; i++) expect(path.pts[i * 3 + 1]).toBeCloseTo(0, 9);
		}
		expect(validate(l).filter((i) => i.level === 'error')).toEqual([]);
	});

	it('heights never climb along a fitted run', () => {
		const parts = ['level', 'straight', 'slope', 'steep', 'long-slope', 'curve-r', 'wide-curve-l', 'banked-curve-r', 's-bend-l', 'u-turn-r'];
		let seed = 7;
		const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
		for (let k = 0; k < 40; k++) {
			const chainIds = Array.from({ length: 6 }, () => parts[Math.floor(rnd() * parts.length)]);
			const l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 80, rot: 0 }, chainIds);
			for (const p of l.pieces.slice(1)) {
				// a level piece against a part fixed at the port grade has to dip and
				// come back up a little; validate warns about it
				if (p.part.startsWith('level') && p.part !== 'level~0~0') continue;
				const path = PART_BY_ID[p.part].paths[0];
				for (let i = 1; i < path.count; i++) expect(path.pts[i * 3 + 1], `${chainIds} ${p.part}`).toBeLessThanOrEqual(path.pts[(i - 1) * 3 + 1] + 1e-6);
			}
		}
	});

	it('joined pieces meet with the same tangent', () => {
		const l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 60, rot: 0 }, ['steep', 'slope', 'level', 'curve-r', 'long-slope']);
		for (let i = 1; i < l.pieces.length - 1; i++) {
			const a = PART_BY_ID[l.pieces[i].part].paths[0],
				b = PART_BY_ID[l.pieces[i + 1].part].paths[0];
			const ga = a.tan[(a.count - 1) * 3 + 1] / Math.hypot(a.tan[(a.count - 1) * 3], a.tan[(a.count - 1) * 3 + 2]);
			const gb = b.tan[1] / Math.hypot(b.tan[0], b.tan[2]);
			expect(ga).toBeCloseTo(gb, 6);
		}
	});

	it('variant ids round-trip and refuse junk', () => {
		expect(PART_BY_ID['slope~300~300']?.id).toBe('slope~300~300');
		expect(PART_BY_ID['slope~100~100']).toBeUndefined(); // canonical form is plain 'slope'
		expect(PART_BY_ID['hopper~0~0']).toBeUndefined();
		expect(PART_BY_ID['slope~x~1']).toBeUndefined();
		const l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 40, rot: 0 }, ['slope', 'slope']);
		expect(deserialize(serialize(l)).pieces.map((p) => p.part)).toEqual(l.pieces.map((p) => p.part));
	});
});

describe('auto-bottom', () => {
	const run = () => chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 60, rot: 0 }, ['steep', 'steep', 'slope', 'straight', 'catch']);

	it('lowers a run until its lowest piece sits on the floor, joints kept', () => {
		const l = run();
		const { layout, moved } = settleRuns(l);
		expect(moved).toBe(1);
		expect(Math.min(...layout.pieces.map(floorSlack))).toBe(0);
		expect(layout.pieces.every((p) => floorShortfall(p) === 0)).toBe(true);
		expect(brokenJoints(l, layout)).toBe(0);
		const dh = l.pieces[0].h - layout.pieces[0].h;
		expect(dh).toBeGreaterThan(0);
		expect(layout.pieces.every((p, i) => p.h === l.pieces[i].h - dh)).toBe(true);
		// already settled: nothing moves
		expect(settleRuns(layout).moved).toBe(0);
	});

	it('after deleting the end of a run the rest comes down', () => {
		const l = settleRuns(run()).layout;
		const cut = { ...l, pieces: l.pieces.slice(0, 3) };
		const after = settleRuns(cut).layout;
		expect(after.pieces[0].h).toBeLessThan(cut.pieces[0].h);
		expect(Math.min(...after.pieces.map(floorSlack))).toBe(0);
	});

	it('a run over another stops on top of it', () => {
		const low = run();
		const high = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 120, rot: 0 }, ['steep', 'steep', 'slope', 'straight', 'catch']);
		const off = Math.max(...low.pieces.map((p) => p.uid));
		const l: Layout = { ...low, pieces: [...low.pieces, ...high.pieces.map((p) => ({ ...p, uid: p.uid + off }))] };
		expect(validate(l).filter((i) => i.level === 'error')).toEqual([]);
		const { layout } = settleRuns(l);
		expect(validate(layout).filter((i) => i.level === 'error')).toEqual([]);
		expect(validate(layout).length).toBeLessThanOrEqual(validate(l).length);
		const lowAfter = layout.pieces.filter((p) => p.uid <= off),
			highAfter = layout.pieces.filter((p) => p.uid > off);
		expect(Math.min(...lowAfter.map(floorSlack))).toBe(0);
		expect(highAfter[0].h).toBeGreaterThan(lowAfter[0].h);
		expect(highAfter[0].h).toBeLessThan(120);
	});

	it('every example stays valid when settled', () => {
		for (const ex of EXAMPLES) {
			const l = ex.build();
			const s = settleRuns(l).layout;
			expect(validate(s).length, ex.name).toBeLessThanOrEqual(validate(l).length);
			expect(brokenJoints(l, s), ex.name).toBe(0);
		}
	});
});
