import {afterEach, expect, test, vi} from 'vitest';
import * as plugin from '../src';
import type {ConsoleList, FetchLike, Models} from '../src';

const {catalog, listModels, MODELS_URL} = plugin._internal;

const chat = (id: string, extra: Record<string, unknown> = {}) => ({
  type: 'chat',
  id,
  name: id,
  api: {'chat-completions': {base_url: 'https://c.example/v1'}},
  ...extra
});

const workspace = {
  'opencode': {
    id: 'opencode',
    name: 'Acme Inc. / OpenCode',
    models: {
      'claude-sonnet-5-5': {
        type: 'chat',
        id: 'claude-sonnet-5-5',
        name: 'Claude Sonnet 5.5',
        limit: {context: 1000000, input: 990000, output: 128000},
        release_date: '2026-09-28',
        modalities: {input: ['text', 'image/png', 'application/pdf'], output: ['text']},
        capabilities: {
          tools: {supported: true},
          reasoning: {supported: true, effort: ['low', 'medium', 'high']}
        },
        cost: {
          text: {
            input: {price: 2, cache: {read: 0.1, write: 2.5}},
            output: {price: 10}
          }
        },
        api: {
          messages: {
            base_url: 'https://opencode.ai/inference/anthropic/v1',
            sdk: {aisdk: '@ai-sdk/anthropic'}
          }
        }
      },
      'embedding-1': {
        type: 'embedding',
        id: 'embedding-1',
        api: {embeddings: {base_url: 'https://opencode.ai/inference/v1'}}
      }
    }
  },
  'console-openai': {
    id: 'console-openai',
    name: 'Acme Inc. / OpenAI',
    models: {
      'gpt-6.1-sol': {
        type: 'chat',
        id: 'gpt-6.1-sol',
        name: 'GPT-6.1 Sol',
        limit: {context: 400000, output: 32000},
        modalities: {input: ['text'], output: ['text']},
        capabilities: {
          tools: {supported: true},
          reasoning: {supported: false},
          service_tier: ['priority', 'ultrafast']
        },
        cost: {text: {input: {price: 0.5, cache: {read: 0.05}}, output: {price: 1.5}}},
        api: {
          responses: {
            base_url: 'https://opencode.ai/inference/custom/conn_openai',
            sdk: {aisdk: '@ai-sdk/openai'}
          }
        }
      },
      'claude-sonnet-5-5': {
        type: 'chat',
        id: 'claude-sonnet-5-5',
        name: 'Claude Sonnet 5.5',
        limit: {context: 200000, output: 64000},
        capabilities: {tools: {supported: true}},
        api: {
          messages: {base_url: 'https://opencode.ai/inference/custom/conn_openai/anthropic'}
        }
      }
    }
  },
  'console-deepseek': {
    id: 'console-deepseek',
    name: 'Acme Inc. / DeepSeek',
    models: {
      'deepseek-v4.1-flash': {
        type: 'chat',
        id: 'deepseek-v4.1-flash',
        name: 'DeepSeek V4.1 Flash',
        limit: {context: 128000, output: 8192},
        cost: {text: {input: {price: 0}, output: {price: 0}}},
        api: {'chat-completions': {base_url: 'https://opencode.ai/inference/custom/conn_ds'}}
      },
      'gemini-4-argon': {
        type: 'chat',
        id: 'gemini-4-argon',
        name: 'Gemini 4 Argon',
        limit: {context: 1000000, output: 65536},
        api: {
          'generate-content': {base_url: 'https://opencode.ai/inference/custom/conn_ds/g'}
        }
      }
    }
  }
} as unknown as ConsoleList;

afterEach(() => {
  vi.unstubAllGlobals();
});

test('each protocol keeps its Console URL and AI SDK package', () => {
  const models = catalog(workspace);

  expect(models['claude-sonnet-5-5']?.api).toEqual({
    id: 'claude-sonnet-5-5',
    url: 'https://opencode.ai/inference/anthropic/v1',
    npm: '@ai-sdk/anthropic'
  });
  expect(models['gpt-6.1-sol']?.api.npm).toBe('@ai-sdk/openai');
  expect(models['deepseek-v4.1-flash']?.api.npm).toBe('@ai-sdk/openai-compatible');
  expect(models['gemini-4-argon']?.api.npm).toBe('@ai-sdk/google');
  expect(models['gemini-4-argon']?.api.url).toBe('https://opencode.ai/inference/custom/conn_ds/g');
});

test('limits, cost, reasoning variants and capabilities come from the model list', () => {
  const models = catalog(workspace);
  const sonnet = models['claude-sonnet-5-5']!;

  expect(sonnet.limit).toEqual({context: 1000000, input: 990000, output: 128000});
  expect(sonnet.release_date).toBe('2026-09-28');
  expect(sonnet.cost).toEqual({input: 2, output: 10, cache: {read: 0.1, write: 2.5}});
  expect(sonnet.variants).toEqual({low: {}, medium: {}, high: {}});
  expect(sonnet.capabilities).toEqual({
    reasoning: true,
    toolcall: true,
    attachment: true,
    input: {text: true, image: true, pdf: true}
  });
  expect(sonnet.free).toBeUndefined();
});

