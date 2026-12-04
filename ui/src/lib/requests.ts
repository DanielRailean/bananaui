import { goto } from '$app/navigation';
import { get, writable } from 'svelte/store';
import { authReady, config, preferences, userToken } from './stores';
import { addToast, errorToast, infoToast, markSessionExpired } from './toastStore';
import { delay } from './util';
import { type IEntityBase, type IPaginationRes } from './types';
import type { IRootRes, IResCreateError, ISchemaRes, IPluginConfig } from './responseTypes';
import { base } from '$app/paths';
import { DateTime } from 'luxon';

function request(
	url: string,
	method: string = 'GET',
	body?: object,
	headers?: Record<string, string>
) {
	if (!headers) {
		headers = {};
	}
	if (body) {
		headers['content-type'] = 'application/json';
	}

	const opts = {
		method,
		headers,
		body: JSON.stringify(body)
	};

	return fetch(url, opts);
}

export type ResWrapped<T, E> = {
	ok: boolean;
	data?: T;
	err?: string;
	errTyped?: E;
	code: number;
};

export let cacheMap: { [key: string]: any } = {}
const cachedAt: { [key: string]: number } = {}
const cachedSize: { [key: string]: number } = {}

export type CacheEntry = { key: string; cachedAt: number; count: number; size: number }
export const cacheEntries = writable<CacheEntry[]>([])

function publishCache() {
	cacheEntries.set(
		Object.keys(cacheMap)
			.filter((key) => cacheMap[key])
			.map((key) => {
				const data = cacheMap[key].data
				return { key, cachedAt: cachedAt[key], count: Array.isArray(data?.data) ? data.data.length : 1, size: cachedSize[key] }
			})
	)
}

export function setCache(key: string, res: ResWrapped<any, any>) {
	cacheMap[key] = res
	cachedAt[key] = Date.now()
	// rough estimate: JS strings are UTF-16, 2 bytes per char
	cachedSize[key] = (JSON.stringify(res.data)?.length ?? 0) * 2
	publishCache()
}

export function clearCache(cacheKeyContains?: string) {
	if (cacheKeyContains) {
		for (const key of Object.keys(cacheMap)) {
			if (key.includes(cacheKeyContains)) {
				cacheMap[key] = undefined
				console.log(`cleared cache key ${key}`)
			}
		}
	} else {
		cacheMap = {}
	}
	publishCache()
}

async function requestWithResponseBodyCached<ResType, ErrType = void>(
	url: string,
	method: string = 'GET',
	body?: object,
	headers?: Record<string, string>,
	cacheKey?: string,
	clearOldCache?: boolean
): Promise<ResWrapped<ResType, ErrType>> {
	if (clearOldCache) {
		cacheMap[cacheKey ?? url] = undefined
		publishCache()
	}
	if (method == 'GET' && get(preferences.useEphemeralGetRequestsCache)) {
		if (cacheMap[cacheKey ?? url]) {
			console.log(`[GET] cache hit. Total cache keys: ${Object.keys(cacheMap).length}`)
			return cacheMap[cacheKey ?? url]
		}
		const res = await requestWithResponseBody(url, method, body, headers)
		if (res.ok) {
			setCache(cacheKey ?? url, res)
			return res as ResWrapped<ResType, ErrType>
		}
	}
	return requestWithResponseBody(url, method, body, headers)
}

const loginRedirectKey = 'auth401Redirected';

// redirect to login on 401 only once; if still 401 after re-login, stop to avoid a loop
function redirectToLoginOnce() {
	if (sessionStorage.getItem(loginRedirectKey)) return;
	const { pathname, search } = window.location;
	if (pathname.includes('/login')) return;
	sessionStorage.setItem(loginRedirectKey, '1');
	markSessionExpired();
	userToken.set(undefined);
	goto(`${base}/login?auto=true&expired=true&source=${btoa(pathname + search)}`);
}

async function requestWithResponseBody<ResType, ErrType = void>(
	url: string,
	method: string = 'GET',
	body?: object,
	headers?: Record<string, string>
): Promise<ResWrapped<ResType, ErrType>> {
	const res = await request(url, method, body, headers);
	const result: ResWrapped<ResType, ErrType> = {
		ok: res.ok,
		code: res.status
	};
	if (res.status == 401) {
		redirectToLoginOnce();
	} else if (res.ok) {
		sessionStorage.removeItem(loginRedirectKey);
	}
	if (res.ok) {
		try {
			result.data = (await res.json()) as ResType;
		} catch { }
	} else {
		result.err = await res.text();
		try {
			result.errTyped = JSON.parse(result.err) as ErrType;
		} catch { }
	}
	return result;
}

class ApiService {
	endpoint: string;
	headers: Record<string, string>;

