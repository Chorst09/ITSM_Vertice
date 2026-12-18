/**
 * Especificação OpenAPI 3.1 da API pública v1 e uma página de documentação
 * simples gerada a partir dela (sem dependências externas).
 */
import { API_SCOPE_LABELS, API_SCOPES } from './apiKeys.ts';

type Json = Record<string, unknown>;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const errorResponses = (...codes: number[]) =>
  Object.fromEntries(
    codes.map((code) => [
      String(code),
      {
        description: {
          400: 'Requisição inválida',
          401: 'Chave ausente, inválida, revogada ou expirada',
          403: 'Chave sem permissão ou recurso fora do escopo da empresa',
          404: 'Não encontrado',
          422: 'Referência a registro inexistente',
          429: 'Limite de requisições atingido (veja Retry-After)',
        }[code],
        content: { 'application/json': { schema: ref('Error') } },
      },
    ])
  );

const pageParams = [
  { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
  { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
];

const listOf = (item: string) => ({
  type: 'object',
  required: ['data', 'page', 'pageSize', 'total'],
  properties: {
    data: { type: 'array', items: ref(item) },
    page: { type: 'integer' },
    pageSize: { type: 'integer' },
    total: { type: 'integer' },
  },
});

const ok = (description: string, schema: Json) => ({
  description,
  content: { 'application/json': { schema } },
});

export function buildOpenApiSpec(serverUrl: string): Json {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Vértice ITSM · API pública',
      version: '1.0.0',
      description:
        'API REST para outros sistemas abrirem e acompanharem chamados, consultarem ativos, empresas e usuários do Vértice ITSM.\n\n' +
        '**Autenticação:** crie uma chave em Administração > Integrações & API e envie em `Authorization: Bearer <chave>` (ou `X-API-Key`).\n\n' +
        '**Escopo:** uma chave pode ficar limitada a uma empresa (e suas filiais). Nesse caso ela só enxerga registros dessa empresa e não vê notas internas.\n\n' +
        '**Limite:** 120 requisições por minuto por chave. Os cabeçalhos `X-RateLimit-*` mostram o consumo.\n\n' +
        '**Idempotência:** ao abrir chamado, envie `externalRef` com o id do seu sistema. Repetir a chamada devolve o chamado existente (`200` com `duplicate: true`).',
    },
    servers: [{ url: serverUrl }],
    security: [{ bearerAuth: [] }, { apiKeyHeader: [] }],
    tags: [
      { name: 'Chamados' },
      { name: 'Ativos' },
      { name: 'Empresas' },
      { name: 'Usuários' },
      { name: 'Chave' },
    ],
    paths: {
      '/me': {
        get: {
          tags: ['Chave'],
          summary: 'Dados da chave usada',
          responses: { 200: ok('Chave', ref('ApiKeyInfo')), ...errorResponses(401) },
        },
      },
      '/tickets': {
        get: {
          tags: ['Chamados'],
          summary: 'Listar chamados',
          description: 'Permissão: `tickets:read`. Ordenado do mais recente para o mais antigo (updatedAt). Filtros de lista aceitam valores separados por vírgula.',
          parameters: [
            { name: 'status', in: 'query', schema: { type: 'string' }, example: 'new,in_progress' },
            { name: 'priority', in: 'query', schema: { type: 'string' }, example: 'P1,P2' },
            { name: 'type', in: 'query', schema: { type: 'string' }, example: 'incident' },
            { name: 'clientId', in: 'query', schema: { type: 'string' } },
            { name: 'externalRef', in: 'query', schema: { type: 'string' } },
            { name: 'updatedSince', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'Só chamados alterados a partir desta data (útil para sincronização incremental).' },
            { name: 'q', in: 'query', schema: { type: 'string' }, description: 'Busca no código, título e descrição.' },
            ...pageParams,
          ],
          responses: { 200: ok('Página de chamados', listOf('Ticket')), ...errorResponses(400, 401, 403, 429) },
        },
        post: {
          tags: ['Chamados'],
          summary: 'Abrir chamado',
          description: 'Permissão: `tickets:write`. A prioridade sai da matriz impacto x urgência (ITIL), a menos que `priority` seja enviada. O SLA segue o contrato ativo da empresa.',
          requestBody: { required: true, content: { 'application/json': { schema: ref('TicketCreate') } } },
          responses: {
            201: ok('Chamado criado', ref('Ticket')),
            200: ok('Já existia um chamado com o mesmo externalRef', ref('Ticket')),
            ...errorResponses(400, 401, 403, 422, 429),
          },
        },
      },
      '/tickets/{idOrCode}': {
        parameters: [{ name: 'idOrCode', in: 'path', required: true, schema: { type: 'string' }, example: 'INC-2026-0151' }],
        get: {
          tags: ['Chamados'],
          summary: 'Consultar chamado',
          description: 'Permissão: `tickets:read`. Aceita o id interno ou o código (ex.: INC-2026-0151).',
          responses: { 200: ok('Chamado', ref('Ticket')), ...errorResponses(401, 403, 404, 429) },
        },
        patch: {
          tags: ['Chamados'],
          summary: 'Atualizar chamado',
          description: 'Permissão: `tickets:write`. Mudar para `waiting_user` pausa o SLA; sair desse status retoma. `resolved`/`closed` registram a data de resolução.',
          requestBody: { required: true, content: { 'application/json': { schema: ref('TicketPatch') } } },
          responses: { 200: ok('Chamado atualizado', ref('Ticket')), ...errorResponses(400, 401, 403, 404, 422, 429) },
        },
      },
      '/tickets/{idOrCode}/comments': {
        parameters: [{ name: 'idOrCode', in: 'path', required: true, schema: { type: 'string' } }],
        post: {
          tags: ['Chamados'],
          summary: 'Adicionar comentário',
          description: 'Permissão: `tickets:write`. Notas internas (`isInternal: true`) só com chaves sem restrição de empresa.',
          requestBody: { required: true, content: { 'application/json': { schema: ref('CommentCreate') } } },
          responses: { 201: ok('Comentário criado', ref('Comment')), ...errorResponses(400, 401, 403, 404, 429) },
        },
      },
      '/assets': {
        get: {
          tags: ['Ativos'],
          summary: 'Listar ativos (CMDB)',
          description: 'Permissão: `assets:read`.',
          parameters: [
            { name: 'type', in: 'query', schema: { type: 'string' }, example: 'server,firewall' },
            { name: 'status', in: 'query', schema: { type: 'string' }, example: 'production' },
            { name: 'clientId', in: 'query', schema: { type: 'string' } },
            { name: 'q', in: 'query', schema: { type: 'string' }, description: 'Busca em etiqueta, nome, hostname, nº de série e IP.' },
            ...pageParams,
          ],
          responses: { 200: ok('Página de ativos', listOf('Asset')), ...errorResponses(401, 403, 429) },
        },
      },
      '/assets/{idOrTag}': {
        get: {
          tags: ['Ativos'],
          summary: 'Consultar ativo',
          description: 'Permissão: `assets:read`. Aceita o id ou a etiqueta patrimonial.',
          parameters: [{ name: 'idOrTag', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: ok('Ativo', ref('Asset')), ...errorResponses(401, 403, 404, 429) },
        },
      },
      '/clients': {
        get: {
          tags: ['Empresas'],
          summary: 'Listar empresas clientes',
          description: 'Permissão: `clients:read`.',
          parameters: pageParams,
          responses: { 200: ok('Página de empresas', listOf('Client')), ...errorResponses(401, 403, 429) },
        },
      },
      '/users': {
        get: {
          tags: ['Usuários'],
          summary: 'Listar usuários',
          description: 'Permissão: `users:read`. Útil para achar o `requesterId` pelo e-mail.',
          parameters: [
            { name: 'email', in: 'query', schema: { type: 'string', format: 'email' } },
            { name: 'role', in: 'query', schema: { type: 'string' }, example: 'requester' },
            ...pageParams,
          ],
          responses: { 200: ok('Página de usuários', listOf('User')), ...errorResponses(401, 403, 429) },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', description: 'Chave no formato vtx_...' },
        apiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error', 'code'],
          properties: { error: { type: 'string' }, code: { type: 'string' } },
        },
        ApiKeyInfo: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            scopes: { type: 'array', items: { type: 'string', enum: [...API_SCOPES] } },
            clientId: { type: ['string', 'null'] },
            clientIds: { type: ['array', 'null'], items: { type: 'string' }, description: 'Empresas visíveis (null = todas).' },
            expiresAt: { type: ['string', 'null'], format: 'date-time' },
          },
        },
        TicketCreate: {
          type: 'object',
          required: ['title'],
          properties: {
            title: { type: 'string', maxLength: 160 },
            description: { type: 'string' },
            type: { type: 'string', enum: ['incident', 'request', 'problem', 'change'], default: 'incident' },
            impact: { type: 'string', enum: ['low', 'medium', 'high', 'enterprise'], default: 'medium' },
            urgency: { type: 'string', enum: ['low', 'medium', 'high', 'critical'], default: 'medium' },
            priority: { type: 'string', enum: ['P1', 'P2', 'P3', 'P4'], description: 'Substitui a prioridade calculada.' },
            category: { type: 'string' },
            subcategory: { type: 'string' },
            requesterEmail: { type: 'string', format: 'email', description: 'E-mail de um usuário cadastrado.' },
            requesterId: { type: 'string' },
            clientId: { type: 'string', description: 'Opcional se o solicitante ou a chave já indicam a empresa.' },
            groupId: { type: 'string' },
            assetId: { type: 'string', description: 'Id ou etiqueta do ativo afetado.' },
            externalRef: { type: 'string', description: 'Id no seu sistema; evita chamados duplicados.' },
          },
          example: {
            title: 'Servidor de arquivos sem acesso',
            description: 'Usuários do financeiro não acessam a pasta \\\\fs01\\financeiro desde 09h.',
            type: 'incident',
            impact: 'high',
            urgency: 'high',
            requesterEmail: 'usuario@cliente.com.br',
            externalRef: 'CRM-48213',
          },
        },
        TicketPatch: {
          type: 'object',
          properties: {
            status: { type: 'string', enum: ['new', 'triage', 'in_progress', 'waiting_user', 'resolved', 'closed'] },
            priority: { type: 'string', enum: ['P1', 'P2', 'P3', 'P4'] },
            assigneeId: { type: ['string', 'null'] },
            groupId: { type: 'string' },
            externalRef: { type: 'string' },
          },
          example: { status: 'resolved' },
        },
        CommentCreate: {
          type: 'object',
          required: ['content'],
          properties: {
            content: { type: 'string' },
            isInternal: { type: 'boolean', default: false },
            authorName: { type: 'string', description: 'Nome exibido no comentário. Padrão: "API · <nome da chave>".' },
          },
        },
        Comment: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            authorId: { type: 'string' },
            authorName: { type: 'string' },
            authorRole: { type: 'string' },
            isInternal: { type: 'boolean' },
            content: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        Ticket: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            code: { type: 'string', example: 'INC-2026-0151' },
            type: { type: 'string' },
            title: { type: 'string' },
            description: { type: 'string' },
            status: { type: 'string' },
            impact: { type: 'string' },
            urgency: { type: 'string' },
            priority: { type: 'string' },
            category: { type: 'string' },
            subcategory: { type: 'string' },
            requesterId: { type: 'string' },
            clientId: { type: 'string' },
            contractId: { type: ['string', 'null'] },
            assigneeId: { type: ['string', 'null'] },
            groupId: { type: 'string' },
            assetId: { type: ['string', 'null'] },
            channel: { type: 'string' },
            externalRef: { type: ['string', 'null'] },
            slaResponseDueAt: { type: 'string', format: 'date-time' },
            slaResolutionDueAt: { type: 'string', format: 'date-time' },
            firstRespondedAt: { type: ['string', 'null'], format: 'date-time' },
            resolvedAt: { type: ['string', 'null'], format: 'date-time' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
            comments: { type: 'array', items: ref('Comment') },
            history: { type: 'array', items: { type: 'object' } },
            duplicate: { type: 'boolean', description: 'Só na criação repetida com o mesmo externalRef.' },
          },
        },
        Asset: {
          type: 'object',
          description: 'Registro completo do ativo no CMDB.',
          properties: {
            id: { type: 'string' },
            tag: { type: 'string' },
            name: { type: 'string' },
            type: { type: 'string' },
            status: { type: 'string' },
            criticality: { type: 'string' },
            clientId: { type: ['string', 'null'] },
            ipOrEndpoint: { type: 'string' },
            hostname: { type: 'string' },
            serialNumber: { type: 'string' },
            warrantyUntil: { type: 'string' },
          },
        },
        Client: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            code: { type: 'string' },
            name: { type: 'string' },
            legalName: { type: 'string' },
            cnpj: { type: 'string' },
            segment: { type: 'string' },
            companyType: { type: 'string', enum: ['matriz', 'filial'] },
            parentClientId: { type: ['string', 'null'] },
            serviceTier: { type: 'string' },
            status: { type: 'string' },
            supportHours: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        User: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            email: { type: 'string' },
            role: { type: 'string', enum: ['master', 'admin', 'agent', 'requester'] },
            clientId: { type: ['string', 'null'] },
            department: { type: 'string' },
            jobTitle: { type: 'string' },
            groupId: { type: ['string', 'null'] },
          },
        },
      },
    },
    'x-scopes': Object.fromEntries(API_SCOPES.map((s) => [s, API_SCOPE_LABELS[s]])),
  };
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inlineMd(text: string): string {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

/** Página HTML de referência gerada a partir da especificação. */
export function renderApiDocsHtml(spec: Json): string {
  const info = spec.info as { title: string; description: string; version: string };
  const server = (spec.servers as Array<{ url: string }>)[0]?.url ?? '/api/v1';
  const paths = spec.paths as Record<string, Record<string, Json>>;
  const schemas = (spec.components as { schemas: Record<string, Json> }).schemas;

  const methodColor: Record<string, string> = { get: '#0f766e', post: '#1d4ed8', patch: '#b45309' };
  const ops: string[] = [];
  for (const [p, item] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (!['get', 'post', 'patch', 'put', 'delete'].includes(method)) continue;
      const params = [
        ...((item.parameters as unknown as Json[] | undefined) ?? []),
        ...((op.parameters as Json[] | undefined) ?? []),
      ];
      const body = (op.requestBody as { content: Record<string, { schema: { $ref: string } }> } | undefined)
        ?.content['application/json']?.schema.$ref?.split('/').pop();
      const example = body ? (schemas[body]?.example as Json | undefined) : undefined;
      const curl = [
        `curl -X ${method.toUpperCase()} '${server}${p}'`,
        `  -H "Authorization: Bearer $VERTICE_API_KEY"`,
        ...(example ? [`  -H 'Content-Type: application/json'`, `  -d '${JSON.stringify(example)}'`] : []),
      ].join(' \\\n');
      ops.push(`
<section class="op">
  <h3><span class="m" style="background:${methodColor[method] ?? '#475569'}">${method.toUpperCase()}</span> <code>${esc(p)}</code> · ${esc(op.summary)}</h3>
  ${op.description ? `<p>${inlineMd(String(op.description))}</p>` : ''}
  ${
    params.length
      ? `<table><tr><th>Parâmetro</th><th>Onde</th><th>Descrição</th></tr>${params
          .map(
            (pr) =>
              `<tr><td><code>${esc(pr.name)}</code></td><td>${esc(pr.in)}</td><td>${inlineMd(String(pr.description ?? ''))}${
                pr.example ? ` <span class="ex">ex.: ${esc(pr.example)}</span>` : ''
              }</td></tr>`
          )
          .join('')}</table>`
      : ''
  }
  ${body ? `<p>Corpo: <a href="#schema-${esc(body)}">${esc(body)}</a></p>` : ''}
  <pre>${esc(curl)}</pre>
</section>`);
    }
  }

  const schemaHtml = Object.entries(schemas)
    .map(([name, schema]) => {
      const props = (schema.properties as Record<string, Json> | undefined) ?? {};
      const required = new Set((schema.required as string[] | undefined) ?? []);
      const rows = Object.entries(props)
        .map(([prop, def]) => {
          const t = def.$ref ? String(def.$ref).split('/').pop() : Array.isArray(def.type) ? def.type.join(' | ') : def.type;
          const en = def.enum ? ` <span class="ex">${(def.enum as string[]).map(esc).join(', ')}</span>` : '';
          return `<tr><td><code>${esc(prop)}</code>${required.has(prop) ? ' <b>*</b>' : ''}</td><td>${esc(t)}</td><td>${inlineMd(String(def.description ?? ''))}${en}</td></tr>`;
        })
        .join('');
      return `<section class="op" id="schema-${esc(name)}"><h3>${esc(name)}</h3>${rows ? `<table><tr><th>Campo</th><th>Tipo</th><th>Notas</th></tr>${rows}</table>` : ''}</section>`;
    })
    .join('');

  const description = info.description
    .split('\n\n')
    .map((para) => `<p>${inlineMd(para)}</p>`)
    .join('');

  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(info.title)}</title>
