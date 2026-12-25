/** The session monitor: who may see which session, checked at the server. */
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { configOf, createMonitor, type Config } from "../tools/monitor.js";
import { pack } from "../tools/monitor-pack.js";
import { cleanLine, redact, redactDoc, redactIn } from "../tools/monitor-redact.js";
import { details, overview, reduced } from "../tools/monitor-share.js";
import { statsOf } from "../tools/monitor-stats.js";
import { readLines, scan, toItems } from "../tools/monitor-transcript.js";
import { docsOf, stepsOf } from "../tools/monitor-wave.js";
import { node, put, tmp } from "./lib.js";

const row = (type: string, content: unknown, cwd = "/p"): string => JSON.stringify({ type, cwd, gitBranch: "main", message: { content } }) + "\n";

/** Session s1 of user a used the wave "price"; s0 used none. */
async function start() {
  const data = tmp("monitor-");
  put(path.join(data, "users.json"), JSON.stringify(["a", "b", "c"].map((id) => ({ id, name: id.toUpperCase(), dir: id }))));
  const root = path.join(data, "project"), file = put(path.join(data, "a/proj/s1.jsonl"), row("user", "secret plan", root) + row("assistant", [{ type: "text", text: "done" }], root));
  put(path.join(data, "a/proj/s0.jsonl"), row("user", "no wave here", root));
  put(path.join(root, ".wave/price/LAYOUT"), "2");
  put(path.join(root, ".wave/touched.log"), "1\ts1\t.wave/price/intent/intent.md\n1\tsomeone\t.wave/other/task.md\n1\ts0\tsrc/a.ts\n");
  put(path.join(data, "a/proj/s1/subagents/agent-1.jsonl"), row("assistant", [{ type: "text", text: "from the subagent" }]));
  const server = createMonitor(data, null);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  after(() => { server.closeAllConnections(); server.close(); });
  const port = (server.address() as { port: number }).port;
  const call = (user: string, url: string, o: { method?: string; body?: unknown; host?: string } = {}) => new Promise<{ status: number; body: any }>((ok, bad) => {
    const req = http.request({ port, host: "127.0.0.1", path: url, method: o.method ?? "GET", headers: { "x-monitor": "1", "x-monitor-user": user, ...(o.host && { host: o.host }) } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => ok({ status: res.statusCode!, body: JSON.parse(text) }));
    });
    req.on("error", bad).end(o.body === undefined ? undefined : JSON.stringify(o.body));
  });
  const share = (user: string, viewer: string) => call(user, `/api/share?user=${encodeURIComponent(viewer)}`, { method: "PUT" }), stop = (user: string, viewer: string) => call(user, `/api/share?user=${encodeURIComponent(viewer)}`, { method: "DELETE" });
  const ids = async (user: string): Promise<string[]> => (await call(user, "/api/sessions")).body.sessions.map((s: any) => s.key);
  return { data, root, file, call, share, stop, ids, port };
}
const S1 = "/api/session?key=a/s1";

test("sharing opens every wave session of the owner, and only those, until it is turned off", async () => {
  const { data, root, call, share, stop, ids } = await start();
  assert.deepEqual(await ids("a"), ["a/s1"], "a session without a wave is not listed, not even for its owner");
  assert.deepEqual((await call("b", "/api/sessions")).body, { owners: [], sessions: [] });
  const hidden = await call("b", S1);
  assert.equal(hidden.status, 404);
  assert.deepEqual(hidden, await call("b", "/api/session?key=a/none"), "a private session must look like a missing one");

  assert.deepEqual((await share("a", "b")).body, { sharedWith: ["b"] });
  assert.deepEqual((await call("b", S1)).body.items.map((i: any) => i.text), ["secret plan", "done"]);
  assert.equal((await call("b", S1 + "&agent=agent-1.jsonl")).body.items[0].text, "from the subagent");
  assert.equal((await call("b", "/api/session?key=a/s0")).status, 404, "no wave, no sharing");
  assert.ok(!JSON.stringify((await call("b", "/api/sessions")).body).includes("sharedWith"), "a viewer does not learn who else may see it");
  for (const url of [S1, S1 + "&agent=agent-1.jsonl"]) assert.equal((await call("c", url)).status, 404);

  // One that uses a wave later comes by itself.
  put(path.join(data, "a/proj/s2.jsonl"), row("user", "next one", root));
  fs.appendFileSync(path.join(root, ".wave/touched.log"), "2\ts2\t.wave/price/intent/req.md\n");
  assert.deepEqual((await ids("b")).sort(), ["a/s1", "a/s2"]);

  await share("a", "c");
  await stop("a", "b");
  assert.equal((await call("b", S1)).status, 404);
  assert.deepEqual(await ids("b"), []);
  assert.equal((await call("c", S1)).status, 200, "the others keep it");
});

