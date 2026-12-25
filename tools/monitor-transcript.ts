/** Reads the transcripts of Claude Code, for the session monitor (tools/monitor.ts) and the tool that sends sessions to it. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const CHUNK = 2 << 20; // bytes of a transcript per answer

export type Item =
  | { kind: "user" | "assistant" | "thinking" | "context"; text: string; at?: string }
  | { kind: "tool"; name: string; id: string; text: string; at?: string }
  | { kind: "result"; id: string; error: boolean; text: string; at?: string }
  | { kind: "image"; media: string; data: string; at?: string };
export interface Meta {
  offset: number; title: string; first: string; messages: number; cwd: string; branch: string;
  /** files written with Write or Edit */ written: Set<string>;
  /** address -> title */ artifacts: Map<string, string>;
  /** calls whose result matters, until it comes */ calls: Map<string, { name: string; input: any }>;
}
export interface Transcript { id: string; file: string; updated: number; meta: Meta }

export const ownDir = (): string => path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"), "projects");


/** Whole lines from a byte offset. A line still being written stays for the next call. */
export function readLines(file: string, from: number, chunk = CHUNK): { lines: string[]; next: number; more: boolean } {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    for (let want = chunk; ; want *= 2) {
      const buf = Buffer.alloc(Math.max(0, Math.min(want, size - from)));
      const got = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, from));
      const end = got.lastIndexOf(10) + 1;
      if (!end && from + got.length < size && got.length) continue; // one line longer than the chunk
      return { lines: got.subarray(0, end).toString("utf8").split("\n").filter(Boolean), next: from + end, more: end > 0 && from + got.length < size };
    }
  } finally { fs.closeSync(fd); }
}
export const parse = (line: string): any => { try { return JSON.parse(line); } catch { return null; } };
export const blocks = (content: unknown): any[] => (typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : []);

/** What a person sees of a record. Bookkeeping records (account ids, raw API requests) are not part of the conversation. */
export function toItems(line: string): Item[] {
  const r = parse(line), out: Item[] = [];
  if (!r || (r.type !== "user" && r.type !== "assistant")) return out;
  const at: string | undefined = r.timestamp;
  const image = (b: any): void => {
    if (b.source?.type === "base64" && /^image\/(png|jpeg|gif|webp)$/.test(b.source.media_type)) out.push({ kind: "image", media: b.source.media_type, data: String(b.source.data), at });
  };
  for (const b of blocks(r.message?.content)) {
    if (b.type === "text" && b.text?.trim()) out.push({ kind: r.type === "assistant" ? "assistant" : r.isMeta || r.isCompactSummary ? "context" : "user", text: b.text, at });
    else if (b.type === "thinking" && b.thinking?.trim()) out.push({ kind: "thinking", text: b.thinking, at });
    else if (b.type === "tool_use") out.push({ kind: "tool", name: String(b.name), id: String(b.id), text: JSON.stringify(b.input ?? {}, null, 2), at });
    else if (b.type === "tool_result") {
      const parts = blocks(b.content);
      out.push({ kind: "result", id: String(b.tool_use_id), error: !!b.is_error, text: parts.filter((p) => p.type === "text").map((p) => p.text).join("\n"), at });
      parts.filter((p) => p.type === "image").forEach(image);
    } else if (b.type === "image") image(b);
  }
  return out;
}

/** A slash command as the user typed it; "" for what the harness wrote in the user's name. */
export function asked(text: string): string {
  const command = /<command-name>([^<]*)<\/command-name>/.exec(text)?.[1];
  const t = command ? `${command} ${/<command-args>([^]*?)<\/command-args>/.exec(text)?.[1] ?? ""}` : text;
  return t.trim().startsWith("<") ? "" : t.trim().replace(/\s+/g, " ").slice(0, 200);
}

