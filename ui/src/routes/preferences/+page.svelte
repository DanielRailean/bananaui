<script lang="ts">
	import { PaletteOutline, FloppyDiskAltOutline } from 'flowbite-svelte-icons';
	import { addToast, errorToast, infoToast } from '$lib/toastStore';
	import { confirm } from '$lib/confirmStore';
	import { tick } from 'svelte';
	import { get } from 'svelte/store';
	import Toggle from '$lib/components/Toggle.svelte';
	import { getPreferencesAsJson, getPreferencesObject, preferences, savePreferences, setPreferences } from '$lib/stores';

	type Field = { key: string; label: string; description: string; min?: number };
	const sections: { title: string; fields: Field[] }[] = [
		{
			title: 'Display',
			fields: [
				{ key: 'paginationSizeUi', label: 'Rows per page', description: 'Number of entities shown per table page', min: 1 },
				{ key: 'enumerateEntities', label: 'Enumerate entities', description: 'Show row numbers in tables' },
				{ key: 'expandSubEntitiesByDefault', label: 'Expand sub-entities', description: 'Expand nested rows (e.g. targets) by default' },
				{ key: 'showPluginOrder', label: 'Show plugin order', description: 'Show plugin execution order on entity pages' },
				{ key: 'showDeleteAllButton', label: 'Show "Delete all" button', description: 'Allow deleting all filtered entities at once' },
				{ key: 'showBulkUpdateButton', label: 'Show "Bulk update" button', description: 'Allow patching all filtered entities at once' },
				{ key: 'showManualSortButton', label: 'Show "Sort now" button', description: 'Manually re-sort the list; it is already sorted on every change' }
			]
		},
		{
			title: 'Loading',
			fields: [
				{ key: 'loadParentInfo', label: 'Load parent names', description: 'Resolve parent entity names instead of showing ids' },
				{ key: 'loadUpstreamTargets', label: 'Load upstream targets', description: 'Load targets of all upstreams in the list; included on copy' },
				{ key: 'useEphemeralGetRequestsCache', label: 'Cache GET requests', description: 'Briefly cache API responses to reduce requests' },
				{ key: 'showCacheIndicator', label: 'Show cache indicator', description: 'Show cached GET responses in the top bar' },
				{ key: 'paginationSizeApi', label: 'API page size', description: 'Entities fetched per API request', min: 1 },
				{ key: 'paginationRequestsDelayMs', label: 'Delay between pages (ms)', description: 'Wait time between paginated API requests', min: 0 }
			]
		},
		{
			title: 'Search',
			fields: [
				{ key: 'useFuzzySearch', label: 'Fuzzy search', description: 'Typo-tolerant search instead of exact DSL matching' },
				{ key: 'sortSearchedItemsDuringPaginationProcess', label: 'Sort while loading', description: 'Re-sort results while pages are still loading' }
			]
		},
		{
			title: 'Copy',
			fields: [
				{ key: 'stripFieldsOnCleanCopy', label: 'Fields stripped on clean copy', description: 'Comma-separated list of fields removed on clean copy' },
				{ key: 'copyServiceSubEntities', label: 'Copy service sub-entities', description: 'Include plugins, routes and route plugins when copying services' },
				{ key: 'stripRegexCharsOnPathCopy', label: 'Strip regex chars on path copy', description: 'Remove regex characters when copying route paths' },
				{ key: 'prependGatewayUrlOnPathCopy', label: 'Prepend gateway URL on path copy', description: 'Copy route paths as full URLs' }
			]
		}
	];

	// JSON save replaces the stores, the form must re-read them
	let prefs = preferences;
	let showJson = false;
	let json = '';

	function update(key: string, value: unknown) {
		prefs[key].set(value);
		savePreferences();
	}

	function updateNumber(field: Field, raw: string) {
		const value = Number(raw);
		if (raw === '' || !Number.isInteger(value) || value < (field.min ?? 0)) {
			errorToast(`${field.label} must be an integer >= ${field.min ?? 0}`);
			prefs = prefs;
			return;
		}
		update(field.key, value);
	}

	async function toggleJson() {
		showJson = !showJson;
		if (showJson) {
			json = getPreferencesAsJson();
			await tick();
			triggerHighlight();
		}
	}

	function format(confirmOk = true) {
		let parsed: any | undefined;
		try {
			parsed = JSON.parse(json);
		} catch (err: any) {
			addToast({ message: `Invalid JSON: ${err.message}` });
			return;
		}
		json = JSON.stringify(parsed, undefined, 2);
		triggerHighlight();
		if (confirmOk) {
			addToast({ message: `JSON is valid`, type: 'info' });
		}
	}

	let editorWindow: HTMLTextAreaElement;
	let editorSyntax: HTMLElement;

	async function triggerHighlight() {
		json = json.replace(/\t/g, '  ');
		editorSyntax.textContent = json;

		// Highlight the syntax
		(globalThis as any).Prism.highlightElement(editorSyntax);
	}

	async function resetPreferences() {
		const ok = await confirm({ title: 'Reset preferences?', message: 'All preferences, including entity definitions, revert to defaults.', confirmText: 'Reset' });
		if (!ok) return;
		localStorage.removeItem('preferences');
		location.reload();
	}

	function save() {
		try {
			JSON.parse(json);
		} catch (err: any) {
			addToast({ message: `Invalid JSON: ${err.message}` });
			return;
		}
		format(false);
		setPreferences(getPreferencesObject(JSON.parse(json)));
		savePreferences();
		prefs = preferences;
		infoToast('Preferences saved', true);
	}