<style>
body{font:15px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;background:#f8fafc;margin:0}
main{max-width:980px;margin:0 auto;padding:32px 20px 80px}
h1{font-size:26px;margin:0 0 4px}h2{margin-top:40px;border-bottom:1px solid #e2e8f0;padding-bottom:6px}
h3{font-size:16px;margin:0 0 8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.op{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:16px 18px;margin:14px 0}
.m{color:#fff;font-size:12px;font-weight:700;border-radius:6px;padding:2px 8px}
code{background:#f1f5f9;border-radius:4px;padding:1px 5px;font-size:13px}
pre{background:#0f172a;color:#e2e8f0;border-radius:8px;padding:12px 14px;overflow:auto;font-size:13px}
table{border-collapse:collapse;width:100%;font-size:14px;margin:8px 0}th,td{text-align:left;border-top:1px solid #e2e8f0;padding:6px 8px;vertical-align:top}
th{color:#475569;font-weight:600}.ex{color:#64748b;font-size:12px}.muted{color:#64748b}
a{color:#047857}
</style></head><body><main>
<h1>${esc(info.title)}</h1>
<p class="muted">Versão ${esc(info.version)} · Base: <code>${esc(server)}</code> · <a href="openapi.json">openapi.json</a> (importe no Postman, Insomnia ou Swagger)</p>
${description}
<h2>Permissões das chaves</h2>
<table><tr><th>Permissão</th><th>Libera</th></tr>${API_SCOPES.map((s) => `<tr><td><code>${s}</code></td><td>${esc(API_SCOPE_LABELS[s])}</td></tr>`).join('')}</table>
<h2>Rotas</h2>
${ops.join('\n')}
<h2>Modelos</h2>
${schemaHtml}
</main></body></html>`;
}