test('a model priced at zero is free; models that are not chat are left out', () => {
  const models = catalog(workspace);

  expect(models['deepseek-v4.1-flash']?.free).toBe(true);
  expect(models['embedding-1']).toBeUndefined();
});

test('an id two connections serve keeps a key of its own and the API id as sent', () => {
  const models = catalog(workspace);
  const second = models['console-openai/claude-sonnet-5-5']!;

  expect(second.id).toBe('console-openai/claude-sonnet-5-5');
  expect(second.api.id).toBe('claude-sonnet-5-5');
  expect(models['claude-sonnet-5-5']?.api.url).toBe('https://opencode.ai/inference/anthropic/v1');
});

test('Console’s recommended protocol wins over the fallback order', () => {
  const models = catalog({
    c: {
      name: 'Default / C',
      models: {
        m: {
          type: 'chat',
          id: 'm',
          name: 'M',
          recommended_api: 'chat-completions',
          api: {
            'messages': {base_url: 'https://c.example/anthropic/v1'},
            'chat-completions': {base_url: 'https://c.example/chat/v1'}
          }
        }
      }
    }
  } as unknown as ConsoleList);

  expect(models['m']?.api).toEqual({
    id: 'm',
    url: 'https://c.example/chat/v1',
    npm: '@ai-sdk/openai-compatible'
  });
});

test('a blank URL is skipped and a non-https URL is dropped', () => {
  const models = catalog({
    c: {
      name: 'Default / C',
      models: {
        fallback: {
          type: 'chat',
          id: 'fallback',
          name: 'Fallback',
          api: {
            messages: {base_url: ''},
            responses: {base_url: 'https://c.example/v1'}
          }
        },
        plain: chat('plain', {
          api: {'chat-completions': {base_url: 'http://c.example/v1'}}
        })
      }
    }
  } as unknown as ConsoleList);

  expect(models['fallback']?.api.npm).toBe('@ai-sdk/openai');
  expect(models['fallback']?.api.url).toBe('https://c.example/v1');
  expect(models['plain']).toBeUndefined();
});

test('a price missing one side is not treated as free', () => {
  const models = catalog({
    c: {
      name: 'Default / C',
      models: {
        partial: chat('partial', {
          cost: {text: {input: {price: 0}, output: {}}}
        }),
        zero: chat('zero', {
          cost: {text: {input: {price: 0}, output: {price: 0}}}
        })
      }
    }
  } as unknown as ConsoleList);

  expect(models['partial']?.cost).toBeUndefined();
  expect(models['partial']?.free).toBeUndefined();
  expect(models['zero']?.free).toBe(true);
});

test('null entries and odd modalities are skipped, not fatal', () => {
  const models = catalog({
    c: {
      name: 'Default / C',
      models: {
        bad: null,
        weird: chat('weird', {modalities: {input: 'text'}}),
        weird2: chat('weird2', {modalities: {input: ['text', 42]}})
      }
    }
  } as unknown as ConsoleList);

  expect(models['bad']).toBeUndefined();
  expect(models['weird']?.capabilities.input).toEqual({});
  expect(models['weird2']?.capabilities.input).toEqual({text: true});
});

test('a prefixed duplicate key never overwrites an existing key', () => {
  const models = catalog({
    first: {name: 'Default / First', models: {x: chat('x')}},
    second: {name: 'Default / Second', models: {'openai/x': chat('openai/x')}},
    openai: {name: 'Default / OpenAI', models: {x: chat('x')}}
  } as unknown as ConsoleList);

  expect(Object.keys(models)).toEqual(['x', 'openai/x', 'openai/x#2']);
  expect(models['openai/x#2']?.api.id).toBe('x');
});

test('a model id like __proto__ stays an ordinary entry', () => {
  const models = catalog({
    c: {
      name: 'Default / C',
      models: {['__proto__']: chat('__proto__')}
    }
  } as unknown as ConsoleList);

  expect(Object.prototype.hasOwnProperty.call(models, '__proto__')).toBe(true);
  expect(Object.getPrototypeOf(models)).toBe(Object.prototype);
  expect(models['__proto__']?.id).toBe('__proto__');
});

test('a refused key marks the sign-in; another answer keeps the old list', async () => {
  const fetch401: FetchLike = async () => new Response('{}', {status: 401});
  const expired = await listModels({type: 'api', key: 'oc_sk_x'}, {fetch: fetch401}).catch(
    (error: unknown) => error as Error & {signIn?: string}
  );
  expect(expired.signIn).toBe('expired');

  const fetch500: FetchLike = async () => new Response('', {status: 500});
  const failed = await listModels({type: 'api', key: 'oc_sk_x'}, {fetch: fetch500}).catch(
    (error: unknown) => error as Error & {signIn?: string}
  );
  expect(failed instanceof Error).toBe(true);
  expect(failed.signIn).toBeUndefined();
});

