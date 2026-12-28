export const MODEL = 'gpt-6.3-astra';
export function check(condition, message) {
  if (!condition) throw new Error(message);
}
export const sensitive = (text) =>
  /(?:\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:xox[baprs]-|glpat-|npm_)[\w-]{20,}|\bBearer\s+[a-zA-Z0-9_.-]{24,}|\b(?:password|client_secret|api_key|access_token)\s*["']?\s*[:=]\s*["'][^"'\s]{12,}["'])/i.test(
    text,
  ) ||
  /(?:-----BEGIN [\w ]*PRIVATE KEY-----|(?:sk-(?:proj-)?|(?:sk|rk)_(?:live|test)_|whsec_|EZTK|AIza|gh[pousr]_|github_pat_)[A-Za-z0-9_-]{22,}|mongodb(?:\+srv)?:\/\/[^/\s]+@)/.test(
    text,
  );
