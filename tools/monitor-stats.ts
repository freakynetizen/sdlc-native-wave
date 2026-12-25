/**
 * The figures of a session that used a wave, for the session monitor: how long the work took, how many prompts and tokens,
 * what was done, what the agents told each other, and the lessons. Worked out where the session ran, from its transcripts
 * and the retro of the wave; texts come out with secrets hidden.
 *
 * Time worked = first to last message, less the time Claude stood still for the user: from the end of an answer to the
 * next prompt, and from a question or plan to its answer. While a subagent is at work Claude does not stand still. The
 * wait for a click on a permission prompt is not on record, so it counts as work.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { queued, redact } from "./monitor-redact.js";
import { agentsDir, agentsOf, asked, blocks, parse, readLines, type Transcript } from "./monitor-transcript.js";
import type { Wave } from "./monitor-wave.js";

export interface Talk { at: string; from: string; to: string; text: string }
export interface Tokens { input: number; cacheWrite: number; cacheRead: number; output: number }
export interface Stats {
  started: string; ended: string; /** ms */ worked: number; waited: number; prompts: number; tokens: Tokens; agents: number;
  asks: { at: string; text: string }[]; files: string[]; talks: Talk[]; /** more than listed, when there are many */ talked: number;
  lessons: { wave: string; text: string }[];
}
export const LEAD = "Claude chính";
const MAX = { asks: 100, files: 200, talks: 500, lessons: 100 };
const STUCK = 10 * 60_000; // no answer to a tool result for this long: the session was closed, not thinking

type Span = [from: number, to: number];
const merged = (spans: Span[]): Span[] => {
  const out: Span[] = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) { const last = out.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], b); else if (b > a) out.push([a, b]); }
  return out;
};
const lengthOf = (spans: Span[]): number => spans.reduce((n, [a, b]) => n + b - a, 0);
/** Length of a that b covers too; both merged. */
function overlap(a: Span[], b: Span[]): number {
  let n = 0;
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    n += Math.max(0, Math.min(a[i]![1], b[j]![1]) - Math.max(a[i]![0], b[j]![0]));
    if (a[i]![1] < b[j]![1]) i++; else j++;
  }
  return n;
}

function* records(file: string): Generator<any> {
  for (let from = 0, more = true; more;) {
    const got = readLines(file, from);
    from = got.next; more = got.more;
    for (const line of got.lines) { const r = parse(line); if (r) yield r; }
  }
}
const textOf = (content: unknown): string => blocks(content).filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n");
/** What the user typed, without the notes the editor puts before it; "" when nobody typed this. */
function typed(r: any): string {
  if (r.type !== "user" || r.isMeta || r.isCompactSummary || r.isSidechain || (r.origin && r.origin.kind !== "human")) return "";
  const t = textOf(r.message?.content).replace(/<(ide_\w+|system-reminder)>[^]*?<\/\1>/g, "").trim();
  return t.startsWith("[Request interrupted") ? "" : asked(redact(t));
}
const short = (s: unknown, max = 200): string => redact(String(s ?? "")).trim().replace(/\s+/g, " ").slice(0, max);
const tag = (text: string, name: string): string => new RegExp(`<${name}>([^]*?)</${name}>`).exec(text)?.[1] ?? "";

