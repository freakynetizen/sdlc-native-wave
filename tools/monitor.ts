/**
 * Session monitor: shows the Claude Code sessions that used a wave, with their figures, to the people their owner shares
 * with. Sharing is per person: whoever is on the list of an owner sees all their wave sessions, until the owner takes
 * them off. It only reads and stores transcripts; it never runs or changes a session. Setting it up on Windows:
 * docs/monitor-windows.md.
 *
 *   node monitor.mjs --data DIR              for real: needs DIR/config.json, which the installer writes
 *   npm run monitor                          = tools/monitor.ts --simulate: a trial for one machine
 *
 * For real, IIS on the same machine signs people in with their Windows account and passes the name on
 * (monitor-windows/MonitorProxy.cs). That name counts only with the secret both share, so neither a browser nor another
 * machine nor another program here can claim to be somebody. Every account of the domain may come in; there are no roles.
 * With --simulate each browser tab says who it is and nobody checks. That mode refuses to start where a real one is set
 * up. Both listen on 127.0.0.1 only.
 *
 * <data>/config.json   { domain, secret, host }
 * <data>/shares.json   { "<owner>": ["<viewer>", ...] }: no entry means private
 * <data>/uploads/u-<owner>/<session id>/   what the owner sent, secrets hidden before it left (tools/monitor-share.ts)
 * <data>/users.json    simulation only: [{ id, name, dir? }], dir: their transcripts, null = this machine's
 */
import { createHash, timingSafeEqual } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { demo } from "./monitor-demo.js";
import { cleanLine, redact, redactDoc, RULES } from "./monitor-redact.js";
import { cleanStats, statsOf, type Stats } from "./monitor-stats.js";
import { agentsDir, agentsOf, entries, forget, ownDir, parse, readLines, scan, titleOf, toItems, type Transcript } from "./monitor-transcript.js";
import { docsOf, MAX_DOC, readDoc, stepsOf, wavesOf, type Step, type Wave } from "./monitor-wave.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_TRANSCRIPT = 512 << 20;

/** Somebody of the simulation. */
export interface User { id: string; name: string; dir?: string | null }
export interface Config { domain: string; secret: string; host: string }
/** Steps, documents and figures of a session that came from another machine: worked out there, where its files are. */
export interface State {
  /** redaction rules it was sent with */ rules: number; updated: number; waves: { slug: string; steps: Step[] }[]; stats: Stats | null;
  docs: { id: string; name: string; label: string; updated: number; kind: string }[]; agents: Record<string, string>;
}
interface Session extends Transcript { key: string; owner: string; /** its folder below uploads/ */ uploaded: string | null; /** where its files are on this machine */ local: Wave[]; slugs: string[] }

class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }

// ---- users, shares, uploads ----

