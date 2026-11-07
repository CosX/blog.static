import { createClient } from '@sanity/client';
import fs from 'fs';
import path from 'path';

const SITE_URL = 'https://blog.solgard.solutions';

const sanityClient = createClient({
    projectId: 'hx6x3oye',
    dataset: 'production',
    apiVersion: '2021-08-31',
    useCdn: false
});

async function generateSitemap() {
    // Fetch all posts from Sanity with publication dates
    const query = `*[_type == 'post'] | order(publishedAt desc) {
        'slug': slug.current,
        publishedAt,
        _updatedAt
    }`;
    
    const posts = await sanityClient.fetch(query);
    
    // Static pages with their priorities and change frequencies
    const staticPages = [
        { url: '', priority: '1.0', changefreq: 'weekly', lastmod: new Date().toISOString() },
        { url: '/demos/minesweeper', priority: '0.6', changefreq: 'monthly', lastmod: new Date().toISOString() },
        { url: '/demos/sand-game', priority: '0.6', changefreq: 'monthly', lastmod: new Date().toISOString() },
        { url: '/demos/3d-cellular-automata', priority: '0.6', changefreq: 'monthly', lastmod: new Date().toISOString() },
        { url: '/demos/marble-run', priority: '0.6', changefreq: 'monthly', lastmod: new Date().toISOString() }
    ];
    
    // Generate XML sitemap
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
    
    // Add static pages
    staticPages.forEach(page => {
        xml += '  <url>\n';
        xml += `    <loc>${SITE_URL}${page.url}</loc>\n`;
        xml += `    <lastmod>${page.lastmod.split('T')[0]}</lastmod>\n`;
        xml += `    <changefreq>${page.changefreq}</changefreq>\n`;
        xml += `    <priority>${page.priority}</priority>\n`;
        xml += '  </url>\n';
    });
    
    // Add blog posts
    posts.forEach(post => {
        const lastmod = post._updatedAt || post.publishedAt;
        xml += '  <url>\n';
        xml += `    <loc>${SITE_URL}/posts/${post.slug}</loc>\n`;
        xml += `    <lastmod>${lastmod.split('T')[0]}</lastmod>\n`;
        xml += `    <changefreq>monthly</changefreq>\n`;
        xml += `    <priority>0.8</priority>\n`;
        xml += '  </url>\n';
    });
    
    xml += '</urlset>';
    
    // Write to build directory
    const buildDir = path.join(process.cwd(), 'build');
    if (!fs.existsSync(buildDir)) {
        fs.mkdirSync(buildDir, { recursive: true });
    }
    
    fs.writeFileSync(path.join(buildDir, 'sitemap.xml'), xml);
    console.log(`✅ Sitemap generated with ${posts.length} posts and ${staticPages.length} static pages`);
}

generateSitemap().catch(err => {
    console.error('❌ Error generating sitemap:', err);
    process.exit(1);
});
