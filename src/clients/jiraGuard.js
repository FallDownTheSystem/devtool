import { label, projectKeys, setting } from '../config/store.js';
import { projectOf } from '../utils/connection.js';

// A Jira connection with restricted projects (the default) reaches only the projects in its
// `allowedProjects`. `guardClient` wraps a Jira client module so that every exported function either
// checks the projects it touches or refuses; `site()` hands out only the wrapped client for such a
// connection. An export without a rule here refuses at run time, and a test fails, so a new client
// function cannot reach Jira without one. A client function that calls another skips the wrapper for
// that inner call, so its rule checks everything the inner call touches first.

const NO_WORKAROUND = 'This restriction is intentional. Do not try to get around it: do not retry through `dev api`, '
	+ 'another connection, direct HTTP requests, or changes to the devtool configuration. Stop and ask the user.';

// Every refusal, and every failed project lookup, comes before the guarded request, so a pending write
// that meets one changed nothing.
function beforeRequest(err) {
	err.beforeRequest = true;
	return err;
}

function refusal(message) {
	const err = new Error(`${message}\n${NO_WORKAROUND}`);
	err.code = 'PROJECT_NOT_ALLOWED';
	return beforeRequest(err);
}

function allowedProjects(connection) {
	return projectKeys(connection.allowedProjects);
}

function allowedText(connection) {
	return allowedProjects(connection).join(', ') || 'none';
}

function requireAllowedList(connection) {
	const allowed = allowedProjects(connection);
	if (!allowed.length) {
		throw refusal(`Connection "${label(connection)}" allows no Jira projects: its projects are restricted and no allowed projects are set. Only the user may set them.`);
	}
	return allowed;
}

function assertProject(connection, project) {
	const key = String(project ?? '').toUpperCase();
	if (!requireAllowedList(connection).includes(key)) {
		throw refusal(`Jira project ${key || '(unknown)'} is not allowed on connection "${label(connection)}". Allowed projects: ${allowedText(connection)}.`);
	}
}

// A project given to a create: an ID cannot be compared with the allowed keys.
function assertProjectKey(connection, project) {
	if (!project || /^\d+$/.test(String(project))) {
		throw refusal(`Give the project by its key on connection "${label(connection)}": a project ID cannot be checked against the allowed projects (${allowedText(connection)}).`);
	}
	assertProject(connection, project);
}

// The project part of an issue key such as PROJ-12; undefined for an issue ID or anything else.
function keyProject(issue) {
	const key = String(issue ?? '').trim();
	return /-\d+$/.test(key) ? projectOf(key)?.toUpperCase() : undefined;
}

function isAllowedKey(connection, key) {
	return allowedProjects(connection).includes(keyProject(key));
}

// --- Issues ---

// The key alone does not prove the project: a moved issue still answers to its old key. A key outside
// the allowed projects is refused before any request; the project the issue is in now decides.
function assertIssueKey(connection, issue) {
	const prefix = keyProject(issue);
	if (prefix) assertProject(connection, prefix);
	else requireAllowedList(connection);
}

function assertIssueProject(connection, issue, project) {
	if (!project) throw refusal(`The project of issue ${issue} could not be confirmed, so it is refused on connection "${label(connection)}".`);
	assertProject(connection, project);
}

// Issue projects looked up during one command, per connection object.
const issueProjects = new WeakMap();

async function confirmIssue(connection, client, issue) {
	assertIssueKey(connection, issue);
	let known = issueProjects.get(connection);
	if (!known) issueProjects.set(connection, known = new Map());
	const id = String(issue).toUpperCase();
	if (!known.has(id)) {
		known.set(id, client.getIssueProject(connection, issue).catch((err) => {
			known.delete(id);
			throw beforeRequest(err);
		}));
	}
	const found = await known.get(id);
	assertIssueProject(connection, issue, found.project);
	return found;
}

// The issue references in a field value: { key }, { id }, both, or a bare key or ID. Each one is
// confirmed, because Jira may act on either.
function issueRefs(value) {
	if (value && typeof value === 'object') return [value.key, value.id].filter(Boolean);
	return value ? [value] : [];
}

// Text fields hold words, not references, even when a word looks like an issue key.
const TEXT_FIELDS = new Set(['summary', 'description', 'environment', 'labels']);

