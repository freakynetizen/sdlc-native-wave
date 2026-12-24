/**
 * Builds the package that is copied to the Windows server: dist/session-monitor-windows.zip.   npm run monitor:pack
 * Everything is in it except Node.js, so the machine needs no internet.
 */
import { build } from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { zip } from "./build.js";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE);

/** Starts a script with its window left open for the result. ASCII, since cmd.exe reads it before the code page changes. */
const cmd = (script: string, args = ""): string => `@echo off\r\nchcp 65001 >nul\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0${script}"${args}\r\necho.\r\npause\r\n`;

export async function pack(): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>(), win = (f: string): string => fs.readFileSync(path.join(HERE, "monitor-windows", f), "utf8");
  const bundle = async (entry: string, to: string): Promise<void> => {
    const r = await build({ entryPoints: [path.join(HERE, entry)], bundle: true, platform: "node", format: "esm", target: "node20", charset: "utf8", write: false, logLevel: "error" });
    out.set(to, Buffer.from(r.outputFiles[0]!.contents));
  };
  await bundle("monitor.ts", "monitor.mjs");
  await bundle("monitor-share.ts", "may-nguoi-dung/share.mjs");
  out.set("monitor.html", fs.readFileSync(path.join(HERE, "monitor.html")));
  // Windows PowerShell and the C# compiler take a file without a byte order mark for the local code page.
  const text = (f: string, to = f): void => void out.set(to, Buffer.from("\uFEFF" + win(f).replace(/\r?\n/g, "\r\n")));
  for (const f of ["MonitorProxy.cs", "install-server.ps1", "uninstall-server.ps1"]) text(f);
  out.set("web.config", Buffer.from(win("web.config")));
  text("install-client.ps1", "may-nguoi-dung/install-client.ps1");
  // The command, for cmd and PowerShell, and for the shell Claude Code uses on Windows (Git Bash), which does not try .cmd.
  out.set("may-nguoi-dung/session-monitor.cmd", Buffer.from('@echo off\r\nnode "%LOCALAPPDATA%\\SessionMonitor\\share.mjs" %*\r\n'));
  out.set("may-nguoi-dung/session-monitor", Buffer.from('#!/bin/sh\nexec node "$LOCALAPPDATA/SessionMonitor/share.mjs" "$@"\n'));
  out.set("1 - Cai may chu.cmd", Buffer.from(cmd("install-server.ps1")));
  out.set("Go may chu.cmd", Buffer.from(cmd("uninstall-server.ps1")));
  out.set("may-nguoi-dung/Cai dat.cmd", Buffer.from(cmd("install-client.ps1")));
  out.set("may-nguoi-dung/Go cai dat.cmd", Buffer.from(cmd("install-client.ps1", " -Remove")));
  out.set("HUONG-DAN.md", fs.readFileSync(path.join(ROOT, "docs/monitor-windows.md")));
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = await pack(), to = path.join(ROOT, "dist/session-monitor-windows.zip");
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, zip([...files].map(([f, b]) => [`session-monitor/${f}`, b])));
  console.log(`built ${path.relative(process.cwd(), to)} (${files.size} files)`);
}