/** Lessons of a retro: rows `| L-n | from | op | lesson | source |`; op NONE says why there is none. */
export function lessonsOf(w: Wave): string[] {
  let doc = "";
  try { doc = fs.readFileSync(path.join(w.root, ".wave", w.slug, "retro.md"), "utf8"); } catch { return []; }
  return doc.split(/\r?\n/).filter((l) => /^\|\s*L-\d+\s*\|/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|")))
    .filter((c) => c[3] && !/^NONE\b/.test(c[2]!) && !c[3].startsWith("<")).map((c) => short(c[3], 500));
}

const cache = new Map<string, { look: string; stats: Stats }>();
export function statsOf(s: Transcript, waves: Wave[]): Stats {
  const names = agentsOf(s.file), files = [s.file, ...[...names.keys()].map((a) => path.join(agentsDir(s.file), a))];
  const stamp = (f: string): string => { const st = fs.statSync(f, { throwIfNoEntry: false }); return st ? `${st.size}.${st.mtimeMs}` : ""; };
  const look = JSON.stringify([files, files.map(stamp), waves.map((w) => stamp(path.join(w.root, ".wave", w.slug, "retro.md")))]), had = cache.get(s.file);
  if (had?.look === look) return had.stats;

  const usage = new Map<string, Tokens>(), written = new Set<string>(), talks: Talk[] = [], asks: Stats["asks"] = [], prompts = new Set<string>();
  const calls = new Map<string, { name: string; to: string; file: string; at: number }>(), byId = new Map<string, string>();
  const waits: Span[] = [], busy: Span[] = [];
  let first = 0, last = 0;
  const say = (at: string, from: string, to: string, text: unknown): void => { talks.push({ at, from, to, text: short(text) }); };

  const pass = (file: string, me: string, lead: boolean): void => {
    let before = 0, stood: "answer" | "result" | "" = "";
    for (const r of records(file)) {
      const extra = lead ? queued(r) : "", at = String(r.timestamp ?? ""), t = Date.parse(at);
      if (!extra && r.type !== "user" && r.type !== "assistant") continue;
      const content = blocks(r.message?.content), results = content.filter((b) => b.type === "tool_result"), text = extra ? asked(redact(extra)) : lead ? typed(r) : "";
      if (text) {
        const id = extra ? `queued ${r.uuid ?? at}` : String(r.promptId ?? r.uuid ?? `${at} ${prompts.size}`);
        if (!prompts.has(id)) { prompts.add(id); asks.push({ at, text }); }
      }
      if (r.type === "assistant" && r.message?.id && r.message.usage) {
        const u = r.message.usage, row: Tokens = { input: u.input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 }, had = usage.get(r.message.id);
        if (!had || row.output > had.output) usage.set(r.message.id, row); // lines of one answer repeat it
      }
      for (const b of content) {
        if (b.type === "tool_use") {
          const i = b.input ?? {}, name = String(b.name), agent = name === "Agent" || name === "Task", to = agent ? short(i.name ?? i.subagent_type ?? "agent", 80) : "";
          calls.set(String(b.id), { name, to, file: typeof i.file_path === "string" ? i.file_path : "", at: t });
          if (agent) say(at, me, to, i.description ?? i.prompt);
          else if (name === "SendMessage") say(at, me, short(byId.get(String(i.to)) ?? i.to, 80), i.summary ?? (typeof i.message === "string" ? i.message : i.message?.type));
        } else if (b.type === "tool_result") {
          const c = calls.get(String(b.tool_use_id));
          if (!c) continue;
          if (["AskUserQuestion", "ExitPlanMode"].includes(c.name) && lead && t > c.at) waits.push([c.at, t]);
          if (["Write", "Edit", "MultiEdit"].includes(c.name) && c.file && !b.is_error) written.add(c.file);
          if (!c.to) continue;
          const said = textOf(b.content), id = r.toolUseResult?.agentId ?? /agentId: ([\w-]+)/.exec(said)?.[1];
          if (id) byId.set(String(id), c.to);
          if (r.toolUseResult?.status !== "async_launched" && !/^Async agent launched/.test(said)) say(at, c.to, me, said);
        }
      }
      const note = r.type === "user" && !results.length ? textOf(content) : "";
      if (note.includes("<task-notification>")) {
        const who = calls.get(tag(note, "tool-use-id"))?.to || byId.get(tag(note, "task-id"));
        if (who) say(at, who, me, tag(note, "result") || tag(note, "summary"));
      }
      if (!(t > 0)) continue;
      // A prompt after an answer ends a wait. Restarted by Claude Code itself (promptSource) it stood still as well.
      const opens = !extra && r.type === "user" && !results.length && (lead ? !!text || r.origin?.kind === "human" || (r.promptSource === "system" && !r.origin) : true);
      const still = before && t > before && opens && (stood === "answer" || (stood === "result" && t - before > STUCK));
      if (lead) { if (still) waits.push([before, t]); first ||= t; last = Math.max(last, t); } else if (before && t > before && !still) busy.push([before, t]);
      before = Math.max(before, t);
      stood = results.length ? "result" : r.type === "assistant" || textOf(content).startsWith("[Request interrupted") ? "answer" : extra ? stood : "result";
    }
  };
  pass(s.file, LEAD, true);
  for (const [a, label] of names) {
    let meta: any = null;
    try { meta = parse(fs.readFileSync(path.join(agentsDir(s.file), a).slice(0, -".jsonl".length) + ".meta.json", "utf8")); } catch { /* the label has to do */ }
    pass(path.join(agentsDir(s.file), a), short(meta?.name ?? meta?.agentType ?? label, 80), false);
  }

  const idle = merged(waits), waited = lengthOf(idle) - overlap(idle, merged(busy)), sum = (k: keyof Tokens): number => [...usage.values()].reduce((n, u) => n + u[k], 0);
  const local = [...written].map((f) => (path.isAbsolute(f) && path.isAbsolute(s.meta.cwd) ? path.relative(s.meta.cwd, f) : f).replaceAll("\\", "/")).filter((f) => !/(^|\/)\.(wave|qa)\//.test(f)).sort();
  talks.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const stats: Stats = {
    started: first ? new Date(first).toISOString() : "", ended: last ? new Date(last).toISOString() : "", worked: last - first - waited, waited, prompts: prompts.size,
    tokens: { input: sum("input"), cacheWrite: sum("cacheWrite"), cacheRead: sum("cacheRead"), output: sum("output") }, agents: names.size,
    asks: asks.slice(0, MAX.asks), files: local.slice(0, MAX.files), talks: talks.slice(0, MAX.talks), talked: talks.length,
    lessons: waves.flatMap((w) => lessonsOf(w).map((text) => ({ wave: w.slug, text }))).slice(0, MAX.lessons),
  };
  cache.set(s.file, { look, stats });
  return stats;
}

const str = (v: unknown, max = 500): string => String(v ?? "").slice(0, max), num = (v: unknown): number => (Number.isFinite(v) && (v as number) > 0 ? (v as number) : 0);
const list = (v: unknown, max: number): any[] => (Array.isArray(v) ? v.slice(0, max) : []);
/** Figures that came from another machine, in the form the page expects. */
export const cleanStats = (v: any): Stats | null => (!v || typeof v !== "object" ? null : {
  started: str(v.started, 40), ended: str(v.ended, 40), worked: num(v.worked), waited: num(v.waited), prompts: num(v.prompts), agents: num(v.agents), talked: num(v.talked),
  tokens: { input: num(v.tokens?.input), cacheWrite: num(v.tokens?.cacheWrite), cacheRead: num(v.tokens?.cacheRead), output: num(v.tokens?.output) },
  asks: list(v.asks, MAX.asks).map((a) => ({ at: str(a?.at, 40), text: str(a?.text) })), files: list(v.files, MAX.files).map((f) => str(f)),
  talks: list(v.talks, MAX.talks).map((t) => ({ at: str(t?.at, 40), from: str(t?.from), to: str(t?.to), text: str(t?.text) })),
  lessons: list(v.lessons, MAX.lessons).map((l) => ({ wave: str(l?.wave), text: str(l?.text) })),
});