const PUBLISHES = /^Artifact$|claude-artifacts__(publish_version|publish_files|create_from_type|edit_version)$|Claude_Docs__(batch|create)$/;
/** Written files and published artifacts, from the calls of the lead. */
function follow(m: Meta, r: any): void {
  for (const b of blocks(r.message?.content)) {
    if (b.type === "tool_use") {
      const i = b.input ?? {}, name = String(b.name);
      if (["Write", "Edit"].includes(name) || PUBLISHES.test(name)) m.calls.set(String(b.id), { name, input: i });
    } else if (b.type === "tool_result") {
      const call = m.calls.get(String(b.tool_use_id));
      m.calls.delete(String(b.tool_use_id));
      if (!call || b.is_error) continue;
      const said = blocks(b.content).map((p) => p.text ?? "").join("\n");
      if (PUBLISHES.test(call.name)) {
        const url = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+/.exec(said)?.[0];
        if (url) m.artifacts.set(url, String(call.input.title || m.artifacts.get(url) || "Artifact"));
      } else if (typeof call.input.file_path === "string") m.written.add(call.input.file_path);
    }
  }
}

const cache = new Map<string, Meta>();
/** For a file that is replaced, not appended to. */
export const forget = (file: string): void => void cache.delete(file);
/** What the list and the progress page show of a session; reads only what was added since the last call. */
function metaOf(file: string, size: number): Meta {
  let m = cache.get(file);
  if (!m || size < m.offset) m = { offset: 0, title: "", first: "", messages: 0, cwd: "", branch: "", written: new Set(), artifacts: new Map(), calls: new Map() };
  for (let more = size > m.offset; more;) {
    const got = readLines(file, m.offset);
    m.offset = got.next;
    more = got.more;
    for (const line of got.lines) {
      const r = parse(line);
      if (!r) continue;
      if (r.type === "custom-title" && r.customTitle) m.title = String(r.customTitle);
      else if (r.type === "ai-title" && r.aiTitle) m.title = String(r.aiTitle);
      if (r.type !== "user" && r.type !== "assistant") continue;
      m.cwd ||= String(r.cwd ?? "");
      m.branch = String(r.gitBranch ?? m.branch);
      const said = toItems(line).filter((i) => i.kind === "user" || i.kind === "assistant");
      m.messages += said.length;
      if (!m.first && said[0]?.kind === "user") m.first = asked(said[0].text).slice(0, 120);
      follow(m, r);
    }
  }
  cache.set(file, m);
  return m;
}
export const entries = (dir: string): fs.Dirent[] => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };

export const agentsDir = (transcript: string): string => path.join(transcript.slice(0, -".jsonl".length), "subagents");
/** Transcripts of the subagents of a session: relative path, with / on every system -> name. */
export function agentsOf(transcript: string): Map<string, string> {
  const root = agentsDir(transcript), out = new Map<string, string>();
  const visit = (dir: string): void => {
    for (const e of entries(dir)) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) visit(f);
      else if (e.isFile() && e.name.endsWith(".jsonl")) {
        let meta: any = null;
        try { meta = JSON.parse(fs.readFileSync(f.slice(0, -".jsonl".length) + ".meta.json", "utf8")); } catch { /* no meta file: the file name has to do */ }
        const label = [meta?.agentType, meta?.name ?? meta?.description].filter(Boolean).join(": ");
        out.set(path.relative(root, f).replaceAll("\\", "/"), label || e.name.slice(0, -".jsonl".length));
      }
    }
  };
  visit(root);
  return out;
}

/** The sessions in a folder of project folders. One with no message yet is left out. */
export function scan(root: string): Transcript[] {
  const out: Transcript[] = [];
  for (const p of entries(root)) for (const e of p.isDirectory() ? entries(path.join(root, p.name)) : []) {
    if (!e.isFile() || !e.name.endsWith(".jsonl")) continue;
    const file = path.join(root, p.name, e.name);
    try {
      const st = fs.statSync(file), meta = metaOf(file, st.size);
      if (meta.messages) out.push({ id: e.name.slice(0, -".jsonl".length), file, updated: st.mtimeMs, meta });
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; } // deleted meanwhile
  }
  return out;
}
export const titleOf = (t: Transcript): string => t.meta.title || t.meta.first || t.id;