test("the key is sent as a bearer token to Console's model list", async () => {
  let seen: {
    url?: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  } = {};
  const fetchOk: FetchLike = async (url, init) => {
    seen = {url, headers: init.headers, signal: init.signal};
    return new Response(JSON.stringify(workspace), {status: 200});
  };
  const models = await listModels({type: 'api', key: 'oc_sk_test'}, {fetch: fetchOk});

  expect(seen.url).toBe(MODELS_URL);
  expect(seen.headers?.authorization).toBe('Bearer oc_sk_test');
  expect(seen.signal).toBeInstanceOf(AbortSignal);
  expect(models['gpt-6.1-sol']).toBeDefined();
});

test('a request that hangs is aborted by the timeout', async () => {
  const hang: FetchLike = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () =>
        reject(init.signal?.reason ?? new Error('aborted'))
      );
    });
  const error = await listModels({type: 'api', key: 'oc_sk_x'}, {fetch: hang, timeoutMs: 5}).catch(
    (caught: unknown) => caught as Error
  );

  expect(error.name).toBe('TimeoutError');
});

test('the default fetch is called with globalThis as its this', async () => {
  let seenThis: unknown;
  vi.stubGlobal('fetch', function (this: unknown) {
    seenThis = this;
    return Promise.resolve(new Response(JSON.stringify(workspace), {status: 200}));
  });
  const hooks = await plugin.OpenCodeConsolePlugin();
  await hooks.provider.models({models: {}}, {auth: {type: 'api', key: 'oc_sk_test'}});

  expect(seenThis).toBe(globalThis);
});

test('magpie calls every exported function as a plugin, so there is exactly one', () => {
  const functions = Object.entries(plugin)
    .filter(([, value]) => typeof value === 'function')
    .map(([name]) => name);
  expect(functions).toEqual(['OpenCodeConsolePlugin']);
});

test('the hooks declare the provider, take a key and list per account', async () => {
  const hooks = await plugin.OpenCodeConsolePlugin();
  const cfg: Parameters<typeof hooks.config>[0] = {};
  await hooks.config(cfg);

  expect(cfg.provider?.['magpie-opencode-byok']).toEqual({
    name: 'OpenCode BYOK',
    npm: '@ai-sdk/openai-compatible',
    api: 'https://opencode.ai/inference/v1',
    models: {}
  });
  expect(hooks.auth.provider).toBe('magpie-opencode-byok');
  expect(hooks.auth.methods).toEqual([
    {type: 'api', label: 'OpenCode BYOK key', placeholder: 'oc_sk_…'}
  ]);

  const fallback = {
    'claude-sonnet-5-5': {id: 'claude-sonnet-5-5', name: 'Kept'}
  } as unknown as Models;
  expect(await hooks.provider.models({models: fallback})).toBe(fallback);

  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(workspace), {status: 200}));
  const listed = await hooks.provider.models(
    {models: fallback},
    {auth: {type: 'api', key: 'oc_sk_test'}}
  );
  expect(Object.keys(listed ?? {})).toContain('gpt-6.1-sol');
});

test('a workspace with no models lists none instead of keeping the old list', async () => {
  const hooks = await plugin.OpenCodeConsolePlugin();
  vi.stubGlobal('fetch', async () => new Response('{}', {status: 200}));
  const fallback = {
    kept: {id: 'kept', name: 'Kept'}
  } as unknown as Models;
  const listed = await hooks.provider.models(
    {models: fallback},
    {auth: {type: 'api', key: 'oc_sk_test'}}
  );

  expect(listed).toEqual({});
});

test('a price that names only a cache read keeps it, and service tiers come through', () => {
  const gpt = catalog(workspace)['gpt-6.1-sol']!;

  expect(gpt.cost).toEqual({input: 0.5, output: 1.5, cache: {read: 0.05}});
  expect(gpt.serviceTiers).toEqual(['priority', 'ultrafast']);
  expect(gpt.release_date).toBeUndefined();
});

test('every model carries its vendor, so one name never means two models', () => {
  const models = catalog(workspace);

  expect(models['claude-sonnet-5-5']?.name).toBe('Claude Sonnet 5.5 (OpenCode)');
  expect(models['console-openai/claude-sonnet-5-5']?.name).toBe('Claude Sonnet 5.5 (OpenAI)');
  expect(models['gpt-6.1-sol']?.name).toBe('GPT-6.1 Sol (OpenAI)');
});

test('two ids of one vendor that share a name fall back to the model id', () => {
  const models = catalog({
    'console-v': {
      name: 'Default / V',
      models: {
        'extract-1': chat('extract-1', {
          name: 'Extract',
          api: {'chat-completions': {base_url: 'https://v.example/v1'}}
        }),
        'v-extract-1': chat('v-extract-1', {
          name: 'Extract',
          api: {'chat-completions': {base_url: 'https://v.example/v1'}}
        })
      }
    }
  } as unknown as ConsoleList);

  expect(models['extract-1']?.name).toBe('Extract (V) · extract-1');
  expect(models['v-extract-1']?.name).toBe('Extract (V) · v-extract-1');
});
