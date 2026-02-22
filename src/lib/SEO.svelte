<script lang="ts">
	export let title: string;
	export let description: string;
	export let url: string;
	export let image: string = 'https://blog.solgard.solutions/images/karl-solgard-modified.png';
	export let type: 'website' | 'article' = 'website';
	export let publishedTime: string | undefined = undefined;
	export let author: string = 'Karl Solgård';
	export let siteName: string = 'Karl Solgård Blog';
	
	// Construct structured data for articles
	const structuredData = type === 'article' && publishedTime ? {
		"@context": "https://schema.org",
		"@type": "BlogPosting",
		"headline": title,
		"description": description,
		"image": image,
		"datePublished": publishedTime,
		"author": {
			"@type": "Person",
			"name": author,
			"url": "https://blog.solgard.solutions"
		},
		"publisher": {
			"@type": "Person",
			"name": author,
			"logo": {
				"@type": "ImageObject",
				"url": "https://blog.solgard.solutions/images/karl-solgard-modified.png"
			}
		},
		"mainEntityOfPage": {
			"@type": "WebPage",
			"@id": url
		}
	} : {
		"@context": "https://schema.org",
		"@type": "WebSite",
		"name": siteName,
		"url": "https://blog.solgard.solutions",
		"author": {
			"@type": "Person",
			"name": author,
			"url": "https://blog.solgard.solutions"
		}
	};
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	
	<!-- Canonical URL -->
	<link rel="canonical" href={url} />
	
	<!-- Open Graph / Facebook -->
	<meta property="og:type" content={type} />
	<meta property="og:url" content={url} />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:image" content={image} />
	<meta property="og:site_name" content={siteName} />
	{#if publishedTime}
		<meta property="article:published_time" content={publishedTime} />
		<meta property="article:author" content={author} />
	{/if}
	
	<!-- Twitter -->
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:url" content={url} />
	<meta name="twitter:title" content={title} />
	<meta name="twitter:description" content={description} />
	<meta name="twitter:image" content={image} />
	<meta name="twitter:creator" content="@KarlSolgard" />
	
	<!-- Structured Data (JSON-LD) -->
	{@html `<script type="application/ld+json">${JSON.stringify(structuredData)}<\/script>`}
</svelte:head>
