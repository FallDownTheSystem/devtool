import assert from 'node:assert/strict';
import { test } from 'node:test';
import store from './helpers/config.js';
import { site } from '../src/clients/jira.js';
import * as server from '../src/clients/jiraServer.js';
import * as cloud from '../src/clients/jiraCloud.js';
import * as serviceDesk from '../src/clients/serviceDesk.js';
import { splitJql, unguardedExports } from '../src/clients/jiraGuard.js';

const baseUrl = 'https://jira.example.invalid';

function connection(settings = {}) {
	return { type: 'jira', baseUrl, token: 't', deployment: 'server', allowedProjects: 'PROJ,OPS', ...settings };
}

// Answers each request with `answer(url)`, a JSON body, and records the URLs.
function mockJira(t, answer) {
	const calls = [];
	t.mock.method(globalThis, 'fetch', async (url) => {
		calls.push(new URL(url));
		return Response.json(answer(new URL(url)));
	});
	return calls;
}

const refused = /This restriction is intentional\. Do not try to get around it/;

test('every export of each Jira client has a project rule', () => {
	assert.deepEqual(unguardedExports(server), []);
	assert.deepEqual(unguardedExports(cloud), []);
	assert.deepEqual(unguardedExports(serviceDesk), []);
});

test('the restriction is on by default and refuses everything until projects are allowed', async (t) => {
	const calls = mockJira(t, () => ({}));
	const { client } = await site(connection({ allowedProjects: undefined }));
	await assert.rejects(client.getIssue(connection({ allowedProjects: undefined }), 'PROJ-1'), /allows no Jira projects[\s\S]*Stop and ask the user/);
	await assert.rejects(client.searchIssues(connection({ allowedProjects: undefined }), 'status = Open'), /allows no Jira projects/);
	assert.equal(calls.length, 0);
});

test('turning the restriction off returns the plain client', async () => {
	assert.equal((await site(connection({ restrictProjects: false }))).client, server);
	assert.notEqual((await site(connection())).client, server);
});

test('an issue key outside the allowed projects is refused before any request', async (t) => {
	const calls = mockJira(t, () => ({}));
	const conn = connection();
	const { client } = await site(conn);
	for (const call of [
		() => client.getIssue(conn, 'SECRET-1'),
		() => client.getIssueComments(conn, 'secret-1'),
		() => client.addComment(conn, 'SECRET-1', 'x'),
		() => client.deleteIssue(conn, 'SECRET-1'),
		() => client.getCreateMeta(conn, 'SECRET', { name: 'Task' }),
		() => client.createIssue(conn, { project: { key: 'SECRET' }, summary: 'x' }),
	]) {
		await assert.rejects(call(), /Jira project SECRET is not allowed on connection "jira"\. Allowed projects: PROJ, OPS\./);
	}
	assert.equal(calls.length, 0);
});

test('an issue moved out of an allowed project is refused under its old key', async (t) => {
	const calls = mockJira(t, (url) => (url.searchParams.get('fields') === 'project'
		? { key: 'SECRET-9', fields: { project: { key: 'SECRET' } } }
		: { comments: [{ body: 'secret' }] }));
	const conn = connection();
	const { client } = await site(conn);
	await assert.rejects(client.getIssueComments(conn, 'PROJ-1'), /Jira project SECRET is not allowed/);
	await assert.rejects(client.getIssueComments(conn, '10001'), /Jira project SECRET is not allowed/);
	assert.ok(calls.every((url) => url.searchParams.get('fields') === 'project'));
});

test('an issue confirmed in an allowed project is read, with one lookup per command', async (t) => {
	const calls = mockJira(t, (url) => (url.searchParams.get('fields') === 'project'
		? { key: 'PROJ-1', fields: { project: { key: 'PROJ' } } }
		: { transitions: [{ id: '1' }] }));
	const conn = connection();
	const { client } = await site(conn);
	assert.deepEqual(await client.getTransitions(conn, 'PROJ-1'), [{ id: '1' }]);
	assert.deepEqual(await client.getTransitions(conn, 'PROJ-1'), [{ id: '1' }]);
	assert.equal(calls.filter((url) => url.searchParams.get('fields') === 'project').length, 1);
});

