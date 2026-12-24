/** Two made-up colleagues of the session monitor, so that sharing can be tried in both directions. Bình has a wave at work and a closed one. */
import * as fs from "node:fs";
import * as path from "node:path";

type Turn = [ask: string, command: string, output: string, answer: string];

/** Writes data/demo. Who may see what is in shares.json, which this leaves alone. */
export function demo(data: string): void {
  const shop = path.resolve(data, "demo/shop"), began = Date.now() - 3 * 3_600_000;
  const at = (minutes: number): string => new Date(began + minutes * 60_000).toISOString();
  const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const session = (user: string, id: string, title: string, turns: Turn[], start = 0, pause = 9): void => {
    let clock = start - 9, n = 0;
    const rows: object[] = [{ type: "ai-title", aiTitle: title, sessionId: id }];
    const say = (type: string, content: unknown): void => { rows.push({ type, cwd: shop, gitBranch: "main", sessionId: id, timestamp: at(clock += 9), message: { role: type, content, ...(type === "assistant" && { id: `${id}-${++n}`, usage: { input_tokens: 12, cache_creation_input_tokens: 8_000, cache_read_input_tokens: 60_000, output_tokens: 900 } }) } }); };
    turns.forEach(([ask, command, output, answer], i) => {
      if (i) clock += pause - 9;
      say("user", ask);
      say("assistant", [{ type: "tool_use", id: `t${i}`, name: "Bash", input: { command } }]);
      say("user", [{ type: "tool_result", tool_use_id: `t${i}`, content: output }]);
      say("assistant", [{ type: "text", text: answer }]);
    });
    const file = path.join(data, "demo", user, "demo-shop", `${id}.jsonl`), last = (began + clock * 60_000) / 1000;
    put(file, rows.map((r) => JSON.stringify(r) + "\n").join(""));
    fs.utimesSync(file, last, last);
  };
  session("an", "demo-an-1", "[Mẫu] Sửa phí vận chuyển của hóa đơn cũ", [["Hóa đơn đã chốt đang bị tính lại phí vận chuyển.", "npm test -- invoice", "1 failed: finalized invoice keeps its fee", "Đã tái hiện được lỗi: hóa đơn đã chốt vẫn đọc mức phí hiện tại."]]);
  session("binh", "demo-binh-1", "[Mẫu] Miễn phí vận chuyển từ 500.000đ", [
    ["/task-brief Đơn mới từ 500.000đ thì miễn phí vận chuyển. Hóa đơn đã chốt giữ nguyên phí cũ.", "grep -rn shippingFee src", "src/cart.ts:42: const shippingFee = 30000", "Phí đang ghi cứng ở src/cart.ts dòng 42. Tôi đã viết intent.md để bạn duyệt."],
    ["Duyệt. Đơn trả góp cũng tính như đơn thường.", "node scripts/proto-check.mjs free-ship", "PASS", "Đã ghi vào decisions.md. Prototype đã qua Gate 2, tôi bắt đầu build."],
    ["Làm tiếp đi.", "npm test -- cart", "12 passed", "Giỏ hàng xong và đã kiểm tra. Đang làm phần hóa đơn."]]);
  /** A subagent that worked for `minutes`, and the lead's call to it. */
  const agent = (id: string, name: string, type: string, task: string, result: string, start: number, minutes: number): void => {
    const lead = path.join(data, "demo/binh/demo-shop", `${id}.jsonl`), when = fs.statSync(lead).mtime, base = { cwd: shop, gitBranch: "main", sessionId: id };
    fs.appendFileSync(lead, [
      { ...base, type: "assistant", timestamp: at(start), message: { id: `${id}-${name}`, role: "assistant", content: [{ type: "tool_use", id: name, name: "Agent", input: { name, subagent_type: type, description: task } }], usage: { input_tokens: 10, cache_creation_input_tokens: 2_000, cache_read_input_tokens: 70_000, output_tokens: 300 } } },
      { ...base, type: "user", timestamp: at(start + minutes), message: { role: "user", content: [{ type: "tool_result", tool_use_id: name, content: [{ type: "text", text: result }] }] } },
    ].map((r) => JSON.stringify(r) + "\n").join(""));
    fs.utimesSync(lead, when, when);
    const own = path.join(lead.slice(0, -".jsonl".length), "subagents", `agent-${name}`);
    put(`${own}.meta.json`, JSON.stringify({ agentType: type, name, description: task }));
    put(`${own}.jsonl`, [{ ...base, type: "user", timestamp: at(start), message: { role: "user", content: task } }, { ...base, type: "assistant", timestamp: at(start + minutes), message: { id: `${id}-${name}-1`, role: "assistant", content: [{ type: "text", text: result }], usage: { input_tokens: 8, cache_creation_input_tokens: 5_000, cache_read_input_tokens: 30_000, output_tokens: 1_500 } } }].map((r) => JSON.stringify(r) + "\n").join(""));
  };
  agent("demo-binh-1", "builder-1", "software-engineer", "Tính phí theo ngưỡng 500.000đ trong giỏ hàng", "Đã sửa src/cart.ts, 12 test đều qua.", 100, 14);
  agent("demo-binh-1", "qa-1", "qa-engineer", "Kiểm tra giỏ hàng quanh mốc 500.000đ", "Đúng ở 499.999đ và 500.000đ.", 114, 8);
  // Asked in the evening, answered the next morning: the night is waiting, not work.
  session("binh", "demo-binh-3", "[Mẫu] In lại hóa đơn cũ", [
    ["/feature-wave Khách cần in lại hóa đơn đã chốt.", "npm test -- print", "8 passed", "Đã xong phần in lại. Bạn xem thử giúp tôi."],
    ["Đúng rồi, đóng wave nhé. Máy in dùng mật khẩu: Inhoadon2026", "node scripts/wave.mjs close reprint", "closed", "Đã đóng wave và ghi bài học."]], -1200, 780);
  session("binh", "demo-binh-2", "[Mẫu] Session riêng tư của Bình", [["Xem giúp log đăng nhập.", "tail -5 auth.log", "login ok", "Không có lỗi."]]);

  session("an", "demo-an-2", "[Mẫu] Hóa đơn cũ giữ phí vận chuyển", [["/task-brief Hóa đơn đã chốt phải giữ mức phí lúc chốt.", "ls src", "cart.ts invoice.ts", "Đã viết brief, tôi bắt đầu build."]]);
  put(path.join(shop, ".wave/invoice-fee/task.md"), "# Hóa đơn cũ giữ phí vận chuyển\n\nfront: no\n\nHóa đơn đã chốt giữ mức phí lúc chốt.\n");
  put(path.join(shop, ".wave/reprint/task.md"), "# In lại hóa đơn đã chốt\n\nfront: no\n");
  put(path.join(shop, ".wave/reprint/wave.json"), JSON.stringify({ slug: "reprint", front: false, started: at(-1190), closed: at(-380), stages: { S1: {} }, running: [], verified: { S1: {} }, blocked: {} }, null, 2) + "\n");
  put(path.join(shop, ".wave/reprint/retro.md"), `# Retro: reprint

| # | Event | Expected | Actual | Why | Evidence |
|---|---|---|---|---|---|
| T-1 | repair S1 · impl · AC-2 · 1 round(s) | In đúng phí cũ | In phí hiện tại | Đọc phí từ cấu hình thay vì từ hóa đơn | review/code-S1.md |

| # | From | Op | Lesson (situation → what to do) | Source |
|---|---|---|---|---|
| L-1 | T-1 | ADD Hóa đơn | Khi hiện lại một hóa đơn đã chốt → đọc mọi số tiền từ hóa đơn, không đọc từ cấu hình | review/code-S1.md |
`);
  const wave = (file: string, text: string): void => put(path.join(shop, ".wave/free-ship", file), text);
  wave("LAYOUT", "2\n");
  wave("intent/intent.md", `# Intent: Khách đặt đơn lớn không còn bỏ giỏ hàng vì phí vận chuyển
Status: approved v1

## Vấn đề
Khách đặt đơn lớn vẫn thấy phí vận chuyển ở bước cuối và rời trang.

## Kết quả mong muốn
Đơn mới từ **500.000đ** tiền hàng không còn phí vận chuyển.

## Ràng buộc
- Hóa đơn đã chốt vẫn hiện đúng phí khách đã trả.
- Đơn trả góp tính như đơn thường.
`);
  wave("intent/decisions.md", "# Quyết định\n\n- Đơn trả góp cũng được miễn phí: *\"tính như đơn thường\"* (Bình).\n");
  wave("concept/req.md", `# Miễn phí vận chuyển

| Quy tắc | Nội dung |
|---|---|
| R-1 | Tính theo tiền hàng, không gồm phí vận chuyển |
| R-2 | Đủ 500.000đ thì phí bằng 0đ ngay trong giỏ |
| R-3 | Hóa đơn đã chốt không tính lại |
`);
  wave("concept/prototype.html", `<!doctype html><html lang="vi"><meta charset="utf-8"><title>Giỏ hàng</title>
<style>body{font:16px/24px system-ui;margin:32px;max-width:360px}button{font:inherit;padding:8px 16px}dl{display:grid;grid-template-columns:1fr auto;gap:8px}dd{margin:0}</style>
<h1>Giỏ hàng</h1><dl><dt>Tiền hàng</dt><dd id="sum"></dd><dt>Phí vận chuyển</dt><dd id="fee"></dd></dl><button id="add">Thêm sản phẩm 200.000đ</button>
<script>let n=1;const d=(x)=>x.toLocaleString("vi-VN")+"đ",draw=()=>{sum.textContent=d(n*200000);fee.textContent=n*200000>=500000?"Miễn phí":d(30000)};add.onclick=()=>{n++;draw()};draw()</script></html>
`);
  wave("GATES.md", `# Gates: free-ship

| Gate | State | Approver | Evidence | Time |
|---|---|---|---|---|
| Gate 1 · intent | approved | Bình | "Duyệt" | ${at(45)} |
| Gate 2 · concept, requirement, prototype | approved | Bình | "Duyệt" | ${at(72)} |
`);
  wave("wave.json", JSON.stringify({ slug: "free-ship", front: true, started: at(75), stages: { S1: {}, S2: {} }, running: ["S2"], verified: { S1: {} }, blocked: {} }, null, 2) + "\n");
  put(path.join(shop, ".wave/touched.log"), `${Math.round(began / 1000)}\tdemo-binh-1\t.wave/free-ship/intent/intent.md\n${Math.round(began / 1000)}\tdemo-binh-3\t.wave/reprint/task.md\n${Math.round(began / 1000)}\tdemo-an-2\t.wave/invoice-fee/task.md\n`);
  put(path.join(data, "demo/v3"), "");
}
