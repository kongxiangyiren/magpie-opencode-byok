// OpenCode BYOK as a provider for magpie (and for OpenCode itself).
//
// magpie loads this package as an OpenCode v1 provider plugin. `config` declares the
// provider, `auth` takes an OpenCode key, and `provider.models` asks Console which
// models that key's workspace can use: OpenCode Models, Go and every BYOK connection
// the workspace holds. Each model keeps the Console URL and API protocol Console
// names for it, so the gateway translates an agent's request into the API the model
// speaks and sends it there with the key.

const PROVIDER = 'magpie-opencode-byok';
const BASE = 'https://opencode.ai';
const MODELS_URL = `${BASE}/console/api/v1/models`;
const LIST_TIMEOUT_MS = 10_000;

/** protocol key in Console's model list → the AI SDK package OpenCode loads */
const NPM = {
  'messages': '@ai-sdk/anthropic',
  'responses': '@ai-sdk/openai',
  'chat-completions': '@ai-sdk/openai-compatible',
  'generate-content': '@ai-sdk/google'
} as const;

type Protocol = keyof typeof NPM;
const PROTOCOLS = Object.keys(NPM) as Protocol[];

const MIME: Record<string, string> = {
  'text': 'text',
  'image': 'image',
  'audio': 'audio',
  'video': 'video',
  'application/pdf': 'pdf'
};

export type ModelCost = {
  input: number;
  output: number;
  cache?: {read?: number; write?: number};
};

/** A model as OpenCode and magpie take it. */
export type Model = {
  id: string;
  name: string;
  api: {id: string; url: string; npm: string};
  capabilities: {
    reasoning: boolean;
    toolcall: boolean;
    attachment: boolean;
    input: Record<string, boolean>;
  };
  limit?: {context: number; input?: number; output?: number};
  cost?: ModelCost;
  free?: boolean;
  variants?: Record<string, Record<string, unknown>>;
  serviceTiers?: string[];
  release_date?: string;
};

export type Models = Record<string, Model>;

type Price = {price?: number; cache?: {read?: number; write?: number}};

/** One model as Console's `GET /console/api/v1/models` lists it. */
export type ConsoleModel = {
  type?: string;
  id: string;
  name?: string;
  limit?: {context?: number; input?: number; output?: number};
  release_date?: string;
  modalities?: {input?: string[]; output?: string[]};
  capabilities?: {
    tools?: {supported?: boolean};
    reasoning?: {supported?: boolean; effort?: string[]};
    /** the service tiers the vendor serves it at, as ids, when it names them */
    service_tier?: string[] | boolean;
  };
  cost?: {text?: {input?: Price; output?: Price}};
  /** the protocol Console prefers for this model, when it names one */
  recommended_api?: string;
  api?: Partial<Record<Protocol | 'embeddings', {base_url?: string}>>;
};

export type ConsoleProvider = {id?: string; name?: string; models?: Record<string, ConsoleModel>};
export type ConsoleList = Record<string, ConsoleProvider>;

/** The sign-in as magpie keeps it for an API key. */
export type ApiKeyAuth = {type?: string; key?: string};

export type FetchLike = (
  url: string,
  init: {headers: Record<string, string>; signal?: AbortSignal}
) => Promise<Response>;

export type ProviderConfig = {name: string; npm: string; api: string; models: Models};
export type Config = {provider?: Record<string, ProviderConfig | undefined>};

export type Hooks = {
  config: (cfg: Config) => Promise<void>;
  auth: {provider: string; methods: Array<{type: 'api'; label: string; placeholder: string}>};
  provider: {
    id: string;
    models: (
      provider: {models?: Models},
      context?: {auth?: ApiKeyAuth; signal?: AbortSignal}
    ) => Promise<Models | undefined>;
  };
};

