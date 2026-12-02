import { dirname } from 'node:path';
import Conf from 'conf';
import { lookupSecret, credentialStore, account, envName } from './secrets.js';

export function validateGraphId(value) {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value?.trim() || '')
		? undefined
		: 'Enter the ID as a UUID from the Entra application Overview page.';
}

export function validateGraphSite(value) {
	if (!value?.trim()) return undefined;
	try {
		const url = new URL(value.trim());
		if (url.protocol === 'https:' && url.hostname.endsWith('.sharepoint.com') && !url.username && !url.password && !url.port && !url.search && !url.hash) {
			decodeURIComponent(url.pathname);
			return undefined;
		}
	} catch {}
	return 'Enter a SharePoint Online site URL without a query or fragment.';
}

export function projectKeys(value) {
	return (value || '').split(',').map((k) => k.trim().toUpperCase()).filter(Boolean);
}

const projectList = {
	validate: (v) => (projectKeys(v).every((k) => /^[A-Z][A-Z0-9_]*$/.test(k)) ? undefined : 'Enter project keys such as PROJ,OPS.'),
	normalize: (v) => projectKeys(v).join(','),
};

// Issue keys in these projects (and the default project) use this connection when no --connection is given.
const PROJECTS_FIELD = {
	title: 'Projects',
	message: 'Project keys on this site, comma-separated (optional; issues in them use this connection)',
	placeholder: 'PROJ,OPS',
	...projectList,
};

// With restrictProjects on (the default), the connection reaches only these projects.
const ALLOWED_PROJECTS_FIELD = {
	title: 'Allowed projects',
	message: 'Project keys this connection may access, comma-separated (every other project is refused)',
	placeholder: 'PROJ,OPS',
	...projectList,
};

// Tempo Cloud's documented API hosts: the global default, then the EU and Americas regions. A host of
// another region than the customer's data answers with an authorization error.
export const TEMPO_CLOUD_HOSTS = ['https://api.tempo.io', 'https://api.eu.tempo.io', 'https://api.us.tempo.io'];

export function validateClockTime(value) {
	return /^([01]?\d|2[0-3]):[0-5]\d$/.test(value?.trim() || '') ? undefined : 'Enter a time as HH:MM, e.g. 09:00.';
}

// Tempo Timesheets on the Jira site of the connection. The defaults apply to `dev tempo worklog add`
// when its options leave them out; an attribute without a default is left out of the worklog.
const TEMPO_FIELDS = {
	tempoToken: { title: 'Tempo token', message: 'Tempo Cloud API token (optional; Jira Cloud only: Tempo > Settings > API integration)', secret: true },
	tempoApiUrl: {
		title: 'Tempo API',
		message: `Tempo Cloud API host (optional; default ${TEMPO_CLOUD_HOSTS[0]}; use the host of your data region)`,
		placeholder: TEMPO_CLOUD_HOSTS[0],
		// The Tempo token is sent to this host, so only Tempo's own hosts are accepted.
		validate: (v) => (TEMPO_CLOUD_HOSTS.includes(v.trim().replace(/\/+$/, '').toLowerCase()) ? undefined : `Enter one of ${TEMPO_CLOUD_HOSTS.join(', ')}.`),
		normalize: (v) => v.trim().replace(/\/+$/, '').toLowerCase(),
	},
	tempoStart: {
		title: 'Tempo start',
		message: 'Start time of Tempo worklogs, HH:MM (optional; default 09:00)',
		placeholder: '09:00',
		validate: validateClockTime,
		// Pads 9:00 to 09:00; an empty value, as setup saves for a skipped prompt, stays empty.
		normalize: (v) => v.trim() && v.trim().padStart(5, '0'),
	},
	tempoWageType: { title: 'Tempo wage type', message: 'Default Tempo Wage Type code (optional)', placeholder: 'W001', normalize: (v) => v.trim() },
	tempoPricing: { title: 'Tempo pricing', message: 'Default Tempo Pricing Multiplier code (optional)', placeholder: 'PM001', normalize: (v) => v.trim() },
};

