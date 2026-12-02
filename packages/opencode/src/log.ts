import { appendFileSync, chmodSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * 插件自有日志：直接写本地文件，不依赖宿主 client.app.log / TUI。
 *
 * 只写固定事件名 + 确切错误码枚举；不读取宿主异常正文，也不接收任意 extra。
 * 任何写入失败都不得影响主流程。
 */
const DEFAULT_MAX_BYTES = 1_000_000;
const MAX_LINE_BYTES = 4_096;
const LOG_MODE = 0o600;

const EVENTS = new Set([
  'Pinned-memory overlay failed',
  'Session summary archive failed',
  'Capture extraction failed',
  'Session compaction archive failed',
  'capture materials failed',
  'auto memory failed',
  'v2 event bridge failed',
  'session_cleanup_failed',
]);

const ERROR_CODES = new Set([
  'invalid_json',
  'invalid_output',
  'extractor_no_text',
  'session_create_failed',
  'missing_api_key',
  'generator_empty',
  'generator_response_too_large',
  'generator_timeout',
  'model_selection_unsupported',
  'tool_isolation_unsupported',
  'tool_call_instead_of_json',
  'instructions_unreadable',
  'instructions_too_large',
  'session_cleanup_failed',
  'credential_in_instructions',
  'generator_failed',
]);

/** 默认日志路径；AGENT_MEMORY_LOG_FILE 可覆盖，测试环境默认关闭。 */
export function defaultLogFile(): string {
  const override = process.env.AGENT_MEMORY_LOG_FILE;
  if (override) return override;
  if (process.env.NODE_ENV === 'test') return '';
  return join(homedir(), '.local/share/opencode/log/agent-memory.log');
}

/** 只接受枚举内的确切错误码；未知一律 unknown_error，绝不写原文。 */
function normalizeCode(value: unknown): string {
  let candidate: unknown = value;
  if (value && typeof value === 'object' && !(value instanceof Error)) {
    candidate = (value as { error?: unknown }).error;
  }
  const text =
    candidate instanceof Error ? candidate.message : typeof candidate === 'string' ? candidate : '';
  if (ERROR_CODES.has(text) || /^generator_http_\d{3}$/.test(text)) return text;
  return 'unknown_error';
}

export interface LoggerOptions {
  file?: string;
  maxBytes?: number;
}

export interface PluginLogger {
  error(event: string, error?: unknown): void;
}

/** 创建文件日志；file 为空字符串时禁用（测试/显式关闭）。 */
export function createLogger(options: LoggerOptions = {}): PluginLogger {
  const file = options.file ?? defaultLogFile();
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  const write = (event: string, error?: unknown) => {
    if (!file) return;
    let line: string;
    try {
      const safeEvent = EVENTS.has(event) ? event : 'unknown_event';
      const code = error === undefined ? '' : normalizeCode(error);
      const suffix = code ? ` :: ${code}` : '';
      line = `${new Date().toISOString()} error :: ${safeEvent}${suffix}\n`;
      if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
        line = line.slice(0, MAX_LINE_BYTES);
      }
    } catch {
      return;
    }
    try {
      const dir = dirname(file);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      try {
        if (existsSync(file) && statSync(file).size + Buffer.byteLength(line, 'utf8') > maxBytes) {
          renameSync(file, `${file}.1`);
        }
      } catch {
        // 轮转失败不阻塞本次写入
      }
      appendFileSync(file, line, { encoding: 'utf8', mode: LOG_MODE });
      try {
        if ((statSync(file).mode & 0o077) !== 0) chmodSync(file, LOG_MODE);
      } catch {
        // 权限收紧失败不阻塞；日志正文不含材料/凭据
      }
    } catch {
      // 日志失败不影响主流程，也不把原始异常写回任何输出
    }
  };

  return { error: write };
}

const defaultLogger = createLogger();

/** 记录错误：固定事件名 + 枚举内错误码，不写正文。 */
export function logError(event: string, error?: unknown): void {
  defaultLogger.error(event, error);
}