function costs(cost: ConsoleModel['cost']): ModelCost | undefined {
  const text = cost?.text;
  if (!text) return undefined;
  const input = text.input?.price;
  const output = text.output?.price;
  if (typeof input !== 'number' || typeof output !== 'number') return undefined;
  const out: ModelCost = {input, output};
  const read = text.input?.cache?.read;
  const write = text.input?.cache?.write;
  const cache: ModelCost['cache'] = {};
  if (typeof read === 'number') cache.read = read;
  if (typeof write === 'number') cache.write = write;
  if (cache.read !== undefined || cache.write !== undefined) out.cache = cache;
  return out;
}

function limits(limit: ConsoleModel['limit']): Model['limit'] {
  if (typeof limit?.context !== 'number') return undefined;
  const out: Model['limit'] = {context: limit.context};
  if (typeof limit.input === 'number') out.input = limit.input;
  if (typeof limit.output === 'number') out.output = limit.output;
  return out;
}

function inputCapabilities(modalities: ConsoleModel['modalities']): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  const list = Array.isArray(modalities?.input) ? modalities.input : [];
  for (const mime of list) {
    if (typeof mime !== 'string') continue;
    const kind = MIME[mime] ?? MIME[mime.split('/')[0] ?? ''];
    if (kind) out[kind] = true;
  }
  return out;
}

function reasoningVariants(
  reasoning: NonNullable<ConsoleModel['capabilities']>['reasoning']
): Model['variants'] {
  const effort = reasoning?.effort;
  if (!Array.isArray(effort) || effort.length === 0) return undefined;
  return Object.fromEntries(effort.map(level => [level, {}]));
}

/** One Console model in OpenCode's shape, or nothing when Console names no usable API for it. */
function toModel(model: ConsoleModel): Model | undefined {
  if (typeof model?.id !== 'string' || !model.id) return undefined;
  const api = model.api;
  if (!api || typeof api !== 'object') return undefined;

  const usable = (key: Protocol): boolean => {
    const url = api[key]?.base_url;
    return typeof url === 'string' && url.length > 0;
  };
  // Console's own pick wins when it names an API we load; otherwise a fixed order
  const recommended = model.recommended_api;
  const protocol =
    recommended && (PROTOCOLS as string[]).includes(recommended) && usable(recommended as Protocol)
      ? (recommended as Protocol)
      : PROTOCOLS.find(usable);
  const rawUrl = protocol ? api[protocol]?.base_url : undefined;
  if (!protocol || !rawUrl) return undefined;

  // the key goes with every request to this URL: never send it over plain http
  try {
    if (new URL(rawUrl).protocol !== 'https:') return undefined;
  } catch {
    return undefined;
  }

  const capabilities = model.capabilities ?? {};
  const input = inputCapabilities(model.modalities);
  const out: Model = {
    id: model.id,
    name: model.name ?? model.id,
    api: {id: model.id, url: rawUrl, npm: NPM[protocol]},
    capabilities: {
      reasoning: capabilities.reasoning?.supported === true,
      toolcall: capabilities.tools?.supported === true,
      attachment: input.image === true || input.pdf === true,
      input
    }
  };

  const limit = limits(model.limit);
  if (limit) out.limit = limit;

  const cost = costs(model.cost);
  if (cost) {
    out.cost = cost;
    if (cost.input === 0 && cost.output === 0) out.free = true;
  }

  const variants = reasoningVariants(capabilities.reasoning);
  if (variants) out.variants = variants;

  const tiers = Array.isArray(capabilities.service_tier)
    ? capabilities.service_tier.filter(tier => typeof tier === 'string')
    : [];
  if (tiers.length > 0) out.serviceTiers = tiers;
  if (typeof model.release_date === 'string') out.release_date = model.release_date;

  return out;
}

/** the vendor a connection stands for: "Default / Vercel AI Gateway" → "Vercel AI Gateway" */
function vendorOf(provider: ConsoleProvider | undefined, connection: string): string {
  const name = provider?.name ?? connection;
  const tail = name.split(' / ').pop()?.trim();
  return tail || connection;
}