test("each person decides for themselves only, and shares with known people", async () => {
  const { call, share, stop, ids } = await start();
  await share("a", "b");
  await stop("b", "b"); await stop("c", "b"); await share("c", "b");
  assert.deepEqual(await ids("b"), ["a/s1"]);
  assert.deepEqual(await ids("c"), []);
  for (const bad of ["nobody", "a", "", "../x"]) assert.equal((await share("a", bad)).status, 400, bad);
  assert.deepEqual((await call("a", "/api/me")).body.sharedWith, ["b"]);
});

test("a share of one session from the trial version does not open all", async () => {
  const { data, ids } = await start();
  put(path.join(data, "shares.json"), JSON.stringify({ "a/s1": ["b"] }));
  assert.deepEqual(await ids("b"), []);
});

test("no user, a foreign host and a path outside the session are refused", async () => {
  const { call } = await start();
  assert.equal((await call("nobody", "/api/sessions")).status, 403);
  assert.equal((await call("a", "/api/sessions", { host: "evil.example" })).status, 403);
  assert.equal((await call("a", S1 + "&agent=../../s1.jsonl")).status, 404);
  assert.equal((await call("a", "/api/session?key=a/../a/proj/s1")).status, 404);
});

test("a broken shares file shows nothing and is not overwritten", async () => {
  const { data, call, share } = await start(), f = put(path.join(data, "shares.json"), "{broken");
  const log = console.error;
  console.error = () => {};
  try {
    assert.equal((await call("b", S1)).status, 500);
    assert.equal((await share("a", "b")).status, 500);
  } finally { console.error = log; }
  assert.equal(fs.readFileSync(f, "utf8"), "{broken");
});

test("a running session is read on from where the last answer ended", async () => {
  const { file, call } = await start();
  const { next } = (await call("a", S1)).body;
  const line = row("assistant", [{ type: "text", text: "tiếp" }]);
  fs.appendFileSync(file, line.slice(0, 30));
  assert.deepEqual((await call("a", `${S1}&from=${next}`)).body.items, [], "half a line waits");
  fs.appendFileSync(file, line.slice(30));
  assert.equal((await call("a", `${S1}&from=${next}`)).body.items[0].text, "tiếp");
  assert.equal((await call("a", "/api/sessions")).body.sessions[0].messages, 3);
  assert.equal((await call("a", `${S1}&from=999999`)).body.reset, true);
});

test("lines longer than a chunk come whole", () => {
  const f = put(path.join(tmp(), "x"), "a".repeat(50) + "\nbb\n"), first = readLines(f, 0, 8);
  assert.deepEqual([first.lines[0]!.length, readLines(f, 51, 8).lines], [50, ["bb"]]);
});

test("bookkeeping records stay out", () => {
  assert.deepEqual(toItems(JSON.stringify({ type: "session-owner", accountUuid: "x" })), []);
  assert.deepEqual(toItems("not json"), []);
});

/** The same with documents. */
async function withWave() {
  const m = await start(), root = m.root, w = (f: string, t: string): string => put(path.join(root, ".wave/price", f), t);
  const line = (type: string, content: unknown): string => row(type, content, root);
  put(m.file, line("user", "go") + line("assistant", [{ type: "tool_use", id: "1", name: "Write", input: { file_path: path.join(root, "notes.md") } }, { type: "tool_use", id: "2", name: "Write", input: { file_path: path.join(m.data, "outside.md") } },
    { type: "tool_use", id: "3", name: "mcp__claude-artifacts__publish_version", input: { title: "Report" } }]) +
    line("user", [{ type: "tool_result", tool_use_id: "1", content: "ok" }, { type: "tool_result", tool_use_id: "2", content: "ok" }, { type: "tool_result", tool_use_id: "3", content: '{"url":"https://claude.ai/artifact/abc123"}' }]));
  put(path.join(root, "notes.md"), "my notes");
  put(path.join(m.data, "outside.md"), "outside");
  w("intent/intent.md", "# Intent");
  put(path.join(root, ".wave/other/task.md"), "another wave");
  return { ...m, w };
}
const PROGRESS = "/api/progress?key=a/s1", doc = (id: string): string => `/api/doc?key=a/s1&id=${encodeURIComponent(id)}`;

