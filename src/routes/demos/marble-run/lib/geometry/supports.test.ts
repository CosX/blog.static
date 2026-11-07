import { describe, it, expect } from 'vitest';
import { bridgeMesh, pillarMesh, pillarSegments, baseplateMesh } from './supports';
import { manifoldReport, volume, components, bounds } from './mesh';
import { DEFAULT_GEOMETRY, NODE, SUPPORT } from '../units';
import { PART_BY_ID, jointPrims } from '../parts/catalog';
import { HU, TILE } from '../units';

describe('support geometry', () => {
	it('bridge beam is closed, one piece, peg on top', () => {
		const m = bridgeMesh(80, [{ at: 0, rise: 0 }, { at: 40, rise: 4 }], DEFAULT_GEOMETRY);
		expect(manifoldReport(m).ok).toBe(true);
		expect(components(m)).toBe(1);
		const b = bounds(m);
		expect(b.max[1]).toBeCloseTo(4 + SUPPORT.pegLen, 0);
		expect(b.min[1]).toBeCloseTo(-SUPPORT.beamH, 0);
		expect(b.max[0] - b.min[0]).toBeCloseTo(80 + SUPPORT.beamW, 0);
	});

	it('pillar is closed, in one piece and reaches its socket', () => {
		const m = pillarMesh(50, DEFAULT_GEOMETRY);
		expect(manifoldReport(m).ok).toBe(true);
		expect(components(m)).toBe(1);
		const b = bounds(m);
		expect(b.max[1]).toBeCloseTo(50 + SUPPORT.pegLen, 0);
		// the pegs sit flush with the -X face it prints on
		expect(b.min[0]).toBeCloseTo(-SUPPORT.pegFlat / 2, 0);
	});

	it('long pillars split into segments under the limit', () => {
		const segs = pillarSegments(168, DEFAULT_GEOMETRY, 0.6);
		expect(segs.length).toBe(2);
		for (const s of segs) {
			expect(manifoldReport(s.mesh).ok).toBe(true);
			expect(components(s.mesh)).toBe(1);
			expect(bounds(s.mesh).max[1] - bounds(s.mesh).min[1]).toBeLessThan(SUPPORT.pillarMaxLen + 10);
		}
		// the upper part has a socket where the lower part's peg goes
		expect(volume(segs[1].mesh)).toBeLessThan(volume(segs[0].mesh));
	});

	it('baseplate is a closed lattice in one piece, well under a solid slab', () => {
		const m = baseplateMesh(0, 7, 0, 7, DEFAULT_GEOMETRY);
		const rep = manifoldReport(m);
		expect(rep).toMatchObject({ ok: true });
		expect(components(m)).toBe(1);
		const hr = SUPPORT.pegR + DEFAULT_GEOMETRY.tol;
		const slab = (8 * NODE * 8 * NODE - 64 * Math.PI * hr * hr) * SUPPORT.plateT;
		const r = volume(m) / slab;
		expect(r).toBeGreaterThan(0.25);
		expect(r).toBeLessThan(0.5);
	});

	it('baseplate tiles lock with tabs and matching slots', () => {
		const g = DEFAULT_GEOMETRY;
		const plain = volume(baseplateMesh(0, 5, 0, 5, g));
		const tabbed = baseplateMesh(0, 5, 0, 5, g, { right: true });
		const slotted = baseplateMesh(6, 11, 0, 5, g, { left: true });
		expect(manifoldReport(tabbed).ok).toBe(true);
		expect(components(tabbed)).toBe(1);
		expect(manifoldReport(slotted).ok).toBe(true);
		expect(volume(tabbed)).toBeGreaterThan(plain);
		// the tabs reach into the next tile's area
		expect(bounds(tabbed).max[0]).toBeCloseTo(5 * NODE + NODE / 2 + SUPPORT.tabLen, 0);
		// slots are cut out of a solid pad: less than the pads alone would add
		const padded = baseplateMesh(6, 11, 0, 5, g);
		expect(volume(slotted)).toBeGreaterThan(volume(padded));
		expect(components(slotted)).toBe(1);
	});
});

describe('dovetail joints', () => {
	it("an exit's tab fits inside the next piece's slot with clearance", () => {
		const g = DEFAULT_GEOMETRY;
		const def = PART_BY_ID['straight'];
		const prims = jointPrims(def, g);
		const tab = prims.find((p, i) => p.target === 'add' && i >= 2 && prims[i - 1].target === 'add')!;
		const slot = prims.find((p) => p.target === 'sub')!;
		// B continues A: one tile on, one step lower
		const dy = -def.exits[0].h * HU;
		let inside = 0;
		for (let x = tab.min[0]; x <= tab.max[0]; x += 0.25)
			for (let y = tab.min[1]; y <= tab.max[1]; y += 0.25)
				for (let z = tab.min[2]; z <= tab.max[2]; z += 0.25) {
					if (tab.dist(x, y, z) > 0) continue;
					inside++;
					expect(slot.dist(x - TILE, y + dy, z)).toBeLessThan(-g.tol * 0.4);
				}
		expect(inside).toBeGreaterThan(100);
	});
});
