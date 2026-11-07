import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { MarbleSim } from './physics';
import { chainParts, emptyLayout, piecePorts, placementForExit, validate, type Layout } from '../track';
import { PART_BY_ID } from '../parts/catalog';
import { BALL_PRESETS, type BallMaterial } from '../units';

beforeAll(async () => {
	await RAPIER.init();
});

function attach(l: Layout, uid: number, exitIndex: number, parts: string[]): Layout {
	const piece = l.pieces.find((p) => p.uid === uid)!;
	const exit = piecePorts(piece).filter((p) => p.kind === 'exit')[exitIndex];
	const pl = placementForExit(PART_BY_ID[parts[0]], exit)!;
	const base = { ...l, pieces: [...l.pieces] };
	return chainParts(base, { ...pl, part: parts[0] }, parts.slice(1));
}

function runOne(sim: MarbleSim, m: BallMaterial, seconds: number) {
	const b = sim.spawnAtHoppers(BALL_PRESETS[m])[0];
	for (let t = 0; t < seconds && b.finished === null && sim.balls.includes(b); t += 1 / 240) sim.stepOnce();
	return b;
}

describe('mechanical parts in simulation', () => {
	for (const m of Object.keys(BALL_PRESETS) as BallMaterial[]) {
		for (const helix of ['helix-1-r', 'helix-2-l'])
			it(`${m}: ${helix}`, () => {
				const l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 70, rot: 0 }, ['straight', helix, 'straight', 'catch']);
				const sim = new MarbleSim(RAPIER, l);
				const b = runOne(sim, m, 20);
				expect(b.finished, JSON.stringify(sim.ballPositionMm(b))).not.toBeNull();
				sim.dispose();
			});

		it(`${m}: switch alternates`, () => {
			let l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 1, h: 40, rot: 0 }, ['straight', 'switch']);
			const sw = l.pieces[l.pieces.length - 1].uid;
			l = attach(l, sw, 0, ['catch']);
			const catchA = l.pieces[l.pieces.length - 1];
			l = attach(l, sw, 1, ['catch']);
			expect(validate(l).filter((i) => i.level === 'error')).toEqual([]);
			const sim = new MarbleSim(RAPIER, l);
			const sides: string[] = [];
			for (let i = 0; i < 4; i++) {
				const b = runOne(sim, m, 10);
				expect(b.finished, `ball ${i} at ${sim.ballPositionMm(b).map((v) => v.toFixed(0))}`).not.toBeNull();
				const z = sim.ballPositionMm(b)[2];
				sides.push(Math.floor(z / 40) === catchA.z ? 'A' : 'B');
				sim.removeBall(b);
				for (let k = 0; k < 120; k++) sim.stepOnce();
			}
			expect(sides.join('')).toMatch(/^(ABAB|BABA)$/);
			sim.dispose();
		});

		it(`${m}: screw lift raises the ball`, () => {
			const l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 24, rot: 0 }, ['straight', 'lift-12', 'straight', 'catch']);
			expect(validate(l).filter((i) => i.level === 'error')).toEqual([]);
			const sim = new MarbleSim(RAPIER, l);
			const b = runOne(sim, m, 30);
			expect(b.finished, JSON.stringify(sim.ballPositionMm(b).map((v) => v.toFixed(1)))).not.toBeNull();
			sim.dispose();
		});
	}
});

describe('mechanical parts at other marble sizes', () => {
	for (const dia of [12.7, 25]) {
		const g = { ballDia: dia, tol: 0.25 };
		const spawn = (sim: MarbleSim) => sim.spawnAtHoppers({ ...BALL_PRESETS.glass, dia })[0];

		it(`${dia} mm: switch alternates`, () => {
			let l = chainParts({ ...emptyLayout(), settings: g }, { part: 'hopper', x: 0, z: 1, h: 40, rot: 0 }, ['straight', 'switch']);
			const sw = l.pieces[l.pieces.length - 1].uid;
			l = attach(l, sw, 0, ['catch']);
			const catchA = l.pieces[l.pieces.length - 1];
			l = attach(l, sw, 1, ['catch']);
			const sim = new MarbleSim(RAPIER, l);
			const sides: string[] = [];
			for (let i = 0; i < 4; i++) {
				const b = spawn(sim);
				for (let t = 0; t < 10 && b.finished === null && sim.balls.includes(b); t += 1 / 240) sim.stepOnce();
				expect(b.finished, `ball ${i}`).not.toBeNull();
				sides.push(Math.floor(sim.ballPositionMm(b)[2] / 40) === catchA.z ? 'A' : 'B');
				sim.removeBall(b);
				for (let k = 0; k < 120; k++) sim.stepOnce();
			}
			expect(sides.join('')).toMatch(/^(ABAB|BABA)$/);
			sim.dispose();
		});

		it(`${dia} mm: lift raises the ball`, () => {
			const l = chainParts({ ...emptyLayout(), settings: g }, { part: 'hopper', x: 0, z: 0, h: 24, rot: 0 }, ['straight', 'lift-12', 'straight', 'catch']);
			const sim = new MarbleSim(RAPIER, l);
			const b = spawn(sim);
			for (let t = 0; t < 30 && b.finished === null && sim.balls.includes(b); t += 1 / 240) sim.stepOnce();
			expect(b.finished, JSON.stringify(sim.ballPositionMm(b))).not.toBeNull();
			sim.dispose();
		});
	}
});