test("progress and documents follow the same permission as the conversation", async () => {
  const { call, share, stop } = await withWave();
  for (const url of [PROGRESS, doc("wave/price/intent")]) assert.equal((await call("b", url)).status, 404);
  await share("a", "b");
  const p = (await call("b", PROGRESS)).body;
  assert.deepEqual(p.waves, ["price"], "only the wave this session wrote into");
  assert.deepEqual(p.docs.map((d: any) => d.id), ["wave/price/intent", "file/notes.md"], "not the file outside the project");
  assert.deepEqual(p.artifacts, [{ url: "https://claude.ai/artifact/abc123", title: "Report" }]);
  assert.equal((await call("b", doc("file/notes.md"))).body.text, "my notes");
  for (const id of ["file/../outside.md", "wave/other/task", "/etc/passwd"]) assert.equal((await call("b", doc(id))).status, 410);
  await stop("a", "b");
  assert.equal((await call("b", doc("file/notes.md"))).status, 404);
});

test("a link out of the wave is not a document", async () => {
  const { data, root, w } = await withWave();
  fs.symlinkSync(path.join(data, "outside.md"), w("concept/req.md", "x") + ".tmp");
  fs.renameSync(path.join(root, ".wave/price/concept/req.md.tmp"), path.join(root, ".wave/price/concept/req.md"));
  assert.deepEqual(docsOf([{ root, slug: "price" }], [], root).map((d) => d.name), ["intent.md"]);
});

test("the step comes from the gates and the ledger", async () => {
  const { root, w } = await withWave(), wave = { root, slug: "price" };
  const now = (): string => { return stepsOf(wave).find((s) => s.state === "now")?.name ?? "end"; };
  assert.equal(now(), "Gate 1");
  w("intent/decisions.md", "- G-1 · 2026-01-02T03:04:05Z · LEAD self-check · PASS\n");
  assert.equal(now(), "Requirement, prototype");
  w("concept/req.md", "x");
  w("concept/prototype.html", "x");
  w("GATES.md", "| Gate 2 · concept | pending | | | |\n");
  assert.equal(now(), "Gate 2");
  w("GATES.md", "| Gate 2 · concept | approved | PO | ok | 2026-01-03 |\n");
  assert.equal(now(), "Build");
  const ledger = (o: object): string => w("wave.json", JSON.stringify({ front: true, stages: { S1: {}, S2: {} }, running: ["S2"], verified: { S1: {} }, ...o }));
  ledger({});
  assert.equal(stepsOf(wave)[4]!.note, "S2 đang chạy, 1/2 stage đã kiểm tra");
  ledger({ verified: { S1: {}, S2: {} } });
  assert.equal(now(), "Test");
  ledger({ closed: "2026-01-05" });
  assert.equal(now(), "end");
  ledger({ front: false });
  assert.equal(stepsOf(wave)[0]!.state, "skipped");
});

// ---- signed in with Windows, behind IIS ----

