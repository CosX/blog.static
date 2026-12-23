import { buildAtomFeed } from '$lib/feed';
import { renderMarkdown } from '$lib/markdown';
import { getPosts } from '$lib/posts.js';

export const prerender = true;

export function GET() {
	return new Response(buildAtomFeed(getPosts(), (body) => renderMarkdown(body, { highlight: false })), {
		headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' }
	});
}
