import { apiService } from './requests';
import type { IPlugins } from './responseTypes';
import { addToast, confirmToast, errorToast } from './toastStore';
import type { IConfig, IKongPlugin } from './types';
import { get } from 'svelte/store';
import { preferences } from './stores';

export const delay = (delayInms: number) => {
	return new Promise((resolve) => setTimeout(resolve, delayInms));
};

export const parentInfoCache: { [key: string]: string } = {};

export async function getParentInfo(fieldType: string, id: string): Promise<string> {
	if (parentInfoCache[id] == '-1') {
		await delay(200);
		return getParentInfo(fieldType, id);
	}
	if (parentInfoCache[id]) {
		return parentInfoCache[id];
	}
	parentInfoCache[id] = '-1';
	const res = await (await apiService()).findRecord<any>(fieldType + 's', id);
	if (!res.ok) {
		errorToast(`Failed to load ${fieldType} ${id} (HTTP ${res.code})`, true);
		throw new Error('failed to load');
	}
	if (res.data.paths && res.data.paths.length > 0) {
		parentInfoCache[id] = res.data.paths[0];
		return parentInfoCache[id];
	}
	parentInfoCache[id] = res.data.name ?? res.data.tags ?? res.data.id;
	return parentInfoCache[id];
}

async function findAllOrToast(entity: string, pathPrefix: string): Promise<any[]> {
	const res = await (await apiService()).findAll<any>(entity, {}, pathPrefix);
	if (!res.ok) {
		errorToast(`Failed to load ${pathPrefix}/${entity} (HTTP ${res.code})`, true);
		return [];
	}
	// cached objects are shared with list views, which attach enabledWritable
	return (res.data?.data ?? []).map((item: any) => ({ ...item, enabledWritable: undefined }));
}

export async function withServiceSubEntities(service: any) {
	const plugins = await findAllOrToast('plugins', `/services/${service.id}`);
	const routes = await findAllOrToast('routes', `/services/${service.id}`);
	for (const route of routes) {
		route.plugins = await findAllOrToast('plugins', `/routes/${route.id}`);
	}
	return { ...service, plugins, routes };
}

const grandParentCache: { [id: string]: Promise<{ field: string; id: string } | undefined> } = {};

export function getGrandParent(fieldType: string, id: string) {
	return (grandParentCache[id] ??= loadGrandParent(fieldType, id));
}

async function loadGrandParent(
	fieldType: string,
	id: string
): Promise<{ field: string; id: string } | undefined> {
	const res = await (await apiService()).findRecord<any>(fieldType + 's', id);
	if (!res.ok || !res.data) return undefined;
	const entities = get(preferences.kongEntities);
	for (const [key, value] of Object.entries(res.data)) {
		const v = value as any;
		if (v && typeof v == 'object' && typeof v.id == 'string' && entities.find((i) => i.apiPath == `${key}s`)) {
			return { field: key, id: v.id };
		}
	}
	return undefined;
}

function clipPreview(text: string, max = 60) {
	const flat = (text ?? '').replace(/\s+/g, ' ').trim();
	return flat.length > max ? `${flat.slice(0, max)}… (${text.length} chars)` : flat;
}

export const writeToClipboard = (
	text: string,
	extraNotifyText = "",
	onSuccess: (value: void) => void = () => {
		confirmToast(`Copied${extraNotifyText}: ${clipPreview(text)}`);
	}
) => {
	navigator.clipboard.writeText(text).then(onSuccess, () => {
		/* clipboard write failed */
	});
};

export function debouncedCall<T extends (...args: any[]) => any>(fn: T, delay: number) {
	let timeoutId: number | null = null;

	const debounced = function (...args: Parameters<T>): void {
		if (timeoutId) {
			clearTimeout(timeoutId)
		}
		timeoutId = setTimeout(() => {
			fn(...args)
		}, delay);
	}

	debounced.cancel = () => {
		if (timeoutId) {
			clearTimeout(timeoutId);
			timeoutId = null;
		}
	};

	debounced.flush = (...args: Parameters<T>) => {
		if (timeoutId) {
			clearTimeout(timeoutId);
			timeoutId = null;
		}
		fn(...args);
	};

	return debounced as typeof debounced & {
		cancel: () => void,
		flush: (...args: Parameters<T>) => void,
	}
}

export function capitalizeFirstLetter(string?: string) {
	if (!string) return "";
	return string.charAt(0).toUpperCase() + string.slice(1);
}

export const LOCALSTORAGE_CONFIG_KEY = 'BANANA_UI_CONFIG';
export function getLocalStorageConfig(): IConfig | undefined {
	const confStr = localStorage.getItem(LOCALSTORAGE_CONFIG_KEY);
	if (confStr) {
		return JSON.parse(confStr) as IConfig;
	}
	return undefined;
}

export function setLocalStorageConfig(config: IConfig) {
	const confStr = localStorage.setItem(LOCALSTORAGE_CONFIG_KEY, JSON.stringify(config));
}

let pluginMap: Promise<{ [key: string]: number }> | undefined = undefined
export function getPluginPriorityMap(): Promise<{ [key: string]: number }> {
	if (!pluginMap) {
		pluginMap = loadPluginPriorityMap()
		pluginMap.catch(() => { pluginMap = undefined })
	}
	return pluginMap
}

async function loadPluginPriorityMap(): Promise<{ [key: string]: number }> {
	const res = await (await apiService()).getInfo();
	if (!res.ok) throw new Error(`root request failed: ${res.code}`)
	const pluginsMap: { [key: string]: number } = {}
	for (const [name, plugin] of Object.entries(res.data?.plugins.available_on_server ?? {})) {
		pluginsMap[name] = plugin.priority
	}
	return pluginsMap
}

export async function getPlugins(parentPath = "/"): Promise<IKongPlugin[]> {
	const plugins = await (await apiService()).findAll("plugins", {}, parentPath);
	return plugins.data?.data as IKongPlugin[];
	// return []
}