const CONFIG: Config = { domain: "company", secret: "s".repeat(64), host: "monitor.example" };
/** What the sending tool says of a session that used a wave. */
const STATE = { rules: 1, updated: 1, waves: [{ slug: "price", steps: [] }], docs: [], agents: {} };
/** The real mode. `ask` sends what IIS would send for a person; headers given replace those. */
async function behindIis() {
  const data = tmp("monitor-iis-"), server = createMonitor(data, CONFIG);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const ask = async (login: string, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + url, { method, headers: { "x-monitor": "1", "x-monitor-secret": CONFIG.secret, "x-monitor-host": "Monitor.example:443", "x-monitor-login": encodeURIComponent(login), ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
  };
  return { data, ask };
}
const CHI = "COMPANY\\chi", AN = "company\\an", BINH = "company\\binh";
const up = (session: string, from = 0): string => `/api/upload/transcript?session=${session}&from=${from}`;

test("only IIS can say who somebody is", async () => {
  const { ask } = await behindIis();
  assert.deepEqual((await ask(CHI, "GET", "/api/me")).body, { simulate: false, me: "chi", sharedWith: [], users: [] }, "no list of people, no role");
  for (const secret of ["", "wrong", CONFIG.secret + "x"]) for (const url of ["/", "/api/me"]) assert.equal((await ask(CHI, "GET", url, undefined, { "x-monitor-secret": secret })).status, 403);
  // Another domain, a local account, no domain, nothing, and the way a simulation names people.
  for (const login of ["other\\chi", "SERVER01\\chi", "chi", "", "company\\", "company\\x\\chi"]) assert.equal((await ask(login, "GET", "/api/me", undefined, { "x-monitor-user": "chi" })).status, 403, login);
  assert.equal((await ask(AN, "GET", "/api/me", undefined, { "x-monitor-user": "chi" })).body.me, "an");
  assert.equal((await ask(CHI, "GET", "/api/me", undefined, { "x-monitor-host": "evil.example" })).status, 403);
});

test("another website cannot use the sign-in of the browser", async () => {
  const { ask } = await behindIis();
  assert.equal((await ask(CHI, "PUT", "/api/share?user=an", undefined, { "x-monitor": "" })).status, 403);
  assert.equal((await ask(CHI, "PUT", "/api/share?user=an", undefined, { "sec-fetch-site": "cross-site" })).status, 403);
  assert.deepEqual((await ask(CHI, "GET", "/api/me")).body.sharedWith, []);
});

test("sharing takes a sign-in name with or without the domain, and nothing else", async () => {
  const { ask } = await behindIis(), put = (name: string) => ask(AN, "PUT", `/api/share?user=${encodeURIComponent(name)}`);
  assert.deepEqual((await put(" COMPANY\\Binh ")).body, { sharedWith: ["binh"] });
  // Windows allows a space in it, for the owner as well as for the viewer.
  const spaced = "company\\Lê Văn";
  assert.deepEqual((await put("Lê Văn")).body.sharedWith, ["binh", "lê văn"]);
  await ask(spaced, "PUT", "/api/share?user=an");
  assert.deepEqual((await ask(spaced, "GET", "/api/me")).body.sharedWith, ["an"], "said to be shared, and is");
  assert.deepEqual((await ask(AN, "GET", "/api/sessions")).body.owners, ["an", "lê văn"]);
  for (const bad of ["", "../x", "other\\x", "a/b", "x.", "an"]) assert.equal((await put(bad)).status, 400, bad);
  assert.equal((await ask(AN, "PUT", "/api/user", { id: "x", role: "manager" })).status, 404, "nobody manages people any more");
});

test("a sent session belongs to who signed in, and goes when sharing ends", async () => {
  const { data, ask } = await behindIis(), text = row("user", "mật") + row("assistant", [{ type: "text", text: "xong" }]), share = (on: boolean, who = "binh") => ask(AN, on ? "PUT" : "DELETE", `/api/share?user=${who}`);
  assert.equal((await ask(AN, "POST", up("s1"), text)).status, 410, "nothing is taken from somebody who shares with nobody");
  await share(true);
  assert.equal((await ask(AN, "POST", up("s1") + "&owner=binh", text, { "x-monitor-user": "binh" })).status, 200);
  assert.deepEqual((await ask(BINH, "GET", "/api/sessions")).body, { owners: ["an"], sessions: [] }, "not before it is known to have used a wave");
  await ask(AN, "PUT", "/api/upload/state?session=s1", STATE);
  assert.equal((await ask(BINH, "GET", "/api/sessions")).body.sessions[0].owner, "an");
  assert.equal((await ask(BINH, "GET", "/api/session?key=an/s1")).body.items[0].text, "mật");
  assert.equal((await ask(CHI, "GET", "/api/session?key=an/s1")).status, 404);
  assert.equal((await ask(BINH, "POST", up("s1", Buffer.byteLength(text)), row("user", "x"))).status, 410, "Binh cannot add to it");

  assert.equal((await ask(AN, "POST", up("s1", 5), "x")).status, 409, "a gap or an overlap is refused");
  for (const bad of ["session=../../x&from=0", "session=s1&from=0&agent=../../../x.jsonl", "session=s1&from=-1"]) assert.equal((await ask(AN, "POST", `/api/upload/transcript?${bad}`, "x")).status, 400, bad);

  await share(true, "chi");
  await share(false);
  assert.equal((await ask(BINH, "GET", "/api/session?key=an/s1")).status, 404);
  assert.equal((await ask(CHI, "GET", "/api/session?key=an/s1")).status, 200);
  await share(false, "chi");
  assert.ok(!fs.existsSync(path.join(data, "uploads/u-an")), "the copies go with the last viewer");
  for (const [m, url, b] of [["POST", up("s1"), text], ["PUT", "/api/upload/state?session=s1", STATE]] as const) assert.equal((await ask(AN, m, url, b)).status, 410, "and a late update does not bring them back");
});

test("a sent session cannot make the server open its own files", async () => {
  const { data, ask } = await behindIis(), secret = put(path.join(data, "private/notes.md"), "of the server"), cwd = path.dirname(secret);
  const line = (type: string, content: unknown): string => JSON.stringify({ type, cwd, message: { content } }) + "\n";
  await ask(CHI, "PUT", "/api/share?user=an");
  await ask(CHI, "POST", up("s1"), line("user", "x") + line("assistant", [{ type: "tool_use", id: "1", name: "Write", input: { file_path: secret } }]) + line("user", [{ type: "tool_result", tool_use_id: "1", content: "ok" }]));
  await ask(CHI, "PUT", "/api/upload/state?session=s1", STATE);
  assert.deepEqual((await ask(CHI, "GET", "/api/progress?key=chi/s1")).body.docs, []);
  assert.equal((await ask(CHI, "GET", "/api/doc?key=chi/s1&id=file/notes.md")).status, 410);
});

test("the two modes never stand in for each other", () => {
  const data = tmp();
  assert.throws(() => configOf(data, false), /No configuration/);
  assert.equal(configOf(data, true), null);
  put(path.join(data, "config.json"), "\uFEFF" + JSON.stringify(CONFIG));
  assert.equal(configOf(data, false)!.domain, "company");
  assert.throws(() => configOf(data, true), /refused/);
  put(path.join(data, "config.json"), JSON.stringify({ ...CONFIG, secret: "short" }));
  assert.throws(() => configOf(data, false), /secret/);
});

test("the sending tool brings wave sessions over with secrets hidden, and stops when sharing ends", async () => {
  const w = await withWave(), t = { server: `http://localhost:${w.port}`, as: "b" }, projects = path.join(w.data, "a");
  fs.appendFileSync(w.file, JSON.stringify({ type: "session-owner", accountUuid: "ACCOUNT" }) + "\n" + row("user", "mật khẩu: Abc@12345", w.root));
  put(path.join(w.root, "notes.md"), "DB_PASSWORD=Abc@12345");
  assert.ok(!reduced(w.file).includes("ACCOUNT"));
  // The test server runs in this process, so the tool, which waits for curl, runs in another one.
  const { spawn } = await import("node:child_process");
  const run = (args: string[]) => new Promise<{ code: number | null; out: string }>((ok) => {
    const p = spawn(process.execPath, ["--import", "tsx", ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d)); p.on("close", (code) => ok({ code, out }));
  });
  const cli = (as: string, ...args: string[]) => run(["tools/monitor-share.ts", "--server", t.server, "--as", as, "--projects", projects, ...args]);
  const sync = () => run(["--input-type=module", "-e", `import { sync } from ${JSON.stringify(pathToFileURL(path.resolve("tools/monitor-share.ts")).href)}; process.stdout.write(String(sync(${JSON.stringify(t)}, ${JSON.stringify(projects)})));`]);

  assert.equal((await sync()).out, "0", "nothing goes before sharing is on");
  const asked = await cli("b", "share", "c");
  assert.equal(asked.code, 1);
  assert.match(asked.out, /--yes/, "nobody is there to agree");
  assert.deepEqual(await w.ids("c"), []);
  const shared = await cli("b", "share", "c", "--yes");
  assert.equal(shared.code, 0, shared.out);
  assert.deepEqual(await w.ids("c"), ["b/s1"], "not the one without a wave");
  assert.deepEqual(fs.readdirSync(path.join(w.data, "uploads/u-b")), ["s1"]);

  const p = (await w.call("c", "/api/progress?key=b/s1")).body;
  assert.equal(p.wave.slug, "price");
  assert.equal(p.stats.prompts, 2);
  assert.deepEqual(p.docs.map((d: any) => d.name), ["intent.md", "notes.md"]);
  assert.equal((await w.call("c", "/api/session?key=b/s1&agent=agent-1.jsonl")).body.items[0].text, "from the subagent");
  const all = (dir: string): string => fs.readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? all(path.join(dir, e.name)) : fs.readFileSync(path.join(dir, e.name), "utf8"))).join("");
  assert.ok(!all(path.join(w.data, "uploads")).includes("Abc@12345"), "the secret never reached the server");

  const seen = await cli("c");
  assert.match(seen.out, /^b +1 +1$/m);
  assert.match((await cli("c", "show", "s1")).out, /Prompt +2\n/);
  assert.equal((await cli("a", "show", "s9")).code, 1);

  fs.appendFileSync(w.file, row("assistant", [{ type: "text", text: "phần mới" }], w.root));
  put(path.join(w.root, "notes.md"), "changed");
  assert.equal((await sync()).out, "1");
  assert.equal((await w.call("c", "/api/session?key=b/s1")).body.items.at(-1).text, "phần mới");
  assert.equal((await w.call("c", "/api/doc?key=b/s1&id=file/notes.md")).body.text, "changed");

  // A copy made with older rules is replaced whole.
  const state = path.join(w.data, "uploads/u-b/s1/state.json"), copy = path.join(w.data, "uploads/u-b/s1/s1.jsonl"), before = fs.readFileSync(copy, "utf8");
  put(state, fs.readFileSync(state, "utf8").replace(/"rules": \d+/, '"rules": 0'));
  put(copy, row("user", "old rules let this through"));
  assert.equal((await sync()).out, "1");
  assert.equal(fs.readFileSync(copy, "utf8"), before);

  assert.equal((await cli("b", "stop", "c")).code, 0);
  assert.equal((await sync()).out, "0");
  assert.deepEqual(await w.ids("c"), []);
  assert.ok(!fs.existsSync(path.join(w.data, "uploads/u-b")));
});

