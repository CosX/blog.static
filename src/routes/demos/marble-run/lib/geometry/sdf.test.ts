import { describe, it, expect } from 'vitest';
import { meshBody, custom, box, cylY } from './sdf';
import { manifoldReport, volume, components } from './mesh';

describe('surface nets', () => {
	it('meshes a sphere closed, outward and with the right volume', () => {
		const r = 10;
		const m = meshBody(
			{ prims: [custom([-r, -r, -r], [r, r, r], (x, y, z) => Math.hypot(x, y, z) - r, 'add')], channels: [] },
			0.5
		);
		const rep = manifoldReport(m);
		expect(rep).toMatchObject({ ok: true });
		const v = volume(m);
		expect(v).toBeGreaterThan(0);
		expect(v / ((4 / 3) * Math.PI * r ** 3)).toBeCloseTo(1, 1);
		expect(components(m)).toBe(1);
	});

	it('subtracts', () => {
		const m = meshBody(
			{ prims: [box([-10, 0, -10], [10, 6, 10], 'add'), cylY(0, 0, 3, -1, 7, 'sub')], channels: [] },
			0.5
		);
		expect(manifoldReport(m).ok).toBe(true);
		const v = volume(m);
		expect(v).toBeCloseTo(20 * 20 * 6 - Math.PI * 9 * 6, -2);
	});
});
