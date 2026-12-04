<script lang="ts">
	import TreeWrapper from './treeWrapper.svelte';
	import type { IPlugins, IResCreateError, ISchemaRes } from '$lib/responseTypes';
	import type { IEntityBase, IKongEntity } from '$lib/types';
	import type { ResWrapped } from '$lib/requests';
	import { goto } from '$app/navigation';
	import { apiService, clearCache } from '$lib/requests';
	import { onMount, tick } from 'svelte';
	import { addToast, confirmToast, dismissToast, errorToast, infoToast, updateToast } from '$lib/toastStore';
	import { FloppyDiskAltOutline, LinkOutline, PaletteOutline } from 'flowbite-svelte-icons';
	import { base } from '$app/paths';
	import { delay, getPluginPriorityMap } from '$lib/util';
	import { get } from 'svelte/store';
	import { preferences } from '$lib/stores';
	import { page } from '$app/stores';
	import { load as parseYaml, dump } from 'js-yaml';
	import { yamlDumpOptions } from '$lib/config';

	let entity: IKongEntity | undefined;

	// editor content is YAML; JSON input also parses since YAML is a superset of JSON
	let json = '';
	let dummyObject: any = {};
	let postPath: string | undefined;
	let entitySchema: any | undefined;
	let pluginSchema: any | undefined;
	let selectedPluginName: any;
	let pluginSelect: any | undefined;
	let pathPrefix: string = '';

	let editorMode: 'yaml' | 'json' = 'yaml';
	const toText = (obj: any) =>
		editorMode === 'json' ? JSON.stringify(obj, undefined, 2) : dump(obj, yamlDumpOptions).trimEnd();
	const fromText = (text: string): any => parseYaml(text);

	async function convertTo(mode: 'yaml' | 'json') {
		editorMode = mode;
		await tick();
		format(false);
	}

	function setEditField(name: string, value: any) {
		dummyObject[name] = value;
		dummyToJson();
	}

	function addField(key: string, value: any, subfield: string | undefined = undefined) {
		let temp = fromText(json) ?? {};
		if (subfield) {
			let temp2 = temp[subfield];
			temp2[key] = value;
			temp[subfield] = temp2;
		} else {
			temp[key] = value;
		}
		json = toText(temp);
		triggerHighlight();
	}

	function dummyToJson() {
		json = toText(dummyObject);
	}

	onMount(async () => {
		dummyObject = {};
		let query = new URLSearchParams(window.location.search);
		let path = query.get('apiPostPath');
		let type = query.get('type');
		let pluginName = query.get('pluginName');
		pathPrefix = query.get('prefix') ?? '';
		if (type) {
			entity = get(preferences.kongEntities).find((i) => i.name == type);
		}
		if (!entity) {
			errorToast(`Unknown entity type: ${type}`);
			return;
		}
		if (path) {
			postPath = atob(path);
		}
		if (entity.name == 'plugins') {
			const priorities = await getPluginPriorityMap().catch(() => ({} as { [key: string]: number }));
			pluginSelect = Object.entries(priorities)
				.sort((a, b) => b[1] - a[1])
				.map(([name, priority]) => ({ name: `${name} - ${priority}`, value: name }));
		}
		const res = await (await apiService()).schema(entity.name);
		if (res.ok && res.data) {
			entitySchema = {};
			for (const field of res.data.fields) {
				const entries = Object.entries(field)[0];
				const key = entries[0];
				const value = entries[1];
				entitySchema[key] = value;
				if (value.required && !value.default) {
					dummyObject[key] = '';
				}
			}
			dummyToJson();
		}
		json = toText(entity.defaultAddValue ?? dummyObject);
		triggerHighlight();
		addToast({ timeout: 5000, message: 'Tip: use an array to create multiple entities at once', type: 'info' });

		if (pluginSelect) {
			selectedPluginName =
				pluginName ?? pluginSelect[Math.round(Math.random() * pluginSelect.length)].value;
			infoToast(
				`Loaded schema for ${selectedPluginName}${pluginName ? '' : ' (randomly selected)'}`
			);
			pluginSelected(true);
		}
	});

	let isArray = false;

	function format(confirmOk = true) {
		let parsed: any | undefined;
		try {
			parsed = fromText(json);
		} catch (err: any) {
			addToast({ message: `Invalid ${editorMode.toUpperCase()}: ${err.message}` });
			return;
		}
		json = toText(parsed);
		triggerHighlight();
		if (confirmOk) {
			addToast({ message: `${editorMode.toUpperCase()} is valid`, type: 'info' });
		}
	}

	let createProgress: { done: number; total: number; toastId: number | undefined } | undefined;

	function stepProgress(label: string) {
		if (!createProgress) {
			return;
		}
		const done = createProgress.done + 1;
		createProgress = { ...createProgress, done };
		if (createProgress.toastId !== undefined) {
			updateToast(createProgress.toastId, {
				message: `${done}/${createProgress.total} creating ${label}`,
				progress: ((done - 1) / createProgress.total) * 100
			});
		}
	}

	async function createOrToast(type: string, data: any, prefix: string, parentLabel: string) {
		delete data.enabledWritable;
		stepProgress(`${type.slice(0, -1)} ${data.name ?? ''} on ${parentLabel}`);
		const res = await (await apiService()).createRecord(type, data, prefix);
		if (!res.ok) {
			addToast({
				message: (`Failed to create ${type} under ${prefix} (HTTP ${res.code}): ` +
					((res.errTyped as any)?.message ?? res.err)) as string,
				timeout: 15000,
				record: true,
				details: { request: data, response: res.errTyped ?? res.err }
			});
		}
		return res;
	}

	// Kong sets the parent reference from the nested path, so copied service/route ids are replaced
	async function createServiceSubEntities(serviceId: string, serviceName: string, plugins: any[], routes: any[]) {
		for (const plugin of plugins) {
			const res = await createOrToast('plugins', plugin, `/services/${serviceId}`, `service ${serviceName}`);
			if (!res.ok) {
				return false;
			}
		}
		for (const route of routes) {
			const routePlugins = route.plugins ?? [];
			delete route.plugins;
			const res = await createOrToast('routes', route, `/services/${serviceId}`, `service ${serviceName}`);
			if (!res.ok || !res.data?.id) {
				return false;
			}
			for (const plugin of routePlugins) {
				const pluginRes = await createOrToast('plugins', plugin, `/routes/${res.data.id}`, `route ${route.name ?? res.data.id}`);
				if (!pluginRes.ok) {
					return false;
				}
			}
		}
		if (plugins.length > 0 || routes.length > 0) {
			clearCache('routes');
			clearCache('plugins');
		}
		return true;
	}

	async function save() {
		format(false);
		try {
			let res: ResWrapped<IEntityBase, IResCreateError> | undefined;
			let data = fromText(json);
			let isArray = Array.isArray(data);
			if (!isArray) {
				data = [data];
			}
			let total = 0;
			for (const element of data) {
				total += 1;
				if (entity?.name === 'services') {
					total += (element.plugins ?? []).length;
					for (const route of element.routes ?? []) {
						total += 1 + (route.plugins ?? []).length;
					}
				}
			}
			createProgress = {
				done: 0,
				total,
				toastId: addToast({ message: `0/${total} creating`, type: 'info', dismissible: false, timeout: 0, progress: 0 })
			};
			for (const element of data) {
				let plugins: any[] = [];
				let routes: any[] = [];
				if (entity?.name === 'services') {
					plugins = element.plugins ?? [];
					routes = element.routes ?? [];
					delete element.plugins;
					delete element.routes;
				}
				stepProgress(`${entity?.name.slice(0, -1)} ${element.name ?? ''}`);
				if (postPath) {
					res = await (
						await apiService()
					).request<IEntityBase, IResCreateError>(postPath, 'POST', element);
				} else {
					res = await (await apiService()).createRecord(entity?.name ?? '', element);
				}
				if (!res.ok) {
					addToast({
						message: (`Failed to create ${entity?.name} (HTTP ${res.code}): ` +
							((res.errTyped as any)?.message ?? res.err)) as string,
						timeout: 15000,
						record: true,
						details: { request: element, response: res.errTyped ?? res.err }
					});
					return;
				}
				if (res.data?.id) {
					const subEntitiesOk = await createServiceSubEntities(res.data.id, element.name ?? res.data.id, plugins, routes);
					if (!subEntitiesOk) {
						return;
					}
					clearCache(entity?.name);
					if (!isArray) {
						confirmToast(`Created ${entity?.name} ${element.name ?? res.data.id}`, true, res.data);
						goto(`${base}/entity?type=${entity?.name}&id=${res.data.id}&prefix=${pathPrefix}`);
					} else {
						infoToast(`Created ${entity?.name} ${element.name ?? res.data.id}`, true, res.data);
					}
				} else {
					addToast({ message: 'Entity created, but the response did not include an ID', record: true });
					return;
				}
			}
			if (isArray) {
				goto(`${base}/entities?type=${entity?.name}`);
			}
		} catch (error: any) {
			const err = error.response.data as any as Error;
			addToast({ message: `Failed to create ${entity?.name}: ${err.message}`, record: true });
		} finally {
			if (createProgress?.toastId !== undefined) {
				dismissToast(createProgress.toastId);
			}
			createProgress = undefined;
		}
	}
	async function pluginSelected(loadDefaultConfig: boolean) {
		addField('name', selectedPluginName);
		let query = new URLSearchParams($page.url.searchParams.toString());
		query.set('pluginName', selectedPluginName);
		goto(`?${query.toString()}`);
		const res = await (await apiService()).pluginConfig(selectedPluginName);
		if (res.ok && res.data) {
			let configSchema = res.data.fields.find((i) => Object.entries(i)[0][0] == 'config');
			if (!configSchema) {
				addToast({ message: `Failed to load schema for ${selectedPluginName}`, record: true });
				return;
			}
			pluginSchema = {};
			for (const param of configSchema.config.fields) {
				const entries = Object.entries(param)[0];
				const key = entries[0];
				const value = entries[1];
				pluginSchema[key] = value;
			}
			if (loadDefaultConfig) {
				const config = getDefaultFields(configSchema.config.fields, false);
				addField('config', config);
			}
			triggerHighlight();
		}
	}

	function getDefaultFields(fields: any[], forcePopulate: boolean): any {
		const result: any = {};
		for (const param of fields) {
			const entries = Object.entries(param)[0];
			const key: string = entries[0];
			const value: any = entries[1];
			if (value.default || value.default === false) {
				result[key] = value.default;
				continue;
			}
			if (['map', 'array'].includes(value.type)) {
				result[key] = getDefault(value);
				continue;
			}
			if (value.required === true || forcePopulate) {
				result[key] = value.default ?? getDefault(value);
			}
			if (value.fields || value.type == 'record') {
				result[key] = getDefaultFields(value.fields, true);
				continue;
			}
		}
		return result;
	}

	let editorWindow: HTMLTextAreaElement;
	let editorSyntax: HTMLElement;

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
		// a trailing newline isn't rendered by <pre>, which would desync it from the textarea
		editorSyntax.textContent = json.endsWith('\n') ? json + ' ' : json;
		(globalThis as any).Prism.highlightElement(editorSyntax);
		console.log(`Triggered on try ${selfCalled}`);
	}

	function checkIfArray() {
		if (!entity) {
			return;
		}
		try {
			const body = fromText(json);
			if (body) {
				isArray = Array.isArray(body);
			}
		} catch (error) {
			isArray = false;
		}
	}

	function checkIfPlugin() {
		if (!entity || entity.name != 'plugins') {
			return;
		}
		try {
			const body = fromText(json);
			if (body) {
				if (body && body.name && body.name != selectedPluginName) {
					selectedPluginName = body.name;
					pluginSelected(!(body.config != undefined && Object.keys(body.config).length >= 0));
				}
			}
		} catch (error) {}
	}

	function getDefault(schemaKey: any): any {
		if (schemaKey.default) {
			return schemaKey.default;
		}
		if (schemaKey.type == 'number' || schemaKey.type == 'integer') {
			return -1;
		}
		if (schemaKey.type == 'string') {
			return '';
		}
		if (schemaKey.type == 'boolean') {
			return false;
		}
		if (schemaKey.type == 'array') {
			if (schemaKey.elements) {
				return [getDefault(schemaKey.elements)];
			}
			return [];
		}
		if (schemaKey.type == 'record') {
			if (schemaKey.fields) {
				return getDefaultFields(schemaKey.fields, true);
			}
			return {};
		}
		if (schemaKey.type == 'map') {
			const res: any = {};
			const key: any = getDefault(schemaKey.keys);
			res[key] = getDefault(schemaKey.values);
			return res;
		}
		infoToast(`No default value for type ${schemaKey.type}`);
		return '';
	}
