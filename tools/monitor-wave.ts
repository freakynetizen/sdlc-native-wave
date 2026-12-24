/**
 * How far a session is and which documents it made, for tools/monitor.ts. Read from what is on record: the files of the
 * wave (layout.json), wave.json, GATES.md, decisions.md, and .wave/touched.log, which says which session wrote which file.
 * Nothing is guessed from the conversation, and a session with no wave has no steps.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import layout from "../core/skills/feature-wave/layout.json" with { type: "json" };

const LAYOUT = layout as unknown as Record<string, Record<string, string>>;
export const MAX_DOC = 8 << 20;

export interface Step { name: string; state: "done" | "now" | "todo" | "skipped"; note: string }
export interface Doc { id: string; name: string; label: string; file: string; within: string; updated: number }
export interface Wave { root: string; slug: string }

const text = (file: string): string => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } };
const json = (file: string): any => { try { return JSON.parse(text(file)); } catch { return null; } };
const isFile = (file: string): boolean => !!fs.statSync(file, { throwIfNoEntry: false })?.isFile();

/** The waves a session wrote into, the latest first. The .wave folder is in the folder of the session or above it. */
export function wavesOf(session: string, cwd: string): Wave[] {
  if (!path.isAbsolute(cwd)) return [];
  const last = new Map<string, Wave & { at: number }>();
  for (let root = cwd; ; root = path.dirname(root)) {
    for (const line of text(path.join(root, ".wave/touched.log")).split("\n")) {
      const [at, who, file] = line.split("\t"), slug = /^\.wave\/([a-z0-9][a-z0-9-]*)\//.exec(file ?? "")?.[1];
      if (who === session && slug && fs.existsSync(path.join(root, ".wave", slug))) last.set(`${root}\0${slug}`, { root, slug, at: Number(at) });
    }
    if (path.dirname(root) === root) break;
  }
  return [...last.values()].sort((a, b) => b.at - a.at).map(({ root, slug }) => ({ root, slug }));
}

function place(w: Wave, key: string): string {
  const dir = path.join(w.root, ".wave", w.slug), rel = LAYOUT[text(path.join(dir, "LAYOUT")).trim() === "2" ? "2" : "1"]![key];
  if (!rel) return "";
  const r = rel.replaceAll("{slug}", w.slug);
  return r.startsWith("@root/") ? path.join(w.root, r.slice("@root/".length)) : path.join(dir, r);
}

/** Whether a gate was passed: a row of GATES.md (enterprise) or a line of decisions.md (solo). */
function passed(w: Wave, n: 1 | 2): boolean {
  return new RegExp(`^\\|\\s*Gate ${n}\\b[^|]*\\|\\s*approved\\b`, "m").test(text(path.join(w.root, ".wave", w.slug, "GATES.md"))) || new RegExp(`^\\W*G-${n}\\b`, "m").test(text(place(w, "decisions")));
}

export function stepsOf(w: Wave): Step[] {
  const has = (key: string): boolean => isFile(place(w, key)), d = json(path.join(w.root, ".wave", w.slug, "wave.json"));
  const g1 = passed(w, 1), g2 = passed(w, 2), closed = !!d?.closed, front = d ? d.front !== false : !/^\s*front:\s*no\b/im.test(text(place(w, "task")));
  const stages = Object.keys(d?.stages ?? {}), verified = Object.keys(d?.verified ?? {}), running: string[] = d?.running ?? [], blocked = Object.keys(d?.blocked ?? {});
  const built = stages.length > 0 && stages.every((s) => verified.includes(s));
  // The ledger opens after Gate 2, so once it is there the steps before it are over.
  const now = closed ? 7 : d ? (!built ? 4 : isFile(path.join(w.root, ".wave", w.slug, "retro.md")) ? 6 : 5) : g2 || !front ? 4 : g1 ? (has("req") && has("prototype") ? 3 : 2) : has("intent") ? 1 : 0;
  const count = stages.length ? `${verified.length}/${stages.length} stage đã kiểm tra` : "Đang lập kế hoạch";
  const at = ["Đang tìm hiểu", "Chờ duyệt intent", has("req") ? "Đang dựng prototype" : "Đang viết quy tắc", "Chờ duyệt prototype",
    blocked.length ? `${blocked.join(", ")} bị chặn` : running.length ? `${running.join(", ")} đang chạy, ${count}` : count, "Đang kiểm tra lần cuối", "Đang rút bài học"];
  const steps = ["Intent", "Gate 1", "Requirement, prototype", "Gate 2", "Build", "Test", "Bài học"].map((name, i): Step =>
    !front && i < 4 ? { name, state: "skipped", note: "Không cần" } : i < now ? { name, state: "done", note: "Xong" } : i === now ? { name, state: "now", note: at[i]! } : { name, state: "todo", note: "Chưa tới" });
  return steps;
}

