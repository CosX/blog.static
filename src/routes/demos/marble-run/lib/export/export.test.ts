import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { buildPrintPlan, DEFAULT_PRINT, pack } from './print';
import { buildExportFiles, stl } from './formats';
import { chainParts, emptyLayout } from '../track';
import { manifoldReport, triCount } from '../geometry/mesh';

const layout = () =>
	chainParts(emptyLayout('Test run'), { part: 'hopper', x: 0, z: 0, h: 30, rot: 0 }, ['straight', 'slope', 'curve-r', 'helix-1-r', 'straight', 'catch']);

describe('print export', () => {
	const opts = { ...DEFAULT_PRINT, resolution: 0.8, bed: [180, 180, 180] as [number, number, number] };
	const plan = buildPrintPlan(layout(), opts);

	it('lists every part, pillars and baseplate', () => {
		const kinds = new Set(plan.units.map((u) => u.kind));
		expect([...kinds].sort()).toEqual(['baseplate', 'part', 'pillar']);
		expect(plan.units.filter((u) => u.kind === 'part').reduce((a, u) => a + u.count, 0)).toBe(7);
	});

	it('every unit is manifold, rests on z=0 and fits the bed', () => {
		for (const u of plan.units) {
			expect(manifoldReport(u.mesh).ok, u.name).toBe(true);
			let minZ = Infinity;
			for (let i = 2; i < u.mesh.positions.length; i += 3) minZ = Math.min(minZ, u.mesh.positions[i]);
			expect(minZ).toBeCloseTo(0, 3);
		}
		expect(plan.warnings).toEqual([]);
	});

	it('packs plates without overlaps inside the bed', () => {
		for (const items of plan.plates) {
			const rects = items.map((it) => {
				const s = plan.units[it.unit].size;
				const w = it.rotated ? s[1] : s[0],
					d = it.rotated ? s[0] : s[1];
				return [it.x, it.y, it.x + w, it.y + d];
			});
			for (const r of rects) {
				expect(r[2]).toBeLessThanOrEqual(opts.bed[0] + 1e-6);
				expect(r[3]).toBeLessThanOrEqual(opts.bed[1] + 1e-6);
			}
			for (let i = 0; i < rects.length; i++)
				for (let j = i + 1; j < rects.length; j++) {
					const a = rects[i],
						b = rects[j];
					const overlap = a[0] < b[2] - 1e-6 && b[0] < a[2] - 1e-6 && a[1] < b[3] - 1e-6 && b[1] < a[3] - 1e-6;
					expect(overlap).toBe(false);
				}
		}
		const total = plan.plates.reduce((a, p) => a + p.length, 0);
		expect(total).toBe(plan.units.reduce((a, u) => a + u.count, 0));
	});

	it('writes STL and 3MF files', () => {
		const files = buildExportFiles(plan, opts.bed, 'Test run');
		const s = unzipSync(files.stlZip);
		const names = Object.keys(s);
		expect(names).toContain('parts-list.txt');
		expect(names.filter((n) => n.endsWith('.stl')).length).toBe(plan.units.length);
		const first = plan.units[0];
		const bin = s[names.find((n) => n.startsWith('01-'))!];
		expect(bin.length).toBe(84 + 50 * triCount(first.mesh));

		const z = unzipSync(files.all3mf);
		expect(Object.keys(z).sort()).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
		const xml = strFromU8(z['3D/3dmodel.model']);
		expect((xml.match(/<object /g) ?? []).length).toBe(plan.units.length);
		expect((xml.match(/<item /g) ?? []).length).toBe(plan.units.reduce((a, u) => a + u.count, 0));
		expect((xml.match(/<triangle /g) ?? []).length).toBe(plan.units.reduce((a, u) => a + triCount(u.mesh), 0));

		const pz = unzipSync(files.plates3mf);
		expect(Object.keys(pz).filter((n) => n.endsWith('.3mf')).length).toBe(plan.plates.length);
	});

	it('track, helix and hopper print upright with nothing to support', () => {
		for (const name of ['Gentle', 'Slope', 'Curve (R)', 'Helix 1× (R)', 'Start hopper']) {
			// fitted variants carry their joint grades after the name
			const us = plan.units.filter((x) => x.name === name || x.name.startsWith(name + ','));
			expect(us.length, name).toBeGreaterThan(0);
			for (const u of us) {
			expect(u.note, name).toBe('as built');
			expect(u.risks, name).toEqual([]);
			expect(u.stats.overhang, name).toBeLessThan(150);
			expect(u.stats.bed, name).toBeGreaterThan(300);
			}
		}
	});

	it('pillars print lying down and stay under the length limit', () => {
		for (const u of plan.units.filter((x) => x.kind === 'pillar')) {
			expect(u.note).toBe('lying down');
			expect(u.size[2]).toBeLessThan(12);
			expect(u.stats.overhang, u.name).toBeLessThan(60);
		}
	});

	it('stl header and count', () => {
		const m = plan.units[0].mesh;
		const b = stl(m);
		expect(new DataView(b.buffer).getUint32(80, true)).toBe(triCount(m));
	});

	it('scales every print to the chosen marble size', () => {
		const small = { ...layout(), settings: { ballDia: 12.7, tol: 0.25 } };
		const sp = buildPrintPlan(small, opts);
		const k = 12.7 / 16;
		for (const name of ['Gentle', 'Helix 1× (R)', 'Start hopper']) {
			const a = plan.units.find((x) => x.name === name)!,
				b = sp.units.find((x) => x.name === name)!;
			const big = Math.max(...a.size),
				sm = Math.max(...b.size);
			expect(sm / big, name).toBeGreaterThan(k - 0.03);
			expect(sm / big, name).toBeLessThan(k + 0.03);
			expect(b.risks, name).toEqual([]);
			expect(manifoldReport(b.mesh).ok, name).toBe(true);
		}
		// pillar names give the printed length
		const p16 = plan.units.find((x) => x.kind === 'pillar')!;
		const len = parseFloat(p16.name.slice(7));
		expect(sp.units.some((x) => x.kind === 'pillar' && Math.abs(parseFloat(x.name.slice(7)) - len * k) < 1)).toBe(true);
	});

	it('drop shafts and the peg board print upright with nothing to support', () => {
		const l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 60, rot: 0 }, ['straight', 'drop-12', 'drop-24', 'pegboard', 'catch']);
		const p = buildPrintPlan(l, { ...opts, bed: [256, 256, 256] });
		for (const name of ['Drop (12)', 'Drop (24)', 'Peg board']) {
			const u = p.units.find((x) => x.name === name)!;
			expect(u, name).toBeDefined();
			expect(manifoldReport(u.mesh).ok, name).toBe(true);
			expect(u.note, name).toBe('as built');
			expect(u.risks, name).toEqual([]);
		}
	}, 60000);

	it('pack puts oversize items on their own plate', () => {
		const plates = pack([{ key: 'a', name: 'a', kind: 'part', mesh: plan.units[0].mesh, count: 2, size: [300, 10, 10], stats: { overhang: 0, bed: 0, height: 10 }, risks: [] }], { bed: [100, 100, 100], gap: 2 });
		expect(plates.length).toBe(2);
	});
});
