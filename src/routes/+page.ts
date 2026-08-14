
import { createClient } from '@sanity/client';

export async function load() {
    const sanityClient = createClient({
        projectId: 'hx6x3oye',
        dataset: 'production',
        apiVersion: '2021-08-31',
        // Build-time fetch: bypass the CDN so a webhook-triggered rebuild
        // never bakes in stale content.
        useCdn: false
      });
    const query = `
    {
        'posts': *[_type == 'post'] | order(publishedAt desc){
            publishedAt,
            title,
            'slug': slug.current
        },
        'totalPosts': count(*[_type == 'post'])
    }`;
    const posts = await sanityClient.fetch(query);
    return posts;
}