test("passwords, tokens and keys are hidden, ordinary text stays", () => {
  for (const [text, secret] of [
    ["password=hunter2x", "hunter2x"], ['DB_PASSWORD="a b\\"c d"', "c d"], ["mật khẩu là Abc@123", "Abc@123"], ["Mật khẩu của máy in là Abc@123", "Abc@123"], ["Mật khẩu: abcdef", "abcdef"], ["Mật khẩu:\nAbc12345", "Abc12345"], ["**Mật khẩu:** abc", "abc"], ["pass: 123456", "123456"], ["mk: abc123", "abc123"],
    ["token abc123def", "abc123def"], ["| Mật khẩu | Abc12345 |", "Abc12345"], ['{"token":"abc","x":1}', "abc"], ['{\\"password\\":\\"abc def\\"}', "abc def"], ["postgres://u:s3cr3t@host/db", "s3cr3t"], ["Authorization: Bearer abcdefghijklmnop", "abcdefgh"], ["Cookie: sid=abc; b=c", "sid=abc"],
    ["curl -u an:matkhau http://x", "matkhau"], ["mysql -u root -phunter2 db", "hunter2"], ["--password hunter", "hunter"], ["--file-password hunter", "hunter"], ["sshpass -p abc ssh x", "abc"], ["key ghp_abcdefghijklmnopqrstuv", "ghp_"], ["sk-ant-api03-abcdefghijklmnop", "sk-ant"], ["apiKey: 'zzz'", "zzz"], ["AWS_SECRET_ACCESS_KEY=abcd/efg", "abcd"], ["Server=x;Password=abc;Database=y", "abc"],
    ["<password>abc</password>", "abc"], ['<add key="Password" value="abc" />', "abc"], ['<add value="abc" key="SmtpPassword"/>', "abc"], ["DB_PASSWORD_PROD=abc", "abc"], ["JWT_SECRET_V2=abc", "abc"], ["dbPasswordProd = 'abc'", "abc"],
    ["password: |\n  abc\n  def\nnext: 1", "def"], ["     3\tpassword: |\n     4\t  abc\n     5\tnext: 1", "abc"], ["passwords:\n  - abc\n  - def", "def"], ["- name: DB_PASSWORD\n  value: abc", "abc"], ['{"name": "DB_PASSWORD", "value": "abc"}', "abc"], ['{"passwords": ["abc", "def"]}', "def"], ['{"password": 12345678}', "12345678"],
    // In two parts, so that nobody's scanner takes an invented one for real.
    ["sk_" + "live_abcdefghijklmnop1234", "abcdefgh"], ["GOC" + "SPX-abcdefghijklmnop_1234", "abcdefgh"], ["123456789:" + "AAabcdefghijklmnopqrstuvwxyz1234567", "abcdefgh"], ["https://hooks.slack" + ".com/services/T000/B000/abcXYZ", "abcXYZ"], ["https://x.example/a?sv=1&sig=abc%2Fdef&se=2", "abc%2F"],
    ["net user an abcxyz /add", "abcxyz"], ['ConvertTo-SecureString "abc" -AsPlainText -Force', "abc"], ["redis-cli -h x -a abc ping", "abc"], ["docker login -u an -p abc", "abc"], ["Mật khẩu mới của máy in: Abc123", "Abc123"],
    ["-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----", "MIIE"],
  ] as const) { assert.ok(!redact(text).includes(secret), `${text} -> ${redact(text)}`); assert.match(redact(text), /\[đã che\]/); assert.equal(redact(redact(text)), redact(text), "twice is the same"); }
  for (const text of ["output_tokens: 154521", "token: 1500", "if (token === expected) {", "PASS: true", "12 passed", "password: string", "password: process.env.DB_PASS", "TOKEN=${TOKEN}", "quên mật khẩu thì bấm nút", "docker -u 1000:1000", "date -u +%H:%M:%S", "token_usage: 1500 in", "passwordLabel: 'Mật khẩu'", "next:\n  - abc", "net user an /delete", "PASS tests/a.test.ts", "task-brief-something-long"]) assert.equal(redact(text), text);
  assert.deepEqual(redactIn({ password: "x", a: [{ command: "TOKEN=abc ls", n: 1 }] }), { password: "[đã che]", a: [{ command: "TOKEN=[đã che] ls", n: 1 }] });
  assert.equal(redactDoc("<script>f({ password: state.pw, token: 'abc' })</script>", "html"), "<script>f({ password: state.pw, token: '[đã che]' })</script>", "a prototype keeps working");
  assert.deepEqual(redactIn({ env: [{ name: "DB_PASSWORD", value: "abc" }, { name: "PORT", value: "80" }], passwords: ["abc"], password: 12345678, max_tokens: 500 }), { env: [{ name: "DB_PASSWORD", value: "[đã che]" }, { name: "PORT", value: "80" }], passwords: ["[đã che]"], password: "[đã che]", max_tokens: 500 });
  const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "PIXELS" } };
  assert.ok(!cleanLine(row("user", [picture, { type: "tool_result", tool_use_id: "1", content: [picture] }]))!.includes("PIXELS"), "a picture cannot be checked, so it stays");
});

