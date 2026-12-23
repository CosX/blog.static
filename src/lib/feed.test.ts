import { describe, expect, it } from 'vitest';
import { absolutizeUrls, buildAtomFeed } from './feed';
import { parsePost } from './posts.js';

const post = (slug: string, publishedAt: string, extra = '') =>
	parsePost(`---\ntitle: "Tom & <Jerry>"\npublishedAt: ${publishedAt}\n${extra}---\n\nbody of ${slug}\n`, slug);

describe('absolutizeUrls', () => {
	it('prefixes root-relative src and href, leaves the rest', () => {
		expect(absolutizeUrls('<img src="/images/a.png"><a href="/posts/b">x</a><a href="//cdn.x/y">c</a><a href="https://z">d</a>')).toBe(
			'<img src="https://blog.solgard.solutions/images/a.png"><a href="https://blog.solgard.solutions/posts/b">x</a><a href="//cdn.x/y">c</a><a href="https://z">d</a>'
		);
	});
});

describe('buildAtomFeed', () => {
	const feed = buildAtomFeed(
		[post('new', '2025-01-02', 'updatedAt: 2025-03-01\ntags: [k8s]\nmetaDescription: "a < b"\n'), post('old', '2024-01-01')],
		(markdown) => `<p>${markdown}</p>`
	);

	it('escapes titles and HTML content', () => {
		expect(feed).toContain('<title>Tom &amp; &lt;Jerry&gt;</title>');
		expect(feed).toContain('<content type="html">&lt;p&gt;body of new&lt;/p&gt;</content>');
		expect(feed).toContain('<summary>a &lt; b</summary>');
		expect(feed).toContain('<category term="k8s"/>');
	});

	it('uses the latest update as the feed date and the post URL as entry id', () => {
		expect(feed).toContain('<updated>2025-03-01T00:00:00.000Z</updated>\n\t<author>');
		expect(feed).toContain('<id>https://blog.solgard.solutions/posts/old</id>');
	});
});
