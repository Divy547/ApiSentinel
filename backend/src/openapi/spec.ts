// The OpenAPI description of the API a script may call with an API key. It is written by hand and
// served at GET /api/openapi.json; tests/openapi.test.ts runs real requests and checks every answer
// against these schemas, so the document cannot drift from what the API does.

type Schema = Record<string, unknown>;

const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
const response = (name: string): Schema => ({ $ref: `#/components/responses/${name}` });
const json = (schema: Schema, example?: unknown): Schema => ({
  'application/json': example === undefined ? { schema } : { schema, example },
});
const nullable = (schema: Schema): Schema => ({ oneOf: [schema, { type: 'null' }] });

const date = (description?: string): Schema => ({ type: 'string', format: 'date-time', ...(description ? { description } : {}) });
const id = (description?: string): Schema => ({ type: 'string', pattern: '^[0-9a-f]{24}$', ...(description ? { description } : {}) });
const stringMap = (description: string): Schema => ({ type: 'object', additionalProperties: { type: 'string' }, description });

const idParam = (what: string): Schema => ({
  name: 'id', in: 'path', required: true, description: `The ${what} id.`, schema: id(),
});
const rangeParam: Schema = {
  name: 'range', in: 'query', description: 'The period to cover. 24h and 7d are hourly, 30d is daily.',
  schema: { type: 'string', enum: ['24h', '7d', '30d'], default: '24h' },
};

/** The fields of a monitor a client may set. Anything else in a request body, such as userId, is ignored. */
const monitorInputProperties: Record<string, Schema> = {
  name: { type: 'string', description: 'A label for the monitor.' },
  method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'DELETE'] },
  url: { type: 'string', description: 'The address to check. Must start with http:// or https://. Addresses on private networks and localhost are refused.' },
  headers: {
    type: 'object',
    additionalProperties: { type: 'string' },
    description:
      'Request headers to send, at most 20. Values are stored encrypted and every response shows them as `********`. ' +
      'On update, send `********` for a name to keep its saved value; a name you leave out is deleted.',
  },
  queryParams: stringMap('Query string parameters added to the URL. Stored as plain text: do not put secrets here.'),
  body: { description: 'The request body: any JSON value. Stored as plain text: do not put secrets here.' },
  timeOutMs: { type: 'integer', minimum: 1, default: 10000, description: 'Give up after this many milliseconds. At most 30000 is used.' },
  rules: ref('Rules'),
  intervalMin: { type: 'integer', enum: [1, 5, 15, 30], default: 5, description: 'Minutes between checks.' },
  failuresToOpen: { type: 'integer', minimum: 1, maximum: 10, default: 3, description: 'Failed checks in a row that open an incident.' },
  successesToClose: { type: 'integer', minimum: 1, maximum: 10, default: 2, description: 'Good checks in a row that close an incident.' },
  alertsEnabled: { type: 'boolean', default: true, description: 'Send alerts for this monitor.' },
  sslWarnings: {
    type: 'boolean', default: true,
    description: 'For https addresses: warn on the alert channels when the certificate has 14, 7, 3 and 1 days left (once each).',
  },
  alertChannelIds: {
    oneOf: [{ type: 'array', items: id(), maxItems: 20 }, { type: 'null' }],
    description: 'Alert channels (their ids are shown in the dashboard) to use. null or absent means every enabled channel.',
  },
};

const monitorProperties: Record<string, Schema> = {
  _id: id(),
  userId: id('The owner.'),
  ...monitorInputProperties,
  alertChannelIds: { type: 'array', items: id() },
  paused: { type: 'boolean', description: 'A paused monitor keeps its history but is not checked.' },
  sslExpiresAt: { ...date('When the HTTPS certificate of the address expires, as seen on the latest check. Absent for http addresses and before the first check.'), readOnly: true },
  createdAt: date(),
  updatedAt: date(),
  __v: { type: 'integer', description: 'Internal revision counter. Ignore it.' },
};
const monitorRequired = ['_id', 'userId', 'name', 'method', 'url', 'headers', 'queryParams', 'timeOutMs', 'intervalMin', 'failuresToOpen', 'successesToClose', 'alertsEnabled', 'paused', 'createdAt', 'updatedAt'];

