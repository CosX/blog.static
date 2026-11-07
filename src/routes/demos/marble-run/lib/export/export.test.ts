import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { buildPrintPlan, DEFAULT_PRINT, pack, type PrintUnit } from './print';
import { buildExportFiles, plateFileName, stl } from './formats';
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
		for (const { items } of plan.plates) {
			const rects = items.map((it) => {
				const s = plan.units[it.unit].size;
				const w = it.rotated ? s[1] : s[0],
					d = it.rotated ? s[0] : s[1];
				return [it.x, it.y, it.x + w, it.y + d];
			});
			for (const r of rects) {
				expect(r[0]).toBeGreaterThanOrEqual(-1e-6);
				expect(r[1]).toBeGreaterThanOrEqual(-1e-6);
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
		const total = plan.plates.reduce((a, p) => a + p.items.length, 0);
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

	const box = (key: string, kind: PrintUnit['kind'], count: number, size: [number, number, number], needs = { support: false, brim: false }): PrintUnit => ({
		key,
		name: key,
		kind,
		mesh: plan.units[0].mesh,
		count,
		size,
		stats: { overhang: 0, bed: 0, height: size[2] },
		risks: [],
		needs,
		grams: 10
	});

	it('recommended plates keep slicer settings apart, fill gaps and centre the parts', () => {
		const units = [
			box('track', 'part', 6, [80, 40, 30]),
			box('tall', 'part', 1, [40, 40, 90], { support: false, brim: true }),
			box('overhang', 'part', 1, [60, 60, 40], { support: true, brim: false }),
			box('pillar', 'pillar', 8, [60, 10, 10])
		];
		const plates = pack(units, { bed: [200, 200, 200], gap: 5 });
		// track and pillars share plain plates; brim and supports each on their own
		expect(plates.map((p) => p.settings)).toEqual(['plain', 'brim', 'support']);
		expect(plates[0].title).toBe('Track + pillars');
		expect(plates[0].contents).toEqual([
			{ name: 'track', count: 6 },
			{ name: 'pillar', count: 8 }
		]);
		expect(plates[0].grams).toBe(140);
		expect(plates[2].advice).toMatch(/supports/);
		for (const p of plates) {
			let x0 = Infinity,
				x1 = -Infinity,
				y0 = Infinity,
				y1 = -Infinity;
			for (const it of p.items) {
				const s = units[it.unit].size;
				const w = it.rotated ? s[1] : s[0],
					d = it.rotated ? s[0] : s[1];
				x0 = Math.min(x0, it.x);
				y0 = Math.min(y0, it.y);
				x1 = Math.max(x1, it.x + w);
				y1 = Math.max(y1, it.y + d);
			}
			expect(x0 + x1, p.title).toBeCloseTo(200, 6);
			expect(y0 + y1, p.title).toBeCloseTo(200, 6);
			expect(x0, p.title).toBeGreaterThanOrEqual(3 - 1e-6);
		}
	});

	it('packs tighter than one part per row', () => {
		// 30 pillars 60×10 fit one 200 bed three to a row
		const plates = pack([box('pillar', 'pillar', 30, [60, 10, 10])], { bed: [200, 200, 200], gap: 4 });
		expect(plates.length).toBe(1);
		expect(plates[0].title).toBe('Pillars');
	});

	it('keeps every part clear of the printer exclusion corner', () => {
		const exclude: [number, number, number, number][] = [[0, 0, 18, 28]];
		const clearOf = (plates: ReturnType<typeof pack>, units: PrintUnit[]) => {
			for (const p of plates)
				for (const it of p.items) {
					const s = units[it.unit].size;
					const w = it.rotated ? s[1] : s[0],
						d = it.rotated ? s[0] : s[1];
					const hit = it.x < 18 + 5 && it.y < 28 + 5 && it.x + w > -5 && it.y + d > -5;
					expect(hit, `${units[it.unit].name} at ${it.x.toFixed(0)},${it.y.toFixed(0)}`).toBe(false);
					expect(it.x + w).toBeLessThanOrEqual(256 + 1e-6);
					expect(it.y + d).toBeLessThanOrEqual(256 + 1e-6);
				}
		};
		// a near full-width tile stacked with another (the case Bambu rejected)
		const units = [box('wide', 'baseplate', 2, [230, 100, 4]), box('pillar', 'pillar', 30, [60, 10, 10])];
		clearOf(pack(units, { bed: [256, 256, 256], gap: 5, exclude }), units);
		const big = buildPrintPlan(chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 30, rot: 0 }, ['straight', 'straight', 'straight', 'straight', 'straight', 'curve-r', 'straight', 'straight', 'straight', 'straight', 'catch']), {
			...opts,
			parts: false,
			bed: [256, 256, 256],
			exclude
		});
		clearOf(big.plates, big.units);
		expect(big.warnings).toEqual([]);
	}, 60000);

	it('names plate files by what is on them', () => {
		const files = buildExportFiles(plan, opts.bed, 'Test run');
		expect(files.plateFiles.length).toBe(plan.plates.length);
		const names = Object.keys(unzipSync(files.plates3mf)).filter((n) => n.endsWith('.3mf'));
		expect(names).toEqual(plan.plates.map((p, i) => plateFileName(p, i)));
		expect(names[0]).toMatch(/^plate-01-[a-z-]+\.3mf$/);
		const list = strFromU8(unzipSync(files.plates3mf)['parts-list.txt']);
		expect(list).toContain('Plate 1: ' + plan.plates[0].title);
	});
});