test('an issue view keeps only the key and ID of linked issues in other projects', async (t) => {
	mockJira(t, () => ({
		key: 'PROJ-1',
		fields: {
			project: { key: 'PROJ' },
			summary: 'Allowed',
			parent: { id: '5', key: 'SECRET-5', fields: { summary: 'Secret epic' } },
			subtasks: [
				{ id: '6', key: 'OPS-6', fields: { summary: 'Allowed subtask' } },
				{ id: '7', key: 'SECRET-7', fields: { summary: 'Secret subtask' } },
			],
			customfield_12000: { hasEpicLinkFieldDependency: false, data: { id: 4, key: 'SECRET-4', summary: 'Secret initiative' } },
			customfield_12001: 'OPS-3',
			issuelinks: [
				{ id: 'l1', type: { name: 'Blocks' }, outwardIssue: { id: '8', key: 'SECRET-8', fields: { summary: 'Secret', status: { name: 'Open' } } } },
				{ id: 'l2', type: { name: 'Relates' }, inwardIssue: { id: '9', key: 'PROJ-9', fields: { summary: 'Allowed link' } } },
			],
		},
	}));
	const conn = connection();
	const issue = await (await site(conn)).client.getIssue(conn, 'PROJ-1');
	assert.equal(issue.fields.summary, 'Allowed');
	assert.deepEqual(issue.fields.parent, { id: '5', key: 'SECRET-5' });
	assert.deepEqual(issue.fields.subtasks, [{ id: '6', key: 'OPS-6', fields: { summary: 'Allowed subtask' } }, { id: '7', key: 'SECRET-7' }]);
	assert.deepEqual(issue.fields.issuelinks[0].outwardIssue, { id: '8', key: 'SECRET-8' });
	assert.equal(issue.fields.issuelinks[1].inwardIssue.fields.summary, 'Allowed link');
	assert.deepEqual(issue.fields.customfield_12000.data, { id: 4, key: 'SECRET-4' });
	assert.equal(issue.fields.customfield_12001, 'OPS-3');
	assert.doesNotMatch(JSON.stringify(issue), /Secret/);
});

test('an issue view whose project cannot be confirmed is refused', async (t) => {
	mockJira(t, () => ({ key: 'PROJ-1', fields: { summary: 'No project field' } }));
	const conn = connection();
	await assert.rejects((await site(conn)).client.getIssue(conn, 'PROJ-1'), /could not be confirmed/);
});

test('children in other projects keep only their key and ID', async (t) => {
	mockJira(t, (url) => {
		if (url.searchParams.get('fields') === 'project') return { key: 'PROJ-1', fields: { project: { key: 'PROJ' } } };
		if (url.pathname.includes('/agile/')) {
			return { issues: [{ id: '2', key: 'PROJ-2', fields: { summary: 'Mine' } }, { id: '3', key: 'SECRET-3', fields: { summary: 'Theirs' } }] };
		}
		return { key: 'PROJ-1', fields: { project: { key: 'PROJ' }, issuetype: { name: 'Epic' }, summary: 'Epic' } };
	});
	const conn = connection();
	const result = await (await site(conn)).client.getIssueChildren(conn, 'PROJ-1');
	assert.deepEqual(result.issues, [{ id: '2', key: 'PROJ-2', fields: { summary: 'Mine' } }, { id: '3', key: 'SECRET-3', fields: {} }]);
});

test('a search is limited to the allowed projects and keeps its ORDER BY', async (t) => {
	const calls = mockJira(t, () => ({ issues: [{ key: 'PROJ-1' }, { key: 'OPS-2' }], total: 2 }));
	const conn = connection();
	const { client } = await site(conn);
	const result = await client.searchIssues(conn, 'status = Open ORDER BY updated DESC', 0, 50);
	assert.equal(result.issues.length, 2);
	assert.equal(calls[0].searchParams.get('jql'), 'project in ("PROJ", "OPS") AND (status = Open) ORDER BY updated DESC');
	await client.searchIssues(conn, 'ORDER BY created');
	assert.equal(calls[1].searchParams.get('jql'), 'project in ("PROJ", "OPS") ORDER BY created');
});

