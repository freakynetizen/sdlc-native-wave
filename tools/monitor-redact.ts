/**
 * Hides passwords, tokens and keys in what a session shows. Runs on the machine of the owner, before anything is sent to
 * the session monitor. It knows secrets by the word beside them or by their shape, so one written into a plain sentence
 * can slip through; when in doubt it hides. Pictures cannot be read here and stay behind.
 */
import { parse } from "./monitor-transcript.js";

export const MARK = "[đã che]";
/** Raise when a rule changes: copies made with older rules are then sent again whole. */
export const RULES = 2;

const L = String.raw`(?<![\p{L}\p{N}])`, KEY = String.raw`[ _-]?key`;
const BASE = String.raw`(?:password|passwd|passphrase|passcode|pwd|(?:db|user)[_-]?pass(?!\p{L})|${L}pass(?!\p{L})|mật[ _-]?khẩu|${L}mat[ _-]?khau|${L}mk(?!\p{L})|secret(?:(?:[ _-]?access)?${KEY}(?:[_-]?base)?)?|token|(?:api|access|private|account|encryption|signing|auth|shared)${KEY}|credential|${L}otp(?!\p{L})|${L}mã pin(?!\p{L}))`;
const WORD = String.raw`${BASE}s?\d?(?![\p{L}\p{N}])`;
/** The word inside the name of a setting: DB_PASSWORD_PROD, JWT_SECRET_V2. */
const NAME = String.raw`${BASE}[\p{L}\p{N}_.-]{0,40}`;
const REST = new RegExp(String.raw`^${BASE}s?\d*`, "iu");
/** A name about a secret that holds none: token_usage, passwordLabel, tokenizer. Its value has to look like a secret itself. */
const about = (name: string): boolean => {
  const rest = name.replace(REST, "");
  return /^\p{Ll}/u.test(rest) || /usage|count|type|limit|length|min|max|rate|expir|ttl|size|policy|field|label|hint|reset|url|uri|endpoint|file|path|placeholder|input|text|title|message|error|name|icon|button|visible|show/i.test(rest);
};
/** A value with its opening quote; the closing one stays where it is. */
const VALUE = String.raw`(\\["']|["'${"`"}]|)`;
const ENDS: Record<string, RegExp> = { '"': /^(?:\\[^]|[^"\\\n])*/, "'": /^(?:\\[^]|[^'\\\n])*/, "`": /^[^`\n]*/, '\\"': /^(?:(?!\\")[^\n])*/, "\\'": /^(?:(?!\\')[^\n])*/, "": /^[^\s"'`]+/ };

