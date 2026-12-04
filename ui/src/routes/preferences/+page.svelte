<script lang="ts">
	import { PaletteOutline, FloppyDiskAltOutline } from 'flowbite-svelte-icons';
	import { addToast, errorToast, infoToast } from '$lib/toastStore';
	import { confirm } from '$lib/confirmStore';
	import { tick } from 'svelte';
	import { get, writable } from 'svelte/store';
	import { beforeNavigate } from '$app/navigation';
	import Toggle from '$lib/components/Toggle.svelte';
	import { defaultPref, kongEntities as defaultEntities } from '$lib/components/Preferences.svelte';
	import type { IKongEntity } from '$lib/types';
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
	let savedJson = '';
	let jsonError = '';
	let query = '';
	let importInput: HTMLInputElement;

	$: entitiesStore = prefs.kongEntities;

	function update(key: string, value: unknown) {
		prefs[key].set(value);
		savePreferences();
		prefs = prefs;
	}

	function matches(...texts: (string | undefined)[]) {
		const search = query.trim().toLowerCase();
		return texts.some((text) => (text ?? '').toLowerCase().includes(search));
	}

	function clone(value: unknown) {
		return JSON.parse(JSON.stringify(value));
	}

	function isModified(value: unknown, defaultValue: unknown) {
		return JSON.stringify(value) !== JSON.stringify(defaultValue);
	}

	function toList(raw: string) {
		return raw.split(',').map((item) => item.trim()).filter(Boolean);
	}

	function defaultEntity(name: string) {
		return defaultEntities.find((entity) => entity.name === name);
	}

	function updateEntity(index: number, changes: Partial<IKongEntity>) {
		const entities = [...get(prefs.kongEntities)];
		entities[index] = { ...entities[index], ...changes };
		update('kongEntities', entities);
	}

	function updateDisplayedFields(index: number, raw: string) {
		const fields = toList(raw);
		if (fields.length) {
			updateEntity(index, { displayedFields: fields });
		} else {
			updateEntity(index, { displayedFields: undefined });
		}
	}

	function resetEntity(index: number) {
		const entities = [...get(prefs.kongEntities)];
		entities[index] = clone(defaultEntity(entities[index].name));
		update('kongEntities', entities);
	}

	function applyPreferences(parsed: any) {
		setPreferences(getPreferencesObject({ ...defaultPref, ...parsed }));
		savePreferences();
		prefs = preferences;
	}

	function exportPreferences() {
		const blob = new Blob([getPreferencesAsJson()], { type: 'application/json' });
		const link = document.createElement('a');
		link.href = URL.createObjectURL(blob);
		link.download = 'bananaui-preferences.json';
		link.click();
		URL.revokeObjectURL(link.href);
	}

	async function importPreferences(file: File | undefined) {
		if (!file) return;
		// allows importing the same file again
		importInput.value = '';
		let parsed: any;
		try {
			parsed = JSON.parse(await file.text());
		} catch (err: any) {
			errorToast(`Invalid JSON: ${err.message}`);
			return;
		}
		applyPreferences(parsed);
		infoToast('Preferences imported', true);
	}

	function validateJson() {
		try {
			JSON.parse(json);
			jsonError = '';
		} catch (err: any) {
			jsonError = err.message;
		}
	}

	beforeNavigate((navigation) => {
		if (!showJson || json === savedJson) return;
		if (navigation.type === 'leave') {
			navigation.cancel();
			return;
		}
		if (!window.confirm('Discard unsaved JSON changes?')) {
			navigation.cancel();
		}
	});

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
		if (showJson && json !== savedJson) {
			const ok = await confirm({ title: 'Discard JSON changes?', message: 'Unsaved JSON edits will be lost.', confirmText: 'Discard' });
			if (!ok) return;
		}
		showJson = !showJson;
		if (showJson) {
			json = getPreferencesAsJson();
			savedJson = json;
			jsonError = '';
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
		applyPreferences(JSON.parse(json));
		savedJson = json;
		infoToast('Preferences saved', true);
	}
</script>

