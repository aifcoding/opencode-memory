import { test, expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { v2Setup, createV2Client } from '../src/plugin-v2';

test('v2 adapter bridges session.compaction.ended to v1 archive', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opencode-memory-v2-'));
  const messages = new Map<string, any[]>([
    [
      's1',
      [
        {
          id: 'msg_compaction',
          role: 'assistant',
          agent: 'compaction',
          content: [{ type: 'text', text: 'summary text for archive' }],
        },
      ],
    ],
  ]);
  const tools: Record<string, any> = {};
  let contextHook: ((event: any) => Promise<void> | void) | undefined;

  const ctx: any = {
    options: { dbPath: join(dir, 'test.db'), autoUpdate: false },
    tool: {
      async transform(fn: (editor: any) => void) {
        fn({
          add(tool: any) {
            tools[tool.name] = tool;
          },
        });
      },
    },
    session: {
      async hook(name: string, fn: (event: any) => Promise<void> | void) {
        if (name === 'context') contextHook = fn;
      },
      async context({ sessionID }: { sessionID: string }) {
        return messages.get(sessionID) ?? [];
      },
      async create() {
        return { id: 'child' };
      },
      async switchAgent() {},
      async generate() {
        return { text: '[]' };
      },
      async remove() {},
    },
    event: {
      async *subscribe() {
        yield { type: 'session.compaction.ended', properties: { sessionID: 's1' } };
      },
    },
  };

  const cleanup = await v2Setup(ctx);
  await new Promise((resolve) => setTimeout(resolve, 50));

  // 确认工具已注册，且 v2 的消息转换没有破坏 context hook。
  expect(tools.memory_recall).toBeDefined();
  expect(contextHook).toBeDefined();
  await contextHook?.({
    sessionID: 's1',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
  });

  const result = await tools.recall_summaries.execute({ query: 'summary' }, { sessionID: 's1' });
  expect(result.content[0].text).toContain('summary text for archive');

  await cleanup();
  rmSync(dir, { recursive: true, force: true });
});