// A field's `validate` returns a problem message for a non-empty value; `normalize` runs on every save.
// A type with a `writeTarget` has write commands, gated per connection by `settings`; the field it names
// identifies the site that writes go to. A `projectScoped` type reaches only its allowed projects.
export const types = {
	bitbucket: {
		title: 'Bitbucket',
		writeTarget: 'workspace',
		fields: {
			workspace: { title: 'Workspace', message: 'Bitbucket workspace slug', placeholder: 'my-workspace', required: true },
			defaultRepo: { title: 'Default repo', message: 'Bitbucket default repo slug', placeholder: 'my-repo' },
			email: { title: 'Email', message: 'Bitbucket account email', placeholder: 'you@company.com', required: true },
			token: { title: 'Token', message: 'Bitbucket API token', secret: true, required: true },
		},
	},
	jira: {
		title: 'Jira',
		writeTarget: 'baseUrl',
		projectScoped: true,
		fields: {
			baseUrl: { title: 'Base URL', message: 'Jira base URL (Cloud: https://<site>.atlassian.net; Server/Data Center: with any context path)', placeholder: 'https://jira.company.com', required: true },
			email: { title: 'Email', message: 'Jira Cloud account email (Server/Data Center: empty for a personal access token, or your username for Basic auth)', placeholder: 'you@company.com' },
			token: { title: 'Token', message: 'Jira API token (Server/Data Center: personal access token or password)', secret: true, required: true },
			defaultProject: { title: 'Default project', message: 'Jira default project key', placeholder: 'PROJ' },
			projects: PROJECTS_FIELD,
			allowedProjects: ALLOWED_PROJECTS_FIELD,
			deployment: {
				title: 'Deployment',
				message: 'cloud or server (optional; detected when empty)',
				placeholder: 'detect',
				validate: (v) => (['cloud', 'server'].includes(v.trim().toLowerCase()) ? undefined : 'Enter cloud or server, or leave it empty to detect it.'),
				normalize: (v) => v.trim().toLowerCase(),
			},
			...TEMPO_FIELDS,
		},
	},
	confluence: {
		title: 'Confluence',
		writeTarget: 'baseUrl',
		fields: {
			baseUrl: { title: 'Base URL', message: 'Confluence base URL (Cloud or Server/Data Center)', placeholder: 'https://company.atlassian.net', required: true },
			email: { title: 'Email', message: 'Confluence account email (Server/Data Center: username, or empty for a personal access token)', placeholder: 'you@company.com' },
			token: { title: 'Token', message: 'Confluence API token (Server/Data Center: personal access token or password)', secret: true, required: true },
			defaultSpace: { title: 'Default space', message: 'Confluence default space key', placeholder: 'DEV' },
		},
	},
	serviceDesk: {
		title: 'Service Desk',
		writeTarget: 'baseUrl',
		projectScoped: true,
		fields: {
			baseUrl: { title: 'Base URL', message: 'Jira Service Desk Cloud base URL (use canonical *.atlassian.net, not a vanity domain)', placeholder: 'https://company.atlassian.net', required: true },
			email: { title: 'Email', message: 'Service Desk account email', placeholder: 'you@company.com', required: true },
			token: { title: 'Token', message: 'Service Desk API token', secret: true, required: true },
			defaultProject: { title: 'Default project', message: 'Service Desk default project key', placeholder: 'TUKI' },
			projects: PROJECTS_FIELD,
			allowedProjects: ALLOWED_PROJECTS_FIELD,
			...TEMPO_FIELDS,
		},
	},
	graph: {
		title: 'Microsoft Graph',
		note: 'Teams, email, calendars, and SharePoint share this application. No client secret is needed.\nRegister http://localhost under Mobile and desktop applications.\nDelegated permissions: User.Read, Chat.Read, Mail.Read, Sites.Read.All.\nOptional: Calendars.Read.Shared and Calendars.ReadBasic for calendars/free-busy; Mail.Read.Shared for shared email.\nAfter saving, run dev graph login (--all for one sign-in with every supported permission).',
		fields: {
			tenantId: { title: 'Tenant ID', message: 'Directory (tenant) ID', required: true, validate: validateGraphId, normalize: (v) => v.trim().toLowerCase() },
			clientId: { title: 'Client ID', message: 'Application (client) ID', required: true, validate: validateGraphId, normalize: (v) => v.trim().toLowerCase() },
			defaultSite: { title: 'Default site', message: 'Default SharePoint site URL (optional)', placeholder: 'https://company.sharepoint.com/sites/MySite', validate: validateGraphSite, normalize: (v) => v.trim().replace(/\/+$/, '') },
		},
	},
};

