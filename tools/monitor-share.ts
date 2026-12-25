/**
 * The command `session-monitor`: figures of the wave sessions people share with you, and sharing your own.
 *   session-monitor                 how many sessions used a wave, per person, and the latest ones
 *   session-monitor show CODE       the figures of one session
 *   session-monitor share [NAME]    lets a person see all your wave sessions, the past and the coming ones
 *   session-monitor stop NAME       ends that
 *   session-monitor --watch         runs on, and sends what is new once a minute
 * Only sessions that used a wave are sent, and secrets are hidden before anything leaves this machine
 * (monitor-redact.ts). The address of the monitor is in server.txt beside this file. Requests go through the curl.exe of
 * Windows, which signs in with the Windows account by itself: no password is asked for or stored.
 * For a trial against `--simulate`: --server http://localhost:4477 --as an [--projects DIR].
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { cleanLine, redact, redactDoc, RULES } from "./monitor-redact.js";
import { LEAD, statsOf, type Stats } from "./monitor-stats.js";
import { agentsDir, agentsOf, ownDir, parse, readLines, scan, type Transcript } from "./monitor-transcript.js";
import { docsOf, MAX_DOC, readDoc, stepsOf, wavesOf, type Step } from "./monitor-wave.js";
import type { State } from "./monitor.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHUNK = 4 << 20;
interface Sent { id: string; rules: number; size: number; agents: Record<string, number>; docs: Record<string, number> }
export interface Target { server: string; /** simulation only */ as?: string }

/** Refused by the monitor, or not reached: a text for the user. */
class Failed extends Error { constructor(message: string, readonly status = 0) { super(message); } }