test('v2 adapter keeps v1 defaults for pinMode and store args', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opencode-memory-v2-defaults-'));
  const tools: Record<string, any> = {};
  const ctx: any = {
    options: { dbPath: join(dir, 'test.db'), autoUpdate: false },
    tool: {
      async transform(fn: (editor: any) => void) {
        fn({
          add(tool: any) {
            tools[tool.name] = tool;
          },
        });
      },
    },
    session: {
      async hook() {},
      async context() {
        return [];
      },
      async create() {
        return { id: 'child' };
      },
      async switchAgent() {},
      async generate() {
        return { text: '[]' };
      },
      async remove() {},
    },
    event: {
      async *subscribe() {},
    },
  };

  const cleanup = await v2Setup(ctx);
  try {
    // v1 默认值：pinMode=summary；type/tags 也有默认，不应进 required。
    expect(tools.memory_pin.input.required).not.toContain('pinMode');
    expect(tools.memory_pin.input.properties.pinMode.default).toBe('summary');
    expect(tools.memory_store.input.required).not.toContain('type');
    expect(tools.memory_store.input.required).not.toContain('tags');

    const context = { sessionID: 's1' };
    const stored = await tools.memory_store.execute(
      {
        title: 'pin 默认值测试',
        content: '验证不传 pinMode 也能取消固定',
        type: 'fact',
        tags: [],
      },
      context,
    );
    const id = Number(stored.content[0].text.match(/id=(\d+)/)?.[1]);
    const pinned = await tools.memory_pin.execute(
      { id, pinned: true, pinMode: 'summary', summary: '测试摘要' },
      context,
    );
    expect(pinned.content[0].text).toContain('已固定');
    const unpinned = await tools.memory_pin.execute({ id, pinned: false }, context);
    expect(unpinned.content[0].text).toContain('已取消固定');
    const forgotten = await tools.memory_forget.execute({ id }, context);
    expect(forgotten.content[0].text).toContain('已删除');
  } finally {
    await cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v2 adapter removes all defaulted fields from required', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opencode-memory-v2-schema-'));
  const tools: Record<string, any> = {};
  const ctx: any = {
    options: { dbPath: join(dir, 'test.db'), autoUpdate: false },
    tool: {
      async transform(fn: (editor: any) => void) {
        fn({
          add(tool: any) {
            tools[tool.name] = tool;
          },
        });
      },
    },
    session: {
      async hook() {},
      async context() {
        return [];
      },
      async create() {
        return { id: 'child' };
      },
      async switchAgent() {},
      async generate() {
        return { text: '[]' };
      },
      async remove() {},
    },
    event: { async *subscribe() {} },
  };
  const cleanup = await v2Setup(ctx);
  try {
    const defaulted: Record<string, string[]> = {
      memory_pin: ['pinMode'],
      memory_store: ['type', 'tags'],
      memory_candidates: ['limit'],
      memory_ls: ['limit'],
    };
    for (const [name, keys] of Object.entries(defaulted)) {
      expect(tools[name]).toBeDefined();
      for (const key of keys) expect(tools[name].input.required ?? []).not.toContain(key);
    }
    expect(tools.memory_recall.input.required).toContain('query');
    expect(tools.memory_recall.input.required).not.toContain('maxCharacters');
    expect(tools.memory_pins.input.required ?? []).toEqual([]);
    expect(tools.memory_capture.input.required ?? []).toEqual([]);
  } finally {
    await cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v2 adapter exposes all tools with v1 behavior', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opencode-memory-v2-smoke-'));
  const tools: Record<string, any> = {};
  const ctx: any = {
    options: { dbPath: join(dir, 'test.db'), autoUpdate: false },
    tool: {
      async transform(fn: (editor: any) => void) {
        fn({
          add(tool: any) {
            tools[tool.name] = tool;
          },
        });
      },
    },
    session: {
      async hook() {},
      async context() {
        return [];
      },
      async create() {
        return { id: 'child' };
      },
      async switchAgent() {},
      async generate() {
        return { text: '[]' };
      },
      async remove() {},
    },
    event: { async *subscribe() {} },
  };
  const cleanup = await v2Setup(ctx);
  try {
    const context = { sessionID: 's1' };
    const text = (r: any) => r.content[0].text as string;
    const stored = await tools.memory_store.execute(
      {
        title: '工具冒烟',
        content: '覆盖 store/recall/ls/read/forget/kv/summaries/candidates/capture',
        type: 'fact',
        tags: [],
      },
      context,
    );
    const id = Number(text(stored).match(/id=(\d+)/)?.[1]);
    expect(text(await tools.memory_recall.execute({ query: '工具冒烟' }, context))).toContain(
      '工具冒烟',
    );
    expect(text(await tools.memory_ls.execute({ limit: 5 }, context))).toContain('工具冒烟');
    expect(text(await tools.memory_read.execute({ id }, context))).toContain('工具冒烟');
    expect(text(await tools.memory_pins.execute({}, context))).toContain('无固定记忆');
    expect(text(await tools.kv_set.execute({ key: 'k', value: 'v' }, context))).toContain('已存');
    expect(text(await tools.kv_get.execute({ key: 'k' }, context))).toBe('v');
    expect(text(await tools.kv_list.execute({}, context))).toContain('k');
    expect(text(await tools.kv_del.execute({ key: 'k' }, context))).toContain('已删');
    expect(text(await tools.memory_candidates.execute({ limit: 5 }, context))).toContain(
      '无候选记忆',
    );
    expect(text(await tools.memory_capture.execute({}, context))).toContain('未启用');
    expect(text(await tools.recall_summaries.execute({ query: '不存在' }, context))).toContain(
      '无匹配摘要',
    );
    expect(text(await tools.memory_forget.execute({ id }, context))).toContain('已删除');
  } finally {
    await cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v2 extraction generator rejects tool-call output', async () => {
  const calls: string[] = [];
  const ctx: any = {
    session: {
      async generate() {
        calls.push('generate');
        return { text: '\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="read">' };
      },
    },
  };
  const client: any = createV2Client(ctx, new Map(), new Set());
  await expect(
    client.session.prompt({
      path: { id: 'child' },
      body: { parts: [{ type: 'text', text: 'p' }] },
    }),
  ).rejects.toThrow('tool_call_instead_of_json');
  expect(calls).toHaveLength(1);
});