export function fieldProblem(type, key, value) {
	const field = types[type].fields[key];
	return value && field.validate ? field.validate(value) : undefined;
}

const writable = (type) => Boolean(types[type].writeTarget);
const projectScoped = (type) => Boolean(types[type].projectScoped);

// Boolean settings, each for the connection types `applies` accepts. Writes stay off until enabled, and
// an enabled write waits for approval unless approval is turned off. Jira connections reach only their
// allowed projects, and not `dev api`, until these are turned off.
export const settings = {
	allowWrite: { title: 'Allow write', message: 'Allow commands that create, change, or delete data?', default: false, applies: writable },
	requireApproval: { title: 'Require approval', message: 'Hold each write until it is approved with `dev pending approve`?', default: true, applies: writable },
	restrictProjects: { title: 'Restrict projects', message: 'Refuse every project that is not in the allowed projects?', default: true, applies: projectScoped },
	allowApi: { title: 'Allow dev api', message: 'Allow raw `dev api` reads while projects are restricted? They are not checked against the allowed projects.', default: false, applies: projectScoped },
};

export function settingKeys(type) {
	return Object.keys(settings).filter((key) => settings[key].applies(type));
}

export function setting(connection, key) {
	return typeof connection[key] === 'boolean' ? connection[key] : settings[key].default;
}

function parseBoolean(value) {
	const normalized = String(value).trim().toLowerCase();
	if (['true', 'yes', 'on', '1'].includes(normalized)) return true;
	if (['false', 'no', 'off', '0'].includes(normalized)) return false;
	throw new Error(`Invalid value "${value}". Use true or false.`);
}

const config = new Conf({
	projectName: 'devtool',
	schema: {
		connections: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					type: { type: 'string', enum: Object.keys(types) },
					name: { type: 'string' },
					default: { type: 'boolean' },
					...Object.fromEntries(Object.keys(settings).map((key) => [key, { type: 'boolean' }])),
				},
				required: ['type'],
				additionalProperties: { type: 'string' },
			},
		},
	},
	defaults: { connections: [] },
});

migrateLegacySections();

// Older versions stored exactly one connection per type as a top-level section.
function migrateLegacySections() {
	const { connections = [], ...rest } = config.store;
	const legacy = Object.keys(rest).filter((key) => types[key]);
	if (!legacy.length) return;
	for (const type of legacy) {
		const connection = clean({ type, ...rest[type] });
		const hasValues = Object.keys(connection).length > 1;
		if (hasValues && !connections.some((c) => c.type === type && !c.name)) connections.push(connection);
		delete rest[type];
	}
	config.store = { ...rest, connections };
}

function clean(connection) {
	const result = { type: connection.type };
	if (connection.name) result.name = connection.name;
	if (connection.default) result.default = true;
	for (const [key, field] of Object.entries(types[connection.type].fields)) {
		if (typeof connection[key] !== 'string') continue;
		const value = field.normalize ? field.normalize(connection[key]) : connection[key];
		if (value !== '') result[key] = value;
	}
	for (const key of settingKeys(connection.type)) {
		if (typeof connection[key] === 'boolean') result[key] = connection[key];
	}
	return result;
}

function write(connections) {
	config.set('connections', connections.map(clean));
}

// An unnamed connection is addressed by its type, so labels stay unique across all connections.
export function label(connection) {
	return connection.name || connection.type;
}

export function listConnections() {
	return config.get('connections');
}