const logProperties: Record<string, Schema> = {
  _id: id(),
  isUp: { type: 'boolean', description: 'Up means an answer with status 200-499 that passed the monitor\'s rules. 5xx, no answer, or a failed rule is down.' },
  statusCode: { type: 'integer', description: 'Absent when there was no answer at all.' },
  responseTime: { type: 'number', description: 'Milliseconds.' },
  error: { type: 'string', description: 'Why the check was down, for example "HTTP 503" or a network error.' },
  failures: {
    type: 'array',
    description: 'The response rules that failed. The response body is never stored.',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['rule', 'expected', 'actual', 'message'],
      properties: { rule: { type: 'string' }, expected: { type: 'string' }, actual: { type: 'string' }, message: { type: 'string' } },
    },
  },
  checkedAt: date(),
  __v: { type: 'integer', description: 'Internal revision counter. Ignore it.' },
};

const statsProperties: Record<string, Schema> = {
  checks: { type: 'integer' },
  failures: { type: 'integer' },
  uptimePct: { ...nullable({ type: 'number' }), description: 'Percent of checks that were up. null when there were no checks.' },
  avgResponseMs: nullable({ type: 'number' }),
  p95ResponseMs: nullable({ type: 'number' }),
  maxResponseMs: nullable({ type: 'number' }),
};
const statsRequired = Object.keys(statsProperties);
const rangeProperties: Record<string, Schema> = {
  range: { type: 'string', enum: ['24h', '7d', '30d'] },
  from: date(),
  to: date(),
  resolution: { type: 'string', enum: ['hour', 'day'] },
};

const createExample = {
  name: 'Checkout API',
  method: 'GET',
  url: 'https://api.example.com/health',
  intervalMin: 5,
  rules: { expectedStatus: [200], maxResponseTimeMs: 1500, json: [{ path: 'status', mode: 'equals', value: 'ok' }] },
};

const maintenanceExample = {
  name: 'Database upgrade',
  startsAt: '2026-12-20T02:00:00Z',
  endsAt: '2026-12-20T03:00:00Z',
};

const standardErrors = { 401: response('Unauthorized'), 429: response('TooManyRequests') };
const writeErrors = { ...standardErrors, 403: response('Forbidden') };
const ok = (description: string, schema: Schema): Schema => ({ description, content: json(schema) });