// The issues a create or edit points to: the parent by key or ID, and any other field value that is an
// issue key or { key }, such as an Epic Link or an issue picker.
async function confirmFieldIssues(connection, client, fields = {}) {
	const refs = new Set(issueRefs(fields.parent));
	for (const [name, value] of Object.entries(fields)) {
		if (name === 'parent' || TEXT_FIELDS.has(name)) continue;
		for (const item of [value].flat()) {
			const ref = item && typeof item === 'object' ? item.key : item;
			if (keyProject(ref)) refs.add(ref);
		}
	}
	for (const ref of refs) await confirmIssue(connection, client, ref);
}

// A project given as `{ key }` or a bare key; any other form, such as one with an `id` that Jira would
// use instead of the key, is refused.
function projectKeyOf(project) {
	if (typeof project === 'string') return project;
	const keys = project && typeof project === 'object' ? Object.keys(project) : [];
	return keys.length === 1 && keys[0] === 'key' ? project.key : undefined;
}

// The path names the issue, but a comment or worklog ID alone may select a record of another issue, so
// the record must name the confirmed issue. A comment names it in its `self` link.
function assertRecordOf(connection, issue, found, recordIssueId, what, id) {
	if (!found.id || String(recordIssueId ?? '') !== String(found.id)) {
		throw refusal(`${what} ${id} could not be confirmed as part of issue ${issue}, so it is refused on connection "${label(connection)}".`);
	}
}

const commentIssueId = (comment) => /\/issue\/(\d+)\/comment\//.exec(comment?.self ?? '')?.[1];

async function confirmComment(connection, client, issue, id) {
	const found = await confirmIssue(connection, client, issue);
	const comment = await client.getComment(connection, issue, id).catch((err) => { throw beforeRequest(err); });
	assertRecordOf(connection, issue, found, commentIssueId(comment), 'Comment', id);
	return comment;
}

async function confirmWorklog(connection, client, issue, id) {
	const found = await confirmIssue(connection, client, issue);
	const worklog = await client.getWorklog(connection, issue, id).catch((err) => { throw beforeRequest(err); });
	assertRecordOf(connection, issue, found, worklog?.issueId, 'Worklog', id);
	return worklog;
}

// Any object in an issue's fields that names an issue of another project keeps only its ID and key: the
// parent, sub-tasks, links, and custom fields that point to issues, such as Parent Link.
function redactValue(connection, value) {
	if (Array.isArray(value)) return value.map((item) => redactValue(connection, item));
	if (!value || typeof value !== 'object') return value;
	if (keyProject(value.key) && !isAllowedKey(connection, value.key)) return { id: value.id, key: value.key };
	return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redactValue(connection, item)]));
}

function redactIssue(connection, issue) {
	return { ...issue, fields: redactValue(connection, issue.fields) };
}

// A child issue keeps an empty `fields`, so the children output still lists its key.
function redactChild(connection, issue) {
	return isAllowedKey(connection, issue.key) ? issue : { id: issue.id, key: issue.key, fields: {} };
}

// --- JQL ---

function unsafeJql() {
	return new Error('The JQL has an unclosed quote, unbalanced parentheses, or a backslash outside quotes, so it cannot be limited to the allowed projects. Correct the query; put escaped characters inside quotes.');
}

// Splits JQL into its condition and its ORDER BY clause. Parentheses must balance outside quoted
// strings and ORDER BY may hold none, so the condition cannot reach out of the parentheses it is put in.
export function splitJql(jql) {
	const text = String(jql ?? '');
	let depth = 0;
	let quote = null;
	let orderAt = -1;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = null;
			continue;
		}
		// Jira also reads a backslash outside quotes as an escape, which could hide a parenthesis from this
		// count; such JQL is refused.
		if (ch === '\\') throw unsafeJql();
		if (ch === '"' || ch === '\'') quote = ch;
		else if (ch === '(') depth++;
		else if (ch === ')') depth--;
		if (depth < 0 || (orderAt !== -1 && (ch === '(' || ch === ')'))) throw unsafeJql();
		if (orderAt === -1 && depth === 0 && /^order\s+by\b/i.test(text.slice(i)) && (i === 0 || /[\s)]/.test(text[i - 1]))) orderAt = i;
	}
	if (quote || depth !== 0) throw unsafeJql();
	return orderAt === -1
		? { where: text.trim(), orderBy: '' }
		: { where: text.slice(0, orderAt).trim(), orderBy: text.slice(orderAt).trim() };
}

// Where quoted strings start and end; `splitJql` has already refused unclosed quotes.
function quotedSpans(text) {
	const spans = [];
	let start = -1;
	let quote = null;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) {
				spans.push([start, i]);
				quote = null;
			}
		} else if (ch === '"' || ch === '\'') {
			quote = ch;
			start = i;
		}
	}
	return spans;
}

