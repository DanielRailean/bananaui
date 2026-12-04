<script lang="ts">
	import ArrayWrap from './ArrayWrap.svelte';
	import ConfigTree from './ConfigTree.svelte';
	export let data: any = undefined;
	import { afterUpdate, onMount, tick } from 'svelte';
	import TreeWrapper from './treeWrapper.svelte';
	import { apiService, clearCache } from '$lib/requests';
	import { goto, pushState } from '$app/navigation';
	import { page, navigating, updated } from '$app/stores';
	import { delay, capitalizeFirstLetter, getPluginPriorityMap, getPlugins, withServiceSubEntities, writeToClipboard } from '$lib/util';
	import { addToast, confirmToast, errorToast, infoToast } from '$lib/toastStore';
	import { confirm } from '$lib/confirmStore';
	import {
		CirclePlusOutline,
		CodeOutline,
		EditOutline,
		FileCopyAltOutline,
		FileCopyOutline,
		FilePenOutline,
		FloppyDiskAltOutline,
		PaletteOutline,
		TrashBinOutline
	} from 'flowbite-svelte-icons';
	import { fieldOrder, sortObjectFieldsByOrder, staticConfig, yamlDumpOptions } from '$lib/config';
	import type { IKongEntity, IKongPlugin, ISubEntitySection } from '$lib/types';
	import { base } from '$app/paths';
	import { preferences } from '$lib/stores';
	import { get, writable, type Writable } from 'svelte/store';
	import { icons } from '$lib/icons';
	import Link from './Link.svelte';
	import { dump } from 'js-yaml';
	import { DateTime } from 'luxon';

	let stateJson = '';
	let json = '';

	let isEdited = false;
	let highlightDisabled = false;
	let id: string;
	let entityType: string;

	async function copyObject() {
		const obj = JSON.parse(stateJson);
		if (entityType === 'services' && get(preferences.copyServiceSubEntities)) {
			return withServiceSubEntities(obj);
		}
		return obj;
	}
	function copyNote() {
		if (entityType === 'services' && get(preferences.copyServiceSubEntities)) {
			return ' with plugins and routes';
		}
		return '';
	}
	let pathPrefix: string = '';

	let currentEntity: IKongEntity | undefined;

	const maxSubEntityDepth = 3;
	let subEntities: ISubEntitySection[];
	let subEntitiesLoading = false;
	let relevantPlugins: IKongPlugin[] = [];
	let entitySchema: any | undefined;
	let pluginSchema: any | undefined;

	let prevSearch = '';
	$: if ($page.url.pathname.endsWith('/entity')) {
		const search = $page.url.search;
		if (search !== prevSearch) {
			prevSearch = search;
			load();
		}
	}

	async function loadSubEntities(
		parentType: string,
		parentId: string,
		depth: number
	): Promise<ISubEntitySection[]> {
		const kongEntities = get(preferences.kongEntities);
		const parent = kongEntities.find((ent) => ent.name == parentType);
		const result: ISubEntitySection[] = [];
		for (const name of parent?.subEntities ?? []) {
			const found = kongEntities.find((ent) => ent.name == name);
			if (!found) {
				continue;
			}
			const ent: ISubEntitySection = {
				...found,
				entitySubPath: `${parentType}/${parentId}/${found.name}`,
				pathPrefix: parentType == 'upstreams' ? `/upstreams/${parentId}` : '',
				children: {}
			};
			result.push(ent);
			const res = await (await apiService()).findAll(found.name, {}, `/${parentType}/${parentId}`);
			if (!res.ok) {
				errorToast(`Failed to load ${found.name} (HTTP ${res.code})`, true);
				continue;
			}
			const items = (res.data?.data as any[]) ?? [];
			ent.data = writable(items);
			if (depth + 1 < maxSubEntityDepth && (found.subEntities?.length ?? 0) > 0) {
				for (const item of items) {
					ent.children[item.id] = await loadSubEntities(found.name, item.id, depth + 1);
				}
			}
		}
		return result;
	}

	let isMounted = false;

	onMount(async () => {
		isMounted = true;
		// warm up in background; awaited only where plugins get sorted
		getPluginPriorityMap().catch(() => {});
		await load();
	});

	function flipIsEdited() {
		isEdited = !isEdited;
		isEdited = isEdited;
		const url = new URL(window.location.toString());
		if (isEdited == true) {
			url.searchParams.set('isEdited', 'true');
		} else {
			url.searchParams.delete('isEdited');
		}
		pushState(url, {});
		json = stateJson;
		if (isEdited) {
			triggerHighlight('flip edit');
		}
	}

	async function load() {
		if (!isMounted) {
			return;
		}
		data = undefined;
		isEdited = false;
		const searchParams = get(page).url.searchParams;
		entityType = searchParams.get('type') ?? 'none';
		id = searchParams.get('id') ?? 'none';
		let edited = searchParams.get('isEdited') ?? '';
		pathPrefix = searchParams.get('prefix') ?? '';
		{
			data = undefined;
			const res = await (await apiService()).findRecord(entityType, id, pathPrefix);
			if (!res.ok) {
				errorToast(`Failed to load ${entityType} ${id} (HTTP ${res.code})`, true);
				await goto(`${base}/entities?type=services`);
			}
			data = res.data;
			data = sortObjectFieldsByOrder(data, fieldOrder);
			json = JSON.stringify(data, undefined, 2);
			stateJson = json;

			currentEntity = get(preferences.kongEntities).find((ent) => ent.name == entityType);
			subEntities = [];
			subEntitiesLoading = true;
			subEntities = await loadSubEntities(entityType, id, 0);
			subEntitiesLoading = false;
		}
		// load entity schema
		entitySchema = undefined;
		pluginSchema = undefined;
		relevantPlugins = [];
		const schemaRes = await (await apiService()).schema(entityType);
		if (schemaRes.ok && schemaRes.data) {
			entitySchema = {};
			for (const field of schemaRes.data.fields) {
				const entries = Object.entries(field)[0];
				entitySchema[entries[0]] = entries[1];
			}
		}
		// load plugin schema if entity is a plugin
		if (entityType === 'plugins' && data?.name) {
			const pluginRes = await (await apiService()).pluginConfig(data.name);
			if (pluginRes.ok && pluginRes.data) {
				let configSchema = pluginRes.data.fields.find((i) => Object.entries(i)[0][0] == 'config');
				if (configSchema) {
					pluginSchema = {};
					for (const param of configSchema.config.fields) {
						const entries = Object.entries(param)[0];
						pluginSchema[entries[0]] = entries[1];
					}
				}
			}
		}

		if (entityType !== 'plugins') {
			const plugins = await getPlugins(`/${entityType}/${id}`);
			relevantPlugins = plugins;
			if (data.service) {
				const plugins = await getPlugins(`/services/${data.service.id}`);
				relevantPlugins = [...plugins, ...relevantPlugins];
			}

			const info = await getPluginPriorityMap().catch(() => ({} as { [key: string]: number }));
			relevantPlugins.sort((b, a) => {
				return info[a.name] - info[b.name];
			});
		relevantPlugins = relevantPlugins.map((plugin) => {
			return {
				...plugin,
				priority: info[plugin.name]
			};
		});
		}

		// trigger highlight after DOM settles
		if (edited == 'true') {
			setTimeout(() => {
				isEdited = edited == 'true';
				triggerHighlight('deferred edit on load');
			}, 10);
		}
	}

	let openedPlugins: any = {};

	async function deleteEntity(type: string, id: string, name: string) {
		const conf = await confirm({
			title: 'Delete entity',
			message: `Please confirm deletion of '${name}'`,
			variant: 'danger',
			confirmText: 'Delete'
		});
		if (!conf) {
			return;
		}
		const res = await (await apiService()).deleteRecord(type, id, pathPrefix);
		if (!res.ok) {
			errorToast(`Failed to delete ${entityType} ${data?.name ?? id} (HTTP ${res.code}): ${res.err}`, true);
		} else {
			confirmToast(`Deleted ${entityType} ${data?.name ?? id}`, true, data);
			goto(`${base}/entities?type=${entityType}&prefix=${pathPrefix}`);
		}
	}

	function format() {
		let parsed: any | undefined;
		try {
			parsed = JSON.parse(json);
		} catch (err: any) {
			errorToast(`Invalid JSON: ${err.message}`);
			return;
		}
		json = JSON.stringify(parsed, undefined, 2);
		triggerHighlight('format');
		confirmToast(`JSON is valid`);
	}
	async function save() {
		format();
		const changedFields = getChangedFields(stateJson, json);
		const a = await confirm({
			message: changedFields.length > 0
				? `${changedFields.length} field${changedFields.length > 1 ? 's' : ''} modified`
				: 'Confirm save?',
			variant: 'info',
			confirmText: 'Save',
			changes: changedFields
		});
		if (!a) {
			return;
		}
		const res = await (
			await apiService()
		).updateRecord(entityType, id, JSON.parse(json), pathPrefix);
		console.log(res);
		if (!res.ok) {
			errorToast(
				(`Failed to update ${entityType} ${data?.name ?? id} (HTTP ${res.code}): ` + ((res.errTyped as any)?.message ?? res.err)) as string,
				true,
				true,
				15000,
				{ request: JSON.parse(json), response: res.errTyped ?? res.err }
			);
			return;
		} else {
			confirmToast(`Updated ${entityType} ${data?.name ?? id}`, true, {
				changes: changedFields,
				after: res.data
			});
		}

		flipIsEdited();
		data = JSON.parse(json);
		stateJson = json;
		clearCache(id);
		load();
	}

	let editorWindow: HTMLTextAreaElement;
	let editorSyntax: HTMLElement;

	const max = 10;
	async function triggerHighlight(caller = '', selfCalled = 0) {
		if (selfCalled > max) {
			errorToast('Syntax highlighting failed');
			return;
		}
		json = json.replace(/\t/g, '  ');
		json = json.replace(/\s\n$/g, '\n ');

		if (!editorSyntax) {
			await tick();
			await delay(50);
			await triggerHighlight(caller, selfCalled + 1);
			return;
		}
		editorSyntax.textContent = json;
		(globalThis as any).Prism.highlightElement(editorSyntax);
		console.log(`prim highlight ok. try ${selfCalled} by '${caller}' at ${DateTime.now().toISO()}`);
	}
	let showPluginOrder = preferences.showPluginOrder;

	let pluginConfigContainer: HTMLElement;
	afterUpdate(() => {
		if (pluginConfigContainer) {
			pluginConfigContainer.querySelectorAll('code.language-json').forEach((el) => {
				(globalThis as any).Prism.highlightElement(el);
			});
		}
	});

	function setTextareaHeight() {
		editorWindow.style.height = editorWindow.scrollHeight + 3 + 'px';
	}

	function getChangedFields(oldJson: string, newJson: string): { field: string; oldValue: string; newValue: string }[] {
		try {
			const oldObj = JSON.parse(oldJson);
			const newObj = JSON.parse(newJson);
			const changes: { field: string; oldValue: string; newValue: string }[] = [];
			const allKeys = new Set([...Object.keys(oldObj), ...Object.keys(newObj)]);
			for (const key of allKeys) {
				const oldVal = JSON.stringify(oldObj[key] ?? null, null, 2);
				const newVal = JSON.stringify(newObj[key] ?? null, null, 2);
				if (oldVal !== newVal) {
					changes.push({
						field: key,
						oldValue: oldObj[key] === undefined ? '—' : truncateValue(oldVal),
						newValue: newObj[key] === undefined ? '—' : truncateValue(newVal)
					});
				}
			}
			return changes;
		} catch { return []; }
	}

	function truncateValue(val: string, max = 80): string {
		return val.length > max ? val.slice(0, max) + '…' : val;
	}

	function handleEntityKeydown(e: KeyboardEvent) {
		if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return;
		if (e.key === 'e' && !isEdited && data) {
			e.preventDefault();
			flipIsEdited();
		} else if (e.key === 'd' && !isEdited && data) {
			e.preventDefault();
			deleteEntity(entityType, id, data.name ?? data.id);
		} else if (e.key === 'Escape' && isEdited) {
			e.preventDefault();
			flipIsEdited();
		}
	}
