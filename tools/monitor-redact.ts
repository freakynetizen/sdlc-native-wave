/**
 * Hides passwords, tokens and keys in what a session shows. Runs on the machine of the owner, before anything is sent to
 * the session monitor. It knows secrets by the word beside them or by their shape, so one written into a plain sentence
 * can slip through; when in doubt it hides. Pictures cannot be read here and stay behind.
 */
import { parse } from "./monitor-transcript.js";

export const MARK = "[đã che]";
/** Raise when a rule changes: copies made with older rules are then sent again whole. */
export const RULES = 1;

const L = String.raw`(?<![\p{L}\p{N}])`, KEY = String.raw`[ _-]?key`;
const WORD = String.raw`(?:password|passwd|passphrase|passcode|pwd|(?:db|user)[_-]?pass|${L}pass|mật[ _-]?khẩu|${L}mat[ _-]?khau|${L}mk|secret(?:(?:[ _-]?access)?${KEY}(?:[_-]?base)?)?|token|(?:api|access|private|account|encryption|signing|auth|shared)${KEY}|credentials?|${L}otp|${L}mã pin)\d?(?![\p{L}\p{N}])`;
/** A value with its opening quote; the closing one stays where it is. */
const VALUE = String.raw`(\\["']|["'${"`"}]|)`;
const ENDS: Record<string, RegExp> = { '"': /^(?:\\[^]|[^"\\\n])*/, "'": /^(?:\\[^]|[^'\\\n])*/, "`": /^[^`\n]*/, '\\"': /^(?:(?!\\")[^\n])*/, "\\'": /^(?:(?!\\')[^\n])*/, "": /^[^\s"'`]+/ };

