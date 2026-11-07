import { describe, it, expect } from 'vitest';
import { PARTS, PART_BY_ID, PEGBOARD, partGeometry } from './catalog';
import { meshBody, sampleBody } from '../geometry/sdf';
import { manifoldReport, components, volume, triCount } from '../geometry/mesh';
import { DEFAULT_GEOMETRY, HU, REF_BALL, SUPPORT, TILE, design, profileFor, scaleOf } from '../units';
import { DIR_VEC } from './types';

// a few fitted variants alongside the base parts
const ALL = [...PARTS, ...['slope~300~300', 'steep~400~100', 'level~0~0', 'curve-r~0~127', 'long-slope~250~0'].map((id) => PART_BY_ID[id])];

describe('catalog', () => {
	// the pillar top (any rotation: a circle of its full reach) sits under solid part
	for (const part of ALL)
		it(`${part.id}: every pillar top fits under the part`, () => {
			const geo = partGeometry(part, DEFAULT_GEOMETRY);
			const fields = geo.bodies.filter((b) => b.role === 'static').map((b) => sampleBody(b.spec, 0.5));
			const inside = (x: number, y: number, z: number) =>
				fields.some(({ f, grid: g }) => {
					const i = Math.round((x - g.ox) / g.h),
						j = Math.round((y - g.oy) / g.h),
						k = Math.round((z - g.oz) / g.h);
					if (i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz) return false;
					return f[i + j * g.nx + k * g.nx * g.ny] < 0;
				});
			for (const s of geo.supports)
				for (let a = 0; a < 24; a++) {
					const t = (a / 24) * 2 * Math.PI;
					const x = s.x + Math.cos(t) * SUPPORT.pillarR,
						z = s.z + Math.sin(t) * SUPPORT.pillarR;
					expect(inside(x, s.y + 0.5, z), `${part.id} support at ${s.x},${s.z} angle ${a * 15}`).toBe(true);
				}
		}, 60000);

	it('has unique ids', () => {
		expect(new Set(PARTS.map((p) => p.id)).size).toBe(PARTS.length);
	});

	for (const part of ALL) {
		it(`${part.id}: every body meshes closed, outward, in one piece`, () => {
			const geo = partGeometry(part, DEFAULT_GEOMETRY);
			for (const b of geo.bodies) {
				const t0 = performance.now();
				const m = meshBody(b.spec, 0.8);
				const ms = performance.now() - t0;
				const rep = manifoldReport(m);
				// console.log(part.id, b.name, triCount(m), Math.round(ms) + 'ms', rep);
				expect(rep.boundaryEdges, b.name).toBe(0);
				expect(rep.flippedEdges, b.name).toBe(0);
				expect(volume(m), b.name).toBeGreaterThan(0);
				expect(components(m), b.name).toBe(1);
				expect(triCount(m)).toBeGreaterThan(100);
				expect(ms).toBeLessThan(8000);
			}
		});

		it(`${part.id}: path ends sit on the declared ports`, () => {
			const ports = part.entry ? [{ p: part.entry, end: false, path: part.paths[0] }] : [];
			part.exits.forEach((e, i) => ports.push({ p: e, end: true, path: part.paths[Math.max(0, part.paths.length - part.exits.length + i)] }));
			for (const { p, end, path } of ports) {
				if (part.id.startsWith('lift') && end) continue; // lift exit is inside its body
				const i = end ? path.count - 1 : 0;
				const [dx, dz] = DIR_VEC[p.dir];
				const side = end ? 1 : -1;
				const ex = (p.x + 0.5 + (side * dx) / 2) * TILE;
				const ez = (p.z + 0.5 + (side * dz) / 2) * TILE;
				expect(path.pts[i * 3]).toBeCloseTo(ex, 5);
				expect(path.pts[i * 3 + 2]).toBeCloseTo(ez, 5);
				expect(path.pts[i * 3 + 1]).toBeCloseTo(p.h * HU, 5);
				// tangent heads along dir in plan (fitted variants vary the grade)
				const hl = Math.hypot(path.tan[i * 3], path.tan[i * 3 + 2]);
				expect((path.tan[i * 3] * dx + path.tan[i * 3 + 2] * dz) / hl).toBeGreaterThan(0.999);
			}
		});
	}

	it('helix turns clear each other', () => {
		const prof = profileFor(DEFAULT_GEOMETRY);
		for (const part of PARTS.filter((p) => p.id.startsWith('helix'))) {
			const p = part.paths[0];
			let minGap = Infinity;
			for (let i = 0; i < p.count; i++)
				for (let j = i + 1; j < p.count; j++) {
					if (Math.abs(p.s[i] - p.s[j]) < 60) continue;
					const hd = Math.hypot(p.pts[i * 3] - p.pts[j * 3], p.pts[i * 3 + 2] - p.pts[j * 3 + 2]);
					if (hd > 2 * prof.ro) continue;
					minGap = Math.min(minGap, Math.abs(p.pts[i * 3 + 1] - p.pts[j * 3 + 1]));
				}
			// ball (top of a resting ball) under the next channel's underside
			expect(minGap, part.id).toBeGreaterThan(prof.ro + prof.rb + prof.top - 1);
		}
	});
});