function call(t: Target, method: string, url: string, body?: Buffer | object): any {
  const windows = process.platform === "win32", curl = windows ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "curl.exe") : "curl";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "monitor-")), file = path.join(dir, "body"), args = ["--silent", "--show-error", "--max-time", "120", "-X", method, "-H", "x-monitor: 1", "-H", "Expect:"];
  try {
    if (t.as) args.push("-H", `x-monitor-user: ${t.as}`); else args.push("--negotiate", "-u", ":");
    if (windows) args.push("--ssl-revoke-best-effort"); // a company's own certificates often name no revocation server
    // From a file, so that curl can send it again when the sign-in takes a second round.
    if (body) { fs.writeFileSync(file, Buffer.isBuffer(body) ? body : JSON.stringify(body), { mode: 0o600 }); args.push("-H", "Content-Type: application/octet-stream", "--data-binary", `@${file}`); }
    const r = spawnSync(curl, [...args, "-w", "\n%{http_code}", new URL(url, t.server).href], { encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true });
    if (r.error) throw new Failed(`Không chạy được curl: ${r.error.message}`);
    if (r.status) throw new Failed(`Không kết nối được ${t.server}: ${r.stderr.trim()}`);
    const cut = r.stdout.lastIndexOf("\n"), status = Number(r.stdout.slice(cut + 1)), v = parse(r.stdout.slice(0, cut));
    if (status === 401) throw new Failed("Máy chủ không nhận tài khoản Windows này. Hãy đăng nhập Windows bằng tài khoản công ty.", status);
    if (status !== 200 || !v) throw new Failed(v?.error ?? `Máy chủ trả lời lỗi ${status}`, status);
    return v;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** What the monitor may have of a transcript, whole lines only. */
export function reduced(file: string): Buffer {
  const out: string[] = [];
  for (let from = 0, more = true; more;) {
    const got = readLines(file, from);
    from = got.next; more = got.more;
    for (const line of got.lines) { const clean = cleanLine(line); if (clean) out.push(clean + "\n"); }
  }
  return Buffer.from(out.join(""));
}

const done = new Map<string, string>(); // session -> what it looked like when it was last sent whole

/** Brings the copy on the server up to date. `there` is what it has; none: the session is new to it. Without a wave: nothing. */
export function send(t: Target, s: Transcript, there?: Sent): void {
  const waves = wavesOf(s.id, s.meta.cwd);
  if (!waves.length) return;
  const sent = there?.rules === RULES ? there : undefined; // made with older rules: again from the start
  const docs = docsOf(waves, s.meta.written, s.meta.cwd).filter((d) => fs.statSync(d.file).size <= MAX_DOC), agents = agentsOf(s.file);
  const kind = (f: string): string => (/\.html?$/i.test(f) ? "html" : /\.(md|markdown)$/i.test(f) ? "markdown" : "text");
  const state: State = {
    rules: RULES, updated: Math.round(s.updated), waves: waves.map((w) => ({ slug: w.slug, steps: stepsOf(w) })), stats: statsOf(s, waves), agents: Object.fromEntries([...agents].map(([a, name]) => [a, redact(name)])),
    docs: docs.map((d) => ({ id: d.id, name: d.name, label: d.label, updated: Math.round(d.updated), kind: kind(d.file) })),
  };
  const files = [...agents.keys()].map((a) => path.join(agentsDir(s.file), a)), look = JSON.stringify([state, files.map((f) => fs.statSync(f).size), fs.statSync(s.file).size]);
  if (sent && done.get(s.id) === look) return;
  const upload = (file: string, had: number, agent = ""): void => {
    const all = reduced(file);
    for (let from = had <= all.length ? had : 0; from < all.length; from += CHUNK) {
      call(t, "POST", `/api/upload/transcript?${new URLSearchParams({ session: s.id, from: String(from), ...(agent && { agent }) })}`, all.subarray(from, from + CHUNK));
    }
  };
  upload(s.file, sent?.size ?? 0);
  for (const a of agents.keys()) upload(path.join(agentsDir(s.file), a), sent?.agents[a] ?? 0, a);
  call(t, "PUT", `/api/upload/state?${new URLSearchParams({ session: s.id })}`, state);
  docs.forEach((d, i) => { if (sent?.docs[d.id] !== state.docs[i]!.updated) call(t, "PUT", `/api/upload/doc?${new URLSearchParams({ session: s.id, id: d.id })}`, Buffer.from(redactDoc(readDoc(d).text, kind(d.file)))); });
  done.set(s.id, look);
}

/** Sends what is new of every wave session of this machine, as long as its owner shares with somebody. How many there are. */
export function sync(t: Target, projects: string): number {
  const { sharing, sent } = call(t, "GET", "/api/uploads") as { sharing: boolean; sent: Sent[] };
  if (!sharing) return 0;
  const there = new Map(sent.map((x) => [x.id, x])), mine = scan(projects).filter((s) => wavesOf(s.id, s.meta.cwd).length);
  let failed: Failed | null = null;
  for (const s of mine) {
    try { send(t, s, there.get(s.id)); } catch (e) {
      if (!(e instanceof Failed) || !e.status) throw e;
      if (![409, 410].includes(e.status)) failed ??= e; // else sharing ended meanwhile, or the next round puts it right
    }
  }
  if (failed) throw failed; // after the others: one session must not hold them up
  return mine.length;
}

// ---- figures ----

/** Texts of other people: nothing in them may steer the terminal. */
const line = (s: unknown, max = 160): string => { const t = String(s ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim(); return t.length > max ? t.slice(0, max - 1) + "…" : t; };
const count = (n: number): string => n.toLocaleString("vi-VN");
export const span = (ms: number): string => { const m = Math.round(ms / 60_000), h = Math.floor(m / 60); return h ? `${count(h)} giờ ${m % 60} phút` : `${m} phút`; };
const when = (at: string | number): string => { const d = new Date(at); return isNaN(d.getTime()) || !at ? "?" : d.toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
interface Row { key: string; id: string; owner: string; mine: boolean; title: string; waves: string[]; updated: number; started: string; worked: number; prompts: number; tokens: number }

/** The table of numbers: how many sessions used a wave, of the people who share. */
export function overview(got: { owners: string[]; sessions: Row[] }, me: { me: string; sharedWith: string[] }): string {
  const out: string[] = [], waves = (rows: Row[]): number => new Set(rows.flatMap((s) => s.waves.map((w) => `${s.owner}/${w}`))).size;
  out.push("SỐ PHIÊN DÙNG WAVE của những người đã chia sẻ với bạn", "");
  if (!got.owners.length) out.push("Chưa có ai chia sẻ với bạn.");
  else {
    const row = (name: string, rows: Row[]): string => `${line(name, 30).padEnd(32)}${count(rows.length).padStart(8)}${count(waves(rows)).padStart(8)}`;
    out.push(`${"Người".padEnd(32)}${"Phiên".padStart(8)}${"Wave".padStart(8)}`);
    for (const o of got.owners) out.push(row(o === me.me ? `${o} (bạn)` : o, got.sessions.filter((s) => s.owner === o)));
    out.push(row("Tổng", got.sessions));
  }
  if (got.sessions.length) {
    out.push("", got.sessions.length > 20 ? "20 PHIÊN GẦN NHẤT" : "CÁC PHIÊN", "");
    let size = 8; // long enough to tell them apart
    while (size < 80 && new Set(got.sessions.map((s) => s.id.slice(0, size))).size < new Set(got.sessions.map((s) => s.id)).size) size++;
    for (const s of got.sessions.slice(0, 20)) out.push(`${line(s.id.slice(0, size))}  ${line(s.owner, 30)} · ${when(s.updated)} · làm ${span(s.worked)} · ${count(s.prompts)} prompt · ${count(s.tokens)} token`, `${" ".repeat(size + 2)}${line(s.title, 100)}`);
    out.push("", "Xem số liệu một phiên: session-monitor show <mã>");
  }
  out.push("", me.sharedWith.length ? `Bạn đang chia sẻ với: ${me.sharedWith.map((w) => line(w)).join(", ")}` : "Bạn chưa chia sẻ với ai. Để chia sẻ: session-monitor share <tên>");
  return out.join("\n");
}

export function details(s: Row, p: { waves: string[]; wave: { slug: string; steps: Step[] } | null; stats: Stats | null }): string {
  const v = p.stats, out = [line(s.title), `${line(s.owner)} · wave ${p.waves.map((w) => line(w)).join(", ")}`, ""];
  if (!v) return [...out, "Chưa có số liệu."].join("\n");
  const now = p.wave?.steps.find((x) => x.state === "now"), k = v.tokens, part = (title: string, rows: string[], none: string): void => void out.push("", title, ...(rows.length ? rows.map((r) => `  ${r}`) : [`  ${none}`]));
  out.push(
    `Bước hiện tại     ${now ? `${line(now.name)}: ${line(now.note)}` : "Đã xong"}`,
    `Thời gian làm     ${span(v.worked)}`,
    `Chờ người trả lời ${span(v.waited)}`,
    `Từ đầu đến cuối   ${span(v.worked + v.waited)} (${when(v.started)} đến ${when(v.ended)})`,
    `Prompt            ${count(v.prompts)}`,
    `Token             ${count(k.input + k.cacheWrite + k.cacheRead + k.output)}`,
    `                  mới đọc ${count(k.input + k.cacheWrite)} · đọc lại từ bộ nhớ đệm ${count(k.cacheRead)} · viết ra ${count(k.output)}`,
    `Agent phụ         ${count(v.agents)}`);
  part("ĐÃ YÊU CẦU", v.asks.map((a) => `${when(a.at)}  ${line(a.text)}`), "Không có.");
  part(`FILE ĐÃ SỬA (${count(v.files.length)})`, v.files.slice(0, 30).map((f) => line(f)).concat(v.files.length > 30 ? [`… và ${v.files.length - 30} file nữa`] : []), "Không có.");
  part(`AGENT TRAO ĐỔI (${count(v.talked)} lượt)`, v.talks.slice(0, 60).map((t) => `${when(t.at)}  ${line(t.from, 40)} gửi ${line(t.to, 40)}: ${line(t.text)}`).concat(v.talked > 60 ? [`… và ${v.talked - 60} lượt nữa, xem trên trang web`] : []), `${LEAD} làm một mình.`);
  part("BÀI HỌC", v.lessons.map((l) => `- ${line(l.text, 500)}`), "Chưa có. Bài học được ghi khi wave kết thúc.");
  return out.join("\n");
}

// ---- commands ----

const HELP = `session-monitor                 đếm phiên dùng wave của những người đã chia sẻ với bạn
session-monitor show <mã>       số liệu của một phiên
session-monitor share <tên>     cho một người xem mọi phiên wave của bạn (--yes: không hỏi lại)
session-monitor stop <tên>      ngừng chia sẻ với người đó`;

async function share(t: Target, projects: string, given: string | undefined, yes: boolean): Promise<void> {
  const tty = !!process.stdin.isTTY, io = tty ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  try {
    const me = call(t, "GET", "/api/me") as { me: string; sharedWith: string[] };
    if (me.sharedWith.length) console.log(`Đang chia sẻ với: ${me.sharedWith.map((w) => line(w)).join(", ")}`);
    const name = (given ?? (await io?.question("Gõ tên đăng nhập Windows của người được xem rồi Enter (Enter để thoát): ")) ?? "").trim();
    if (!name) return console.log(io ? "Không chia sẻ gì." : HELP);
    const n = scan(projects).filter((s) => wavesOf(s.id, s.meta.cwd).length).length;
    console.log(`\n${line(name)} sẽ xem được MỌI phiên dùng wave của bạn: ${n} phiên đã có trên máy này và các phiên sau này, cho tới khi bạn tắt.`);
    console.log("Gồm tin nhắn, lệnh, kết quả lệnh, tài liệu và số liệu. Mật khẩu và khóa được che tự động, nhưng có thể sót. Hình không được gửi.");
    console.log("Phiên đã gửi vẫn xem được khi bạn xóa nó trên máy này. Muốn xóa trên máy chủ, hãy tắt chia sẻ với tất cả mọi người.");
    if (!yes) {
      if (!io) throw new Failed(`Chưa chia sẻ. Nếu đồng ý, chạy lại: session-monitor share ${line(name)} --yes`);
      if (!/^(c|co|có|y|yes)$/i.test((await io.question("Đồng ý chia sẻ? Gõ C rồi Enter: ")).trim().normalize("NFC"))) return console.log("Không chia sẻ gì.");
    }
    const got = call(t, "PUT", `/api/share?${new URLSearchParams({ user: name })}`) as { sharedWith: string[] };
    console.log("Đã bật chia sẻ. Đang gửi...");
    console.log(`Xong, đã gửi ${sync(t, projects)} phiên. Đang chia sẻ với: ${got.sharedWith.map((w) => line(w)).join(", ")}\nTắt: session-monitor stop ${line(name)}`);
  } finally { io?.close(); }
}

function command(t: Target, projects: string, [what = "count", ...rest]: string[], yes: boolean): Promise<void> | void {
  const arg = rest.join(" ") || undefined; // a sign-in name may have spaces
  if ((rest.length > 1 && !["share", "stop"].includes(what)) || !["count", "show", "share", "stop"].includes(what)) throw new Failed(HELP);
  if (what === "share") return share(t, projects, arg, yes);
  if (what === "stop") {
    if (!arg) throw new Failed(HELP);
    const had = (call(t, "GET", "/api/me") as { sharedWith: string[] }).sharedWith, left = (call(t, "DELETE", `/api/share?${new URLSearchParams({ user: arg })}`) as { sharedWith: string[] }).sharedWith;
    if (left.length === had.length) throw new Failed(`Bạn không chia sẻ với ${line(arg)}. Đang chia sẻ với: ${had.map((w) => line(w)).join(", ") || "không ai"}`);
    return console.log(`Đã ngừng chia sẻ với ${line(arg)}. ${left.length ? `Vẫn chia sẻ với: ${left.map((w) => line(w)).join(", ")}` : "Không còn chia sẻ với ai, bản trên máy chủ đã xóa. Bản gốc trên máy bạn vẫn còn."}`);
  }
  const got = call(t, "GET", "/api/sessions") as { owners: string[]; sessions: Row[] };
  if (what === "count") return console.log(overview(got, call(t, "GET", "/api/me")));
  const found = arg ? got.sessions.filter((s) => s.id.startsWith(arg)) : [];
  if (found.length !== 1) throw new Failed(!arg ? HELP : found.length ? `Có ${found.length} phiên bắt đầu bằng ${line(arg)}, hãy gõ mã dài hơn:\n${found.map((s) => `${line(s.id)}  ${line(s.title, 80)}`).join("\n")}` : `Không có phiên ${line(arg)}, hoặc bạn không được phép xem.`);
  console.log(details(found[0]!, call(t, "GET", `/api/progress?${new URLSearchParams({ key: found[0]!.key })}`)));
}

const wait = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
async function watch(t: Target, projects: string): Promise<void> {
  if (process.platform === "win32") { // one per person is enough; the pipe goes when the process does
    const pipe = net.createServer();
    if (!(await new Promise<boolean>((ok) => pipe.once("error", () => ok(false)).listen(`\\\\.\\pipe\\session-monitor-${os.userInfo().username}`, () => ok(true))))) return;
  }
  for (let said = ""; ; await wait(60_000)) {
    try { sync(t, projects); said = ""; } catch (e) {
      const m = (e as Error).message;
      if (m !== said) console.error(`${new Date().toISOString()} ${(said = m)}`); // the network may be away for hours: say it once
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values: v, positionals } = parseArgs({ allowPositionals: true, options: { watch: { type: "boolean" }, yes: { type: "boolean", default: false }, help: { type: "boolean" }, server: { type: "string" }, as: { type: "string" }, projects: { type: "string", default: ownDir() } } });
    if (v.help) console.log(HELP);
    else {
      const file = path.join(HERE, "server.txt"), server = v.server ?? (fs.existsSync(file) ? fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim() : "");
      if (!/^https?:\/\/[^/]+\/?$/.test(server)) throw new Failed(`Thiếu địa chỉ monitor trong ${file}`);
      const t: Target = { server, as: v.as };
      await (v.watch ? watch(t, v.projects) : command(t, v.projects, positionals, v.yes));
    }
  } catch (e) { console.error(e instanceof Failed ? e.message : (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS") ? HELP : (e as Error).stack); process.exitCode = 1; }
}
