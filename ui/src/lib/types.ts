import type { IPluginConfig } from "./responseTypes";

export interface IEntityBase {
	id: string;
}
export interface ITooggleableEntityMaybe extends IEntityBase {
	enabled: boolean;
}

export interface IPaginationRes {
	next?: string;
	offset?: string;
	data: any[];
}

export interface IKongService extends IEntityBase {
	created_at: number;
	updated_at: number;
	retries: number;
	path: string;
	port: number;
	enabled: boolean;
	tls_verify: boolean;
	// client_certificate: null;
	// tls_verify_depth:   null;
	connect_timeout: number;
	protocol: string;
	write_timeout: number;
	// ca_certificates:    null;
	host: string;
	tags: string[];
	read_timeout: number;
	name: string;
}

export interface IKongUpstream {
	created_at: number;
	updated_at: number;
	id:         string;
	tags:       string[];
	upstream:   IEntityBase;
	target:     string;
	weight:     number;
}

export interface IConfig {
	kongApi: {
		endpoint: string;
		requestHeaders: Record<string, string>;
	};
	oidc?: IOidc;
	gateway_url?: string;
}

export interface IConfigWrap {
	config: IConfig;
	source: 'local' | 'remote';
}

export interface IOidc {
	enabled: boolean;
	autoLogin: boolean;
	authorizeEndpoint: string;
	clientId: string;
	selfUrl: string;
	scope: string;
	responseType: string;
	response_mode: string;
}

export interface IToast {
	id?: number;
	type?: 'error' | 'info' | 'success';
	dismissible?: boolean;
	timeout?: number;
	message: string;
	// extra context kept in the notification history (e.g. entity data)
	details?: unknown;
	// saved to the notification history; most toasts are transient feedback
	record?: boolean;
	// 0-100; replaces the timeout countdown bar
	progress?: number;
}

export interface IKongEntity {
	name: string;
	apiPath: string;
	sortBy?: string;
	sortAscending?: boolean;
	displayedFields?: string[];
	defaultAddValue?: any;
	subEntities?: string[];
	uiSpaceAfter?: boolean;
	uiSpaceBefore?: boolean;
	showInMenu?: boolean
	logo?: string
}

export interface ISubEntitySection extends IKongEntity {
	data?: import('svelte/store').Writable<any[]>;
	entitySubPath: string;
	pathPrefix: string;
	// nested sections keyed by parent item id
	children: Record<string, ISubEntitySection[]>;
}

export interface IKongPlugin extends IEntityBase {
	service: {
		id: string
	},
	route: {
		id: string,
	}
	name: string,
	priority: number,
	enabled?: boolean,
	config: IPluginConfig
}