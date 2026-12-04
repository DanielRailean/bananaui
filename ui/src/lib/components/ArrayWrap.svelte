<script lang="ts">
	import Link from './Link.svelte';
	import { capitalizeFirstLetter, debouncedCall, delay, getParentInfo, parentInfoCache, withServiceSubEntities, writeToClipboard } from '$lib/util';
	import GrandParentRef from './GrandParentRef.svelte';
	import { goto, pushState } from '$app/navigation';
	import { onDestroy, onMount, tick } from 'svelte';
	import { DateTime } from 'luxon';
	import {
		CaretDownOutline,
		FileCopyOutline,
		OrderedListOutline,
		TrashBinOutline
	} from 'flowbite-svelte-icons';
	import { dateFields, yamlDumpOptions } from '$lib/config';
	import { apiService, clearCache } from '$lib/requests';
	import { addToast, confirmToast, errorToast, infoToast } from '$lib/toastStore';
	import { confirm } from '$lib/confirmStore';
	import { createEventDispatcher } from 'svelte';
	import type { IKongEntity, ISubEntitySection, ITooggleableEntityMaybe } from '$lib/types';
	import { base } from '$app/paths';
	import Toggle from './Toggle.svelte';
	import { get, writable, type Writable } from 'svelte/store';
	import { ChevronLeftOutline, ChevronRightOutline } from 'flowbite-svelte-icons';
	import { preferences } from '$lib/stores';
	import { Button } from 'flowbite-svelte';
	import { dump } from 'js-yaml';
	import { page } from '$app/stores';
	import ArrayDisplay from './ArrayDisplay.svelte';
	import { doSearch } from '$lib/search';

	let loadParentName = preferences?.loadParentInfo;
	let useFuzzySearch = preferences?.useFuzzySearch;
	const loadTargets = preferences?.loadUpstreamTargets;
	const dispatch = createEventDispatcher();

	export let dataRaw: Writable<ITooggleableEntityMaybe[]>;
	export let type: string;
	export let entity: IKongEntity | undefined;
	export let pathPrefix: string | undefined = '';
	export let nested: Record<string, ISubEntitySection[]> | undefined = undefined;
	// compact mode for tables rendered inline inside a parent row
	export let compact = false;
	let expandedRows: Record<string, boolean> = {};
	const expandByDefault = preferences?.expandSubEntitiesByDefault;
	$: isExpanded = (id: string) => expandedRows[id] ?? !!(expandByDefault && $expandByDefault);
	// toggling the preference overrides any per-row state
	$: if (expandByDefault) $expandByDefault, (expandedRows = {});

	// keep the clicked element at the same viewport position after rows grow/shrink
	async function keepInPlace(el: HTMLElement, change: () => void) {
		const before = el.getBoundingClientRect().top;
		change();
		await tick();
		const scroller = el.closest('main');
		if (scroller) scroller.scrollTop += el.getBoundingClientRect().top - before;
	}
	let displayedFields: string[] = [];

	function updateDisplayedFields() {
		displayedFields = JSON.parse(JSON.stringify(entity?.displayedFields ?? []));
		if (!displayedFields.includes(sortByField)) {
			displayedFields.push(sortByField);
			displayedFields = displayedFields;
		}
	}
	let isMounted = false;
	let searchText = '';
	interface FilteredEntity extends ITooggleableEntityMaybe {
		enabledWritable: Writable<boolean>;
	}
	let filteredData: any[] = [];

	let paginationSizeUi = get(preferences.paginationSizeUi);
	let arrayStart = 0;
	let arrayEnd = paginationSizeUi;
	let pageNumber = 1;
	let debounce: number = DateTime.now().toUnixInteger();

	let intervalsIterable: number[] = [];
	let intervals = ($dataRaw?.length ?? 0) / paginationSizeUi;

	function calculatePagination() {
		intervalsIterable = [];
		intervals = filteredData.length / paginationSizeUi;

		if (Math.floor(intervals) != intervals) {
			intervals = Math.floor(intervals) + 1;
		}

		for (let index = 0; index < intervals; index++) {
			intervalsIterable[index] = index + 1;
		}
		intervalsIterable = intervalsIterable.slice(0, intervals);
	}

	async function copyYamlOrJson(format: 'yaml' | 'json', data: any) {
		let subEntitiesNote = '';
		if (type === 'services' && get(preferences.copyServiceSubEntities)) {
			subEntitiesNote = ' with plugins and routes';
			if (Array.isArray(data)) {
				const services = [];
				for (const service of data) {
					services.push(await withServiceSubEntities(service));
				}
				data = services;
			} else {
				data = await withServiceSubEntities(data);
			}
		}
		if (Array.isArray(data)) {
			data.forEach((el) => (el.enabledWritable = undefined));
		}
		if (Object.keys(data).length > 0 && typeof data == 'object') {
			data.enabledWritable = undefined;
		}
		if (format == 'yaml') {
			writeToClipboard(dump(data, yamlDumpOptions), ' YAML' + subEntitiesNote);
		}
		if (format == 'json') {
			copy(data, subEntitiesNote);
		}
	}

	let debouncedCopy = debouncedCall(copyYamlOrJson, 510);
	let debouncedCopyAllConfirm = debouncedCall(async (format: 'yaml' | 'json') => {
		const conf = await confirm({
			message: `confirm ${format.toUpperCase()} copy of ${filteredData.length} entities?`,
			variant: 'info',
			confirmText: 'Copy'
		});
		if (!conf) {
			return;
		}
		const data = filteredData.map((i) => {
			i.enabledWritable = undefined;
			return i;
		});
		copyYamlOrJson(format, data);
	}, 510);

	let updateSearchParamWithDebounce = debouncedCall((map: { [key: string]: string }) => {
		const url = new URL(window.location.toString());
		for (const [key, val] of Object.entries(map)) {
			if (val.length > 0) {
				url.searchParams.set(key, val);
			} else {
				url.searchParams.delete(key);
			}
		}

		pushState(url, {});
	}, 550);

	calculatePagination();

	function copy(data: any, extraNotifyText = '') {
		if (Array.isArray(data)) {
			data.forEach((el) => (el.enabledWritable = undefined));
		}
		if (Object.keys(data).length > 0 && typeof data == 'object') {
			data.enabledWritable = undefined;
		}
		let result = JSON.stringify(data, undefined, 2);
		if (typeof data == 'string') {
			result = data;
		}
		if (Array.isArray(data) && data.length == 1) {
			const first = data[0];
			if (typeof first == 'string') {
				result = data[0];
			} else {
				result = JSON.stringify(data[0], undefined, 2);
			}
		}
		writeToClipboard(result, (result.trimStart().match(/^[[{]/) ? ' JSON' : '') + extraNotifyText);
	}
	let sortByField = entity?.sortBy ?? 'updated_at';
	let sortAscending = writable(entity?.sortAscending ?? false);

	// this is to handle initial store event
	function updateEventOnTrigger(v: any[]) {
		console.log(`page update requested by data change items no: ${v.length}`);
		updateEvent('data change', get(preferences.sortSearchedItemsDuringPaginationProcess));
	}

	function updateEvent(caller = '', sortResults = true) {
		console.log(`update called by '${caller}'`);
		if (!isMounted) {
			console.log('not mounted yet, skipping update');
			return;
		}
		const params = new URLSearchParams(window.location.search);
		if (searchText.length == 0) {
			searchText = params.get('search') ?? '';
		}
		sortByField = params.get('sortBy') ?? entity?.sortBy ?? sortByField;
		sortAscending.set(params.get('sortAscending') === 'true');

		debounce = DateTime.now().toUnixInteger();
		search(sortResults);
		resetPagination();
		calculatePagination();
		updateDisplayedFields();
	}

	// TODO maybe a config param for this
	// page.subscribe(v=> {
	// 	searchText = ""
	// })

	function sort(arr: any[], caller = '') {
		console.log(`sort called by '${caller}'`);
		arr.sort((a, b) => {
			let fieldA = a[sortByField];
			let fieldB = b[sortByField];
			if (typeof fieldA == 'object') {
				fieldA = JSON.stringify(fieldA);
				fieldB = JSON.stringify(fieldB);
			}

			if (typeof fieldA == 'string') {
				if ($sortAscending === true) {
					return fieldA.localeCompare(fieldB);
				}
				return fieldB.localeCompare(fieldA);
			}
			if ($sortAscending === true) {
				return (fieldA - fieldB) as number;
			} else {
				return (fieldB - fieldA) as number;
			}
		});
	}

	dataRaw.subscribe(updateEventOnTrigger);

	// targets are attached to each upstream so copy/copy all include them
	let targetsProgress: { done: number; total: number } | undefined;
	async function loadUpstreamTargets(upstreams: any[]) {
		infoToast(`Loading targets for ${upstreams.length} upstream(s)`);
		targetsProgress = { done: 0, total: upstreams.length };
		let failed = 0;
		for (const upstream of upstreams) {
			const res = await (await apiService()).findAll('targets', {}, `/upstreams/${upstream.id}`);
			targetsProgress = { done: targetsProgress.done + 1, total: upstreams.length };
			if (!res.ok) {
				failed++;
				errorToast(`Failed to load targets for ${upstream.name ?? upstream.id} (HTTP ${res.code})`, true);
				continue;
			}
			upstream.targets = res.data?.data ?? [];
		}
		infoToast(`Loaded targets for ${upstreams.length - failed}/${upstreams.length} upstreams`);
		targetsProgress = undefined;
		filteredData = filteredData;
	}

	function removeUpstreamTargets() {
		$dataRaw.forEach((upstream: any) => delete upstream.targets);
		filteredData = filteredData;
	}

	$: if (isMounted && type === 'upstreams' && !compact && loadTargets && $loadTargets && $dataRaw?.length)
		loadUpstreamTargets($dataRaw);

	onMount(() => {
		isMounted = true;
		updateEvent('on mount');
	});

	async function disable(id: string, newEnabledValue: boolean) {
		const res = await (
			await apiService()
		).updateRecord<ITooggleableEntityMaybe>(type, id, { enabled: newEnabledValue });
		if (res.ok) {
			dispatch('refresh');
			confirmToast(`${newEnabledValue ? 'Enabled' : 'Disabled'} ${type} ${(res.data as any)?.name ?? id}`, true, res.data);
		}
		return res;
	}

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
			errorToast(`Failed to delete ${type} ${name} (HTTP ${res.code}): ${res.err}`, true);
		} else {
			confirmToast(`Deleted ${type} ${name}`, true);
		}
		dispatch('refresh');
	}
	function scrollNext() {
		if (arrayEnd >= filteredData.length) {
			return;
		}
		pageNumber += 1;
		arrayStart = arrayEnd;
		arrayEnd = arrayEnd + paginationSizeUi;
	}
	function scrollPrevious() {
		if (arrayStart < paginationSizeUi) {
			return;
		}
		pageNumber -= 1;
		arrayStart = arrayStart - paginationSizeUi;
		arrayEnd = arrayEnd - paginationSizeUi;
	}
	function resetPagination() {
		arrayStart = 0;
		pageNumber = 1;
		arrayEnd = paginationSizeUi;
	}

	function loadPage(page: number) {
		arrayStart = (page - 1) * paginationSizeUi;
		arrayEnd = page * paginationSizeUi;
		pageNumber = page;
	}

	function isVisiblePage(page: number, currentPage: number): boolean {
		if (currentPage < 4 && page <= 4) {
			return true;
		}
		const last = intervalsIterable.at(-1) ?? currentPage;
		if (page === 1 || page === last) {
			return true;
		}
		if ((currentPage === last || currentPage === last - 1) && page > last - 4) {
			return true;
		}
		if (Math.abs(currentPage - page) <= 1) {
			return true;
		}
		return false;
	}
	// {
	// [and inside here]
	// []
	// or between those
	// []
	// }

	function search(sortResults = true) {
		sort(get(dataRaw), `search ${type}`);
		if (searchText.length == 0) {
			filteredData = $dataRaw.map((i: any): FilteredEntity => {
				if (i.enabled != undefined) {
					i.enabledWritable = writable(i.enabled);
				}
				return i as FilteredEntity;
			});
		} else {
			filteredData = doSearch(searchText, $dataRaw, get(useFuzzySearch));
			// OR groups are concatenated, so the merged result can be out of order
			if (sortResults) {
				sort(filteredData, `search result ${type}`);
			}
		}
		resetPagination();
		calculatePagination();
	}

	let debouncedSearch = debouncedCall(search, 200);



	let editorWindow: HTMLTextAreaElement;
	let editorSyntax: HTMLElement;
	let json = JSON.stringify({ patch_key: 'patch_val' }, undefined, 2);

	const max = 5;
	async function triggerHighlight(selfCalled = 0) {
		if (selfCalled > max) {
			errorToast('Syntax highlighting failed');
			return;
		}
		json = json.replace(/\t/g, '  ');
		json = json.replace(/\s\n$/g, '\n ');

		if (!editorSyntax) {
			// needed as sometimes the function is called before the editor is added to the DOM
			await delay(5);
			await triggerHighlight(selfCalled + 1);
			return;
		}
		editorSyntax.textContent = json;
		(globalThis as any).Prism.highlightElement(editorSyntax);
		console.log(`Triggered on try ${selfCalled}`);
	}

	function formatBulkJson(): boolean {
		try {
			const parsed = JSON.parse(json);
			json = JSON.stringify(parsed, undefined, 2);
			triggerHighlight();
			confirmToast('JSON is valid');
			return true;
		} catch (err: any) {
			errorToast(`Invalid JSON: ${err.message}`);
			return false;
		}
	}

	// before[i] and after[i] are the same entity, both plain Kong API bodies
	interface IBulkRestore {
		type: string;
		created: string;
		before: Record<string, any>[];
		after: Record<string, any>[];
	}
	let restoreFileInput: HTMLInputElement;

	async function applyBulkUpdate() {
		if (!formatBulkJson()) return;
		bulkUpdateOpened = false;
		const updateBody = JSON.parse(json);
		const total = filteredData.length;
		const restore: IBulkRestore = { type, created: new Date().toISOString(), before: [], after: [] };
		let updated = 0;
		for (let i = 0; i < total; i++) {
			const element = filteredData[i];
			const res = await (await apiService()).updateRecord(type, element.id, updateBody);
			if (!res.ok) {
				errorToast(`[${i + 1}/${total}] Failed to update ${element.name ?? element.id} (HTTP ${res.code}): ${res.err}`, true, false, 3500, { request: updateBody, response: res.errTyped ?? res.err });
			} else {
				updated++;
				infoToast(`[${i + 1}/${total}] Updated ${element.name ?? element.id}`, true, { before: element, after: res.data });
				// drop UI-only fields so the snapshot can be PUT back as-is
				const { enabledWritable, targets, ...before } = element;
				restore.before.push(before);
				restore.after.push(res.data);
			}
		}
		infoToast(`Bulk update complete: ${updated}/${total} ${type} updated`, true);
		if (restore.before.length > 0) downloadRestoreFile(restore);
		clearCache(type);
		dispatch('refresh');
	}

	function downloadRestoreFile(restore: IBulkRestore) {
		const blob = new Blob([JSON.stringify(restore, undefined, 2)], { type: 'application/json' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `bulk-restore-${restore.type}-${restore.created.replace(/[:.]/g, '-')}.json`;
		a.click();
		URL.revokeObjectURL(a.href);
	}

	async function restoreBulkUpdate(restore: IBulkRestore) {
		if (restore?.type !== type || !Array.isArray(restore.before) || restore.before.length !== restore.after?.length) {
			errorToast(`Invalid restore file for ${type} (file type: ${restore?.type ?? 'unknown'})`);
			return;
		}
		const ok = await confirm({
			title: 'Restore bulk update',
			message: `Restore ${restore.before.length} ${type} to their state before the bulk update of ${restore.created}?\nEntities changed since are skipped.\n${JSON.stringify(
				restore.before.map((e) => e.name ?? e.id)
			)}`,
			variant: 'warning',
			confirmText: 'Restore'
		});
		if (!ok) {
			infoToast('Restore cancelled');
			return;
		}
		const api = await apiService();
		const total = restore.before.length;
		let restored = 0;
		for (let i = 0; i < total; i++) {
			const before = restore.before[i];
			const after = restore.after[i];
			const label = `[${i + 1}/${total}] ${before.name ?? before.id}`;
			clearCache(before.id);
			const current = await api.findRecord<any>(type, before.id);
			if (!current.ok) {
				errorToast(`${label}: failed to load current state (HTTP ${current.code}): ${current.err}`, true);
				continue;
			}
			if (before.id !== after?.id || current.data?.updated_at !== after.updated_at) {
				errorToast(`${label}: skipped, changed since the bulk update`, true, false, 3500, { saved: after, current: current.data });
				continue;
			}
			const { created_at, updated_at, ...body } = before;
			const res = await api.updateRecord(type, before.id, body, '', 'PUT');
			if (!res.ok) {
				errorToast(`${label}: failed to restore (HTTP ${res.code}): ${res.err}`, true, false, 3500, { request: body, response: res.errTyped ?? res.err });
			} else {
				restored++;
				infoToast(`${label}: restored`, true, { before: current.data, after: res.data });
			}
		}
		infoToast(`Restore complete: ${restored}/${total} ${type} restored`, true);
		clearCache(type);
		dispatch('refresh');
	}

	async function restoreFromFile() {
		const file = restoreFileInput.files?.[0];
		restoreFileInput.value = '';
		if (!file) return;
		try {
			await restoreBulkUpdate(JSON.parse(await file.text()));
		} catch (err: any) {
			errorToast(`Invalid restore file: ${err.message}`);
		}
	}
	let bulkUpdateOpened = false;

	onDestroy(() => {
		updateSearchParamWithDebounce.cancel();
		debouncedCopy.cancel();
		debouncedCopyAllConfirm.cancel();
		debouncedSearch.cancel();
	});

	function setTextareaHeight() {
		if (!editorWindow) {
			return;
		}
		editorWindow.style.height = editorWindow.scrollHeight + 3 + 'px';
	}

	const paginationClasses = `btn-icon h-8 w-8 rounded-lg glass`;

	let searchInputEl: HTMLInputElement;
	let highlightedRow = -1;

	function handleGlobalKey(e: KeyboardEvent) {
		if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return;
		if (e.key === '/') {
			e.preventDefault();
			searchInputEl?.focus();
		} else if (e.key === 'j' && filteredData.length > 0) {
			e.preventDefault();
			highlightedRow = Math.min(highlightedRow + 1, filteredData.slice(arrayStart, arrayEnd).length - 1);
		} else if (e.key === 'k' && filteredData.length > 0) {
			e.preventDefault();
			highlightedRow = Math.max(highlightedRow - 1, 0);
		} else if (e.key === 'Enter' && highlightedRow >= 0) {
			e.preventDefault();
			const item = filteredData.slice(arrayStart, arrayEnd)[highlightedRow];
			if (item) goto(`${base}/entity?type=${type}&id=${item.id}&prefix=${pathPrefix}`);
		}
	}
</script>

<svelte:window on:keydown={handleGlobalKey} />

<div class="w-full text-sm text-left rtl:text-right text-[var(--text-primary)]">
	{#if !compact}
	<div class="px-4 pt-3 pb-2">
		<p class="text-sm text-[var(--text-secondary)] font-medium">
			{filteredData ? filteredData.length : '…'} items
		</p>
	</div>

	<div class="w-full px-4 py-2">
		<input
			bind:this={searchInputEl}
			class="input-field"
			style="font-variant-ligatures: none;"
			type="text"
			disabled={!($dataRaw && $dataRaw.length > 0)}
			bind:value={searchText}
			on:emptied={() => {
			}}
			on:input={() => {
				updateSearchParamWithDebounce({ search: searchText });
				debouncedSearch();
			}}
			on:keydown={(e) => { if (e.key === 'Escape') { e.preventDefault(); searchInputEl?.blur(); } }}
			title="Filter entities using search DSL. See Reference page for full syntax (&&, ||, !, .len ==, .len !=, comma groups)."
			placeholder="Search or filter… (press / to focus, Esc to unfocus)"
		/>
	</div>
	{#if searchText != '' && useFuzzySearch}
		<div class="px-4 pb-4">
			<Toggle
				isChecked={useFuzzySearch}
				title={'Fuzzy search (typo-tolerant) instead of exact DSL matching'}
				on:change={async () => {
					useFuzzySearch.set(!get(useFuzzySearch));
					search();
				}}
				labelRight="Fuzzy text match"
			/>
		</div>
	{/if}
	{/if}
	{#if filteredData.length > 0}
		<div class="flex flex-row w-full justify-between items-center {compact ? '' : 'pb-2'}">
			<div class="flex flex-row items-center gap-2 px-4 {compact ? 'hidden' : ''}">
				<select
					title="Field to sort by"
					class="input-field max-w-48 cursor-pointer"
					bind:value={sortByField}
					on:change={() => {
						updateSearchParamWithDebounce.flush({ sortBy: sortByField });
						updateEvent('select sort by');
					}}
				>
					{#each Object.keys($dataRaw[0] ?? {}) as key}
						<option value={key} selected={key == sortByField}
							>{capitalizeFirstLetter(key).replaceAll('_', ' ')}</option
						>
					{/each}
				</select>
				<button
					title="Current sort order. Click to reverse"
					on:click={() => {
						sortAscending.set(!$sortAscending);
						updateSearchParamWithDebounce.flush({
							sortAscending: JSON.stringify(get(sortAscending))
						});
						updateEvent('toggle sort direction');
					}}
					class="btn-glass"
				>
					<OrderedListOutline class="m-1" />
					{#if ['created_at', 'updated_at', 'last_seen'].includes(sortByField)}
						{$sortAscending ? 'old->new' : 'new->old'}
					{:else if typeof filteredData[0]?.[sortByField] === 'number'}
						{$sortAscending ? '1->9' : '9->1'}
					{:else}
						{$sortAscending ? 'A->Z' : 'Z->A'}
					{/if}
				</button>
				{#if get(preferences.showManualSortButton)}
					<button
						title="Re-sort the list now"
						on:click={() => {
							updateEvent('user requested sort');
							infoToast('Sorted');
						}}
						class="btn-glass"
					>
						Sort now
					</button>
				{/if}
				<button
					title="Copy all filtered entities (sorted).&#13;Click for JSON, double-click for YAML"
					on:click={() => {
						debouncedCopyAllConfirm('json');
					}}
					on:dblclick={() => {
						debouncedCopyAllConfirm.flush('yaml');
					}}
					class="btn-glass"
				>
					<FileCopyOutline class="m-1" />
					Copy
				</button>
				{#if get(preferences.showDeleteAllButton)}
					<button
						title="Delete all filtered entities"
						class="btn-danger"
						on:click={async () => {
							const conf = await confirm({
								title: 'Delete all entities',
								message: `This will delete all entities currently visible: ${filteredData.length} in total`,
								variant: 'danger',
								confirmText: 'Delete all'
							});
							if (!conf) {
								return;
							}
							const confirmEach = await confirm({
								title: 'Individual confirmation?',
								message: `Confirm each entity's deletion individually (Confirm) or delete all without asking (Cancel)?`,
								variant: 'warning',
								confirmText: 'Confirm each',
								cancelText: 'Delete all'
							});
							const conf2 = await confirm({
								title: 'Last chance',
								message: `Think twice, this is the last chance to cancel! (refresh the page to stop the process)`,
								variant: 'danger',
								confirmText: 'Proceed'
							});
							if (!conf2) {
								return;
							}
							let deleted = 0;
							for (const entity of filteredData) {
								if (confirmEach) {
										const confirmEntity = await confirm({
											title: 'Delete entity',
											message: `Confirm deletion of: ${JSON.stringify(
												{ name: entity.name, tags: entity.tags, id: entity.id },
												undefined,
												2
											)}`,
											variant: 'danger',
											confirmText: 'Delete'
										});
									if (!confirmEntity) {
										continue;
									}
								}
								const res = await (await apiService()).deleteRecord(type, entity.id);
								if (res.ok) {
									deleted++;
									infoToast(
										`Deleted ${type} ${entity.name ?? entity.id} (${
											filteredData.length - filteredData.indexOf(entity) - 1
										} remaining)`,
										true,
										entity
									);
								} else {
									errorToast(`Failed to delete ${type} ${entity.name ?? entity.id} (HTTP ${res.code}): ${res.err ?? 'unknown error'}`, true);
									break;
								}
							}
							if (deleted > 0) {
								infoToast(`Bulk delete finished: ${deleted}/${filteredData.length} ${type} deleted`, true);
								dispatch('refresh');
							}
						}}
					>
						<TrashBinOutline class="m-1" />
						DELETE ALL
					</button>
				{/if}
				{#if get(preferences.showBulkUpdateButton)}
				<button
					class="btn-glass"
					title="PATCH all filtered entities with a JSON body"
					on:click={() => {
						if (json.length == 0) {
							json = JSON.stringify(
								filteredData[0].config ? { config: filteredData[0].config ?? {} } : {},
								undefined,
								2
							);
						}
						bulkUpdateOpened = !bulkUpdateOpened;
						if (bulkUpdateOpened) {
							setTextareaHeight();
							triggerHighlight();
						}
					}}
				>
					<CaretDownOutline class="" />
					Bulk update</button
				>
				{/if}
				<div class="flex items-center glass h-10 px-3 rounded-xl">
					<Toggle
						isChecked={loadParentName}
						title={'Show parent entity names instead of ids'}
						on:change={async () => {
							loadParentName.set(!get(loadParentName));
						}}
						labelRight="Load parent"
					/>
				</div>
				{#if type === 'upstreams' && loadTargets}
					<div class="flex items-center glass h-10 px-3 rounded-xl">
						<Toggle
							isChecked={loadTargets}
							title={'Load targets of all upstreams; included on copy'}
							on:change={() => {
								loadTargets.set(!get(loadTargets));
								if (!get(loadTargets)) removeUpstreamTargets();
							}}
							labelRight="Load targets"
						/>
						{#if targetsProgress}
							<span class="ml-2 text-xs tabular-nums text-[var(--text-secondary)]">
								{targetsProgress.done}/{targetsProgress.total}
							</span>
							<div class="ml-2 h-1.5 w-20 rounded-full bg-[var(--text-tertiary)]/30 overflow-hidden">
								<div
									class="h-full bg-[var(--accent)] transition-all duration-150"
									style="width: {(targetsProgress.done / targetsProgress.total) * 100}%"
								></div>
							</div>
						{/if}
					</div>
				{/if}
				{#if nested && Object.values(nested).some((c) => c.length > 0) && expandByDefault}
					<button
						class="btn-glass"
						title="Expand/collapse sub-entities of all rows (saved as preference)"
						on:click={(e) => keepInPlace(e.currentTarget, () => expandByDefault.set(!$expandByDefault))}
					>
						{$expandByDefault ? 'Collapse all' : 'Expand all'}
					</button>
				{/if}
			</div>
			{#if filteredData.length > paginationSizeUi}
				<div class="info py-4 flex flex-row items-center space-x-2 pl-6 mr-5">
					<button
						disabled={pageNumber == intervalsIterable[0]}
						class={`${paginationClasses} rounded h-7 w-7`}
						on:click={scrollPrevious}
					>
						<ChevronLeftOutline class="size-4" />
					</button>

					{#each intervalsIterable as interval}
						{#if isVisiblePage(interval, pageNumber)}
							<button
								class={`${paginationClasses} h-8 w-8 rounded items-center flex justify-center`}
								on:click={() => {
									loadPage(interval);
								}}
								disabled={pageNumber == interval}
							>
								<p>{interval}</p>
							</button>
						{/if}
						{#if isVisiblePage(interval, pageNumber) && !isVisiblePage(interval + 1, pageNumber) && !(interval == intervalsIterable.at(-1))}
							<p>...</p>
						{/if}
						<!-- content here -->
					{/each}
					<button
						disabled={pageNumber == intervalsIterable.at(-1)}
						class={`${paginationClasses} rounded h-7 w-7`}
						on:click={scrollNext}><ChevronRightOutline class="size-4" /></button
					>
					<!-- <p class="text-center text-md">showing {arrayStart + 1} to {arrayEnd}</p> -->
				</div>
			{/if}
		</div>
		{#if bulkUpdateOpened}
			<div class="mx-4 mb-3 rounded-xl border border-[var(--glass-border)] overflow-hidden">
				<div
					class="editor w-full line-numbers {bulkUpdateOpened
						? 'grid'
						: 'hidden'}"
				>
					<pre class="language-json dark:bg-zinc-900"><code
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
							triggerHighlight();
						}}
					></textarea>
				</div>
				<div class="flex flex-row gap-2 py-3 px-4 border-t border-[var(--glass-border)]">
					<button
						class="btn-accent"
						title="Format and validate JSON"
						on:click={() => formatBulkJson()}
					>Format</button>
					<button
						class="btn-success"
						title="Apply bulk update to all filtered entities"
						on:click={async () => {
							let ok = await confirm({
								title: 'Bulk update',
								message: `Confirm bulk update of ${filteredData.length} items?\n${JSON.stringify(
									filteredData.map((i) => i.name ?? i.id ?? 'no name/id')
								)}`,
								variant: 'warning',
								confirmText: 'Update'
							});
							if (ok) {
								await applyBulkUpdate();
							} else {
								infoToast('Bulk update cancelled');
							}
						}}>Apply</button
					>
					<button
						class="btn-glass"
						title="Restore entities from a bulk update restore file"
						on:click={() => restoreFileInput.click()}>Restore from file</button
					>
					<input
						type="file"
						accept=".json,application/json"
						class="hidden"
						bind:this={restoreFileInput}
						on:change={restoreFromFile}
					/>
				</div>
			</div>
		{/if}
		<div class={compact ? '' : 'mx-4 rounded-xl border border-[var(--glass-border)] overflow-hidden'}>
		<table class="w-full {compact ? 'text-xs' : ''}">
			<thead class="text-xs uppercase tracking-wider text-[var(--text-tertiary)] h-10 border-b border-[var(--glass-border)] bg-black/[0.02] dark:bg-white/[0.02] {compact ? 'hidden' : ''}">
				<tr>
					{#if get(preferences.enumerateEntities)}
						<th><p class="p-4">No.</p></th>
					{/if}
					<th class="w-0"><p class="p-4"></p></th>
					{#each displayedFields ?? Object.keys($dataRaw[0] ?? {}) as field}
						{#if Object.keys($dataRaw[0] ?? {}).includes(field)}
							<th scope="col" class="p-2">
								{capitalizeFirstLetter(field).replaceAll('_', ' ')}
							</th>
						{/if}
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each filteredData.slice(arrayStart, arrayEnd) as item, index}
					<tr
						class="group {compact ? '' : 'border-b'} border-[var(--glass-border)] transition-colors duration-100
							{index === highlightedRow ? 'bg-[var(--accent)]/[0.08] dark:bg-[var(--accent)]/[0.12]' : 'hover:bg-[var(--accent)]/[0.03] dark:hover:bg-white/[0.04]'}"
						on:auxclick={() => {
							window.open(
								`${base}/entity?type=${type}&id=${item.id}&prefix=${pathPrefix}`,
								'_blank'
							);
						}}
					>
						{#if get(preferences.enumerateEntities)}
							<td class="">
								<p class="text-center font-light pl-3">
									{index + 1 + arrayStart}.
								</p></td
							>
						{/if}
						<td class="{compact ? 'px-1 py-0' : 'p-2'} w-0">
							<div class="flex flex-row gap-0.5 opacity-30 group-hover:opacity-100 transition-opacity duration-100">
								{#if nested?.[item.id]?.length}
									<button
										class="btn-icon h-8 w-8"
										title={isExpanded(item.id) ? 'Collapse sub-entities' : 'Expand sub-entities'}
										aria-expanded={isExpanded(item.id)}
										on:click|stopPropagation={(e) => {
											const open = !isExpanded(item.id);
											keepInPlace(e.currentTarget, () => (expandedRows[item.id] = open));
										}}
									>
										<span class="inline-block transition-transform {isExpanded(item.id) ? 'rotate-90' : ''}">▸</span>
									</button>
								{/if}
								<button
									class="btn-icon h-8 w-8"
									title={'Copy. Click for JSON, double-click for YAML'}
									on:click|stopPropagation={() => {
										debouncedCopy('json', item);
									}}
									on:dblclick|stopPropagation={() => {
										debouncedCopy.flush('yaml', item);
									}}
								>
									<FileCopyOutline size="sm" />
								</button>
								<a
									href="{base}/entity?type={type}&id={item.id}&prefix={pathPrefix}"
									class="btn-icon h-8 w-8 inline-flex items-center justify-center"
									title="Open"
									on:click|stopPropagation|preventDefault={() => goto(`${base}/entity?type=${type}&id=${item.id}&prefix=${pathPrefix}`)}
								>
									<svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25"/></svg>
								</a>
								<button
									class="btn-icon h-8 w-8 text-[var(--danger)]"
									title="Delete"
									on:click|stopPropagation={async () =>
										await deleteEntity(entity?.name ?? '', item.id, item.name ?? item.id)}
								>
									<TrashBinOutline size="sm" />
								</button>
							</div>
						</td>

						{#each displayedFields ?? Object.keys($dataRaw[0] ?? {}) as field}
							{#if Object.keys(item).includes(field)}
								<td class={compact ? 'px-1 py-0.5' : 'p-2'}>
									<div class="flex flex-row items-center justify-between">
										<!-- svelte-ignore a11y-click-events-have-key-events -->
										<!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
										<p
											class="mr-2 cursor-pointer select-none overflow-hidden max-h-40 {field.includes(
												'name'
											)
												? compact ? 'font-normal' : 'text-[16px] font-extralight'
												: ''}"
											title={field == 'name'
												? `Open ${item.name ?? ''} (${item.id})`
												: `Double-click to copy '${field}'\n${JSON.stringify(
														item[field],
														undefined,
														2
													)} `}
											on:click={() => {
												if (field == 'name') {
													goto(`${base}/entity?type=${type}&id=${item.id}&prefix=${pathPrefix}`);
													return;
												}
											}}
											on:dblclick={() => {
												copy(item[field]);
											}}
										>
											{#if typeof item[field] == 'string'}
												{item[field]}
											{:else if typeof item[field] == 'boolean'}
												{#if field === 'enabled'}
													<div on:click|stopPropagation role="button" tabindex="0">
														<Toggle
															isChecked={writable(item[field])}
															title={`Click to ${item[field] ? 'disable' : 'enable'} ${
																item.name ?? item.id
															}`}
															on:change={async () => {
																await disable(item.id, !item.enabled);
															}}
														></Toggle>
													</div>
												{:else}
													{item[field]}
												{/if}
											{:else if typeof item[field] == 'number'}
												{#if dateFields.includes(field)}
													{DateTime.fromSeconds(item[field]).toRelative({ style: 'short' })}
												{:else}
													{item[field]}
												{/if}
											{:else if item[field] && Object.keys(item[field]).includes('id') && get(preferences.kongEntities).find((i) => i.apiPath == `${field}s`)}
												<!-- svelte-ignore a11y-no-static-element-interactions -->
												<div
													class="px-2 py-1 m-2 dark:shadow-slate-800 shadow rounded"
													title="Go to {parentInfoCache[item[field].id] ?? field} ({item[field].id})"
												>
													<a
														class="w-full"
														on:click|preventDefault={() =>
															goto(
																`${base}/entity?type=${field}s&id=${item[field].id}&prefix=${pathPrefix}`
															)}
														href="{base}/entity?type={field}s&id={item[field]
															.id}&prefix=${pathPrefix}"
														on:auxclick={() => {
															window.open(
																`${base}/entity?type=${field}s&id=${item[field].id}&prefix=${pathPrefix}`,
																'_blank'
															);
														}}
													>
														<div>
															<p class="dark:text-blue-500 text-blue-700 px-1 truncate">
																{#if $loadParentName}
																	{#await getParentInfo(field, item[field].id) then value}
																		{value}
																	{:catch}
																		{item[field].id}
																	{/await}
																{:else}
																	{item[field].id}
																{/if}
															</p>
														</div>
													</a>
													<GrandParentRef field={field} id={item[field].id} />
												</div>
											{:else if Object.is(item[field], null) || item[field] === undefined}
												-
											{:else if Array.isArray(item[field])}
												<ArrayDisplay
													{item}
													{field}
													on:copy={(e) => {
														copy(e.detail.value);
													}}
												/>
											{:else}
												{JSON.stringify(item[field], undefined, 2)}
											{/if}
										</p>
									</div></td
								>
							{/if}
						{/each}
					</tr>
					{#if isExpanded(item.id) && nested?.[item.id]}
						<tr class="border-b border-[var(--glass-border)]">
							<td colspan="999" class="pb-2 pl-12 pr-2">
								<div class="overflow-x-auto">
								{#each nested[item.id] as child}
									{#if child.data && get(child.data).length > 0}
										{#if nested[item.id].filter((c) => c.data && get(c.data).length > 0).length > 1}
										<p class="pt-1 text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
											{child.name} · {get(child.data).length}
										</p>
										{/if}
										<svelte:self
											dataRaw={child.data}
											type={child.name}
											entity={child}
											pathPrefix={child.pathPrefix}
											nested={child.children}
											compact
											on:refresh
										/>
									{/if}
								{/each}
								</div>
							</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>
		</div>
	{:else}
		{#if $dataRaw && $dataRaw.length === 0}
			<div class="flex flex-col items-center justify-center py-16 px-4">
				<div class="h-12 w-12 rounded-full bg-[var(--accent)]/10 flex items-center justify-center mb-4">
					<svg class="w-6 h-6 text-[var(--accent)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5">
						<path stroke-linecap="round" stroke-linejoin="round" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
					</svg>
				</div>
				<p class="text-base font-semibold text-[var(--text-primary)] mb-1">No {type} found</p>
				<p class="text-sm text-[var(--text-secondary)] mb-4">Add a new one to get started.</p>
				<a href="{base}/add?type={type}" class="btn-accent inline-flex items-center gap-1.5">
					<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15"/></svg>
					Add new
				</a>
			</div>
		{:else if searchText}
			<div class="flex flex-col items-center py-12 px-4">
				<p class="text-sm text-[var(--text-tertiary)]">No results matching "{searchText}"</p>
			</div>
		{/if}
	{/if}
</div>

<style lang="postcss">
	button,
	p {
		@apply text-nowrap;
	}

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
		color: rgba(255, 255, 255, 0.1);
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