const WAVE_DOCS: [key: string, label: string][] = [
  ["intent", "Vấn đề và kết quả mong muốn"], ["req", "Quy tắc của sản phẩm"], ["prototype", "Bản bấm thử"], ["decisions", "Ai quyết định gì, vì sao"], ["task", "Brief"], ["spec", "Mô tả hành vi"],
  ["plan", "Kế hoạch build"], ["tasks", "Danh sách việc"], ["testcases_md", "Test case"], ["qa/report.html", "Báo cáo test"], ["/report.md", "Báo cáo wave"], ["/retro.md", "Bài học của wave"],
  ["raw", "Yêu cầu gốc"], ["needs", "Các yêu cầu đã làm rõ"], ["discovery", "Ghi chú tìm hiểu"],
];
const DOC = /\.(md|markdown|html?|txt|csv)$/i;

/** Documents of the waves of a session, then the ones it wrote elsewhere in its own folder. */
export function docsOf(waves: Wave[], written: Iterable<string>, cwd: string): Doc[] {
  const out: Doc[] = [], seen = new Set<string>();
  const add = (id: string, file: string, label: string, within: string): void => {
    try {
      // A link may not lead out of the folder that was shared.
      const real = fs.realpathSync(file), st = fs.statSync(real);
      if (!st.isFile() || seen.has(real) || !real.startsWith(fs.realpathSync(within) + path.sep)) return;
      seen.add(real);
      out.push({ id, name: path.basename(file), label, file: real, within, updated: st.mtimeMs });
    } catch { /* not written yet, or gone */ }
  };
  for (const w of waves) for (const [key, label] of WAVE_DOCS) {
    const dir = path.join(w.root, ".wave", w.slug), qa = path.join(w.root, ".qa", w.slug);
    const file = key.startsWith("/") ? path.join(dir, key) : key.startsWith("qa/") ? path.join(qa, key.slice(3)) : place(w, key);
    if (file) add(`wave/${w.slug}/${key}`, file, waves.length > 1 ? `${label} (${w.slug})` : label, file.startsWith(qa + path.sep) ? qa : dir);
  }
  if (path.isAbsolute(cwd)) for (const f of written) {
    const file = path.resolve(cwd, f), rel = path.relative(cwd, file);
    if (DOC.test(file) && !/(^|[\\/])\.(wave|qa)[\\/]/.test(rel)) add(`file/${rel.replaceAll("\\", "/")}`, file, path.dirname(rel) === "." ? "Trong thư mục dự án" : path.dirname(rel), cwd);
  }
  return out;
}

export function readDoc(d: Doc): { kind: "html" | "markdown" | "text"; text: string } {
  if (fs.statSync(d.file).size > MAX_DOC) return { kind: "text", text: "Tài liệu quá lớn để hiện ở đây." };
  return { kind: /\.html?$/i.test(d.file) ? "html" : /\.(md|markdown)$/i.test(d.file) ? "markdown" : "text", text: fs.readFileSync(d.file, "utf8") };
}