/**
 * Console's model list, keyed by provider, to the models magpie lists for this
 * provider. An id two connections both serve keeps the first plain and names the
 * rest `<connection>/<id>` (with `#n` when that is taken too), so every model has a
 * key of its own. Each model's name carries its vendor, and its model id when one
 * vendor lists two ids under one name.
 */
function catalog(data: ConsoleList): Models {
  const rows: Array<{key: string; vendor: string; model: Model}> = [];
  const taken = new Set<string>();
  for (const [connection, provider] of Object.entries(data ?? {})) {
    const vendor = vendorOf(provider, connection);
    for (const model of Object.values(provider?.models ?? {})) {
      if (!model || (model.type && model.type !== 'chat')) continue;
      const one = toModel(model);
      if (!one) continue;
      let key = one.id;
      if (taken.has(key)) {
        const base = `${connection}/${one.id}`;
        key = base;
        let n = 2;
        while (taken.has(key)) key = `${base}#${n++}`;
      }
      taken.add(key);
      rows.push({key, vendor, model: one});
    }
  }
  // every name carries its vendor: two connections can serve a model of one name
  const named = rows.map(row => ({...row, name: `${row.model.name} (${row.vendor})`}));
  // one vendor can list two ids of the same name: the id tells them apart
  const counted = new Map<string, number>();
  for (const row of named) counted.set(row.name, (counted.get(row.name) ?? 0) + 1);
  const models: Models = {};
  for (const row of named) {
    const name = (counted.get(row.name) ?? 0) > 1 ? `${row.name} · ${row.model.api.id}` : row.name;
    // row.key comes from Console: define it so a key like `__proto__` stays a plain entry
    Object.defineProperty(models, row.key, {
      value: {...row.model, id: row.key, name},
      enumerable: true,
      configurable: true,
      writable: true
    });
  }
  return models;
}

/** Ask Console for the models this key can use. */
async function listModels(
  auth: ApiKeyAuth,
  {
    fetch: request = (input, init) => globalThis.fetch(input, init),
    url = MODELS_URL,
    signal,
    timeoutMs = LIST_TIMEOUT_MS
  }: {
    fetch?: FetchLike;
    url?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<Models> {
  if (!auth?.key) {
    throw Object.assign(new Error('No OpenCode key is saved'), {signIn: 'expired'});
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  const res = await request(url, {
    headers: {authorization: `Bearer ${auth.key}`, accept: 'application/json'},
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  });
  if (res.status === 401 || res.status === 403) {
    throw Object.assign(new Error(`OpenCode refused the key (${res.status})`), {
      signIn: 'expired'
    });
  }
  if (!res.ok) throw new Error(`OpenCode answered ${res.status}`);
  return catalog((await res.json()) as ConsoleList);
}

export const OpenCodeConsolePlugin = async (): Promise<Hooks> => ({
  // The provider before anyone signs in. `??=` keeps a provider the user
  // configured themselves.
  config: async cfg => {
    cfg.provider ??= {};
    cfg.provider[PROVIDER] ??= {
      name: 'OpenCode BYOK',
      npm: '@ai-sdk/openai-compatible',
      api: `${BASE}/inference/v1`,
      models: {}
    };
  },

  auth: {
    provider: PROVIDER,
    methods: [{type: 'api', label: 'OpenCode BYOK key', placeholder: 'oc_sk_…'}]
  },

  // Each account serves the models its own key can reach.
  provider: {
    id: PROVIDER,
    models: async (provider, {auth, signal} = {}) => {
      if (auth?.type !== 'api' || !auth.key) return provider.models;
      // a list with no models is an answer: magpie keeps the old list only when we throw
      return await listModels(auth, {signal});
    }
  }
});

/** What the tests reach for; magpie calls every exported function, never an object. */
export const _internal = {PROVIDER, NPM, BASE, MODELS_URL, catalog, toModel, listModels};
