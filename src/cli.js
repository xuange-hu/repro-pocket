#!/usr/bin/env node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { zipStore } from "./zip.js";

const VERSION = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
const MAX_ARTIFACT_BYTES = 1_000_000;
const MAX_BUNDLE_TEXT_BYTES = 5_000_000;

const SECRET_PATTERNS = [
  {
    name: "private-key",
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
    replacement: "[REDACTED:private-key]",
  },
  {
    name: "github-token",
    pattern: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
    replacement: "[REDACTED:github-token]",
  },
  {
    name: "aws-access-key",
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED:aws-access-key]",
  },
  {
    name: "openai-key",
    pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g,
    replacement: "[REDACTED:openai-key]",
  },
  {
    name: "api-key",
    pattern: /(["']?\b(?:api[_-]?key|access[_-]?(?:token|key)|auth[_-]?token|aws[_-]?(?:secret[_-]?)?access[_-]?key|password|passwd|secret)\b["']?\s*[:=]\s*)["']?([^\s"',;}\]]+)["']?/gi,
    replacement: '$1"[REDACTED:credential]"',
  },
];

function usage() {
  return `repropocket — build a local bug reproduction bundle

Usage:
  repropocket capture --root <repository> --out <new-directory-or-zip> --command <text>
                      [--log <file> ...] [--include <file> ...]
  repropocket capture --root <repository> --preview --command <text> --include <file>
  repropocket --help
  repropocket --version

Example:
  repropocket capture --root . --out ../repro-issue-42 \\
    --command "npm test -- auth" --log test-output.txt \\
    --include src/auth.ts --include package.json

The command text is recorded for reproduction guidance. It is never executed.
If --out ends with .zip, a shareable ZIP archive is written. Otherwise a directory is created.
The output must be new and outside the repository.`;
}

function parseArguments(args) {
  if (args.includes("--help") || args.includes("-h")) return { help: true };
  if (args.includes("--version") || args.includes("-v")) return { version: true };
  if (args[0] !== "capture") throw new Error("Use the capture command.");

  const options = { root: process.cwd(), out: null, command: null, logs: [], include: [], preview:false };
  const valueOptions = new Map([
    ["--root", "root"],
    ["--out", "out"],
    ["--command", "command"],
    ["--log", "logs"],
    ["--include", "include"],
  ]);

  for (let index = 1; index < args.length; index += 1) {
    const name = args[index];
    if (name === "--preview") { options.preview=true; continue; }
    const option = valueOptions.get(name);
    if (!option) throw new Error(`Unknown option: ${name}`);
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${name} requires a value.`);
    if (option === "include" || option === "logs") options[option].push(value);
    else options[option] = value;
    index += 1;
  }

  if (!options.out && !options.preview) throw new Error("--out is required unless --preview is used.");
  if (options.out && options.preview) throw new Error("Choose either --out or --preview.");
  if (!options.command) throw new Error("--command is required.");
  if (options.include.length === 0 && options.logs.length === 0) {
    throw new Error("Provide at least one --include file or a --log file.");
  }
  return options;
}

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

function samePath(first, second) {
  return process.platform === "win32"
    ? first.toLowerCase() === second.toLowerCase()
    : first === second;
}

// Resolve existing ancestors too, so a symlink cannot disguise an output
// directory inside the source repository.
function resolveNewPath(input) {
  let cursor=path.resolve(input);
  const suffix=[];
  while (!fs.existsSync(cursor)) {
    const parent=path.dirname(cursor);
    if (parent===cursor) throw new Error('Cannot resolve output directory.');
    suffix.unshift(path.basename(cursor));
    cursor=parent;
  }
  return path.join(fs.realpathSync(cursor),...suffix);
}

function resolveInputFile(rootPath, input) {
  const candidate = path.resolve(rootPath, input);
  if (!isInside(rootPath, candidate) || samePath(candidate, rootPath)) {
    throw new Error(`Input must stay inside the repository: ${input}`);
  }

  let cursor = candidate;
  while (!samePath(cursor, rootPath)) {
    let stat;
    try {
      stat = fs.lstatSync(cursor);
    } catch (error) {
      if (error.code === "ENOENT") throw new Error(`Input does not exist: ${input}`);
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`Symbolic links are not included: ${input}`);
    const parent = path.dirname(cursor);
    if (parent === cursor) break; // filesystem root; the repository was never reached
    cursor = parent;
  }

  if (!fs.statSync(candidate).isFile()) throw new Error(`Input is not a file: ${input}`);
  if (!isInside(rootPath, fs.realpathSync(candidate))) throw new Error(`Input resolves outside the repository: ${input}`);
  return candidate;
}

function runGit(rootPath, args) {
  const result = spawnSync("git", ["-C", rootPath, ...args], {
    encoding: "utf8",
    timeout: 2_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) return null;
  return result.stdout.trim();
}

function redact(text) {
  const counts = {};
  let output = text;
  for (const entry of SECRET_PATTERNS) {
    let count = 0;
    output = output.replace(entry.pattern, (...match) => {
      count += 1;
      if (entry.replacement.includes("$1")) return entry.replacement.replace("$1", () => match[1]);
      return entry.replacement;
    });
    if (count > 0) counts[entry.name] = count;
  }
  return { text: output, counts };
}

function readTextArtifact(rootPath, input) {
  const absolutePath = resolveInputFile(rootPath, input);
  const source = path.relative(rootPath, absolutePath).split(path.sep).join("/");
  const stat = fs.statSync(absolutePath);
  if (stat.size > MAX_ARTIFACT_BYTES) {
    return { source, status: "skipped-too-large", sizeBytes: stat.size };
  }

  const buffer = fs.readFileSync(absolutePath);
  if (buffer.includes(0)) {
    return { source, status: "skipped-binary", sizeBytes: stat.size };
  }

  const cleaned = redact(buffer.toString("utf8"));
  return {
    source,
    status: "included",
    sizeBytes: stat.size,
    text: cleaned.text,
    redactions: cleaned.counts,
  };
}

function fencedCode(text, language = "") {
  const runs=text.match(/`+/g) ?? [];
  const longest=runs.reduce((length,run)=>Math.max(length,run.length),0);
  const fence="`".repeat(Math.max(3,longest+1));
  return [fence+language,text,fence];
}

function renderReport(manifest) {
  const lines = [
    "# Reproduction bundle",
    "",
    "This bundle was created locally by ReproPocket. The reported command was recorded but not executed.",
    "",
    "## Reproduction",
    "",
    ...fencedCode(manifest.reproduction.command || "(command omitted after redaction)","sh"),
    "",
    "## Environment",
    "",
    `- OS: ${manifest.environment.platform} (${manifest.environment.arch})`,
    `- Runtime: ${manifest.environment.node}`,
    `- Git commit: ${manifest.repository.commit ?? "unavailable"}`,
    `- Git branch: ${manifest.repository.branch ?? "unavailable"}`,
    `- Working tree changes: ${manifest.repository.dirty ? "yes" : "no or unavailable"}`,
    "",
    "## Included artifacts",
    "",
  ];

  for (const artifact of manifest.artifacts) {
    const location = artifact.bundlePath ? ` → \`${artifact.bundlePath}\`` : "";
    const note = artifact.status === "included"
      ? `${artifact.sizeBytes} bytes${artifact.redactionCount ? `; ${artifact.redactionCount} possible secret value(s) redacted` : ""}`
      : artifact.status;
    lines.push(`- \`${artifact.source}\`${location} (${note})`);
  }

  lines.push(
    "",
    "## Privacy notes",
    "",
    "- Review every included file and redaction before sharing this folder.",
    "- Secret detection uses heuristics; it can miss credentials and can redact ordinary example values.",
    "- Environment variables are not collected automatically. The tool makes no network requests.",
    "",
  );
  return lines.join("\n");
}

function createBundle(options) {
  const rootInput = path.resolve(options.root);
  if (!fs.existsSync(rootInput)) throw new Error(`--root does not exist: ${options.root}`);
  const rootPath = fs.realpathSync(rootInput);
  if (!fs.statSync(rootPath).isDirectory()) throw new Error("--root must be a directory.");

  const outputPath = options.preview ? null : resolveNewPath(options.out);
  if (outputPath && (isInside(rootPath, outputPath) || isInside(outputPath, rootPath))) {
    throw new Error("--out must be outside the repository to keep generated files separate.");
  }
  if (outputPath && fs.existsSync(outputPath)) throw new Error(`Output path already exists: ${outputPath}`);

  const inputKinds = new Map();
  for (const input of options.include) {
    const source = path.relative(rootPath, path.resolve(rootPath, input)).split(path.sep).join("/");
    inputKinds.set(source, { input, kind: "file" });
  }
  for (const log of options.logs) {
    const source = path.relative(rootPath, path.resolve(rootPath, log)).split(path.sep).join("/");
    inputKinds.set(source, { input: log, kind: "log" });
  }

  const artifacts = [];
  const bundledFiles = [];
  let textBytes = 0;

  for (const { input, kind } of inputKinds.values()) {
    const artifact = readTextArtifact(rootPath, input);
    if (artifact.status === "included") {
      textBytes += Buffer.byteLength(artifact.text, "utf8");
      if (textBytes > MAX_BUNDLE_TEXT_BYTES) throw new Error("Included text exceeds the 5 MB total limit.");
      artifact.bundlePath = kind === "log" ? `logs/${artifact.source}` : `files/${artifact.source}`;
      artifact.redactionCount = Object.values(artifact.redactions).reduce((total, count) => total + count, 0);
      bundledFiles.push({ path: artifact.bundlePath, text: artifact.text });
      delete artifact.text;
    }
    artifacts.push(artifact);
  }

  const cleanedCommand = redact(options.command);
  const status = runGit(rootPath, ["status", "--short"]);
  const manifest = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    repository: {
      commit: runGit(rootPath, ["rev-parse", "HEAD"]),
      branch: redact(runGit(rootPath, ["branch", "--show-current"]) ?? "").text || null,
      dirty: status === null ? null : status.length > 0,
    },
    environment: {
      platform: os.platform(),
      arch: process.arch,
      node: process.version,
    },
    reproduction: {
      command: cleanedCommand.text,
      redactions: cleanedCommand.counts,
      commandExecuted: false,
    },
    artifacts,
  };

  if (options.preview) {
    process.stdout.write(JSON.stringify(manifest,null,2) + "\n");
    return;
  }
  const entries=[
    {name:"manifest.json",data:JSON.stringify(manifest,null,2)+"\n"},
    {name:"README.md",data:renderReport(manifest)},
    ...bundledFiles.map(file=>({name:file.path,data:file.text})),
  ];
  if(path.extname(outputPath).toLowerCase()==='.zip'){
    fs.mkdirSync(path.dirname(outputPath),{recursive:true});
    fs.writeFileSync(outputPath,zipStore(entries),{flag:'wx'});
    process.stdout.write(`Created local reproduction archive: ${outputPath}\n`);
    process.stdout.write("Review the archive before sharing. The command was not executed.\n");
    return;
  }
  const parentPath = path.dirname(outputPath);
  fs.mkdirSync(parentPath, { recursive: true });
  // Exclusive creation prevents replacing an existing directory.
  fs.mkdirSync(outputPath);
  try {
    for (const file of bundledFiles) {
      const destination = path.join(outputPath, file.path);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, file.text, { encoding: "utf8", flag: "wx" });
    }
    fs.writeFileSync(path.join(outputPath, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
    fs.writeFileSync(path.join(outputPath, "README.md"), renderReport(manifest), { encoding: "utf8", flag: "wx" });
  } catch (error) {
    try {
      fs.rmSync(outputPath, { recursive: true, force: true });
    } catch {
      // Preserve the original failure if cleanup of the newly created folder fails.
    }
    throw error;
  }

  process.stdout.write(`Created local reproduction bundle: ${outputPath}\n`);
  process.stdout.write("Review README.md and manifest.json before sharing. The command was not executed.\n");
}

function main() {
  try {
    const options = parseArguments(process.argv.slice(2));
    if (options.help) {
      process.stdout.write(`${usage()}\n`);
      return;
    }
    if (options.version) {
      process.stdout.write(`${VERSION}\n`);
      return;
    }
    createBundle(options);
  } catch (error) {
    process.stderr.write(`repropocket: ${error.message}\n\n${usage()}\n`);
    process.exitCode = 2;
  }
}

main();