	constructor(endpoint: string, token?: string, requestHeaders?: Record<string, string>) {
		this.endpoint = endpoint;
		this.headers = {
			...requestHeaders
		};
		if (token) {
			this.headers['authorization'] = `Bearer ${token}`;
		}
	}

	getInfo() {
		return requestWithResponseBody<IRootRes>(this.endpoint, undefined, undefined, this.headers);
	}

	request<T, E = void>(
		path: string,
		method: string = 'GET',
		body?: object,
		headers: Record<string, string> = this.headers
	): Promise<ResWrapped<T, E>> {
		return requestWithResponseBodyCached<T, E>(
			`${this.endpoint}${path.startsWith('/') ? path : `/${path}`}`,
			method,
			body,
			{
				...this.headers,
				...headers
			},
			path.startsWith('/') ? path : `/${path}`
		);
	}

	// entity-specific methods
	schema(entity: string) {
		return requestWithResponseBody<ISchemaRes>(
			`${this.endpoint}/schemas/${entity}`,
			undefined,
			undefined,
			this.headers
		);
	}

	pluginConfig(pluginName: string) {
		return requestWithResponseBody<IPluginConfig>(
			`${this.endpoint}/schemas/plugins/${pluginName}`,
			undefined,
			undefined,
			this.headers
		);
	}

	// entity-specific methods
	async findAll<T extends IPaginationRes>(
		entity: string,
		params: Record<string, unknown> = {},
		pathPrefix: string = '',
		clearOldCache = false
	) {
		return requestWithResponseBodyCached<T>(
			`${this.endpoint}${pathPrefix}/${entity}?size=${get(preferences.paginationSizeApi)}&sort_by=updated_at`,
			undefined,
			undefined,
			this.headers,
			`${pathPrefix}/${entity}?size=${get(preferences.paginationSizeApi)}&sort_by=updated_at`,
			clearOldCache
		);
	}

	findRecord<T>(entity: string, id: string, pathPrefix: string = '') {
		return requestWithResponseBodyCached<T>(
			`${this.endpoint}${pathPrefix}/${entity}/${id}`,
			undefined,
			undefined,
			this.headers,
			`/${entity}/${id}`
		);
	}

	createRecord(entity: string, data: Record<string, unknown>, pathPrefix: string = '') {
		return requestWithResponseBody<IEntityBase, IResCreateError>(
			`${this.endpoint}${pathPrefix}/${entity}`,
			'POST',
			data,
			this.headers
		);
	}

	async updateRecord<T = any>(entity: string, id: string, data: Record<string, unknown>, pathPrefix: string = '', method: 'PATCH' | 'PUT' = 'PATCH') {
		const res = await requestWithResponseBody<T>(`${this.endpoint}${pathPrefix}/${entity}/${id}`, method, data, this.headers);
		if (res.ok) {
			clearCache(entity)
		}
		return res
	}

	async deleteRecord(entity: string, id: string, pathPrefix: string = '') {
		if (entity == "services") {
			const routes = await (await apiService()).findAll("routes", {}, `/services/${id}`);
			if (!routes.ok) {
				errorToast(`Failed to load routes for service ${id} (HTTP ${routes.code})`, true);
				return routes
			}
			for (const element of routes.data?.data ?? []) {
				const routeDelete = await this.deleteRecord("routes", element.id)
				if (!routeDelete.ok) {
					errorToast(`Failed to delete route ${element.name ?? element.id} (HTTP ${routeDelete.code}): ${routeDelete.err}`, true)
					clearCache(id)
				} else {
					infoToast(`Deleted route ${element.name ?? element.id}`, true, element)
				}
			}
			clearCache('routes')
		}
		const res = await requestWithResponseBody(
			`${this.endpoint}${pathPrefix}/${entity}/${id}`,
			'DELETE',
			undefined,
			this.headers
		);
		if (res.ok) {
			clearCache(entity)
		}
		return res;
	}
}

let apiInstance: ApiService | undefined;
const maxRetries = 5;

export let apiService = async (retryNo?: number): Promise<ApiService> => {
	if (retryNo && retryNo > maxRetries) {
		throw new Error('Config not available');
	}
	await authReady;
	const token = get(userToken);
	if (apiInstance) {
		return apiInstance;
	}
	const conf = get(config)?.config;
	if (!conf) {
		await delay(500);
		return await apiService(retryNo ? retryNo + 1 : 0);
	}
	// if (!token && conf.oidc?.enabled) {
	// 	// goto(`${base}/login`);
	// 	await delay(200);
	// 	return await apiService(retryNo ? retryNo + 1 : 0);
	// }
	apiInstance = new ApiService(conf.kongApi.endpoint, token?.token, conf.kongApi.requestHeaders);
	return apiInstance;
};