const readJson = (file: string): any => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(file + ".tmp", JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
/** What Windows allows in a sign-in name, spaces too. It is also the name of a folder here. */
const USER_ID = /^(?! )[^\p{Cc}"/\\[\]:;|=,+*?<>@]{1,64}(?<![ .])$/u, SESSION_ID = /^[\w-]{1,80}$/, AGENT = /^(?:[\w-]{1,80}\/){0,4}[\w-]{1,120}\.jsonl$/;
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

/** Files are read each time, so a change counts at once. A broken file throws: nothing is shown and nothing is overwritten. */
class Store {
  constructor(readonly data: string, readonly config: Config | null) {
    if (config) return;
    fs.mkdirSync(data, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(this.at("users.json"))) writeJson(this.at("users.json"), [{ id: "me", name: "Tôi (máy này)", dir: null }, { id: "an", name: "An (mẫu)", dir: "demo/an" }, { id: "binh", name: "Bình (mẫu)", dir: "demo/binh" }]);
    const users = this.users();
    if (new Set(users.map((u) => u.id)).size !== users.length || !users.length || users.some((u) => !USER_ID.test(u.id))) throw Error("users.json: needs unique sign-in names");
    if (users.some((u) => u.dir?.startsWith("demo/")) && !fs.existsSync(this.at("demo/v3"))) {
      demo(data);
      if (!this.shares().size) this.share("binh", "me", true);
    }
  }
  private at(name: string): string { return path.join(this.data, name); }
  users(): User[] { return this.config ? [] : readJson(this.at("users.json")); }

  /** Entries of the trial version, "<owner>/<session>", are left out: a share of one session must not become one of all. */
  shares(): Map<string, string[]> {
    const all: Record<string, string[]> = fs.existsSync(this.at("shares.json")) ? readJson(this.at("shares.json")) : {};
    return new Map(Object.entries(all).filter(([owner, who]) => USER_ID.test(owner) && who.length));
  }
  viewers(owner: string): string[] { return this.shares().get(owner) ?? []; }
  share(owner: string, viewer: string, on: boolean): string[] {
    const shares = this.shares(), who = [...(shares.get(owner) ?? []).filter((v) => v !== viewer), ...(on ? [viewer] : [])];
    if (who.length) shares.set(owner, who); else shares.delete(owner);
    writeJson(this.at("shares.json"), Object.fromEntries(shares));
    // Nobody may see them any more: the copies go, the originals stay on the machine of their owner.
    if (!who.length) { for (const id of this.uploadIds(owner)) forget(path.join(this.uploadDir(owner, id), `${id}.jsonl`)); fs.rmSync(this.uploadsOf(owner), { recursive: true, force: true }); }
    return who;
  }

  private uploadsOf(owner: string): string { return this.at(`uploads/u-${owner}`); }
  uploadDir(owner: string, id: string): string { return path.join(this.uploadsOf(owner), id); }
  uploadIds(owner: string): string[] { return entries(this.uploadsOf(owner)).filter((e) => e.isDirectory()).map((e) => e.name); }

  /** The wave sessions of a person. One without a wave is never shown, not even by an older sending tool. */
  sessions(owner: string): Session[] {
    const out = new Map<string, Session>(), add = (t: Transcript, uploaded: string | null, local: Wave[], slugs: string[]): void => { if (slugs.length && !out.has(t.id)) out.set(t.id, { ...t, key: `${owner}/${t.id}`, owner, uploaded, local, slugs }); };
    const u = this.users().find((x) => x.id === owner);
    if (u?.dir !== undefined) for (const t of scan(u.dir === null ? ownDir() : path.resolve(this.data, u.dir))) { const w = wavesOf(t.id, t.meta.cwd); add(t, null, w, w.map((x) => x.slug)); }
    for (const t of scan(this.uploadsOf(owner))) add(t, path.dirname(t.file), [], stateOf(path.dirname(t.file)).waves.map((w) => w.slug));
    return [...out.values()];
  }
}

const str = (v: unknown, max = 300): string => String(v ?? "").slice(0, max);
const list = (v: unknown, max: number): any[] => (Array.isArray(v) ? v.slice(0, max) : []);
/** Only what the page shows, in the form it expects: this comes from another machine. */
function cleanState(v: any): State {
  const time = (t: unknown): number => Math.min(Number(t) || 0, Date.now());
  return {
    rules: Number(v.rules) || 0, updated: time(v.updated), stats: cleanStats(v.stats),
    waves: list(v.waves, 50).map((w) => ({ slug: str(w?.slug), steps: list(w?.steps, 10).map((s) => ({ name: str(s?.name), state: ["done", "now", "skipped"].includes(s?.state) ? s.state : "todo", note: str(s?.note) })) })),
    docs: list(v.docs, 500).map((d) => ({ id: str(d?.id, 1000), name: str(d?.name), label: str(d?.label), updated: time(d?.updated), kind: ["html", "markdown"].includes(d?.kind) ? d.kind : "text" })),
    agents: Object.fromEntries(Object.entries(v.agents ?? {}).slice(0, 5000).filter(([k]) => AGENT.test(k)).map(([k, n]) => [k, str(n)])),
  };
}
const stateOf = (dir: string): State => (fs.existsSync(path.join(dir, "state.json")) ? readJson(path.join(dir, "state.json")) : { rules: 0, updated: 0, waves: [], stats: null, docs: [], agents: {} });
const docFile = (dir: string, id: string): string => path.join(dir, "docs", sha(id));
const sizeOf = (file: string): number => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;

// ---- who is asking ----

const same = (a: string, b: string): boolean => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const header = (req: http.IncomingMessage, name: string): string => { const v = req.headers[name]; return typeof v === "string" ? v : ""; };

/** Refuses everything that did not come through IIS on this machine. */
function throughIis(req: http.IncomingMessage, c: Config): void {
  if (!same(header(req, "x-monitor-secret"), c.secret)) throw new HttpError(403, "Chỉ nhận kết nối qua IIS");
  if (header(req, "x-monitor-host").replace(/:\d+$/, "").toLowerCase() !== c.host.toLowerCase()) throw new HttpError(403, "Địa chỉ không được phép");
}
/** The sign-in name without its domain, from what IIS said: "company\name". Another domain or a local account is refused. */
function loginOf(req: http.IncomingMessage, c: Config): string {
  let login = "";
  try { login = decodeURIComponent(header(req, "x-monitor-login")); } catch { /* stays empty: refused below */ }
  const [domain, name, ...rest] = login.split("\\");
  if (!name || rest.length || domain!.toLowerCase() !== c.domain.toLowerCase()) throw new HttpError(403, `Tài khoản ${login || "này"} không thuộc domain ${c.domain}`);
  const id = name.normalize("NFC").toLowerCase();
  if (!USER_ID.test(id)) throw new HttpError(403, `Monitor không dùng được tên đăng nhập ${name}`); // rather than take a share and lose it
  return id;
}

// ---- server ----

async function bytes(req: http.IncomingMessage, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const p of req as AsyncIterable<Buffer>) { if ((size += p.length) > max) throw new HttpError(413, "Yêu cầu quá lớn"); parts.push(p); }
  return Buffer.concat(parts);
}
async function body(req: http.IncomingMessage, max = 65536): Promise<any> {
  const v = parse((await bytes(req, max)).toString("utf8"));
  if (!v || typeof v !== "object") throw new HttpError(400, "Yêu cầu không phải JSON");
  return v;
}

export function createMonitor(data: string, config: Config | null): http.Server {
  const store = new Store(data, config);

  /** People whose sessions this one may see; they come first themselves. */
  const owners = (viewer: string): string[] => [viewer, ...[...store.shares()].filter(([owner, who]) => owner !== viewer && who.includes(viewer)).map(([owner]) => owner)];
  /** The same answer for "not yours" and "does not exist", so that a private session does not show itself. */
  const find = (key: string | null, viewer: string): Session => {
    const owner = (key ?? "").split("/")[0]!, s = owners(viewer).includes(owner) ? store.sessions(owner).find((x) => x.key === key) : undefined;
    if (!s) throw new HttpError(404, "Không có session này, hoặc bạn không được phép xem");
    return s;
  };
  const figures = (s: Session): Stats | null => (s.uploaded ? stateOf(s.uploaded).stats : statsOf(s, s.local));

  async function api(req: http.IncomingMessage, url: URL): Promise<unknown> {
    const route = `${req.method} ${url.pathname}`, q = url.searchParams, users = store.users();
    // Browsers sign in to IIS by themselves, also for a request another website makes. Such a request cannot carry this header.
    if (header(req, "x-monitor") !== "1" || !["", "same-origin", "none"].includes(header(req, "sec-fetch-site"))) throw new HttpError(403, "Yêu cầu không đến từ trang monitor");
    const viewer = config ? loginOf(req, config) : header(req, "x-monitor-user"), people = users.map(({ id, name }) => ({ id, name }));
    if (!config && !users.some((u) => u.id === viewer)) {
      if (route === "GET /api/me") return { simulate: true, me: null, sharedWith: [], users: people };
      throw new HttpError(403, `Không có người mẫu ${viewer}`);
    }
    if (route === "GET /api/me") return { simulate: !config, me: viewer, sharedWith: store.viewers(viewer), users: people };

    if (route === "GET /api/sessions") {
      const from = owners(viewer), all = from.flatMap((o) => store.sessions(o)).sort((a, b) => b.updated - a.updated);
      return {
        // Everybody who shares with this person counts, also with no wave session yet.
        owners: from.filter((o) => o !== viewer || store.viewers(o).length || all.some((s) => s.owner === o)),
        sessions: all.map((s) => {
          const f = figures(s), k = f?.tokens;
          return {
            key: s.key, id: s.id, owner: s.owner, mine: s.owner === viewer, title: redact(titleOf(s)), messages: s.meta.messages, cwd: s.meta.cwd, branch: s.meta.branch, waves: s.slugs, updated: s.updated,
            live: Date.now() - s.updated < (s.uploaded ? 150_000 : 60_000), // a session from another machine comes once a minute
            started: f?.started ?? "", worked: f?.worked ?? 0, prompts: f?.prompts ?? 0, tokens: k ? k.input + k.cacheWrite + k.cacheRead + k.output : 0,
          };
        }),
      };
    }
    if (route === "GET /api/session") {
      const s = find(q.get("key"), viewer), agents = agentsOf(s.file), agent = q.get("agent"), names = s.uploaded ? stateOf(s.uploaded).agents : {};
      if (agent && !agents.has(agent)) throw new HttpError(404, "Không có subagent này");
      const from = Number(q.get("from") ?? 0);
      if (!Number.isSafeInteger(from) || from < 0) throw new HttpError(400, "from không hợp lệ");
      const file = agent ? path.join(agentsDir(s.file), agent) : s.file;
      const reset = from > fs.statSync(file).size; // the file was replaced by a shorter one
      const got = readLines(file, reset ? 0 : from), lines = s.uploaded ? got.lines : got.lines.flatMap((l) => cleanLine(l) ?? []);
      return { items: lines.flatMap(toItems), next: got.next, more: got.more, reset, agents: [...agents].map(([id, name]) => ({ id, name: redact(names[id] ?? name) })) };
    }
    if (route === "GET /api/progress" || route === "GET /api/doc") {
      const s = find(q.get("key"), viewer), m = s.meta;
      // What an upload says about folders is never looked up on this machine: it would open the files of the server.
      const sent = s.uploaded ? stateOf(s.uploaded) : null, docs = sent ? [] : docsOf(s.local, m.written, m.cwd);
      if (route === "GET /api/doc") {
        const id = q.get("id"), here = docs.find((d) => d.id === id), there = sent?.docs.find((d) => d.id === id);
        if (here) { const d = readDoc(here); return { name: here.name, updated: here.updated, kind: d.kind, text: redactDoc(d.text, d.kind) }; }
        if (!there || !fs.existsSync(docFile(s.uploaded!, there.id))) throw new HttpError(410, "Tài liệu này không còn, hoặc chưa gửi lên xong");
        return { name: there.name, updated: there.updated, kind: there.kind, text: fs.readFileSync(docFile(s.uploaded!, there.id), "utf8") };
      }
      const all = sent?.waves ?? s.local.map((w) => ({ slug: w.slug, steps: stepsOf(w) }));
      return {
        wave: all.find((w) => w.slug === q.get("wave")) ?? all[0] ?? null, waves: all.map((w) => w.slug), stats: figures(s),
        docs: (sent?.docs ?? docs).map(({ id, name, label, updated }) => ({ id, name, label, updated })), artifacts: [...m.artifacts].map(([url, title]) => ({ url, title: redact(title) })),
      };
    }
    if (url.pathname === "/api/share") {
      if (req.method !== "PUT" && req.method !== "DELETE") throw new HttpError(405, "Không hỗ trợ");
      const typed = (q.get("user") ?? "").normalize("NFC").trim().toLowerCase(), own = config ? config.domain.toLowerCase() + "\\" : "\\", who = typed.startsWith(own) ? typed.slice(own.length) : typed;
      // Taking somebody off works for whatever is on the list.
      if (req.method === "DELETE") return { sharedWith: store.share(viewer, who, false) };
      if (!USER_ID.test(who)) throw new HttpError(400, "Tên đăng nhập không hợp lệ. Chỉ gõ tên, ví dụ: an");
      if (who === viewer) throw new HttpError(400, "Đây là tài khoản của chính bạn");
      if (!config && !users.some((u) => u.id === who)) throw new HttpError(400, `Không có người mẫu ${who}`);
      return { sharedWith: store.share(viewer, who, true) };
    }

    // ---- sent from the machine of the owner. The owner is always who signed in, never what the request says ----
    if (route === "GET /api/uploads") {
      const sent = store.uploadIds(viewer).map((id) => {
        const dir = store.uploadDir(viewer, id), file = path.join(dir, `${id}.jsonl`);
        const docs = stateOf(dir).docs.flatMap((d) => { const st = fs.statSync(docFile(dir, d.id), { throwIfNoEntry: false }); return st ? [[d.id, Math.round(st.mtimeMs)] as const] : []; });
        return { id, rules: stateOf(dir).rules, size: sizeOf(file), agents: Object.fromEntries([...agentsOf(file).keys()].map((a) => [a, sizeOf(path.join(agentsDir(file), a))])), docs: Object.fromEntries(docs) };
      });
      return { sharing: store.viewers(viewer).length > 0, rules: RULES, sent };
    }
    if (url.pathname.startsWith("/api/upload/")) {
      const sid = q.get("session") ?? "";
      if (!SESSION_ID.test(sid)) throw new HttpError(400, "Mã session không hợp lệ");
      const dir = store.uploadDir(viewer, sid), main = path.join(dir, `${sid}.jsonl`);
      // Checked after a body has come: sharing may have ended meanwhile, and that must not bring a session back.
      const known = (first = false): void => { if (!store.viewers(viewer).length || (!first && !fs.existsSync(dir))) throw new HttpError(410, "Bạn chưa chia sẻ với ai, hoặc đã ngừng chia sẻ"); };
      if (route === "POST /api/upload/transcript") {
        const agent = q.get("agent"), from = Number(q.get("from")), file = agent ? path.join(agentsDir(main), agent) : main;
        if ((agent && !AGENT.test(agent)) || !Number.isSafeInteger(from) || from < 0) throw new HttpError(400, "Yêu cầu không hợp lệ");
        const more = await bytes(req, MAX_DOC);
        known(!from && !agent);
        if (from && from !== sizeOf(file)) throw new HttpError(409, "Bản trên máy chủ đã khác, hãy gửi lại");
        if (from + more.length > MAX_TRANSCRIPT) throw new HttpError(413, "Session quá lớn");
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (!from) forget(file);
        fs.writeFileSync(file, more, { flag: from ? "a" : "w", mode: 0o600 });
        return { size: from + more.length };
      }
      if (route === "PUT /api/upload/state") {
        const state = cleanState(await body(req, 4 << 20));
        known();
        const keep = new Set(state.docs.map((d) => sha(d.id)));
        for (const e of entries(path.join(dir, "docs"))) if (!keep.has(e.name)) fs.rmSync(path.join(dir, "docs", e.name));
        writeJson(path.join(dir, "state.json"), state);
        if (fs.existsSync(main)) fs.utimesSync(main, state.updated / 1000, state.updated / 1000);
        return {};
      }
      if (route === "PUT /api/upload/doc") {
        const text = await bytes(req, MAX_DOC), doc = (known(), stateOf(dir).docs.find((d) => d.id === q.get("id")));
        if (!doc) throw new HttpError(404, "Tài liệu này không có trong session");
        fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
        fs.writeFileSync(docFile(dir, doc.id), text, { mode: 0o600 });
        fs.utimesSync(docFile(dir, doc.id), doc.updated / 1000, doc.updated / 1000);
        return {};
      }
    }
    throw new HttpError(404, "Không có đường dẫn này");
  }

  const server = http.createServer(async (req, res) => {
    const send = (status: number, type: string, text: string | Buffer): void => {
      res.writeHead(status, {
        "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
      res.end(text);
    };
    try {
      if (config) throughIis(req, config);
      else {
        // Another name that points at 127.0.0.1 would let a website read the sessions (DNS rebinding).
        const port = (server.address() as { port: number }).port, host = (req.headers.host ?? "").replace(/:\d+$/, "");
        const codespace = process.env.CODESPACE_NAME && `${process.env.CODESPACE_NAME}-${port}.${process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN ?? "app.github.dev"}`;
        if (!["localhost", "127.0.0.1", codespace].includes(host)) throw new HttpError(403, "Host không được phép");
      }
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/") return send(200, "text/html; charset=utf-8", fs.readFileSync(path.join(HERE, "monitor.html")));
      send(200, "application/json", JSON.stringify(await api(req, url)));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      send(e instanceof HttpError ? e.status : 500, "application/json", JSON.stringify({ error: e instanceof HttpError ? e.message : "Lỗi ở máy chủ, xem nhật ký của monitor" }));
    }
  });
  return server;
}

/** Where the Windows installer puts the real configuration. */
const REAL = path.join(process.env.ProgramData ?? "C:\\ProgramData", "SessionMonitor", "data", "config.json");
/** Null for a simulation. Throws rather than fall back from one mode to the other. */
export function configOf(data: string, simulate: boolean): Config | null {
  const file = path.join(data, "config.json");
  if (simulate) {
    const real = [file, REAL].find((f) => fs.existsSync(f));
    if (real) throw Error(`--simulate is refused: this machine has a real configuration (${real})`);
    return null;
  }
  if (!fs.existsSync(file)) throw Error(`No configuration in ${file}. Run the Windows installer (docs/monitor-windows.md), or pass --simulate for a trial`);
  const c = readJson(file) as Config;
  if (![c.domain, c.host].every((v) => typeof v === "string" && v) || !(typeof c.secret === "string" && c.secret.length >= 32)) throw Error(`${file}: needs domain, host and a secret of 32 characters or more`);
  return c;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { port: { type: "string", default: "4477" }, data: { type: "string", default: path.join(HERE, "../.monitor") }, simulate: { type: "boolean", default: false } } });
  const stop = (m: string): never => { console.error(m); process.exit(1); };
  try {
    const data = path.resolve(values.data), config = configOf(data, values.simulate), server = createMonitor(data, config);
    server.on("error", (e: NodeJS.ErrnoException) => stop(e.code === "EADDRINUSE" ? `Port ${values.port} is in use; pass --port` : e.message));
    server.listen(Number(values.port), "127.0.0.1", () => console.log(config ? `Monitor ready behind IIS for ${config.host}` : `Monitor: http://localhost:${values.port}\nSIMULATION: anyone who can open the port can pick any user. Do not make it public.`));
  } catch (e) { stop((e as Error).message); }
}