</script>

<div class="flex items-center justify-between mb-4">
	<div>
		<h1 class="text-2xl font-semibold">Preferences</h1>
		<p class="text-sm text-[var(--text-secondary)]">Changes save automatically to browser storage.</p>
	</div>
	<div class="flex items-center gap-2">
		<button class="btn-glass" on:click={resetPreferences}>Reset to defaults</button>
		<button class="btn-glass" on:click={toggleJson}>
			{showJson ? 'Hide JSON' : 'Edit as JSON'}
		</button>
	</div>
</div>

{#if !showJson}
	{#key prefs}
		<div class="flex flex-col gap-6">
			{#each sections as section}
				<div>
					<h2 class="text-xs uppercase tracking-wider text-[var(--text-tertiary)] mb-2 px-1">{section.title}</h2>
					<div class="glass rounded-xl divide-y divide-[var(--glass-border)]">
						{#each section.fields.filter((f) => prefs[f.key]) as field}
							{@const value = get(prefs[field.key])}
							<div class="flex items-center justify-between gap-4 px-4 py-3">
								<div class="min-w-0">
									<p class="text-sm font-medium">{field.label}</p>
									<p class="text-xs text-[var(--text-secondary)]">{field.description}</p>
								</div>
								{#if typeof value === 'boolean'}
									<Toggle
										isChecked={prefs[field.key]}
										title={field.description}
										on:change={() => update(field.key, !get(prefs[field.key]))}
									/>
								{:else if typeof value === 'number'}
									<input
										type="number"
										min={field.min}
										class="input-field w-28 text-right"
										{value}
										on:change={(e) => updateNumber(field, e.currentTarget.value)}
									/>
								{:else if Array.isArray(value)}
									<input
										type="text"
										class="input-field w-96 max-w-full"
										value={value.join(', ')}
										on:change={(e) =>
											update(
												field.key,
												e.currentTarget.value.split(',').map((s) => s.trim()).filter(Boolean)
											)}
									/>
								{/if}
							</div>
						{/each}
					</div>
				</div>
			{/each}
			<p class="text-xs text-[var(--text-tertiary)] px-1">
				Entity definitions and other advanced settings are available via "Edit as JSON".
			</p>
		</div>
	{/key}
{:else}
	<div class="flex items-center justify-end gap-2 mb-2">
		<button class="btn-accent" on:click={() => format()}>
			<PaletteOutline size="sm" />
			Format
		</button>
		<button class="btn-success" on:click={save}>
			<FloppyDiskAltOutline size="sm" />
			Save
		</button>
	</div>
<div class="dark:border-stone-700">
	<div class="editor dark:bg-[#1E2021] w-full min-h-[30vh] line-numbers">
		<pre class="language-json dark:bg-zinc-900"><code class="dark:bg-zinc-900" bind:this={editorSyntax}></code></pre>
		<textarea
			bind:this={editorWindow}
			spellcheck="false"
			wrap="hard"
			autocorrect="off"
			autocapitalize="off"
			translate="no"
			class="relative"
			bind:value={json}
			on:input={() => {
				triggerHighlight();
			}}
		></textarea>
	</div>
</div>
{/if}

<style>
	.editor {
		display: grid;
		grid-template-columns: 1fr;
		grid-template-rows: 1fr;
		gap: 0;
	}

	.editor pre,
	.editor textarea {
		grid-area: 1 / 1 / 2 / 2;
	}

	.editor textarea {
		background-color: transparent;
		border: none;
		color: transparent;
		caret-color: gray;
		overflow: hidden;
		resize: none;
		width: 100%;
	}

	textarea,
	pre {
		padding: 0;
		margin: 0;
	}

	textarea,
	pre,
	code {
		outline: none;
		border: none;
		box-shadow: none;
		font-family: 'JetBrains Mono', monospace;
		font-size: 20px;
		line-height: 30px;
		border-radius: 0;
		white-space: break-spaces;
	}

	textarea,
	pre {
		padding: 10px;
		padding-left: 75px;
	}

</style>
