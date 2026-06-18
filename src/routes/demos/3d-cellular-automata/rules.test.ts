import { describe, it, expect } from 'vitest';
import { parseRule, packMask } from './rules';

const idx = (table: boolean[]) =>
	table.flatMap((v, i) => (v ? [i] : []));

describe('parseRule', () => {
	it('parses a full rule B/S/states/neighbourhood', () => {
		const r = parseRule('B5-7/S6/5/N');
		expect(idx(r.birth)).toEqual([5, 6, 7]);
		expect(idx(r.survive)).toEqual([6]);
		expect(r.states).toBe(5);
		expect(r.neighbourhood).toBe('N');
	});

	it('defaults states to 2 and neighbourhood to M', () => {
		const r = parseRule('B4/S4');
		expect(r.states).toBe(2);
		expect(r.neighbourhood).toBe('M');
	});

	it('parses comma lists and mixed ranges', () => {
		const r = parseRule('B5-7,9/S1,3-4/M');
		expect(idx(r.birth)).toEqual([5, 6, 7, 9]);
		expect(idx(r.survive)).toEqual([1, 3, 4]);
	});

	it('is order-insensitive for states/neighbourhood', () => {
		const r = parseRule('B4/S4/M/5');
		expect(r.states).toBe(5);
		expect(r.neighbourhood).toBe('M');
	});

	it('is case-insensitive', () => {
		const r = parseRule('b6-8/s5-6/3/n');
		expect(idx(r.birth)).toEqual([6, 7, 8]);
		expect(r.neighbourhood).toBe('N');
	});

	it('accepts an empty survive list', () => {
		const r = parseRule('B1/S');
		expect(idx(r.survive)).toEqual([]);
		expect(idx(r.birth)).toEqual([1]);
	});

	it.each([
		'', // empty
		'S4', // missing birth
		'B4', // missing survive
		'B4/S4/1', // states < 2
		'B27/S4', // neighbour count > 26
		'B7-5/S4', // reversed range
		'B4//S4', // stray slash
		'Bx/S4', // non-numeric
		'B4/S4/3/X' // bad neighbourhood
	])('rejects invalid rule "%s"', (bad) => {
		expect(() => parseRule(bad)).toThrow();
	});
});

describe('packMask', () => {
	it('sets one bit per matching count', () => {
		const r = parseRule('B5-7/S6');
		expect(packMask(r.birth)).toBe((1 << 5) | (1 << 6) | (1 << 7));
		expect(packMask(r.survive)).toBe(1 << 6);
	});

	it('is empty for an empty list', () => {
		expect(packMask(parseRule('B1/S').survive)).toBe(0);
	});
});