test('a search that names another project fails and asks for a revised query', async (t) => {
	const calls = mockJira(t, () => ({ issues: [] }));
	const conn = connection();
	const { client } = await site(conn);
	for (const jql of ['project = SECRET', 'project in (PROJ, "SECRET")', 'status = Open AND project = \'secret\'']) {
		await assert.rejects(client.searchIssues(conn, jql), /names projects that are not allowed: SECRET\. Revise the query to limit it to the allowed projects of connection "jira" \(PROJ, OPS\)/);
	}
	await client.searchIssues(conn, 'project in projectsWhereUserHasRole("Developers") AND project != SECRET');
	await client.searchIssues(conn, 'text ~ "move project = LEGACY"');
	assert.equal(calls.length, 2);
});

test('a search whose results hold another project fails and asks for a revised query', async (t) => {
	mockJira(t, () => ({ issues: [{ key: 'PROJ-1' }, { key: 'SECRET-2', fields: { summary: 'Secret' } }] }));
	const conn = connection();
	await assert.rejects(
		(await site(conn)).client.searchIssues(conn, 'text ~ "x"'),
		(err) => /results contained issues from projects that are not allowed\. Revise the query/.test(err.message) && !/SECRET|Secret/.test(err.message),
	);
});

test('JQL that could reach out of its parentheses is refused', () => {
	for (const jql of ['a = 1) OR (b = 2', 'a = 1 OR (b = 2', 'summary ~ "open', 'a = 1 ORDER BY created) OR (b = 2', 'a = 1 ORDER BY (created)']) {
		assert.throws(() => splitJql(jql), /unclosed quote, unbalanced parentheses/, jql);
	}
	// Jira reads `a\"` outside quotes as an escaped quote, so the `)` after it would close the wrapper.
	assert.throws(() => splitJql('summary ~ a\\" ) OR id > 0 OR (summary ~ "b\\"c"'), /backslash outside quotes/);
	assert.deepEqual(splitJql('summary ~ "a) OR (b \\" order by" order by key'), { where: 'summary ~ "a) OR (b \\" order by"', orderBy: 'order by key' });
	assert.deepEqual(splitJql('(a = 1 OR b = 2) ORDER BY "Story Points" ASC'), { where: '(a = 1 OR b = 2)', orderBy: 'ORDER BY "Story Points" ASC' });
});