test("the figures match a count by hand", () => {
  const dir = tmp("stats-"), root = path.join(dir, "project"), file = path.join(dir, "p/s1.jsonl"), at = (m: number): string => new Date(Date.UTC(2026, 0, 5) + m * 60_000).toISOString();
  const line = (m: number, type: string, content: unknown, more: object = {}, message: object = {}): string => JSON.stringify({ type, cwd: root, timestamp: at(m), ...more, message: { content, ...message } }) + "\n";
  const human = { origin: { kind: "human" } }, use = (id: string, input: number, output: number) => ({ id, usage: { input_tokens: input, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: output } });
  put(file, [
    line(0, "user", "<ide_opened_file>x</ide_opened_file>", { ...human, promptId: "p1" }), line(0, "user", "Làm đi", { ...human, promptId: "p1" }),
    line(2, "assistant", [{ type: "text", text: "một" }], {}, use("m1", 5, 1)), line(3, "assistant", [{ type: "tool_use", id: "e", name: "Edit", input: { file_path: path.join(root, "src/a.ts") } }], {}, use("m1", 5, 20)),
    line(4, "user", [{ type: "tool_result", tool_use_id: "e", content: "ok" }]),
    line(5, "assistant", [{ type: "tool_use", id: "q", name: "AskUserQuestion", input: {} }], {}, use("m2", 5, 20)),
    line(15, "user", [{ type: "tool_result", tool_use_id: "q", content: "A" }]), // 10 minutes for an answer
    line(16, "assistant", [{ type: "tool_use", id: "g", name: "Agent", input: { name: "qa-1", subagent_type: "qa-engineer", description: "Kiểm tra" } }], {}, use("m3", 5, 20)),
    line(16, "user", [{ type: "tool_result", tool_use_id: "g", content: "Async agent launched successfully.\nagentId: abc123" }], { toolUseResult: { status: "async_launched", agentId: "abc123" } }),
    line(17, "assistant", [{ type: "text", text: "đang chờ qa" }], {}, use("m4", 5, 20)),
    line(47, "user", "<task-notification><task-id>abc123</task-id><tool-use-id>g</tool-use-id><summary>xong</summary><result>Đạt</result></task-notification>", { origin: { kind: "task-notification" } }),
    line(48, "assistant", [{ type: "tool_use", id: "m", name: "SendMessage", input: { to: "abc123", summary: "Cảm ơn, token: xyz987" } }], {}, use("m5", 5, 20)), line(48, "user", [{ type: "tool_result", tool_use_id: "m", content: "sent" }]),
    line(50, "assistant", [{ type: "text", text: "xong" }], {}, use("m6", 5, 20)),
    line(650, "user", "Đóng wave", { ...human, promptId: "p2" }), // the night: 10 hours
    line(651, "assistant", [{ type: "text", text: "đã đóng" }], {}, use("m7", 5, 20)),
  ].join(""));
  // The agent works on for 100 minutes of that night.
  put(path.join(dir, "p/s1/subagents/agent-abc123.meta.json"), JSON.stringify({ agentType: "qa-engineer", name: "qa-1" }));
  put(path.join(dir, "p/s1/subagents/agent-abc123.jsonl"), line(16, "user", "Kiểm tra") + line(46, "assistant", [{ type: "text", text: "Đạt" }], {}, use("a1", 5, 20)) + line(48, "user", "Cảm ơn") + line(150, "assistant", [{ type: "text", text: "ok" }], {}, use("a2", 5, 20)));
  put(path.join(root, ".wave/price/retro.md"), "| L-1 | T-1 | ADD Giá | Giá cũ → đọc từ hóa đơn | a.md |\n| L-2 | T-2 | NONE | Không áp dụng được | a.md |\n");
  const v = statsOf(scan(dir).find((s) => s.id === "s1")!, [{ root, slug: "price" }]);
  assert.equal(v.waited / 60_000, 10 + 600 - 100);
  assert.equal(v.worked / 60_000, 651 - 510);
  assert.deepEqual([v.prompts, v.asks.map((a) => a.text), v.files, v.agents], [2, ["Làm đi", "Đóng wave"], ["src/a.ts"], 1]);
  assert.deepEqual(v.tokens, { input: 45, cacheWrite: 90, cacheRead: 900, output: 180 }, "lines of one answer count once");
  assert.deepEqual(v.talks.map((t) => `${t.from} > ${t.to}: ${t.text}`), ["Claude chính > qa-1: Kiểm tra", "qa-1 > Claude chính: Đạt", "Claude chính > qa-1: Cảm ơn, token: [đã che]"]);
  assert.deepEqual(v.lessons, [{ wave: "price", text: "Giá cũ → đọc từ hóa đơn" }]);

  const s = { key: "an/s1", id: "s1", owner: "an", mine: false, title: "\u001b[2Jx", waves: ["price"], updated: 1, started: v.started, worked: v.worked, prompts: 2, tokens: 1 };
  const shown = details(s, { waves: ["price"], wave: null, stats: v });
  assert.match(shown, /Thời gian làm +2 giờ 21 phút/);
  assert.ok(![shown, overview({ owners: ["an"], sessions: [s] }, { me: "binh", sharedWith: [] })].some((x) => x.includes("\u001b")), "a text of somebody else cannot steer the terminal");
});

test("the Windows package is complete and says what Windows can read", async () => {
  const files = await pack(), names = [...files.keys()];
  for (const f of ["monitor.mjs", "monitor.html", "MonitorProxy.cs", "web.config", "install-server.ps1", "HUONG-DAN.md", "may-nguoi-dung/share.mjs", "may-nguoi-dung/install-client.ps1", "may-nguoi-dung/session-monitor", "may-nguoi-dung/session-monitor.cmd"]) assert.ok(names.includes(f), f);
  for (const f of names.filter((n) => /\.(ps1|cs)$/.test(n))) assert.equal(files.get(f)!.toString("utf8").charCodeAt(0), 0xfeff, `${f}: byte order mark`);
  for (const f of names.filter((n) => n.endsWith(".cmd"))) assert.match(files.get(f)!.toString("latin1"), /^[\x00-\x7f]+$/, `${f}: ASCII`);
  const at = put(path.join(tmp(), "monitor.mjs"), files.get("monitor.mjs")!), r = node(at, ["--data", path.dirname(at)]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No configuration/);
});