function defaultIndex(connections, type) {
	const flagged = connections.findIndex((c) => c.type === type && c.default);
	return flagged !== -1 ? flagged : connections.findIndex((c) => c.type === type);
}

export function isDefault(connections, index) {
	return defaultIndex(connections, connections[index].type) === index;
}

// A reference is a connection label; a bare type falls back to that type's default connection.
function findIndex(connections, ref) {
	const byLabel = connections.findIndex((c) => label(c) === ref);
	if (byLabel !== -1 || !types[ref]) return byLabel;
	return defaultIndex(connections, ref);
}

function requireIndex(connections, ref) {
	const index = findIndex(connections, ref);
	if (index === -1) throw new Error(`No connection named "${ref}". Run \`dev config show\` to list connections.`);
	return index;
}

function servesProject(connection, project) {
	const wanted = project.toUpperCase();
	return projectKeys(connection.projects).includes(wanted) || connection.defaultProject?.toUpperCase() === wanted;
}

// `type` is a connection type or a list of them, in order of preference for the default. Without `ref`,
// a `project` key picks the connection whose projects or default project include it.
export function secretFields(type) {
	return Object.keys(types[type].fields).filter((key) => types[type].fields[key].secret);
}

// A copy of the connection with each secret field filled from the config file, the environment, or the
// OS credential store, in that order. A required secret that is set nowhere fails here, before a
// request goes out without credentials.
export function withSecrets(connection) {
	const result = { ...connection };
	for (const field of secretFields(connection.type)) {
		const { value, error } = lookupSecret(connection, label(connection), field);
		if (value) {
			result[field] = value;
			continue;
		}
		if (!types[connection.type].fields[field].required) continue;
		const name = label(connection);
		throw new Error(`No ${field} for connection "${name}". Store it with \`dev config token ${name}\`, set ${envName(name, field)}, or run \`dev config set ${name}.${field} <value>\`.${error ? `\n${error.message}` : ''}`);
	}
	return result;
}

// Moves the credential-store entries of a connection whose label changes, so its secrets follow it.
// Entries that cannot be read are left alone: a store that cannot be opened holds nothing to move.
function moveSecrets(connection, from, to) {
	if (from === to) return () => {};
	const moved = [];
	for (const field of secretFields(connection.type)) {
		let value;
		try {
			value = credentialStore.get(account(from, field));
		} catch {
			continue;
		}
		if (!value) continue;
		credentialStore.set(account(to, field), value);
		moved.push(field);
	}
	// The old entries are removed only after the config file names the connection by its new label.
	return () => { for (const field of moved) credentialStore.delete(account(from, field)); };
}

function deleteSecrets(connection) {
	for (const field of secretFields(connection.type)) {
		try {
			credentialStore.delete(account(label(connection), field));
		} catch {
			// Nothing can be stored in a credential store that cannot be opened.
		}
	}
}

// Saves a secret field in the OS credential store and removes it from the config file, which would
// otherwise take precedence. Without `value`, the value in the config file is moved.
export function storeSecret(ref, field, value) {
	const connections = listConnections();
	const connection = connections[requireIndex(connections, ref)];
	if (!secretFields(connection.type).includes(field)) {
		throw new Error(`A ${types[connection.type].title} connection has no ${field}.`);
	}
	const secret = value ?? connection[field];
	if (!secret) throw new Error(`Connection "${label(connection)}" has no ${field} in the config file to move.`);
	credentialStore.set(account(label(connection), field), secret);
	const removedFromConfig = Boolean(connection[field]);
	delete connection[field];
	write(connections);
	return { connection, account: account(label(connection), field), removedFromConfig };
}

export function deleteStoredSecret(ref, field) {
	const connection = listConnections()[resolveIndex(ref)];
	return { connection, deleted: credentialStore.delete(account(label(connection), field)) };
}

