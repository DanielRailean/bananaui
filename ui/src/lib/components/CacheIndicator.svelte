<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { writable, type Writable } from 'svelte/store';
	import { fly } from 'svelte/transition';
	import { DateTime } from 'luxon';
	import { cacheEntries, clearCache } from '$lib/requests';
	import { preferences } from '$lib/stores';

	// preferences are replaced on mount of Preferences.svelte, read them after that
	let show: Writable<boolean> = writable(false);
	let open = false;
	let now = Date.now();
	const timer = setInterval(() => (now = Date.now()), 1000);

	onMount(() => {
		show = preferences.showCacheIndicator ?? show;
	});
	onDestroy(() => clearInterval(timer));

	type Group = { key: string; cachedAt: number; count: number; pages: number; size: number };

	// paginated pages differ only by offset, show them as one entry
	function groupKey(key: string) {
		const url = new URL(key, 'http://x');
		url.searchParams.delete('offset');
		return url.pathname + url.search;
	}

	$: groups = Object.values(
		$cacheEntries.reduce<Record<string, Group>>((acc, e) => {
			const key = groupKey(e.key);
			const g = (acc[key] ??= { key, cachedAt: e.cachedAt, count: 0, pages: 0, size: 0 });
			g.count += e.count;
			g.size += e.size;
			g.pages += 1;
			g.cachedAt = Math.min(g.cachedAt, e.cachedAt);
			return acc;
		}, {})
	).sort((a, b) => b.cachedAt - a.cachedAt);
	$: total = groups.reduce((sum, g) => sum + g.count, 0);
	$: totalSize = groups.reduce((sum, g) => sum + g.size, 0);

	function formatSize(bytes: number) {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	}

	function age(cachedAt: number) {
		return DateTime.fromMillis(cachedAt).toRelative({ base: DateTime.fromMillis(now) });
	}
</script>

{#if $show}
	<div class="relative">
		<button class="btn-icon h-9 w-9 relative" title="Cached GET responses" on:click={() => (open = !open)}>
			<svg class="w-[18px] h-[18px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
				<path stroke-linecap="round" stroke-linejoin="round" d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125" />
			</svg>
			{#if groups.length > 0}
				<span class="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--accent)] text-white text-[10px] flex items-center justify-center font-bold">
					{groups.length}
				</span>
			{/if}
		</button>

		{#if open}
			<!-- svelte-ignore a11y-click-events-have-key-events -->
			<div class="fixed inset-0 z-[60]" on:click={() => (open = false)} role="presentation"></div>
			<div
				class="absolute right-0 top-full mt-2 w-[420px] max-h-[480px] overflow-y-auto rounded-xl border border-[var(--glass-border)] bg-white dark:bg-[#1c1e20] shadow-2xl z-[61]"
				transition:fly={{ y: -8, duration: 150 }}
			>
				<div class="px-4 py-3 border-b border-[var(--glass-border)] flex items-center justify-between">
					<p class="text-sm font-semibold" title="Size estimated from JSON length">Cache · {groups.length} requests · {total} entities · ~{formatSize(totalSize)}</p>
					<button class="text-xs text-[var(--accent)] hover:underline" on:click={() => clearCache()}>Clear all</button>
				</div>
				{#if groups.length === 0}
					<p class="px-4 py-6 text-sm text-[var(--text-tertiary)] text-center">Cache empty</p>
				{:else}
					{#each groups as group (group.key)}
						<div class="flex items-center gap-2 px-4 py-2 border-b border-[var(--glass-border)] last:border-0">
							<p class="flex-1 min-w-0 text-[13px] font-mono break-all">{group.key}</p>
							<p class="text-[11px] text-[var(--text-tertiary)] whitespace-nowrap">
								{group.count}{group.pages > 1 ? ` (${group.pages} pages)` : ''} · ~{formatSize(group.size)} · {age(group.cachedAt)}
							</p>
						</div>
					{/each}
				{/if}
			</div>
		{/if}
	</div>
{/if}