<div class="flex flex-wrap items-center justify-between gap-4 mb-4">
	<div>
		<h1 class="text-2xl font-semibold">Preferences</h1>
		<p class="text-sm text-[var(--text-secondary)]">Changes save automatically to browser storage.</p>
	</div>
	<div class="flex flex-wrap items-center gap-2">
		{#if !showJson}
			<input type="search" class="input-field w-56" placeholder="Search preferences" bind:value={query} />
			<button class="btn-glass" on:click={exportPreferences}>Export</button>
			<button class="btn-glass" on:click={() => importInput.click()}>Import</button>
			<input
				type="file"
				accept="application/json,.json"
				class="hidden"
				bind:this={importInput}
				on:change={(e) => importPreferences(e.currentTarget.files?.[0])}
			/>
		{/if}
		<button class="btn-glass" on:click={resetPreferences}>Reset to defaults</button>
		<button class="btn-glass" on:click={toggleJson}>
			{showJson ? 'Hide JSON' : 'Edit as JSON'}
		</button>
	</div>
</div>

{#if !showJson}
	<div class="lg:grid lg:grid-cols-[9rem_1fr] lg:gap-6">
		<nav class="hidden lg:flex flex-col gap-1 sticky top-4 self-start text-sm">
			{#each [...sections.map((section) => section.title), 'Entities'] as title}
				<a
					href="#pref-{title}"
					class="px-2 py-1 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--glass-bg)]"
					>{title}</a
				>
			{/each}
		</nav>
		<div class="flex flex-col gap-6 min-w-0">
			{#key prefs}
				{#each sections as section}
					{@const fields = section.fields.filter((f) => prefs[f.key] && matches(f.label, f.description, f.key))}
					{#if fields.length}
						<div id="pref-{section.title}" class="scroll-mt-4">
							<h2 class="text-xs uppercase tracking-wider text-[var(--text-tertiary)] mb-2 px-1">{section.title}</h2>
							<div class="glass rounded-xl divide-y divide-[var(--glass-border)]">
								{#each fields as field}
									{@const value = get(prefs[field.key])}
									{@const modified = isModified(value, defaultPref[field.key])}
									<div class="flex items-center justify-between gap-4 px-4 py-3">
										<div class="min-w-0">
											<p class="text-sm font-medium flex items-center gap-2">
												{field.label}
												{#if modified}
													<span class="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" title="Modified"></span>
												{/if}
											</p>
											<p class="text-xs text-[var(--text-secondary)]">{field.description}</p>
										</div>
										<div class="flex items-center gap-2 shrink-0 max-w-full">
											{#if modified}
												<button class="btn-glass text-xs" title="Reset to default" on:click={() => update(field.key, clone(defaultPref[field.key]))}>
													Reset
												</button>
											{/if}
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
													on:change={(e) => update(field.key, toList(e.currentTarget.value))}
												/>
											{/if}
										</div>
									</div>
								{/each}
							</div>
						</div>
					{/if}
				{/each}
			{/key}
			{#if $entitiesStore?.some((entity) => matches(entity.name, entity.apiPath))}
				<div id="pref-Entities" class="scroll-mt-4">
					<h2 class="text-xs uppercase tracking-wider text-[var(--text-tertiary)] mb-2 px-1">Entities</h2>
					<div class="glass rounded-xl divide-y divide-[var(--glass-border)]">
						{#each $entitiesStore as entity, index}
							{#if matches(entity.name, entity.apiPath)}
								{@const original = defaultEntity(entity.name)}
								<details class="px-4 py-3">
									<summary class="flex items-center justify-between gap-4 cursor-pointer">
										<span class="text-sm font-medium flex items-center gap-2">
											{entity.name}
											<span class="text-xs text-[var(--text-secondary)]">/{entity.apiPath}</span>
											{#if original && isModified(entity, original)}
												<span class="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" title="Modified"></span>
											{/if}
										</span>
										{#if original && isModified(entity, original)}
											<button class="btn-glass text-xs" title="Reset to default" on:click|preventDefault={() => resetEntity(index)}>
												Reset
											</button>
										{/if}
									</summary>
									<div class="grid gap-3 mt-3 sm:grid-cols-2">
										<label class="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
											Displayed fields (comma-separated)
											<input
												type="text"
												class="input-field"
												placeholder="all fields"
												value={(entity.displayedFields ?? []).join(', ')}
												on:change={(e) => updateDisplayedFields(index, e.currentTarget.value)}
											/>
										</label>
										<label class="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
											Sort by
											<input
												type="text"
												class="input-field"
												placeholder="none"
												value={entity.sortBy ?? ''}
												on:change={(e) => updateEntity(index, { sortBy: e.currentTarget.value.trim() || undefined })}
											/>
										</label>
										<div class="flex items-center gap-6">
											<Toggle
												isChecked={writable(entity.sortAscending === true)}
												labelRight="Sort ascending"
												on:change={() => updateEntity(index, { sortAscending: entity.sortAscending !== true })}
											/>
											<Toggle
												isChecked={writable(entity.showInMenu !== false)}
												labelRight="Show in menu"
												on:change={() => updateEntity(index, { showInMenu: entity.showInMenu === false })}
											/>
										</div>
									</div>
								</details>
							{/if}
						{/each}
					</div>
				</div>
			{/if}
			<p class="text-xs text-[var(--text-tertiary)] px-1">
				Default add values, sub-entities and other advanced settings are available via "Edit as JSON".
			</p>
		</div>
	</div>
{:else}
	<div class="flex items-center justify-between gap-2 mb-2">
		<p class="text-sm text-red-500 truncate">
			{#if jsonError}Invalid JSON: {jsonError}{/if}
		</p>
		<div class="flex items-center gap-2 shrink-0">
			<button class="btn-accent" on:click={() => format()}>
				<PaletteOutline size="sm" />
				Format
			</button>
			<button class="btn-success" disabled={!!jsonError} on:click={save}>
				<FloppyDiskAltOutline size="sm" />
				Save
			</button>
		</div>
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
				validateJson();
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
		font-size: 14px;
		line-height: 21px;
		border-radius: 0;
		white-space: break-spaces;
	}

	textarea,
	pre {
		padding: 10px;
		padding-left: 75px;
	}

</style>