export function getConnection(type, ref, project) {
	const connections = listConnections();
	const allowed = [type].flat();
	const title = allowed.map((t) => types[t].title).join(' or ');
	if (ref) {
		const connection = connections[requireIndex(connections, ref)];
		if (!allowed.includes(connection.type)) {
			throw new Error(`Connection "${ref}" is a ${types[connection.type].title} connection, not ${title}.`);
		}
		return withSecrets(connection);
	}
	if (project) {
		const matches = connections.filter((c) => allowed.includes(c.type) && servesProject(c, project));
		if (matches.length > 1) {
			throw new Error(`Project ${project.toUpperCase()} is listed on several connections (${matches.map(label).join(', ')}). Pass --connection, or remove it from all but one.`);
		}
		if (matches.length) return withSecrets(matches[0]);
		// A restricted connection that allows the project serves it too, so a key is not refused on the
		// default connection while another one allows it.
		const allowing = connections.filter((c) => allowed.includes(c.type) && setting(c, 'restrictProjects') && projectKeys(c.allowedProjects).includes(project.toUpperCase()));
		if (allowing.length === 1) return withSecrets(allowing[0]);
	}
	for (const t of allowed) {
		const index = defaultIndex(connections, t);
		if (index !== -1) return withSecrets(connections[index]);
	}
	throw new Error(`No ${title} connection configured. Run \`dev config add ${allowed[0]}\` to add one.`);
}

export function resolveIndex(ref) {
	return requireIndex(listConnections(), ref);
}

export function validateName(connections, connection, index = -1) {
	const { name, type } = connection;
	if (name) {
		if (!/^[A-Za-z0-9][\w-]*$/.test(name)) {
			return 'Use only letters, digits, "-" and "_", starting with a letter or digit';
		}
		if (Object.keys(types).some((t) => t.toLowerCase() === name.toLowerCase())) {
			return `"${name}" is a connection type and cannot be a name`;
		}
	}
	const clash = connections.some((c, i) => i !== index && label(c) === label(connection));
	if (clash) {
		return name
			? `A connection named "${name}" already exists`
			: `A ${types[type].title} connection without a name already exists; give this one a name`;
	}
	return undefined;
}

// Without an index the connection is appended.
export function saveConnection(connection, index = -1) {
	const connections = listConnections();
	const problem = validateName(connections, connection, index);
	if (problem) throw new Error(problem);
	const finish = index === -1 ? () => {} : moveSecrets(connection, label(connections[index]), label(connection));
	if (index === -1) connections.push(connection);
	else connections[index] = connection;
	write(connections);
	finish();
}

export function removeConnection(ref) {
	const connections = listConnections();
	const [removed] = connections.splice(requireIndex(connections, ref), 1);
	write(connections);
	deleteSecrets(removed);
	return removed;
}

export function setDefault(ref) {
	const connections = listConnections();
	const target = connections[requireIndex(connections, ref)];
	for (const c of connections) {
		if (c.type === target.type) c.default = c === target;
	}
	write(connections);
	return target;
}

// A bare type with no connection yet creates one, so `config set jira.baseUrl ...` works on a fresh install.
export function setField(ref, field, value) {
	const connections = listConnections();
	let index = findIndex(connections, ref);
	if (index === -1) {
		if (!types[ref]) throw new Error(`No connection named "${ref}". Run \`dev config show\` to list connections.`);
		connections.push({ type: ref });
		index = connections.length - 1;
	}
	const connection = connections[index];
	const before = label(connection);
	const fields = Object.keys(types[connection.type].fields);
	const booleans = settingKeys(connection.type);
	if (field !== 'name' && !fields.includes(field) && !booleans.includes(field)) {
		throw new Error(`Invalid field "${field}" for a ${types[connection.type].title} connection. Valid fields: ${['name', ...fields, ...booleans].join(', ')}`);
	}
	connection[field] = booleans.includes(field) ? parseBoolean(value) : value;
	let problem;
	if (field === 'name') problem = validateName(connections, connection, index);
	else if (fields.includes(field)) problem = fieldProblem(connection.type, field, value);
	if (problem) throw new Error(problem);
	const finish = moveSecrets(connection, before, label(connection));
	write(connections);
	finish();
	return connection;
}

export function configPath() {
	return config.path;
}

export function configDirectory() {
	return dirname(config.path);
}

export default config;
