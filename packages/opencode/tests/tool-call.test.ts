import { describe, expect, test } from 'bun:test';
import { looksLikeToolCallOutput } from '../src/capture/tool-call';

describe('looksLikeToolCallOutput', () => {
  test('detects the DeepSeek DSML frame seen in the real failure', () => {
    const text = `
<｜｜DSML｜｜ calls>
<｜｜DSML｜｜ invoke name="read">
<｜｜DSML｜｜ parameter name="filePath" string="true">/tmp/design.md</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>`;
    expect(looksLikeToolCallOutput(text)).toBe(true);
  });

  test('does not flag a DSML frame without a named invoke tag', () => {
    expect(looksLikeToolCallOutput('<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ tool>')).toBe(false);
    expect(looksLikeToolCallOutput('<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="read"')).toBe(
      false,
    );
  });

  test('does not flag fenced or embedded examples with both markers', () => {
    const fenced = '```\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="read">\n```';
    expect(looksLikeToolCallOutput(fenced)).toBe(false);
    const prose = '说明：<｜｜DSML｜｜ calls> 是外框，<｜｜DSML｜｜ invoke name="read"> 是调用。';
    expect(looksLikeToolCallOutput(prose)).toBe(false);
    const truncated = '{"candidates":[{"title":"<｜｜DSML｜｜ calls> <｜｜DSML｜｜ invoke name=';
    expect(looksLikeToolCallOutput(truncated)).toBe(false);
  });

  test('requires a standalone, quoted, non-empty name attribute', () => {
    const frame = (attribute: string) => `<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke ${attribute}>`;
    expect(looksLikeToolCallOutput(frame('name=>'))).toBe(false);
    expect(looksLikeToolCallOutput(frame('name="read>'))).toBe(false);
    expect(looksLikeToolCallOutput(frame('tool-name="read"'))).toBe(false);
    expect(looksLikeToolCallOutput(frame('name="read"'))).toBe(true);
  });

  test('does not flag terminology or XML examples', () => {
    expect(looksLikeToolCallOutput('术语说明：<tool_calls> 是工具调用标记。')).toBe(false);
    expect(looksLikeToolCallOutput('示例：\n<function_call name="read"></function_call>')).toBe(
      false,
    );
    expect(looksLikeToolCallOutput('未闭合：\n<function_call name="read"')).toBe(false);
  });

  test('does not flag JSON arrays or objects containing marker strings', () => {
    expect(looksLikeToolCallOutput('[{"title":"｜DSML｜"}]')).toBe(false);
    expect(looksLikeToolCallOutput('{"candidates":[{"title":"｜DSML｜"}]}')).toBe(false);
  });

  test('accepts normal JSON and empty text', () => {
    expect(looksLikeToolCallOutput('{"candidates":[]}')).toBe(false);
    expect(looksLikeToolCallOutput('')).toBe(false);
  });
});
