import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, defaultLogFile, logError } from '../src/log';

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'agent-memory-log-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  delete process.env.AGENT_MEMORY_LOG_FILE;
});

describe('plugin file logger', () => {
  test('writes timestamp, event and enumerated error code', () => {
    const file = join(tempDir(), 'nested', 'agent-memory.log');
    createLogger({ file }).error('Capture extraction failed', new Error('invalid_json'));

    const [line] = readFileSync(file, 'utf8').trim().split('\n');
    expect(line).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z error :: /);
    expect(line).toContain('Capture extraction failed');
    expect(line).toContain('invalid_json');
  });

  test('appends instead of overwriting', () => {
    const file = join(tempDir(), 'agent-memory.log');
    const logger = createLogger({ file });
    logger.error('auto memory failed');
    logger.error('v2 event bridge failed');

    const lines = readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('auto memory failed');
    expect(lines[1]).toContain('v2 event bridge failed');
  });

  test('rotates once the size cap is reached', () => {
    const file = join(tempDir(), 'agent-memory.log');
    const logger = createLogger({ file, maxBytes: 80 });
    logger.error('auto memory failed', new Error('generator_failed'));
    logger.error('v2 event bridge failed', new Error('generator_failed'));

    expect(readFileSync(`${file}.1`, 'utf8')).toContain('auto memory failed');
    const current = readFileSync(file, 'utf8');
    expect(current).toContain('v2 event bridge failed');
    expect(current).not.toContain('auto memory failed');
  });

  test('does nothing when disabled', () => {
    const file = join(tempDir(), 'disabled.log');
    expect(() => createLogger({ file: '' }).error('ignored')).not.toThrow();
    expect(existsSync(file)).toBe(false);
    expect(typeof logError).toBe('function');
  });

  test('never throws when the log path is unusable', () => {
    const dir = tempDir();
    const blocker = join(dir, 'blocker');
    writeFileSync(blocker, 'not a directory');
    const original = console.error;
    console.error = () => undefined;
    try {
      expect(() =>
        createLogger({ file: join(blocker, 'agent-memory.log') }).error('boom'),
      ).not.toThrow();
    } finally {
      console.error = original;
    }
  });

  test('honours AGENT_MEMORY_LOG_FILE', () => {
    const file = join(tempDir(), 'custom.log');
    process.env.AGENT_MEMORY_LOG_FILE = file;
    expect(defaultLogFile()).toBe(file);
  });

  test('only logs enumerated error codes', () => {
    const file = join(tempDir(), 'enum.log');
    createLogger({ file }).error('Capture extraction failed', new Error('totally_made_up_code'));
    const line = readFileSync(file, 'utf8');
    expect(line).toContain('unknown_error');
    expect(line).not.toContain('totally_made_up_code');
  });

  test('does not write short credential-like messages', () => {
    const file = join(tempDir(), 'cred.log');
    createLogger({ file }).error('Capture extraction failed', new Error('abc123'));
    const line = readFileSync(file, 'utf8');
    expect(line).toContain('unknown_error');
    expect(line).not.toContain('abc123');
  });

  test('maps unknown event names to unknown_event', () => {
    const file = join(tempDir(), 'event.log');
    createLogger({ file }).error('some random event');
    const line = readFileSync(file, 'utf8');
    expect(line).toContain('unknown_event');
    expect(line).not.toContain('some random event');
  });

  test('does not throw on null-prototype error', () => {
    const file = join(tempDir(), 'weird.log');
    const weird = Object.create(null) as unknown;
    expect(() => createLogger({ file }).error('auto memory failed', weird)).not.toThrow();
    const line = readFileSync(file, 'utf8');
    expect(line).toContain('auto memory failed');
    expect(line).toContain('unknown_error');
  });

  test('creates the log file with owner-only permissions', () => {
    const file = join(tempDir(), 'private.log');
    createLogger({ file }).error('auto memory failed');
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});
