/**
 * 识别"模型输出的是工具调用，而不是 JSON"。
 *
 * 提取会话禁止执行工具，但工具定义仍可能被宿主暴露给模型；部分 provider 在
 * 调用被拒绝后会把工具调用以原始标记（如 DeepSeek 的 DSML）当作文本返回。
 * 这里只做形态识别：整份拒绝，不剥离、不捞子串、不修复。
 *
 * 判据只认已取证的连续结构：输出起始的 DSML `calls>` 外框，后接空白，
 * 再跟完整的具名 `invoke ...>` 起始标签。术语说明、围栏示例、截断 JSON、
 * 未闭合标签都不算；无法确定时交给 core 记 invalid_json。
 */
const DSML_INVOKE_FRAME =
  /^(?:<｜｜DSML｜｜|<｜DSML｜)\s*calls>\s*(?:<｜｜DSML｜｜|<｜DSML｜)\s*invoke\s+name="[^"]+"[^>]*>/;

export function looksLikeToolCallOutput(text: string): boolean {
  return DSML_INVOKE_FRAME.test(text.trim());
}
