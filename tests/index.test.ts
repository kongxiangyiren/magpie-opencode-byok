import { afterEach, expect, test, vi } from 'vitest'
import * as plugin from '../src'
import type { ConsoleList, FetchLike, Models } from '../src'

const { catalog, listModels, MODELS_URL } = plugin._internal

const workspace = {
  opencode: {
    id: 'opencode',
    name: 'Acme Inc. / OpenCode',
    models: {
      'claude-sonnet-5-5': {
        type: 'chat',
        id: 'claude-sonnet-5-5',
        name: 'Claude Sonnet 5.5',
        limit: { context: 1000000, input: 990000, output: 128000 },
        release_date: '2026-09-28',
        modalities: { input: ['text', 'image/png', 'application/pdf'], output: ['text'] },
        capabilities: {
          tools: { supported: true },
          reasoning: { supported: true, effort: ['low', 'medium', 'high'] },
        },
        cost: {
          text: {
            input: { price: 2, cache: { read: 0.1, write: 2.5 } },
            output: { price: 10 },
          },
        },
        api: {
          messages: {
            base_url: 'https://opencode.ai/inference/anthropic/v1',
            sdk: { aisdk: '@ai-sdk/anthropic' },
          },
        },
      },
      'embedding-1': {
        type: 'embedding',
        id: 'embedding-1',
        api: { embeddings: { base_url: 'https://opencode.ai/inference/v1' } },
      },
    },
  },
  'console-openai': {
    id: 'console-openai',
    name: 'Acme Inc. / OpenAI',
    models: {
      'gpt-6.1-sol': {
        type: 'chat',
        id: 'gpt-6.1-sol',
        name: 'GPT-6.1 Sol',
        limit: { context: 400000, output: 32000 },
        modalities: { input: ['text'], output: ['text'] },
        capabilities: {
          tools: { supported: true },
          reasoning: { supported: false },
          service_tier: ['priority', 'ultrafast'],
        },
        cost: { text: { input: { price: 0.5, cache: { read: 0.05 } }, output: { price: 1.5 } } },
        api: {
          responses: {
            base_url: 'https://opencode.ai/inference/custom/conn_openai',
            sdk: { aisdk: '@ai-sdk/openai' },
          },
        },
      },
      'claude-sonnet-5-5': {
        type: 'chat',
        id: 'claude-sonnet-5-5',
        name: 'Claude Sonnet 5.5',
        limit: { context: 200000, output: 64000 },
        capabilities: { tools: { supported: true } },
        api: {
          messages: { base_url: 'https://opencode.ai/inference/custom/conn_openai/anthropic' },
        },
      },
    },
  },
  'console-deepseek': {
    id: 'console-deepseek',
    name: 'Acme Inc. / DeepSeek',
    models: {
      'deepseek-v4.1-flash': {
        type: 'chat',
        id: 'deepseek-v4.1-flash',
        name: 'DeepSeek V4.1 Flash',
        limit: { context: 128000, output: 8192 },
        cost: { text: { input: { price: 0 }, output: { price: 0 } } },
        api: { 'chat-completions': { base_url: 'https://opencode.ai/inference/custom/conn_ds' } },
      },
      'gemini-4-argon': {
        type: 'chat',
        id: 'gemini-4-argon',
        name: 'Gemini 4 Argon',
        limit: { context: 1000000, output: 65536 },
        api: {
          'generate-content': { base_url: 'https://opencode.ai/inference/custom/conn_ds/g' },
        },
      },
    },
  },
} as unknown as ConsoleList

afterEach(() => {
  vi.unstubAllGlobals()
})

test('each protocol keeps its Console URL and AI SDK package', () => {
  const models = catalog(workspace)

  expect(models['claude-sonnet-5-5']?.api).toEqual({
    id: 'claude-sonnet-5-5',
    url: 'https://opencode.ai/inference/anthropic/v1',
    npm: '@ai-sdk/anthropic',
  })
  expect(models['gpt-6.1-sol']?.api.npm).toBe('@ai-sdk/openai')
  expect(models['deepseek-v4.1-flash']?.api.npm).toBe('@ai-sdk/openai-compatible')
  expect(models['gemini-4-argon']?.api.npm).toBe('@ai-sdk/google')
  expect(models['gemini-4-argon']?.api.url).toBe('https://opencode.ai/inference/custom/conn_ds/g')
})

test('limits, cost, reasoning variants and capabilities come from the model list', () => {
  const models = catalog(workspace)
  const sonnet = models['claude-sonnet-5-5']!

  expect(sonnet.limit).toEqual({ context: 1000000, input: 990000, output: 128000 })
  expect(sonnet.release_date).toBe('2026-09-28')
  expect(sonnet.cost).toEqual({ input: 2, output: 10, cache: { read: 0.1, write: 2.5 } })
  expect(sonnet.variants).toEqual({ low: {}, medium: {}, high: {} })
  expect(sonnet.capabilities).toEqual({
    reasoning: true,
    toolcall: true,
    attachment: true,
    input: { text: true, image: true, pdf: true },
  })
  expect(sonnet.free).toBeUndefined()
})