describe('peg board', () => {
	it('its pegs stand up out of the board', () => {
		const geo = partGeometry(PART_BY_ID['pegboard'], DEFAULT_GEOMETRY);
		const { f, grid: g } = sampleBody(geo.bodies[0].spec, 0.5);
		const solid = (x: number, y: number, z: number) => f[Math.round((x - g.ox) / g.h) + Math.round((y - g.oy) / g.h) * g.nx + Math.round((z - g.oz) / g.h) * g.nx * g.ny] < 0;
		const path = PART_BY_ID['pegboard'].paths[0];
		const yIn = path.pts[(path.count - 1) * 3 + 1];
		const z = TILE / 2 + PEGBOARD.shift + PEGBOARD.pitch / 2; // first row, right of centre
		const x = PEGBOARD.rows[0];
		// peg at ball height, open board beside it
		expect(solid(x, yIn - 2, z)).toBe(true);
		expect(solid(x, yIn - 2, z - PEGBOARD.pitch / 2)).toBe(false);
	});
});

describe('marble size', () => {
	it('designs at the reference marble with the tolerance pre-divided by the scale', () => {
		const d = design({ ballDia: 12.7, tol: 0.25 });
		expect(d.ballDia).toBe(REF_BALL);
		expect(d.tol * scaleOf(d)).toBeCloseTo(0.25, 9);
		expect(design(d)).toBe(d);
		expect(scaleOf({ ballDia: 22, tol: 0.2 })).toBeCloseTo(22 / 16, 9);
	});

	it('the same part comes out the same shape at any size', () => {
		const def = PART_BY_ID['straight'];
		const a = partGeometry(def, { ballDia: 16, tol: 0 }),
			b = partGeometry(def, { ballDia: 25, tol: 0 });
		expect(b.bodies.length).toBe(a.bodies.length);
		expect(b.supports).toEqual(a.supports);
	});
});

describe('fitted ends', () => {
	// steep fitted ends used to keep a wedge of base in the floor at each joint
	for (const [id, gr] of [['steep~700~700', 0.7], ['slope~300~300', 0.3], ['long-slope~400~400', 0.4]] as [string, number][])
		it(`${id}: the floor runs straight right up to both ports`, () => {
			const geo = partGeometry(PART_BY_ID[id], DEFAULT_GEOMETRY);
			const { f, grid: g } = sampleBody(geo.bodies[0].spec, 0.25);
			const k = Math.round((TILE / 2 - g.oz) / g.h);
			const L = PART_BY_ID[id].paths[0].planLength;
			const floorAt = (x: number) => {
				const i = Math.round((x - g.ox) / g.h);
				for (let j = g.ny - 1; j >= 0; j--) if (f[i + j * g.nx + k * g.nx * g.ny] < 0) return g.oy + j * g.h;
				return NaN;
			};
			const y0 = floorAt(L / 2) + gr * (L / 2);
			for (let x = 0.5; x < L - 0.25; x += 0.5) expect(Math.abs(floorAt(x) - (y0 - gr * x)), `${id} at x=${x}`).toBeLessThan(0.6);
		}, 30000);
});
