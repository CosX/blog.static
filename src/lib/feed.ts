import type { Post } from './posts.js';

export const SITE_URL = 'https://blog.solgard.solutions';
const AUTHOR = 'Karl Solgård';

function escapeXml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

/** Root-relative src/href (e.g. /images/posts/...) made absolute: feed readers do not resolve them against the site. */
export function absolutizeUrls(html: string): string {
	return html.replace(/\b(src|href)="\/(?!\/)/g, `$1="${SITE_URL}/`);
}

/**
 * Atom 1.0 feed of every post, newest first, with the full rendered body.
 * @param render turns a post's markdown into HTML
 */
export function buildAtomFeed(posts: Post[], render: (markdown: string) => string): string {
	const updated = posts.reduce((latest, post) => (post.updatedAt > latest ? post.updatedAt : latest), '1970-01-01T00:00:00.000Z');

	const entries = posts.map((post) => {
		const url = `${SITE_URL}/posts/${post.slug}`;
		const summary = post.metaDescription ? `\n\t\t<summary>${escapeXml(post.metaDescription)}</summary>` : '';
		const categories = post.tags.map((tag) => `\n\t\t<category term="${escapeXml(String(tag))}"/>`).join('');
		return `\t<entry>
		<title>${escapeXml(post.title)}</title>
		<link rel="alternate" type="text/html" href="${url}"/>
		<id>${url}</id>
		<published>${post.publishedAt}</published>
		<updated>${post.updatedAt}</updated>${summary}${categories}
		<content type="html">${escapeXml(absolutizeUrls(render(post.body)))}</content>
	</entry>`;
	});

	return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
	<title>Karl Solgård</title>
	<subtitle>Norwegian software developer blog</subtitle>
	<link rel="self" type="application/atom+xml" href="${SITE_URL}/feed.xml"/>
	<link rel="alternate" type="text/html" href="${SITE_URL}/"/>
	<id>${SITE_URL}/</id>
	<updated>${updated}</updated>
	<author><name>${AUTHOR}</name><uri>${SITE_URL}/</uri></author>
	<icon>${SITE_URL}/images/karl-solgard-modified.png</icon>
${entries.join('\n')}
</feed>
`;
}