</script>

{#if entity}
	<div class="flex flex-col p-4">
		<div class="flex flex-row flex-wrap gap-1.5">
			<button class="btn-success" disabled={!!createProgress} on:click={async () => await save()}>
				<FloppyDiskAltOutline size="sm" />
				Save {isArray ? entity?.name : entity?.name.substr(0, entity.name.length - 1)}
			</button>
			<button class="btn-accent" on:click={() => format(true)}>
				<PaletteOutline size="sm" />Format
			</button>
			<button class="btn-ghost" disabled={editorMode === 'yaml'} on:click={() => convertTo('yaml')}>To YAML</button>
			<button class="btn-ghost" disabled={editorMode === 'json'} on:click={() => convertTo('json')}>To JSON</button>
			<a class="btn-ghost" target="_blank" href="https://docs.konghq.com/gateway/3.7.x/admin-api/">
				<LinkOutline size="sm" />Admin API Docs
			</a>
			{#if selectedPluginName}
				<a class="btn-ghost" target="_blank" href="https://docs.konghq.com/hub/kong-inc/{selectedPluginName}/">
					<LinkOutline size="sm" />{selectedPluginName} docs
				</a>
			{/if}
		</div>
		{#if pluginSelect}
			<div class="mt-3">
				<label class="text-[13px] font-medium text-[var(--text-secondary)] block mb-1.5">
					Select a plugin to load its schema
				</label>
				<select
					class="input-field max-w-sm"
					bind:value={selectedPluginName}
					on:change={() => pluginSelected(true)}
				>
					{#each pluginSelect as item}
						<option value={item.value}>{item.name}</option>
					{/each}
				</select>
			</div>
		{/if}
	</div>
{/if}

<div class="dark:border-stone-700">
	<div class="editor dark:bg-[#1E2021] w-full min-h-[30vh] line-numbers">
		<pre class="language-{editorMode} dark:bg-zinc-900"><code
				class="language-{editorMode} dark:bg-zinc-900"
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
				checkIfPlugin();
				checkIfArray();
			}}
		></textarea>
	</div>
</div>
{#if pluginSchema}
	<h2 class="text-base font-semibold mx-4 mt-4">'config' fields:</h2>
	<TreeWrapper
		data={pluginSchema}
		expandLevel={0}
		allowCopy={false}
		allowKeyCopy={true}
		keyClickHandler={(key) => {
			addField(key, getDefault(pluginSchema[key]), 'config');
			infoToast(`Added config.${key}`);
		}}
		keyTitle={() => `click to add to config`}
	/>
{/if}
<br />
{#if entity?.name && entitySchema}
	<h2 class="text-xl mx-4 mb-4">
		{entity?.name.substring(0, entity?.name.length - 1)} schema
	</h2>
{/if}
<TreeWrapper
	data={entitySchema}
	keyClickHandler={(key) => {
		addField(key, entitySchema[key].default ?? '');
		infoToast(`Added ${key}`);
	}}
	keyTitle={() => `click to add to body`}
	expandLevel={0}
	allowCopy={false}
	allowKeyCopy={false}
/>

<style lang="postcss">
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
