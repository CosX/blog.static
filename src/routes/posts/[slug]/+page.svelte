<script>
	import SEO from '$lib/SEO.svelte';
	
	export let data;
	const tags = data.post.tags ?? [];
	
	const siteUrl = 'https://blog.solgard.solutions';
	const postUrl = `${siteUrl}/posts/${data.post.slug}`;
</script>

<SEO 
	title={data.post.title}
	description={data.metaDescription}
	url={postUrl}
	type="article"
	publishedTime={data.post.publishedAt}
/>

<svelte:head>
    <link href="https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/themes/prism.min.css" rel="stylesheet" />
</svelte:head>
{#each tags as tag}
    <span class="mx-1 px-1 bg-gray-300 rounded">{tag}</span>
{/each}
<h1 class="font-bold break-all text-gray-900 pb-2">{data.post.title}</h1>
<p class="published-at text-gray-600 pb-2">Published at {data.post.publishedAt.split('T')[0]}</p>
<div class="post-body">
    {@html data.content}
</div>

<div class="flex w-full items-center px-4 py-12">
    <img class="w-10 h-10 rounded-full mr-4" src="/images/karl-solgard-modified.png" alt="Avatar of Author" height="10" width="10">
    <div class="flex-1 px-2">
        <p class="font-bold leading-none mb-2">Karl Solgård</p>
        <p class="text-gray-600 text-xs md:text-base">Norwegian software developer. Eager to learn and to share knowledge. Sharing is caring! Follow on social: <a href="https://twitter.com/KarlSolgard">Twitter</a> and <a href="https://www.linkedin.com/in/karl-solg%C3%A5rd-2203228b/">LinkedIn</a>. Email me: <a href="mailto:karl@solgard.solutions">karl@solgard.solutions</a></p>
    </div>
</div>