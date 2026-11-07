import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { MarbleSim } from './physics';
import { chainParts, emptyLayout, validate, type Layout } from '../track';
import { BALL_PRESETS, type BallMaterial } from '../units';

beforeAll(async () => {
	await RAPIER.init();
});

function run(layout: Layout, material: BallMaterial, seconds: number, log = false) {
	const sim = new MarbleSim(RAPIER, layout);
	const ball = sim.spawnAtHoppers({ ...BALL_PRESETS[material], dia: layout.settings.ballDia })[0];
	let t = 0;
	while (t < seconds && ball.finished === null && sim.balls.includes(ball)) {
		sim.stepOnce();
		t += 1 / 240;
		if (log && Math.round(t * 240) % 120 === 0) console.log(t.toFixed(2), sim.ballPositionMm(ball).map((v) => v.toFixed(1)).join(' '));
	}
	const res = { finished: ball.finished, alive: sim.balls.includes(ball), pos: sim.ballPositionMm(ball), stuck: ball.stuck, maxSpeed: ball.maxSpeed };
	sim.dispose();
	return res;
}

const basic = () =>
	chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 50, rot: 0 }, ['straight', 'slope', 'curve-r', 'wide-curve-l', 's-bend-r', 'straight', 'catch']);

describe('simulation', () => {
	it('builds a valid layout', () => {
		const issues = validate(basic());
		expect(issues.filter((i) => i.level === 'error')).toEqual([]);
	});

	for (const m of Object.keys(BALL_PRESETS) as BallMaterial[]) {
		it(`${m} ball rolls from hopper to the end tray`, () => {
			const r = run(basic(), m, 20, true);
			expect(r, JSON.stringify(r)).toMatchObject({ alive: true });
			expect(r.finished).not.toBeNull();
		});
	}

	it('a ball rolls over level track and slopes fitted into one line', () => {
		const l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 50, rot: 0 }, ['slope', 'slope', 'slope', 'level', 'level', 'straight', 'catch']);
		expect(validate(l).filter((i) => i.level === 'error')).toEqual([]);
		for (const m of ['plastic', 'steel'] as BallMaterial[]) {
			const r = run(l, m, 20);
			expect(r, m + JSON.stringify(r)).toMatchObject({ alive: true });
			expect(r.finished, m).not.toBeNull();
		}
	});

	for (const [name, parts] of [
		['drop shafts', ['straight', 'drop-12', 'straight', 'drop-24', 'straight', 'catch']],
		['peg board', ['straight', 'pegboard', 'straight', 'catch']],
		['open helices', ['steep', 'helix-1-r', 'straight', 'helix-2-l', 'straight', 'catch']]
	] as [string, string[]][])
		for (const m of Object.keys(BALL_PRESETS) as BallMaterial[])
			it(`${m} ball gets through the ${name}`, () => {
				const l = chainParts(emptyLayout(), { part: 'hopper', x: 0, z: 0, h: 60, rot: 0 }, parts);
				expect(validate(l).filter((i) => i.level === 'error')).toEqual([]);
				const r = run(l, m, 20);
				expect(r, JSON.stringify(r)).toMatchObject({ alive: true });
				expect(r.finished).not.toBeNull();
			});

	for (const dia of [12.7, 22]) {
		it(`a ${dia} mm glass marble runs on a run scaled for it`, () => {
			const l = { ...basic(), settings: { ballDia: dia, tol: 0.25 } };
			const r = run(l, 'glass', 20);
			expect(r, JSON.stringify(r)).toMatchObject({ alive: true });
			expect(r.finished).not.toBeNull();
		});
	}
});
