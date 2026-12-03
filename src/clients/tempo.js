import { site } from './jira.js';
import { guardTempo } from './jiraGuard.js';
import { setting } from '../config/store.js';
import * as server from './tempoServer.js';
import * as cloud from './tempoCloud.js';

// The Tempo client of a Jira connection's site: the Timesheets plugin API on Server/Data Center, or
// api.tempo.io with its own token on Cloud. Both read and write worklogs in one shape (see tempoServer.js).
// With restricted projects, worklogs reach only the allowed projects, as the Jira client does.
export async function tempo(connection) {
	const s = await site(connection);
	const client = s.cloud ? cloud : server;
	return { cloud: s.cloud, client: setting(connection, 'restrictProjects') ? guardTempo(client, s.client) : client };
}