const KEYED = new RegExp(String.raw`(${NAME})([\\"'${"`"}*\])]{0,4}\s*(?::=|=>|[:=])(?![=>])[ \t*]*\n?[ \t]*)${VALUE}`, "giu");
const FLAG = new RegExp(String.raw`(--[\w-]{0,40}?${WORD}|\bsshpass\s+-p)([ \t]+)${VALUE}(?!-)`, "giu");
const BESIDE = new RegExp(String.raw`(${WORD})((?:[ \t*|]+(?:[^\s:|]{1,20}[ \t]+){0,4}?(?:là|is)(?=[ \t]))?[ \t*|]+)${VALUE}`, "giu");
const PHRASE = new RegExp(String.raw`(${WORD})((?:[ \t]+[^\s:=|"'${"`"}]{1,20}){1,5}[ \t]*:[ \t]*)${VALUE}`, "giu");
/** Two fields side by side: `"name": "DB_PASSWORD", "value": "x"`, also as YAML or as attributes. */
const PAIR = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:name|key|id|variable)\\?["']?\s*[:=]\s*(?:\\?["'])?[\w.:-]{0,60}?(${NAME})(\\?["']?\s*[,;]?[^\n<>{}]{0,120}?(?:\n[ \t]*(?:\d+[ \t]+)?)?\\?["']?(?<![\p{L}\p{N}])value\\?["']?\s*[:=]\s*)${VALUE}`, "giu");
const PAIR_BACK = new RegExp(String.raw`((?<![\p{L}\p{N}])value\\?["']?\s*[:=]\s*\\?["'])([^"'\n\\]+)(\\?["'][^\n<>{}]{0,120}?(?<![\p{L}\p{N}])(?:name|key|id|variable)\\?["']?\s*[:=]\s*\\?["'][\w.:-]{0,60}?(${NAME}))`, "giu");
const ELEMENT = new RegExp(String.raw`(<[\w.:-]{0,60}?(${NAME})(?:\s[^<>]{0,300})?>)([^]{1,4096}?)(?=<\/)`, "giu");
const LIST = new RegExp(String.raw`((${NAME})\\?["']?\s*[:=]\s*)\[([^\]]{1,4096})\]`, "giu");
/** A setting whose value stands on the lines below it. */
const BELOW = new RegExp(String.raw`(${NAME})["']?[ \t]*:[ \t]*(?:[|>][+-]?\d*[ \t]*)?$`, "iu");
const NAMED = new RegExp(String.raw`(${NAME})$`, "iu");
const secretName = (s: unknown): boolean => { const m = typeof s === "string" && s.length <= 200 ? NAMED.exec(s) : null; return !!m && !about(m[1]!); };
const SHAPES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----[^]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$)/g, MARK],
  [/(:\/\/[^\s:/@"'<>]{0,200}:)[^\s/"'<>]{1,500}@/g, `$1${MARK}@`],
  [/((?:authorization|set-cookie|cookie)["']?\s*[:=]\s*["']?)[^\n"']+/gi, `$1${MARK}`],
  [/\b(bearer|basic)\s+[\w.~+/-]{12,}=*/gi, `$1 ${MARK}`],
  [/\b(?:sk-[\w-]{16,}|gh[pousr]_\w{16,}|github_pat_\w{16,}|glpat-[\w-]{16,}|xox[a-z]-[\w-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|ya29\.[\w-]{20,}|npm_\w{30,}|hf_\w{20,}|pypi-[\w-]{20,}|eyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?|(?:sk|rk|pk)_(?:live|test)_\w{10,}|whsec_[\w+/=]{16,}|GOCSPX-[\w-]{10,}|SG\.[\w-]{16,}\.[\w-]{16,}|hvs\.[\w-]{16,}|dop_v1_\w{20,}|shp(?:at|ss|ca|pa)_\w{16,}|ATATT[\w=-]{20,}|AccountKey=[\w+/=]{16,})/g, MARK],
  [/(?<![\w])(\d{8,10}):[\w-]{35}(?![\w-])/g, `$1:${MARK}`], // Telegram; its API puts "bot" before the number
  [/(\/bot\d{8,10}):[\w-]{30,}/g, `$1:${MARK}`],
  [/(hooks\.slack\.com\/(?:services|workflows|triggers)\/|discord(?:app)?\.com\/api\/webhooks\/|webhook\.office\.com\/)(?!\[đã)[^\s"'<>]+/g, `$1${MARK}`],
  [/([?&;](?:amp;)?(?:sig|signature|x-amz-signature|x-goog-signature)=)(?!\[đã)[^&\s"'<>]+/gi, `$1${MARK}`],
  [/(\bnet1?\s+user\s+(?:"[^"\n]+"|[^\s"]+)\s+)(?![/*\s]|\[đã)("[^"\n]*"|[^\s"]+)/gi, `$1${MARK}`],
  [/(\bnet1?\s+use\s+[^\n]{0,200}?\\\\\S+\s+)(?![/*\s]|\[đã)("[^"\n]*"|[^\s"]+)/gi, `$1${MARK}`],
  [/(ConvertTo-SecureString\b[^\n|;"'$]{0,80}["'])[^"'\n]+/gi, `$1${MARK}`],
  [/(ConvertTo-SecureString\s+(?:-String\s+)?)(?![-"'$(]|\[đã)[^\s"']+/gi, `$1${MARK}`],
  [/(\bredis-cli\b[^\n|;]{0,200}?\s(?:-a|--pass)\s+["']?)(?!\[đã)[^\s"']+/g, `$1${MARK}`],
  [/(\b(?:docker|podman|helm|az|oc|skopeo)\b[^\n|;]{0,60}?\blogin\b[^\n|;]{0,200}?\s-p\s+["']?)(?!\[đã)[^\s"']+/g, `$1${MARK}`],
  [/(\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\n|;]{0,200}?\s-p)(?!\[đã)[^\s"']+/g, `$1${MARK}`],
];
const LOGIN = /((?<=\s)(?:-u|--user)[ =]+["']?)([^\s:"'+][^\s:"']*):(?!\[đã)([^\s"']+)/g;

/** Words and references that stand where a secret could, but are none. */
const HARMLESS = /^(?:true|false|null|undefined|none|nil|string|number|boolean|str|bool|int|yes|no|required|optional|include|omit|same-origin|inherit|[|>][+-]?\d*|[[{(]+|\*+|\.{3}|…|\$\{?[\w.:-]+\}?|%\w+%|\{\{[^}]*\}\}|<[^>]*>|(?:process\.env|os\.environ|import\.meta\.env)[\w.[\]"']*)?[,;.)\]}]*$/i;
/** Letters with digits or signs: not a word of a sentence. */
const secretive = (v: string): boolean => { const s = v.replace(/[,;.:)\]}|]+$/, ""); return s.length >= 6 && /\p{L}/u.test(s) && /[\d!@#$%^&*]/.test(s); };

const spare = (v: string): boolean => !v.trim() || HARMLESS.test(v.trim()) || v.includes("[đã");
/** Hides the lines that belong to a setting above them: a YAML block or list. Line numbers of a Read result may stand before each. */
function below(text: string): string {
  if (!text.includes("\n")) return text;
  const lines = text.split("\n"), cut = (l: string): [string, string, string] => { const m = /^([ \t]*\d+[\t→])?([ \t]*)([^]*)$/.exec(l)!; return [m[1] ?? "", m[2]!, m[3]!]; };
  for (let i = 0; i < lines.length - 1; i++) {
    const l = lines[i]!, m = l.length <= 500 ? BELOW.exec(l.replace(/\r$/, "")) : null;
    if (!m || about(m[1]!)) continue;
    const deep = cut(l)[1].length, block = /[|>][+-]?\d*[ \t]*\r?$/.test(l);
    for (let k = i + 1; k < lines.length; k++) {
      const [number, indent, rest] = cut(lines[k]!), item = /^- +/.exec(rest)?.[0] ?? "";
      if (!rest.trim()) continue;
      if (block ? indent.length <= deep : !item || indent.length < deep) break;
      if (!rest.includes("[đã")) lines[k] = number + indent + (block ? "" : item) + MARK;
    }
  }
  return lines.join("\n");
}

/** `code`: a page with its own script, where an unquoted value is mostly an expression that has to keep working. */
export function redact(text: string, code = false): string {
  let out = below(text);
  for (const [shape, to] of SHAPES) out = out.replace(shape, to);
  out = out.replace(LOGIN, (all, before, user, pass) => (/^\d+$/.test(user) && /^\d+$/.test(pass) ? all : `${before}${user}:${MARK}`));
  out = out.replace(ELEMENT, (all, tag, name, value) => (spare(value) || (about(name) && !secretive(value)) ? all : tag + MARK))
    .replace(LIST, (all, before, name, items) => (spare(items) || items.includes("đã che") || about(name) || /^[\s\d.,]*$/.test(items) ? all : `${before}["${MARK}"]`))
    .replace(PAIR_BACK, (all, before, value, after, name) => (spare(value) || about(name) ? all : before + MARK + after));
  const hide = (rule: RegExp, sure: (sep: string, quote: string) => boolean, named = true): void => {
    let done = "", from = 0;
    rule.lastIndex = 0;
    for (let m = rule.exec(out); m; m = rule.exec(out)) {
      const at = m.index + m[0].length, whole = ENDS[m[3]!]!.exec(out.slice(at, at + 4096))?.[0] ?? "", value = m[3] ? whole : whole.replace(/[}\]),;]+$/, "");
      const count = /token/i.test(m[1]!) && /^[\d.,_]+[kKmM]?[.,;)]*$/.test(value); // tokens used, not a token
      if (!value || HARMLESS.test(value) || value.startsWith("[đã") || count || !(((!named || !about(m[1]!)) && sure(m[2]!, m[3]!)) || secretive(value))) continue;
      done += out.slice(from, at) + MARK;
      rule.lastIndex = from = at + value.length;
    }
    out = done + out.slice(from);
  };
  hide(PAIR, (_, quote) => !(code && !quote));
  hide(KEYED, (sep, quote) => !sep.includes("\n") && !(code && !quote));
  hide(FLAG, () => true, false);
  hide(BESIDE, () => false);
  hide(PHRASE, () => false);
  return out;
}

/** The same through the input of a tool, where the name of a field, or the name beside a value, can say what it is. */
export function redactIn(v: any, secret = false): any {
  if (typeof v === "string") return secret && !HARMLESS.test(v) ? MARK : redact(v);
  if (typeof v === "number") return secret ? MARK : v;
  if (Array.isArray(v)) return v.map((x) => redactIn(x, secret));
  if (!v || typeof v !== "object") return v;
  const named = ["name", "key", "id", "variable"].some((k) => secretName(v[k]));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactIn(x, secret || (secretName(k) && !(/token/i.test(k) && typeof x === "number")) || (named && /^(?:value|val|content|data|default)$/i.test(k)))]));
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