const READ = 'Works with a read-only or a read-and-write key.';
const WRITE = 'Needs a read-and-write key.';

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'API Sentinel API',
    version: '1.0.0',
    description: [
      'Create and manage monitors, and read their checks, incidents and uptime, from a script.',
      '',
      '## Authentication',
      'Create a key on the **API keys** page of the dashboard. It is shown once, so save it. Send it with every request:',
      '',
      '    Authorization: Bearer asn_...',
      '',
      '- A **read-only** key can use `GET` requests only. A **read-and-write** key can also create, change, pause and delete monitors.',
      '- A key sees only the monitors of the account that created it.',
      '- A key can manage monitors, read checks, incidents and statistics, and manage maintenance windows. It cannot manage the account, alert channels, settings, the status page or other keys; that needs the dashboard.',
      '- Each key may make 60 requests a minute; more get `429`. An address that sends many wrong keys is blocked for 15 minutes.',
      '- Revoking a key on the dashboard stops it at once.',
      '',
      '## Example',
      '',
      '    curl -X POST "$BASE_URL/api/configs" \\',
      '      -H "Authorization: Bearer $API_SENTINEL_KEY" \\',
      '      -H "Content-Type: application/json" \\',
      `      -d '${JSON.stringify(createExample)}'`,
      '',
      '## Errors',
      'Errors are JSON: `{ "message": "..." }`. `400` means the request was invalid, `401` a missing or wrong key, `403` a read-only key used for a change (or a limit reached), `404` something that does not exist or is not yours, `429` too many requests.',
    ].join('\n'),
  },
  servers: [{ url: '/', description: 'This server' }],
  tags: [
    { name: 'Monitors', description: 'What is checked, and how often.' },
    { name: 'Checks', description: 'The result of each check.' },
    { name: 'Incidents', description: 'Outages: opened after several failed checks in a row, closed after several good ones.' },
    { name: 'Statistics', description: 'Uptime and response times over time.' },
    { name: 'Maintenance', description: 'Planned periods in which down alerts are held back.' },
    { name: 'System' },
  ],
  security: [{ ApiKey: [] }],
  paths: {
    '/health': {
      get: {
        tags: ['System'], operationId: 'getHealth', summary: 'Check that the service is running', security: [],
        description: 'No key needed. Always answers 200 while the process is up; `db` tells whether the database is reachable.',
        responses: {
          200: ok('The service is up.', {
            type: 'object', additionalProperties: false, required: ['status', 'db', 'uptimeSec'],
            properties: { status: { const: 'ok' }, db: { type: 'string', enum: ['up', 'down'] }, uptimeSec: { type: 'integer' } },
          }),
        },
      },
    },
    '/api/configs': {
      get: {
        tags: ['Monitors'], operationId: 'listMonitors', summary: 'List monitors', description: `Newest first. ${READ}`,
        responses: { 200: ok('The account\'s monitors.', { type: 'array', items: ref('Monitor') }), ...standardErrors },
      },
      post: {
        tags: ['Monitors'], operationId: 'createMonitor', summary: 'Create a monitor',
        description: `The first check runs within one interval. An account may have 10 monitors. ${WRITE}`,
        requestBody: { required: true, content: json(ref('MonitorInput'), createExample) },
        responses: {
          201: ok('The new monitor.', ref('Monitor')),
          400: response('BadRequest'),
          ...writeErrors,
        },
      },
    },
    '/api/configs/import': {
      post: {
        tags: ['Monitors'], operationId: 'importMonitors', summary: 'Import monitors from Postman or OpenAPI',
        description:
          'Creates monitors from a **Postman collection** (v2.x) or an **OpenAPI 3 / Swagger 2** file, in JSON or YAML. ' +
          'Send the file\'s content as text in `source` (or a JSON object). Use `dryRun: true` to see what would be created first. ' +
          'Only GET requests are imported unless you set `includeUnsafeMethods`: a monitor sends its request on every check, so importing a DELETE would run it every few minutes. ' +
          'What cannot become a monitor (unsupported method, a `{{variable}}` or path parameter without a value, a body that is not raw text or JSON, requests you already monitor, ' +
          'anything past the limit of 10 monitors) is listed in `skipped` with the reason. ' +
          'Postman bearer, basic and API-key authentication is carried over, encrypted like any header; OpenAPI files carry none, so those monitors need their headers added afterwards. ' +
          `The request may be up to 1 MB. ${WRITE}`,
        requestBody: { required: true, content: json(ref('ImportRequest'), { source: '{"info":{"name":"My API","schema":"https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},"item":[{"name":"Health","request":{"method":"GET","url":"https://api.example.com/health"}}]}', dryRun: true }) },
        responses: {
          200: ok('Dry run: what would be created. Nothing was.', ref('ImportResult')),
          201: ok('The monitors that were created.', ref('ImportResult')),
          400: response('BadRequest'),
          413: { description: 'The request is larger than 1 MB.', content: json(ref('Error')) },
          ...writeErrors,
        },
      },
    },
    '/api/configs/with-status': {
      get: {
        tags: ['Monitors'], operationId: 'listMonitorsWithStatus', summary: 'List monitors with their latest check',
        description: `Each monitor has a \`latest\` field with its most recent check; it is absent for a monitor that was never checked. ${READ}`,
        responses: { 200: ok('The account\'s monitors.', { type: 'array', items: ref('MonitorWithStatus') }), ...standardErrors },
      },
    },
    '/api/configs/{id}': {
      parameters: [idParam('monitor')],
      get: {
        tags: ['Monitors'], operationId: 'getMonitor', summary: 'Get a monitor', description: READ,
        responses: { 200: ok('The monitor.', ref('Monitor')), 404: response('NotFound'), ...standardErrors },
      },
      put: {
        tags: ['Monitors'], operationId: 'updateMonitor', summary: 'Change a monitor',
        description: `Only the fields you send change. \`rules: {}\` clears the response rules. Use the pause and resume endpoints to stop or restart checks. ${WRITE}`,
        requestBody: { required: true, content: json(ref('MonitorUpdate'), { intervalMin: 15 }) },
        responses: { 200: ok('The updated monitor.', ref('Monitor')), 400: response('BadRequest'), 404: response('NotFound'), ...writeErrors },
      },
      delete: {
        tags: ['Monitors'], operationId: 'deleteMonitor', summary: 'Delete a monitor',
        description: `Deletes the monitor with its checks and incidents, for good. ${WRITE}`,
        responses: {
          200: ok('Deleted.', { type: 'object', additionalProperties: false, required: ['message', 'id'], properties: { message: { const: 'Deleted' }, id: id() } }),
          404: response('NotFound'), ...writeErrors,
        },
      },
    },
    '/api/configs/{id}/pause': {
      parameters: [idParam('monitor')],
      post: {
        tags: ['Monitors'], operationId: 'pauseMonitor', summary: 'Pause a monitor',
        description: `Stops the checks and keeps the history. An open incident stays open. ${WRITE}`,
        responses: { 200: ok('The monitor, now paused.', ref('Monitor')), 404: response('NotFound'), ...writeErrors },
      },
    },
    '/api/configs/{id}/resume': {
      parameters: [idParam('monitor')],
      post: {
        tags: ['Monitors'], operationId: 'resumeMonitor', summary: 'Resume a monitor', description: WRITE,
        responses: { 200: ok('The monitor, checked again from now on.', ref('Monitor')), 404: response('NotFound'), ...writeErrors },
      },
    },
    '/api/configs/{id}/test-alert': {
      parameters: [idParam('monitor')],
      post: {
        tags: ['Monitors'], operationId: 'sendTestAlert', summary: 'Send a test alert',
        description: `Sends a test message to every alert channel this monitor uses. This reaches real services (email, Discord, Slack, webhooks), so it is limited to 10 a minute. ${WRITE}`,
        responses: {
          200: ok('What happened on each channel.', {
            type: 'object', additionalProperties: false, required: ['results'],
            properties: {
              results: {
                type: 'array',
                items: {
                  type: 'object', required: ['channelId', 'channelName', 'channelType', 'status'],
                  properties: {
                    channelId: id(), channelName: { type: 'string' },
                    channelType: { type: 'string', enum: ['email', 'discord', 'slack', 'webhook'] },
                    status: { type: 'string', enum: ['sent', 'failed', 'skipped', 'pending', 'gone'] },
                    error: { type: 'string' },
                  },
                },
              },
            },
          }),
          400: response('BadRequest'), 404: response('NotFound'), ...writeErrors,
        },
      },
    },
    '/api/monitor/logs': {
      get: {
        tags: ['Checks'], operationId: 'listChecks', summary: 'List the checks of a monitor',
        description: `Newest first, in pages. To get the next page, pass the \`nextCursor\` of the last one as \`before\`. ${READ}`,
        parameters: [
          { name: 'apiConfigId', in: 'query', required: true, description: 'The monitor.', schema: id() },
          { name: 'limit', in: 'query', description: 'Checks per page, at most 200.', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } },
          { name: 'before', in: 'query', description: 'The `nextCursor` of the previous page.', schema: { type: 'string' } },
          { name: 'status', in: 'query', description: 'Only up or only down checks.', schema: { type: 'string', enum: ['up', 'down'] } },
          { name: 'from', in: 'query', description: 'Only checks at or after this time.', schema: date() },
          { name: 'to', in: 'query', description: 'Only checks at or before this time.', schema: date() },
          { name: 'minResponseMs', in: 'query', description: 'Only checks slower than this.', schema: { type: 'number', minimum: 0 } },
          { name: 'maxResponseMs', in: 'query', description: 'Only checks no slower than this.', schema: { type: 'number', minimum: 0 } },
          { name: 'q', in: 'query', description: 'Only checks whose error text contains this (at most 100 characters, case ignored).', schema: { type: 'string', maxLength: 100 } },
        ],
        responses: { 200: ok('A page of checks.', ref('CheckPage')), 400: response('BadRequest'), 404: response('NotFound'), ...standardErrors },
      },
    },
    '/api/incidents': {
      get: {
        tags: ['Incidents'], operationId: 'listIncidents', summary: 'List incidents', description: `Newest first. ${READ}`,
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['open', 'resolved'] } },
          { name: 'apiConfigId', in: 'query', description: 'Only this monitor\'s incidents.', schema: id() },
          { name: 'limit', in: 'query', description: 'At most 200.', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } },
        ],
        responses: { 200: ok('The incidents, without their timelines.', { type: 'array', items: ref('Incident') }), 400: response('BadRequest'), ...standardErrors },
      },
    },
    '/api/incidents/{id}': {
      parameters: [idParam('incident')],
      get: {
        tags: ['Incidents'], operationId: 'getIncident', summary: 'Get an incident',
        description: `With its timeline, the checks made during it (the latest 200) and the alerts sent. ${READ}`,
        responses: { 200: ok('The incident.', ref('IncidentDetail')), 404: response('NotFound'), ...standardErrors },
      },
    },
    '/api/maintenance': {
      get: {
        tags: ['Maintenance'], operationId: 'listMaintenanceWindows', summary: 'List maintenance windows',
        description: `Upcoming, active and recently ended windows, latest start first. Ended windows are removed after 30 days. ${READ}`,
        responses: { 200: ok('The account\'s windows.', { type: 'array', items: ref('MaintenanceWindow') }), ...standardErrors },
      },
      post: {
        tags: ['Maintenance'], operationId: 'createMaintenanceWindow', summary: 'Open a maintenance window',
        description:
          'While a window covers a monitor, an outage still opens an incident and is recorded, but its **down** alert is held back. ' +
          'If the outage is still going on when the window ends (or when it is cancelled), the alert is sent then. ' +
          'An outage that is over by then is never alerted. Recovery alerts, test alerts and certificate warnings are not affected. ' +
          `At most 20 windows that are upcoming or active, each at most 7 days. ${WRITE}`,
        requestBody: { required: true, content: json(ref('MaintenanceWindowInput'), maintenanceExample) },
        responses: { 201: ok('The new window.', ref('MaintenanceWindow')), 400: response('BadRequest'), ...writeErrors },
      },
    },
    '/api/maintenance/{id}': {
      parameters: [idParam('maintenance window')],
      put: {
        tags: ['Maintenance'], operationId: 'updateMaintenanceWindow', summary: 'Change a maintenance window',
        description: `Only the fields you send change. Use it to extend a window or to move its end. An ended window cannot be changed. ${WRITE}`,
        requestBody: { required: true, content: json(ref('MaintenanceWindowUpdate'), { endsAt: '2026-12-20T04:00:00Z' }) },
        responses: { 200: ok('The updated window.', ref('MaintenanceWindow')), 400: response('BadRequest'), 404: response('NotFound'), ...writeErrors },
      },
      delete: {
        tags: ['Maintenance'], operationId: 'deleteMaintenanceWindow', summary: 'Cancel a maintenance window',
        description: `Alerts that the window was holding back are sent within a minute. ${WRITE}`,
        responses: {
          200: ok('Deleted.', { type: 'object', additionalProperties: false, required: ['message', 'id'], properties: { message: { const: 'Deleted' }, id: id() } }),
          404: response('NotFound'), ...writeErrors,
        },
      },
    },
    '/api/stats/overview': {
      get: {
        tags: ['Statistics'], operationId: 'getOverview', summary: 'Uptime of all monitors',
        description: `Figures for every monitor and for all together. ${READ}`,
        parameters: [rangeParam],
        responses: { 200: ok('The overview.', ref('Overview')), 400: response('BadRequest'), ...standardErrors },
      },
    },
    '/api/stats/monitors/{id}': {
      parameters: [idParam('monitor')],
      get: {
        tags: ['Statistics'], operationId: 'getMonitorStats', summary: 'Uptime of one monitor', description: READ,
        parameters: [rangeParam],
        responses: { 200: ok('The monitor\'s history.', ref('MonitorHistory')), 400: response('BadRequest'), 404: response('NotFound'), ...standardErrors },
      },
    },
  },
  components: {
    securitySchemes: {
      ApiKey: { type: 'http', scheme: 'bearer', description: 'An API key from the dashboard: `asn_` followed by 43 characters.' },
    },
    responses: {
      BadRequest: { description: 'The request is invalid.', content: json(ref('Error'), { message: 'rules.maxResponseTimeMs: Maximum response time must be a whole number' }) },
      Unauthorized: { description: 'The key is missing, wrong or revoked.', content: json(ref('Error'), { message: 'Invalid API key' }) },
      Forbidden: { description: 'The key is read-only, or a limit was reached.', content: json(ref('Error'), { message: 'This API key is read-only' }) },
      NotFound: { description: 'It does not exist, or it belongs to another account.', content: json(ref('Error'), { message: 'Config not found' }) },
      TooManyRequests: { description: 'Too many requests. Wait and try again; see the `RateLimit-*` headers.', content: json(ref('Error')) },
    },
    schemas: {
      Error: { type: 'object', additionalProperties: false, required: ['message'], properties: { message: { type: 'string' } } },
      Rules: {
        type: 'object', additionalProperties: false,
        description:
          'What a good answer looks like. A check that breaks any rule is down. Without `expectedStatus`, any status from 200 to 499 is up. ' +
          'Rules that need the body fail when the body is not JSON or was cut off (only the first 256 KB is read).',
        properties: {
          expectedStatus: { type: 'array', items: { type: 'integer', minimum: 100, maximum: 599 }, maxItems: 10, description: 'Only these status codes are up.' },
          maxResponseTimeMs: { type: 'integer', minimum: 1, maximum: 60000, description: 'Slower than this is down.' },
          bodyContains: { type: 'string', maxLength: 200, description: 'The body must contain this text.' },
          json: { type: 'array', maxItems: 5, items: ref('JsonRule'), description: 'Checks on values in a JSON body.' },
        },
      },
      JsonRule: {
        type: 'object',
        required: ['path', 'mode'],
        properties: {
          path: { type: 'string', maxLength: 200, description: 'Where to look, such as `status` or `data.items[0].state`.' },
          mode: { type: 'string', enum: ['exists', 'equals'] },
          value: { description: 'With `equals`: the exact JSON value expected. Required then.' },
        },
      },
      MonitorInput: {
        type: 'object', required: ['name', 'method', 'url'],
        description: 'The fields to create a monitor with. Unknown fields are ignored.',
        properties: monitorInputProperties,
      },
      MonitorUpdate: {
        type: 'object', description: 'Any of the fields of a monitor. Unknown fields are ignored.', properties: monitorInputProperties,
      },
      Monitor: { type: 'object', additionalProperties: false, required: monitorRequired, properties: monitorProperties },
      MonitorWithStatus: {
        type: 'object', additionalProperties: false, required: monitorRequired,
        properties: { ...monitorProperties, latest: ref('Check') },
      },
      Check: {
        type: 'object', additionalProperties: false, required: ['_id', 'isUp', 'responseTime', 'checkedAt'],
        properties: { ...logProperties, apiConfigId: id('The monitor.'), slot: date('The scheduled time of the check.') },
      },
      CheckPage: {
        type: 'object', additionalProperties: false, required: ['logs', 'nextCursor', 'total'],
        properties: {
          logs: { type: 'array', items: ref('Check') },
          nextCursor: { ...nullable({ type: 'string' }), description: 'Pass as `before` for the next page. null on the last page.' },
          total: { type: 'integer', description: 'Everything the filters match, not only this page.' },
        },
      },
      Incident: {
        type: 'object', additionalProperties: false,
        required: ['id', 'apiConfigId', 'monitorName', 'monitorUrl', 'status', 'startedAt', 'openedAt', 'resolvedAt', 'durationMs', 'cause'],
        properties: {
          id: id(), apiConfigId: id('The monitor.'),
          monitorName: nullable({ type: 'string' }), monitorUrl: nullable({ type: 'string' }),
          status: { type: 'string', enum: ['open', 'resolved'] },
          startedAt: date('The first failed check after the last good one.'),
          openedAt: date('When enough checks had failed to open the incident.'),
          resolvedAt: { ...nullable(date()), description: 'The first good check of the recovery. null while open.' },
          durationMs: { type: 'integer', description: 'From startedAt to resolvedAt, or to now while open.' },
          cause: { type: 'string', description: 'Why the first check failed.' },
        },
      },
      IncidentDetail: {
        type: 'object', additionalProperties: false,
        required: ['id', 'apiConfigId', 'monitorName', 'monitorUrl', 'status', 'startedAt', 'openedAt', 'resolvedAt', 'durationMs', 'cause', 'events', 'failedChecks', 'totalChecks', 'checks', 'alerts'],
        properties: {
          id: id(), apiConfigId: id('The monitor.'),
          monitorName: nullable({ type: 'string' }), monitorUrl: nullable({ type: 'string' }),
          status: { type: 'string', enum: ['open', 'resolved'] },
          startedAt: date(), openedAt: date(), resolvedAt: nullable(date()),
          durationMs: { type: 'integer' }, cause: { type: 'string' },
          events: {
            type: 'array', description: 'The timeline, oldest first.',
            items: {
              type: 'object', additionalProperties: false, required: ['type', 'at', 'message'],
              properties: {
                type: { type: 'string', enum: ['first_failure', 'opened', 'alert_sent', 'alert_failed', 'alert_held', 'recovered'] },
                at: date(), message: { type: 'string' },
              },
            },
          },
          failedChecks: { type: 'integer' },
          totalChecks: { type: 'integer' },
          checks: { type: 'array', items: ref('IncidentCheck'), description: 'The latest 200 checks made during the incident, newest first.' },
          alerts: { type: 'array', items: ref('Delivery'), description: 'The alerts sent about this incident, oldest first.' },
        },
      },
      IncidentCheck: {
        type: 'object', additionalProperties: false, required: ['_id', 'isUp', 'responseTime', 'checkedAt'], properties: logProperties,
      },
      Delivery: {
        type: 'object', additionalProperties: false,
        required: ['id', 'kind', 'channelType', 'channelName', 'incidentId', 'status', 'attempts', 'error', 'createdAt', 'sentAt'],
        properties: {
          id: id(),
          kind: { type: 'string', enum: ['incident_opened', 'incident_resolved', 'test_alert'] },
          channelType: { type: 'string', enum: ['email', 'discord', 'slack', 'webhook'] },
          channelName: { type: 'string' },
          incidentId: nullable(id()),
          status: { type: 'string', enum: ['pending', 'sent', 'failed', 'skipped'] },
          attempts: { type: 'integer' },
          error: nullable({ type: 'string' }),
          createdAt: date(),
          sentAt: nullable(date()),
        },
      },
      ImportRequest: {
        type: 'object', required: ['source'],
        properties: {
          source: { description: 'The file: its text (JSON or YAML), or a JSON object.', oneOf: [{ type: 'string' }, { type: 'object' }] },
          format: { type: 'string', enum: ['auto', 'postman', 'openapi'], default: 'auto', description: 'Normally detected. A file of the other kind is refused.' },
          dryRun: { type: 'boolean', default: false },
          includeUnsafeMethods: { type: 'boolean', default: false, description: 'Also import POST, PUT and DELETE requests.' },
          intervalMin: { type: 'integer', enum: [1, 5, 15, 30], default: 5, description: 'Minutes between checks for every imported monitor.' },
          baseUrl: { type: 'string', description: 'OpenAPI only: used instead of the file\'s server address. Needed when the file has none, or a relative one.' },
        },
      },
      ImportResult: {
        type: 'object', additionalProperties: false, required: ['format', 'dryRun', 'monitors', 'skipped', 'warnings'],
        properties: {
          format: { type: 'string', enum: ['postman', 'openapi'] },
          dryRun: { type: 'boolean' },
          monitors: {
            type: 'array', description: 'Created, or with dryRun what would be created.',
            items: {
              type: 'object', additionalProperties: false, required: ['name', 'method', 'url'],
              properties: { id: { ...id('Absent on a dry run.') }, name: { type: 'string' }, method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'DELETE'] }, url: { type: 'string' } },
            },
          },
          skipped: {
            type: 'array',
            items: { type: 'object', additionalProperties: false, required: ['name', 'reason'], properties: { name: { type: 'string' }, reason: { type: 'string' } } },
          },
          warnings: { type: 'array', items: { type: 'string' }, description: 'Things to know about what was imported, for example that OpenAPI monitors carry no credentials.' },
        },
      },
      MaintenanceWindowInput: {
        type: 'object', required: ['name', 'endsAt'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 80, description: 'What is being done, for example "Database upgrade".' },
          startsAt: { ...date('Defaults to now.'), },
          endsAt: date('Must be in the future, and at most 7 days after the start.'),
          apiConfigIds: { type: 'array', items: id(), maxItems: 100, default: [], description: 'The monitors it covers. Empty or absent means every monitor of the account, including later ones.' },
        },
      },
      MaintenanceWindowUpdate: {
        type: 'object', description: 'Any of the fields of a window.',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 80 },
          startsAt: date(), endsAt: date(),
          apiConfigIds: { type: 'array', items: id(), maxItems: 100 },
        },
      },
      MaintenanceWindow: {
        type: 'object', additionalProperties: false, required: ['id', 'name', 'startsAt', 'endsAt', 'apiConfigIds', 'state', 'createdAt'],
        properties: {
          id: id(), name: { type: 'string' }, startsAt: date(), endsAt: date(),
          apiConfigIds: { type: 'array', items: id(), description: 'Empty means every monitor.' },
          state: { type: 'string', enum: ['upcoming', 'active', 'ended'] },
          createdAt: date(),
        },
      },
      Stats: { type: 'object', additionalProperties: false, required: statsRequired, properties: statsProperties },
      HistoryPoint: {
        type: 'object', additionalProperties: false, required: ['at', ...statsRequired],
        properties: { at: date('Start of the hour or day, UTC.'), ...statsProperties },
      },
      Overview: {
        type: 'object', additionalProperties: false, required: ['range', 'from', 'to', 'resolution', 'totals', 'monitors', 'points'],
        properties: {
          ...rangeProperties,
          totals: { ...ref('Stats'), description: 'All monitors together.' },
          monitors: {
            type: 'array',
            items: { type: 'object', additionalProperties: false, required: ['apiConfigId', ...statsRequired], properties: { apiConfigId: id(), ...statsProperties } },
          },
          points: { type: 'array', items: ref('HistoryPoint'), description: 'All monitors together, over time.' },
        },
      },
      MonitorHistory: {
        type: 'object', additionalProperties: false, required: ['range', 'from', 'to', 'resolution', 'totals', 'points'],
        properties: { ...rangeProperties, totals: ref('Stats'), points: { type: 'array', items: ref('HistoryPoint') } },
      },
    },
  },
};

export { createExample as monitorCreateExample };
