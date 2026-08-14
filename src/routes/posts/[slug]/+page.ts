import { createClient } from '@sanity/client';
import md from 'markdown-it';
import strip from 'remove-markdown'
import prism from 'markdown-it-prism';

export async function load({ params }: { params: { slug: string } }) {
    const { slug } = params;
    const sanityClient = createClient({
        projectId: 'hx6x3oye',
        dataset: 'production',
        apiVersion: '2021-08-31',
        // Build-time fetch: bypass the CDN so a webhook-triggered rebuild
        // never bakes in stale content.
        useCdn: false
      });
    const query = `
    *[_type == 'post' && slug.current == '`+slug+`'] {
        publishedAt,
        'tags': tags[]->title,
        title,
        metaDescription,
        'body': body[] {
            _type == 'Markdown' => {
                content
            },
            _type == 'Image' => {
                'content': '!['+Alt+']('+File.asset->url+')'
            }
        },
        'slug': slug.current 
    }[0]`;
    const post = await sanityClient.fetch(query);

    const markdown = new md();
	markdown.use(prism);
    const contentMd = post.body
    .filter((x: any) => x.content !== null)
    .map((x: any) => x.content).join('\n');

    const content = await markdown.render(contentMd);

    const metaDescription = post.metaDescription || strip(contentMd).slice(0, 150) + '...'; 

    return {post, content, metaDescription};
}

export const prerender = true;