test('v2 extraction generator accepts JSON output', async () => {
  const ctx: any = {
    session: {
      async generate() {
        return { text: '{"candidates":[]}' };
      },
    },
  };
  const client: any = createV2Client(ctx, new Map(), new Set());
  const result = await client.session.prompt({
    path: { id: 'child' },
    body: { parts: [{ type: 'text', text: 'p' }] },
  });
  expect(result.data.parts[0].text).toBe('{"candidates":[]}');
});
test('v2 enabled extraction rejects tool-call output and isolates the temp session', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opencode-memory-v2-extract-'));
  const tools: Record<string, any> = {};
  let contextHook: ((event: any) => Promise<void> | void) | undefined;
  const order: string[] = [];
  let updateArgs: any;
  let childMessages: any[] = [];
  const queue: any[] = [];
  let wake: (() => void) | undefined;
  let processedResolve: (() => void) | undefined;
  const END = Symbol('end');
  const pushEvent = (event: any) => {
    queue.push(event);
    wake?.();
    wake = undefined;
  };

  const ctx: any = {
    options: {
      dbPath: join(dir, 'test.db'),
      autoUpdate: false,
      capture: { enabled: true, onCompaction: true },
    },
    tool: {
      async transform(fn: (editor: any) => void) {
        fn({
          add(tool: any) {
            tools[tool.name] = tool;
          },
        });
      },
    },
    session: {
      async hook(name: string, fn: any) {
        if (name === 'context') contextHook = fn;
      },
      async context({ sessionID }: { sessionID: string }) {
        if (sessionID === 's1') {
          return [{ type: 'user', id: 'm1', text: '记住：项目统一使用 bun' }];
        }
        return [];
      },
      async create() {
        order.push('create');
        return { id: 'child' };
      },
      async update(args: any) {
        order.push('update');
        updateArgs = args;
        return undefined;
      },
      async switchAgent() {},
      async generate() {
        order.push('generate');
        // 只在首次生成时投递临时会话的压缩事件：必须被 captureSessions 过滤。
        if (order.filter((step) => step === 'generate').length === 1) {
          const processed = new Promise<void>((resolve) => {
            processedResolve = resolve;
          });
          pushEvent({
            type: 'session.compaction.ended',
            id: 'e1',
            properties: { sessionID: 'child' },
            data: { text: 'should not be archived', timestamp: Date.now() },
          });
          await Promise.race([
            processed,
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('event_not_processed')), 300),
            ),
          ]);
        }
        // 生成期间触发临时会话的 context hook：有 Pin 可用，也不得注入。
        childMessages = [{ role: 'user', content: [{ type: 'text', text: 'x' }] }];
        await contextHook?.({ sessionID: 'child', messages: childMessages });
        return { text: '\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="read">' };
      },
      async remove() {
        order.push('remove');
      },
    },
    event: {
      async *subscribe() {
        while (true) {
          if (queue.length) {
            const next = queue.shift();
            if (next === END) return;
            yield next;
            processedResolve?.();
            processedResolve = undefined;
          } else {
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
        }
      },
    },
  };

  const cleanup = await v2Setup(ctx);
  try {
    // 先造一条固定记忆：证明临时会话有 Pin 可用，但不会被注入。
    const stored = await tools.memory_store.execute(
      { title: 'pin 隔离', content: '这条固定记忆不应进入临时提取会话', type: 'fact', tags: [] },
      { sessionID: 's1' },
    );
    const id = Number(stored.content[0].text.match(/id=(\d+)/)?.[1]);
    await tools.memory_pin.execute({ id, pinned: true, pinMode: 'full' }, { sessionID: 's1' });
    const pins = await tools.memory_pins.execute({}, { sessionID: 's1' });
    expect(pins.content[0].text).toContain('pin 隔离');

    const normalMessages = [{ role: 'user', content: [{ type: 'text', text: '你好' }] }];
    await contextHook?.({ sessionID: 's1', messages: normalMessages });
    expect(normalMessages.length).toBeGreaterThan(1);

    const result = await tools.memory_capture.execute({}, { sessionID: 's1', messageID: 'm1' });
    const text = result.content[0].text as string;
    expect(text).toContain('tool_call_instead_of_json');
    expect(order).toEqual(['create', 'update', 'generate', 'remove']);
    expect(updateArgs?.sessionID).toBe('child');
    expect(updateArgs?.permissions).toEqual([{ action: '*', resource: '*', effect: 'deny' }]);
    expect(childMessages).toHaveLength(1);

    const db = new Database(join(dir, 'test.db'), { readonly: true });
    const run = db
      .query('SELECT status, error_code FROM memory_capture_runs ORDER BY created_at DESC LIMIT 1')
      .get() as any;
    expect(run.status).toBe('failed');
    expect(run.error_code).toBe('tool_call_instead_of_json');
    const candidates = db.query('SELECT COUNT(*) AS n FROM memory_candidates').get() as any;
    expect(candidates.n).toBe(0);
    const summaries = db.query('SELECT COUNT(*) AS n FROM session_summaries').get() as any;
    expect(summaries.n).toBe(0);
    db.close();
  } finally {
    pushEvent(END);
    await cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v2 enabled extraction falls back to invalid_json for reference-like marker text', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opencode-memory-v2-fallback-'));
  const tools: Record<string, any> = {};
  const ctx: any = {
    options: {
      dbPath: join(dir, 'test.db'),
      autoUpdate: false,
      capture: { enabled: true, onCompaction: true },
    },
    tool: {
      async transform(fn: (editor: any) => void) {
        fn({
          add(tool: any) {
            tools[tool.name] = tool;
          },
        });
      },
    },
    session: {
      async hook() {},
      async context({ sessionID }: { sessionID: string }) {
        return sessionID === 's1' ? [{ type: 'user', id: 'm1', text: '记住 x' }] : [];
      },
      async create() {
        return { id: 'child' };
      },
      async update() {
        return undefined;
      },
      async switchAgent() {},
      async generate() {
        return {
          text: '```\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="read">\n```',
        };
      },
      async remove() {},
    },
    event: { async *subscribe() {} },
  };
  const cleanup = await v2Setup(ctx);
  try {
    const result = await tools.memory_capture.execute({}, { sessionID: 's1', messageID: 'm1' });
    const text = result.content[0].text as string;
    expect(text).toContain('invalid_json');
    expect(text).not.toContain('tool_call_instead_of_json');
  } finally {
    await cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('v2 enabled extraction reports empty result without asking for review', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opencode-memory-v2-empty-'));
  const tools: Record<string, any> = {};
  const ctx: any = {
    options: {
      dbPath: join(dir, 'test.db'),
      autoUpdate: false,
      capture: { enabled: true, onCompaction: true },
    },
    tool: {
      async transform(fn: (editor: any) => void) {
        fn({
          add(tool: any) {
            tools[tool.name] = tool;
          },
        });
      },
    },
    session: {
      async hook() {},
      async context({ sessionID }: { sessionID: string }) {
        return sessionID === 's1' ? [{ type: 'user', id: 'm1', text: '记住 x' }] : [];
      },
      async create() {
        return { id: 'child' };
      },
      async update() {
        return undefined;
      },
      async switchAgent() {},
      async generate() {
        return { text: '{"candidates":[]}' };
      },
      async remove() {},
    },
    event: { async *subscribe() {} },
  };
  const cleanup = await v2Setup(ctx);
  try {
    const result = await tools.memory_capture.execute({}, { sessionID: 's1', messageID: 'm1' });
    expect(result.content[0].text).toContain('未发现值得长期保存');
  } finally {
    await cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
});