</script>

<svelte:window on:keydown={handleEntityKeydown} />

<svelte:head>
	<title>{data?.name ?? data?.id ?? staticConfig.name}</title>
</svelte:head>

<div class="mb-2">
	{#if data}
		<!-- Entity header -->
		<div class="flex items-center justify-between p-5 border-b border-[var(--glass-border)]">
			<div class="flex items-center gap-3">
				{#if entityType && entityType !== 'none'}
					<span class="text-[11px] uppercase tracking-wider font-semibold px-2.5 py-1 rounded-lg bg-[var(--accent)]/10 text-[var(--accent)]">
						{entityType}
					</span>
				{/if}
				<h1 class="text-xl font-semibold">{data.name || data.id || '…'}</h1>
				{#if data.name && data.id}
					<span class="text-xs font-mono text-[var(--text-tertiary)]">{data.id}</span>
				{/if}
			</div>
			{#if data.enabled !== undefined}
				<div class="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
					<div class="h-2 w-2 rounded-full {data.enabled ? 'bg-[var(--success)]' : 'bg-[var(--danger)]'}"></div>
					{data.enabled ? 'Enabled' : 'Disabled'}
				</div>
			{/if}
		</div>

		<!-- Actions -->
		<div class="flex flex-row flex-wrap items-center gap-2 px-5 py-3 border-b border-[var(--glass-border)]">
			<button
				class="btn-accent"
				on:click={() => {
					flipIsEdited();
				}}
			>
				<FilePenOutline size="sm" />Edit
			</button>
			{#if !isEdited}
				<button
					class="btn-danger-ghost"
					title="delete"
					on:click={async () => await deleteEntity(entityType, id, data.name ?? data.id)}
				>
					<TrashBinOutline size="sm" />Delete
				</button>

				<div class="w-px h-6 bg-[var(--glass-border)] mx-1"></div>

				<button
					class="btn-ghost"
					title={stateJson}
					on:click={async () => {
						writeToClipboard(JSON.stringify(await copyObject(), undefined, 2), copyNote());
					}}
				>
					<FileCopyOutline size="sm" />JSON
				</button>
				<button
					class="btn-ghost"
					title={stateJson}
					on:click={async () => {
						writeToClipboard(dump(await copyObject(), yamlDumpOptions), copyNote());
					}}
				>
					<FileCopyAltOutline size="sm" />YAML
				</button>
				<button
					class="btn-ghost"
					on:click={async () => {
						const obj = await copyObject();
						const items = [obj, ...(obj.plugins ?? [])];
						for (const route of obj.routes ?? []) {
							items.push(route, ...(route.plugins ?? []));
						}
						for (const item of items) {
							for (const field of get(preferences.stripFieldsOnCleanCopy)) {
								item[field] = undefined;
							}
						}
						writeToClipboard(dump(obj, yamlDumpOptions), copyNote());
					}}
				>
					<FileCopyAltOutline size="sm" />YAML clean
				</button>
			{:else}
				<button
					class="btn-glass"
					on:click={() => {
						setTextareaHeight();
						highlightDisabled = !highlightDisabled;
					}}
					title="might be needed for json with long strings"
				>
					<CodeOutline size="sm" />Highlight
				</button>
				<button
					class="btn-accent"
					on:click={format}
					title={stateJson == json ? 'entity unchanged' : ''}
					disabled={stateJson == json}
				>
					<PaletteOutline size="sm" />Format
				</button>
				<button
					class="btn-success"
					disabled={stateJson == json}
					title={stateJson == json ? 'entity unchanged' : ''}
					on:click={async () => await save()}
				>
					<FloppyDiskAltOutline size="sm" />Save
				</button>
			{/if}
		</div>
		<div
			class="editor dark:bg-[#1E2021] w-full min-h-[60vh] line-numbers {isEdited
				? 'grid'
				: 'hidden'}"
		>
			<pre class="language-json dark:bg-zinc-900 {highlightDisabled ? 'hidden' : ''}"><code
					class="dark:bg-zinc-900"
					bind:this={editorSyntax}></code></pre>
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
					setTextareaHeight();
					triggerHighlight('on input to textarea');
				}}
			></textarea>
		</div>
		{#if isEdited && pluginSchema}
			<h2 class="text-xl m-4">'config' fields:</h2>
			<TreeWrapper
				data={pluginSchema}
				expandLevel={0}
				allowCopy={false}
				allowKeyCopy={true}
			/>
		{/if}
		{#if isEdited && entitySchema}
			<h2 class="text-xl mx-4 mb-4 mt-4">
				{entityType.substring(0, entityType.length - 1)} schema
			</h2>
			<TreeWrapper
				data={entitySchema}
				expandLevel={0}
				allowCopy={false}
				allowKeyCopy={false}
			/>
		{/if}
		<div class={isEdited ? 'hidden' : ''}>
			<!-- Details -->
			<div class="px-5 pt-4 pb-5">
				<div class="rounded-xl border border-[var(--glass-border)] overflow-hidden">
					<TreeWrapper
						{data}
						rounded={false}
						type={entityType}
						on:refresh={() => {
							load();
						}}
					/>
				</div>
			</div>

			<!-- Plugin Execution Order -->
			{#if relevantPlugins && relevantPlugins.length > 0}
			<div class="border-t border-[var(--glass-border)]">
				<h2 class="px-5 pt-4 text-sm font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
					Execution Order ({relevantPlugins.length})
				</h2>
					<div bind:this={pluginConfigContainer} class="flex flex-wrap items-center gap-2 p-5">
						{#each relevantPlugins as plugin}
							<div
								class="glass rounded-xl {plugin.enabled === false ? 'opacity-50 border border-dashed border-[var(--text-tertiary)]' : ''}"
								title={plugin.enabled === false ? 'disabled — not executed' : ''}
							>
								<div
									class="flex flex-row items-center cursor-pointer p-3 gap-2"
									on:click={() => {
										openedPlugins[plugin.id] = !openedPlugins[plugin.id];
										openedPlugins = openedPlugins;
									}}
									role="button"
									tabindex="0"
									on:keydown={(e) => { if (e.key === 'Enter') { openedPlugins[plugin.id] = !openedPlugins[plugin.id]; openedPlugins = openedPlugins; } }}
								>
									{#if plugin.service}
										<div class="h-5 w-5" title="service plugin. priority={plugin.priority}">
											{@html icons['globe']}
										</div>
									{:else if plugin.route}
										<div class="h-5 w-5" title="route plugin. priority={plugin.priority}">
											{@html icons['shuffle']}
										</div>
									{/if}
									<p class="text-sm font-medium {plugin.enabled === false ? 'line-through' : ''}">{plugin.name}</p>
									{#if plugin.enabled === false}
										<span class="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--danger)]/10 text-[var(--danger)]">off</span>
									{/if}
									<Link
										classes="ml-1"
										href="{base}/entity?type=plugins&id={plugin.id}"
										title="open {plugin.name} page"
									/>
								</div>
								{#if openedPlugins[plugin.id]}
									<div class="p-4 w-full dark:bg-[#1E2021] bg-white rounded-b-xl">
										<ConfigTree value={plugin.config} />
									</div>
								{/if}
							</div>
							{#if relevantPlugins.indexOf(plugin) + 1 != relevantPlugins.length}
								<span class="text-xl text-[var(--text-tertiary)]">→</span>
							{/if}
						{/each}
					</div>
			</div>
			{/if}

			<!-- Sub-entities -->
			{#if subEntitiesLoading}
				{#each currentEntity?.subEntities ?? [] as name}
					<div class="border-t border-[var(--glass-border)] animate-pulse">
						<div class="flex items-center gap-3 px-5 pt-4">
							<span class="text-sm font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">{name}</span>
							<div class="h-9 w-28 rounded-xl bg-black/[0.05] dark:bg-white/[0.05]"></div>
						</div>
						<div class="mx-4 mt-4 mb-2 rounded-xl border border-[var(--glass-border)] divide-y divide-[var(--glass-border)]">
							{#each Array(4) as _, i}
								<div class="flex items-center gap-6 px-5 py-4" style="opacity: {1 - i * 0.2}">
									<div class="h-4 w-24 rounded bg-black/[0.06] dark:bg-white/[0.06]"></div>
									<div class="h-4 flex-1 max-w-[300px] rounded bg-black/[0.04] dark:bg-white/[0.04]"></div>
									<div class="h-4 w-16 rounded bg-black/[0.04] dark:bg-white/[0.04]"></div>
								</div>
							{/each}
						</div>
					</div>
				{/each}
			{:else if subEntities}
				{#each subEntities as subEntity}
					<div class="border-t border-[var(--glass-border)]">
						<div class="flex items-center gap-3 px-5 pt-4">
							<h2 class="text-sm font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
								{capitalizeFirstLetter(subEntity.name)} {subEntity.data ? `(${get(subEntity.data).length})` : ''}
							</h2>
							<a
								class="btn-accent"
								href="{base}/add?type={subEntity.name}&apiPostPath={btoa(subEntity.entitySubPath)}&prefix={subEntity.pathPrefix}"
								on:click|preventDefault={() => goto(`${base}/add?type=${subEntity.name}&apiPostPath=${btoa(subEntity.entitySubPath)}&prefix=${subEntity.pathPrefix}`)}
							>
								<CirclePlusOutline size="sm" />Add {subEntity.name}
							</a>
						</div>
						{#if subEntity.data && get(subEntity.data).length > 0}
							<ArrayWrap
								dataRaw={subEntity.data}
								type={subEntity.name}
								entity={subEntity}
								pathPrefix={subEntity.pathPrefix}
								nested={subEntity.children}
								on:refresh={async () => await load()}
							/>
						{:else}
							<p class="p-5 text-sm text-[var(--text-tertiary)]">No {subEntity.name} found.</p>
						{/if}
					</div>
				{/each}
			{/if}
		</div>
	{:else}
		<!-- Loading skeleton mimicking entity page structure -->
		<div class="animate-pulse">
			<!-- Header -->
			<div class="flex items-center justify-between p-5 border-b border-[var(--glass-border)]">
				<div class="flex items-center gap-3">
					<div class="h-7 w-20 rounded-lg bg-black/[0.06] dark:bg-white/[0.06]"></div>
					<div class="h-7 w-56 rounded-lg bg-black/[0.08] dark:bg-white/[0.08]"></div>
					<div class="h-5 w-64 rounded bg-black/[0.04] dark:bg-white/[0.04]"></div>
				</div>
			</div>
			<!-- Action bar -->
			<div class="flex items-center gap-2 px-5 py-3 border-b border-[var(--glass-border)]">
				<div class="h-10 w-24 rounded-xl bg-black/[0.06] dark:bg-white/[0.06]"></div>
				<div class="h-10 w-24 rounded-xl bg-black/[0.05] dark:bg-white/[0.05]"></div>
				<div class="w-px h-6 bg-[var(--glass-border)]"></div>
				<div class="h-10 w-20 rounded-xl bg-black/[0.04] dark:bg-white/[0.04]"></div>
				<div class="h-10 w-20 rounded-xl bg-black/[0.04] dark:bg-white/[0.04]"></div>
				<div class="h-10 w-28 rounded-xl bg-black/[0.04] dark:bg-white/[0.04]"></div>
			</div>
			<!-- Key-value table -->
			<div class="mx-5 mt-4 rounded-xl border border-[var(--glass-border)] divide-y divide-[var(--glass-border)]">
				{#each Array(10) as _, i}
					<div class="flex items-center gap-6 px-5 py-4">
						<div class="h-4 w-[160px] rounded bg-black/[0.06] dark:bg-white/[0.06]" style="opacity: {1 - i * 0.06}"></div>
						<div class="h-4 rounded bg-black/[0.04] dark:bg-white/[0.04] flex-1 max-w-[400px]" style="opacity: {1 - i * 0.05}"></div>
					</div>
				{/each}
			</div>
		</div>
	{/if}
</div>

<style lang="postcss">
	.editor {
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
		caret-color: gray;
		overflow: hidden;
		resize: none;
		width: 100%;
		color: rgba(255, 255, 255, 0.1);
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

	code {
		overflow-x: hidden;
		word-wrap: break-word;
		resize: none;
	}
</style>