const KEYED = new RegExp(String.raw`(${WORD})([\\"'${"`"}*\])]{0,4}\s*(?::=|=>|[:=])(?![=>])[ \t*]*\n?[ \t]*)${VALUE}`, "giu");
const FLAG = new RegExp(String.raw`(--[\w-]{0,40}?${WORD}|\bsshpass\s+-p)([ \t]+)${VALUE}(?!-)`, "giu");
const BESIDE = new RegExp(String.raw`(${WORD})((?:[ \t*|]+(?:[^\s:|]{1,20}[ \t]+){0,4}?(?:là|is)(?=[ \t]))?[ \t*|]+)${VALUE}`, "giu");
const NAMED = new RegExp(`${WORD}$`, "iu");
const SHAPES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----[^]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$)/g, MARK],
  [/(:\/\/[^\s:/@"'<>]{0,200}:)[^\s/"'<>]{1,500}@/g, `$1${MARK}@`],
  [/((?:authorization|set-cookie|cookie)["']?\s*[:=]\s*["']?)[^\n"']+/gi, `$1${MARK}`],
  [/\b(bearer|basic)\s+[\w.~+/-]{12,}=*/gi, `$1 ${MARK}`],
  [/\b(?:sk-[\w-]{16,}|gh[pousr]_\w{16,}|github_pat_\w{16,}|glpat-[\w-]{16,}|xox[a-z]-[\w-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|ya29\.[\w-]{20,}|npm_\w{30,}|hf_\w{20,}|pypi-[\w-]{20,}|eyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?)/g, MARK],
  [/(\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\n|;]{0,200}?\s-p)(?!\[đã)[^\s"']+/g, `$1${MARK}`],
];
const LOGIN = /((?<=\s)(?:-u|--user)[ =]+["']?)([^\s:"']+):(?!\[đã)([^\s"']+)/g;

/** Words and references that stand where a secret could, but are none. */
const HARMLESS = /^(?:true|false|null|undefined|none|nil|string|number|boolean|str|bool|int|yes|no|required|optional|include|omit|same-origin|\*+|\.{3}|…|\$\{?[\w.:-]+\}?|%\w+%|\{\{[^}]*\}\}|<[^>]*>|(?:process\.env|os\.environ|import\.meta\.env)[\w.[\]"']*)?[,;.)\]}]*$/i;
/** Letters with digits or signs: not a word of a sentence. */
const secretive = (v: string): boolean => { const s = v.replace(/[,;.:)\]}|]+$/, ""); return s.length >= 6 && /\p{L}/u.test(s) && /[\d!@#$%^&*]/.test(s); };

/** `code`: a page with its own script, where an unquoted value is mostly an expression that has to keep working. */
export function redact(text: string, code = false): string {
  let out = text;
  for (const [shape, to] of SHAPES) out = out.replace(shape, to);
  out = out.replace(LOGIN, (all, before, user, pass) => (/^\d+$/.test(user) && /^\d+$/.test(pass) ? all : `${before}${user}:${MARK}`));
  const hide = (rule: RegExp, sure: (sep: string, quote: string) => boolean): void => {
    let done = "", from = 0;
    rule.lastIndex = 0;
    for (let m = rule.exec(out); m; m = rule.exec(out)) {
      const at = m.index + m[0].length, value = ENDS[m[3]!]!.exec(out.slice(at, at + 4096))?.[0] ?? "";
      const count = /token$/i.test(m[1]!) && /^[\d.,_]+[kKmM]?[.,;)]*$/.test(value); // tokens used, not a token
      if (!value || HARMLESS.test(value) || value.startsWith("[đã") || count || !(sure(m[2]!, m[3]!) || secretive(value))) continue;
      done += out.slice(from, at) + MARK;
      rule.lastIndex = from = at + value.length;
    }
    out = done + out.slice(from);
  };
  hide(KEYED, (sep, quote) => !sep.includes("\n") && !(code && !quote));
  hide(FLAG, () => true);
  hide(BESIDE, () => false);
  return out;
}

/** The same through the input of a tool, where the name of a field can say what its value is. */
export function redactIn(v: any): any {
  if (typeof v === "string") return redact(v);
  if (Array.isArray(v)) return v.map(redactIn);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, NAMED.test(k) && typeof x === "string" && !HARMLESS.test(x) ? MARK : redactIn(x)]));
}
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
export const redactDoc = (text: string, kind: string): string => redact(text.replace(/data:image\/[\w.+-]+;base64,[\w+/=]+/g, BLANK), kind === "html");

const NO_PICTURE = "[Hình không được gửi, vì không che được nội dung trong hình]";
function block(b: any): any[] {
  if (b?.type === "text") return [{ type: "text", text: redact(String(b.text ?? "")) }];
  if (b?.type === "thinking") return [{ type: "thinking", thinking: redact(String(b.thinking ?? "")) }];
  if (b?.type === "tool_use") return [{ type: "tool_use", id: b.id, name: b.name, input: redactIn(b.input ?? {}) }];
  if (b?.type === "tool_result") return [{ type: "tool_result", tool_use_id: b.tool_use_id, is_error: b.is_error, content: typeof b.content === "string" ? redact(b.content) : Array.isArray(b.content) ? b.content.flatMap(block) : [] }];
  return b?.type === "image" ? [{ type: "text", text: NO_PICTURE }] : [];
}
/** A prompt typed while Claude was at work: Claude Code records it as an attachment. */
export function queued(r: any): string {
  const a = r?.type === "attachment" ? r.attachment : null;
  if (a?.type !== "queued_command" || (a.commandMode ?? "prompt") !== "prompt" || (a.origin && a.origin.kind !== "human") || a.isMeta) return "";
  return typeof a.prompt === "string" ? a.prompt : Array.isArray(a.prompt) ? a.prompt.map((p: any) => p?.text ?? "").join("\n") : "";
}
/** What others may see of a line of a transcript; null for bookkeeping (account ids, raw API requests, settings). */
export function cleanLine(line: string): string | null {
  const r = parse(line);
  if (r?.type === "ai-title" || r?.type === "custom-title") return JSON.stringify({ type: r.type, aiTitle: r.aiTitle && redact(String(r.aiTitle)), customTitle: r.customTitle && redact(String(r.customTitle)) });
  const { timestamp, cwd, gitBranch, isMeta, isCompactSummary } = r ?? {}, typed = queued(r);
  if (typed) return JSON.stringify({ type: "user", timestamp, cwd, gitBranch, message: { content: redact(typed) } });
  if (r?.type !== "user" && r?.type !== "assistant") return null;
  const c = r.message?.content;
  return JSON.stringify({ type: r.type, timestamp, cwd, gitBranch, isMeta, isCompactSummary, message: { content: typeof c === "string" ? redact(c) : Array.isArray(c) ? c.flatMap(block) : [] } });
}
