import { createClient } from '@sanity/client';
import md from 'markdown-it';
import prism from 'markdown-it-prism';

export async function load({ params }: { params: { slug: string } }) {
    const { slug } = params;
    const sanityClient = createClient({
        projectId: 'hx6x3oye',
        dataset: 'production',
        apiVersion: '2021-08-31',
        useCdn: true
      });
    const query = `
    *[_type == 'post' && slug.current == '`+slug+`'] {
        publishedAt,
        'tags': tags[]->title,
        title,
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

    const content = await markdown.render(post.body
        .filter(x => x.content !== null)
        .map(x => x.content).join('\n'));

    return {post, content};
}

export const prerender = true;