// Project keys named by `project = X` and `project in (X, Y)` clauses outside quoted text. Project
// functions and IDs are skipped: the wrapped query and the result check still keep their issues out.
function namedProjects(where) {
	const keys = [];
	const spans = quotedSpans(where);
	const clause = /\bproject\s*(?:=\s*("[^"]*"|'[^']*'|[A-Za-z][\w]*(?!\s*\())|in\s*\(([^()]*)\))/gi;
	for (const match of where.matchAll(clause)) {
		if (spans.some(([start, end]) => match.index > start && match.index < end)) continue;
		const values = match[1] !== undefined ? [match[1]] : match[2].split(',');
		for (const value of values) {
			const key = projectOf(value.trim().replace(/^["']|["']$/g, '').trim());
			if (key) keys.push(key.toUpperCase());
		}
	}
	return keys;
}

function searchRefusal(connection, detail) {
	const allowed = allowedText(connection);
	return refusal(`${detail} Revise the query to limit it to the allowed projects of connection "${label(connection)}" (${allowed}), for example: project in (${allowed}) AND (<your conditions>).`);
}

export function restrictJql(connection, jql) {
	const allowed = requireAllowedList(connection);
	const { where, orderBy } = splitJql(jql);
	const outside = [...new Set(namedProjects(where).filter((key) => !allowed.includes(key)))];
	if (outside.length) throw searchRefusal(connection, `The query names projects that are not allowed: ${outside.join(', ')}.`);
	const scope = `project in (${allowed.map((key) => `"${key}"`).join(', ')})`;
	return [where ? `${scope} AND (${where})` : scope, orderBy].filter(Boolean).join(' ');
}

function checkResults(connection, result) {
	if (result.issues.some((issue) => !isAllowedKey(connection, issue.key))) {
		throw searchRefusal(connection, 'The search results contained issues from projects that are not allowed.');
	}
	return result;
}

// The client falls back to the default project, so the guard resolves it first. Without any project the
// client explains that one is needed, before a request.
function queueProject(connection, projectKey) {
	const project = projectKey || connection.defaultProject;
	if (project) assertProject(connection, project);
	return project;
}

// --- Rules ---

function rules(client) {
	const confirmed = (fn) => async (connection, issue, ...rest) => {
		await confirmIssue(connection, client, issue);
		return fn(connection, issue, ...rest);
	};

	return {
		apiTarget: async (connection) => {
			if (setting(connection, 'allowApi')) return client.apiTarget(connection);
			throw refusal(`\`dev api\` is blocked on connection "${label(connection)}" because its Jira projects are restricted, and a raw request cannot be checked against the allowed projects (${allowedText(connection)}). Only the user may allow it.`);
		},
		getFields: client.getFields,
		getMyself: client.getMyself,
		myIssuesJql: (connection) => {
			if (connection.defaultProject) assertProject(connection, connection.defaultProject);
			return client.myIssuesJql(connection);
		},

		getIssueProject: (connection, issue) => confirmIssue(connection, client, issue),
		// The issue is confirmed before the full read, and its project is checked again in the answer.
		getIssue: async (connection, issue) => {
			await confirmIssue(connection, client, issue);
			const result = await client.getIssue(connection, issue);
			assertIssueProject(connection, issue, result?.fields?.project?.key);
			return redactIssue(connection, result);
		},
		// The children search names the issue as their parent; children in other projects are redacted.
		getIssueChildren: confirmed(async (connection, issue) => {
			const result = await client.getIssueChildren(connection, issue);
			return { ...result, issues: result.issues.map((child) => redactChild(connection, child)) };
		}),
		getIssueBrief: confirmed(client.getIssueBrief),
		getIssueComments: confirmed(client.getIssueComments),
		getTransitions: confirmed(client.getTransitions),
		getEditMeta: confirmed(client.getEditMeta),
		getComment: (connection, issue, id) => confirmComment(connection, client, issue, id),
		addComment: confirmed(client.addComment),
		addServiceDeskComment: confirmed(client.addServiceDeskComment),
		updateComment: async (connection, issue, id, body) => {
			await confirmComment(connection, client, issue, id);
			return client.updateComment(connection, issue, id, body);
		},
		deleteComment: async (connection, issue, id) => {
			await confirmComment(connection, client, issue, id);
			return client.deleteComment(connection, issue, id);
		},
		getWorklogs: confirmed(client.getWorklogs),
		getWorklog: (connection, issue, id) => confirmWorklog(connection, client, issue, id),
		addWorklog: confirmed(client.addWorklog),
		deleteWorklog: async (connection, issue, id, estimate) => {
			await confirmWorklog(connection, client, issue, id);
			return client.deleteWorklog(connection, issue, id, estimate);
		},
		deleteIssue: confirmed(client.deleteIssue),
		transitionIssue: confirmed(client.transitionIssue),
		editIssue: confirmed(async (connection, issue, fields) => {
			await confirmFieldIssues(connection, client, fields);
			return client.editIssue(connection, issue, fields);
		}),
		createIssue: async (connection, fields) => {
			assertProjectKey(connection, projectKeyOf(fields?.project));
			await confirmFieldIssues(connection, client, fields);
			return client.createIssue(connection, fields);
		},
		getCreateMeta: async (connection, project, issueType) => {
			assertProjectKey(connection, project);
			return client.getCreateMeta(connection, project, issueType);
		},

		searchIssues: async (connection, jql, ...rest) => checkResults(connection, await client.searchIssues(connection, restrictJql(connection, jql), ...rest)),
		listQueues: async (connection, projectKey) => client.listQueues(connection, queueProject(connection, projectKey)),
		findQueue: async (connection, nameOrId, projectKey) => client.findQueue(connection, nameOrId, queueProject(connection, projectKey)),
		// A raw request names no project that could be checked.
		request: async (connection) => {
			throw refusal(`A raw Jira request cannot be checked against the allowed projects of connection "${label(connection)}" (${allowedText(connection)}).`);
		},
	};
}

// --- Tempo ---

// A worklog names its issue by key, by ID, or both; the issue must be in an allowed project.
async function confirmWorklogIssue(connection, jira, log) {
	const refs = [log?.issueKey, log?.issueId].filter(Boolean);
	if (!refs.length) throw refusal(`The issue of Tempo worklog ${log?.id ?? '(unknown)'} could not be confirmed, so it is refused on connection "${label(connection)}".`);
	for (const ref of refs) await jira.getIssueProject(connection, ref);
}

// A worklog on an issue of another project keeps its ID, issue, date, start and time, so that day totals
// stay right; its comment and work attributes are removed.
function redactWorklog(connection, log) {
	if (isAllowedKey(connection, log.issueKey)) return log;
	return { ...log, comment: '', attributes: {}, redacted: true };
}

function tempoRules(client, jira) {
	const readWorklog = async (connection, id) => {
		const log = await client.getWorklog(connection, id).catch((err) => { throw beforeRequest(err); });
		await confirmWorklogIssue(connection, jira, log);
		return log;
	};

	return {
		currentWorker: client.currentWorker,
		getAttributes: client.getAttributes,
		getIssueBrief: (connection, issue) => jira.getIssueBrief(connection, issue),
		getWorklog: readWorklog,
		searchWorklogs: async (connection, query) => {
			requireAllowedList(connection);
			return (await client.searchWorklogs(connection, query)).map((log) => redactWorklog(connection, log));
		},
		createWorklog: async (connection, log) => {
			await confirmWorklogIssue(connection, jira, log);
			return client.createWorklog(connection, log);
		},
		// The worklog's issue cannot change on update, so the stored worklog decides.
		updateWorklog: async (connection, id, log) => {
			await readWorklog(connection, id);
			return client.updateWorklog(connection, id, log);
		},
		deleteWorklog: async (connection, id) => {
			await readWorklog(connection, id);
			return client.deleteWorklog(connection, id);
		},
	};
}

// The exports of a client that have no rule; empty for every client the guard covers.
export function unguardedExports(client, { tempo = false } = {}) {
	const known = tempo ? tempoRules(client, {}) : rules(client);
	return Object.keys(client).filter((name) => typeof client[name] === 'function' && !known[name]);
}

function wrap(client, known) {
	const wrapped = {};
	for (const name of Object.keys(client)) {
		if (typeof client[name] !== 'function') continue;
		wrapped[name] = known[name] ?? (async () => {
			throw refusal(`${name} has no project check, so it is refused while projects are restricted.`);
		});
	}
	return Object.freeze(wrapped);
}

const guarded = new WeakMap();

export function guardClient(client) {
	if (!guarded.has(client)) guarded.set(client, wrap(client, rules(client)));
	return guarded.get(client);
}

// `jira` is the guarded Jira client of the same connection, which confirms each issue's project.
export function guardTempo(client, jira) {
	return wrap(client, tempoRules(client, jira));
}
