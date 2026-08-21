// Thrown by tool handlers for expected, tool-result-worthy failures (not
// found, ownership mismatch, ambiguous match) so the dispatcher can turn
// them into a tool_result with is_error: true instead of a 500.
export class ToolError extends Error {}