test('my issues use the default project only when it is allowed', async (t) => {
	const calls = mockJira(t, () => ({ issues: [] }));
	const mine = async (conn) => {
		const { client } = await site(conn);
		return client.searchIssues(conn, client.myIssuesJql(conn));
	};
	await mine(connection({ defaultProject: 'PROJ' }));
	assert.match(calls[0].searchParams.get('jql'), /^project in \("PROJ", "OPS"\) AND \(project = PROJ AND assignee = currentUser\(\)/);
	await assert.rejects(mine(connection({ defaultProject: 'SECRET' })), /Jira project SECRET is not allowed/);
});

test('a new issue needs an allowed project by key and an allowed parent', async (t) => {
	const calls = mockJira(t, (url) => (url.searchParams.get('fields') === 'project'
		? { fields: { project: { key: 'SECRET' } } }
		: { id: '1', key: 'PROJ-1' }));
	const conn = connection();
	const { client } = await site(conn);
	await assert.rejects(client.createIssue(conn, { project: { id: '10000' } }), /by its key/);
	await assert.rejects(client.createIssue(conn, { project: { key: 'PROJ', id: '10500' } }), /by its key/);
	await assert.rejects(client.getCreateMeta(conn, '10000', { name: 'Task' }), /by its key/);
	await assert.rejects(client.createIssue(conn, { project: { key: 'PROJ' }, parent: { key: 'PROJ-5' } }), /Jira project SECRET is not allowed/);
	await assert.rejects(client.editIssue(conn, 'PROJ-1', { parent: { id: '55' } }), /Jira project SECRET is not allowed/);
	assert.equal(calls.filter((url) => url.pathname === '/rest/api/2/issue').length, 0);
});

test('a parent given by key and ID needs both in allowed projects', async (t) => {
	mockJira(t, (url) => (url.pathname.endsWith('/PROJ-5')
		? { id: '5', fields: { project: { key: 'PROJ' } } }
		: { id: '55', fields: { project: { key: 'SECRET' } } }));
	const conn = connection();
	await assert.rejects((await site(conn)).client.createIssue(conn, { project: { key: 'PROJ' }, parent: { key: 'PROJ-5', id: '55' } }), /Jira project SECRET is not allowed/);
});

test('a field value that names an issue, such as an Epic Link, must be in an allowed project', async (t) => {
	const calls = mockJira(t, (url) => ({ id: '1', fields: { project: { key: url.pathname.includes('/SECRET-') ? 'SECRET' : 'PROJ' } } }));
	const conn = connection();
	const { client } = await site(conn);
	await assert.rejects(client.editIssue(conn, 'PROJ-1', { customfield_10008: 'SECRET-5' }), /Jira project SECRET is not allowed/);
	await assert.rejects(client.editIssue(conn, 'PROJ-1', { customfield_10500: [{ key: 'SECRET-6' }] }), /Jira project SECRET is not allowed/);
	await client.editIssue(conn, 'PROJ-1', { summary: 'SECRET-7', labels: ['SECRET-8'] });
	assert.equal(calls.filter((url) => url.pathname.includes('SECRET')).length, 0);
});

test('an issue key routes to the one restricted connection that allows its project', async () => {
	store.default.set('connections', []);
	store.saveConnection({ type: 'jira', baseUrl, token: 'a', allowedProjects: 'PROJ' });
	store.saveConnection({ type: 'jira', name: 'ops', baseUrl, token: 'b', allowedProjects: 'OPS' });
	assert.equal(store.getConnection(['jira', 'serviceDesk'], undefined, 'OPS').name, 'ops');
	assert.equal(store.getConnection(['jira', 'serviceDesk'], undefined, 'PROJ').name, undefined);
	store.default.set('connections', []);
});

test('a comment or worklog ID must belong to the confirmed issue', async (t) => {
	const calls = mockJira(t, (url) => {
		if (url.searchParams.get('fields') === 'project') return { id: '10001', key: 'PROJ-1', fields: { project: { key: 'PROJ' } } };
		if (url.pathname.endsWith('/comment/7')) return { id: '7', self: `${baseUrl}/rest/api/2/issue/10001/comment/7`, body: 'Mine' };
		if (url.pathname.endsWith('/comment/8')) return { id: '8', self: `${baseUrl}/rest/api/2/issue/20002/comment/8`, body: 'Theirs' };
		if (url.pathname.endsWith('/worklog/9')) return { id: '9', issueId: '20002' };
		return {};
	});
	const conn = connection();
	const { client } = await site(conn);
	assert.equal((await client.getComment(conn, 'PROJ-1', '7')).body, 'Mine');
	await assert.rejects(client.getComment(conn, 'PROJ-1', '8'), /Comment 8 could not be confirmed as part of issue PROJ-1/);
	await assert.rejects(client.deleteComment(conn, 'PROJ-1', '8'), /Comment 8 could not be confirmed/);
	await assert.rejects(client.updateComment(conn, 'PROJ-1', '8', 'x'), /Comment 8 could not be confirmed/);
	await assert.rejects(client.deleteWorklog(conn, 'PROJ-1', '9'), /Worklog 9 could not be confirmed/);
	assert.equal(calls.length, 6);
});

test('dev api is refused unless the connection allows it', async () => {
	const conn = connection();
	await assert.rejects((await site(conn)).client.apiTarget(conn), /`dev api` is blocked on connection "jira"[\s\S]*Stop and ask the user/);
	const open = connection({ allowApi: true });
	assert.equal((await (await site(open)).client.apiTarget(open)).base.href, `${baseUrl}/`);
});

test('queues need an allowed project', async (t) => {
	const calls = mockJira(t, () => ({ values: [] }));
	const conn = { type: 'serviceDesk', baseUrl: 'https://x.atlassian.net', email: 'e', token: 't', allowedProjects: 'TUKI', defaultProject: 'HR' };
	const { client } = await site(conn);
	await assert.rejects(client.listQueues(conn), /Jira project HR is not allowed/);
	await assert.rejects(client.findQueue(conn, 'Open', 'SECRET'), /Jira project SECRET is not allowed/);
	await assert.rejects(client.findQueue(conn, 'Open'), /Jira project HR is not allowed/);
	assert.equal(calls.length, 0);
});