test('a model priced at zero is free; models that are not chat are left out', () => {
  const models = catalog(workspace)

  expect(models['deepseek-v4.1-flash']?.free).toBe(true)
  expect(models['embedding-1']).toBeUndefined()
})

test('an id two connections serve keeps a key of its own and the API id as sent', () => {
  const models = catalog(workspace)
  const second = models['console-openai/claude-sonnet-5-5']!

  expect(second.id).toBe('console-openai/claude-sonnet-5-5')
  expect(second.api.id).toBe('claude-sonnet-5-5')
  expect(models['claude-sonnet-5-5']?.api.url).toBe('https://opencode.ai/inference/anthropic/v1')
})

test('a refused key marks the sign-in; another answer keeps the old list', async () => {
  const fetch401: FetchLike = async () => new Response('{}', { status: 401 })
  const expired = await listModels({ type: 'api', key: 'oc_sk_x' }, { fetch: fetch401 }).catch(
    (error: unknown) => error as Error & { signIn?: string },
  )
  expect(expired.signIn).toBe('expired')

  const fetch500: FetchLike = async () => new Response('', { status: 500 })
  const failed = await listModels({ type: 'api', key: 'oc_sk_x' }, { fetch: fetch500 }).catch(
    (error: unknown) => error as Error & { signIn?: string },
  )
  expect(failed instanceof Error).toBe(true)
  expect(failed.signIn).toBeUndefined()
})

test("the key is sent as a bearer token to Console's model list", async () => {
  let seen: { url?: string; headers?: Record<string, string> } = {}
  const fetchOk: FetchLike = async (url, init) => {
    seen = { url, headers: init.headers }
    return new Response(JSON.stringify(workspace), { status: 200 })
  }
  const models = await listModels({ type: 'api', key: 'oc_sk_test' }, { fetch: fetchOk })

  expect(seen.url).toBe(MODELS_URL)
  expect(seen.headers?.authorization).toBe('Bearer oc_sk_test')
  expect(models['gpt-6.1-sol']).toBeDefined()
})

test('magpie calls every exported function as a plugin, so there is exactly one', () => {
  const functions = Object.entries(plugin)
    .filter(([, value]) => typeof value === 'function')
    .map(([name]) => name)
  expect(functions).toEqual(['OpenCodeConsolePlugin'])
})

test('the hooks declare the provider, take a key and list per account', async () => {
  const hooks = await plugin.OpenCodeConsolePlugin()
  const cfg: Parameters<typeof hooks.config>[0] = {}
  await hooks.config(cfg)

  expect(cfg.provider?.['magpie-opencode-byok']).toEqual({
    name: 'OpenCode BYOK',
    npm: '@ai-sdk/openai-compatible',
    api: 'https://opencode.ai/inference/v1',
    models: {},
  })
  expect(hooks.auth.provider).toBe('magpie-opencode-byok')
  expect(hooks.auth.methods).toEqual([
    { type: 'api', label: 'OpenCode BYOK key', placeholder: 'oc_sk_…' },
  ])

  const fallback = {
    'claude-sonnet-5-5': { id: 'claude-sonnet-5-5', name: 'Kept' },
  } as unknown as Models
  expect(await hooks.provider.models({ models: fallback })).toBe(fallback)

  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(workspace), { status: 200 }))
  const listed = await hooks.provider.models(
    { models: fallback },
    { auth: { type: 'api', key: 'oc_sk_test' } },
  )
  expect(Object.keys(listed ?? {})).toContain('gpt-6.1-sol')
})

test("a price that names only a cache read keeps it, and service tiers come through", () => {
  const gpt = catalog(workspace)['gpt-6.1-sol']!

  expect(gpt.cost).toEqual({ input: 0.5, output: 1.5, cache: { read: 0.05 } })
  expect(gpt.serviceTiers).toEqual(['priority', 'ultrafast'])
  expect(gpt.release_date).toBeUndefined()
})

test('every model carries its vendor, so one name never means two models', () => {
  const models = catalog(workspace)

  expect(models['claude-sonnet-5-5']?.name).toBe('Claude Sonnet 5.5 (OpenCode)')
  expect(models['console-openai/claude-sonnet-5-5']?.name).toBe('Claude Sonnet 5.5 (OpenAI)')
  expect(models['gpt-6.1-sol']?.name).toBe('GPT-6.1 Sol (OpenAI)')
})

test('two ids of one vendor that share a name fall back to the model id', () => {
  const models = catalog({
    'console-v': {
      name: 'Default / V',
      models: {
        'extract-1': {
          type: 'chat',
          id: 'extract-1',
          name: 'Extract',
          api: { 'chat-completions': { base_url: 'https://v.example/v1' } },
        },
        'v-extract-1': {
          type: 'chat',
          id: 'v-extract-1',
          name: 'Extract',
          api: { 'chat-completions': { base_url: 'https://v.example/v1' } },
        },
      },
    },
  } as unknown as ConsoleList)

  expect(models['extract-1']?.name).toBe('Extract (V) · extract-1')
  expect(models['v-extract-1']?.name).toBe('Extract (V) · v-extract-1')
})
