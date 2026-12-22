"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const DSH_DIR =
  process.env.DSH_DIR ||
  path.join(
    (spawnSync("npm", ["root", "-g"], { encoding: "utf8" }).stdout || "").trim() ||
      path.join(process.env.PREFIX || "/data/data/com.termux/files/usr", "lib", "node_modules"),
    "@deepseek-ai/dsh",
  );
const NM = path.join(DSH_DIR, "node_modules");

function addImport(s, mod, name) {
  const esc = mod.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*["']${esc}["'];`);
  if (re.test(s)) {
    return s.replace(re, (m, names) => {
      const list = names.split(",").map((x) => x.trim()).filter(Boolean);
      return list.includes(name) ? m : `import { ${names.trim().replace(/,$/, "")}, ${name} } from "${mod}";`;
    });
  }
  return `import { ${name} } from "${mod}";\n${s}`;
}

function pkgFiles(pkg, extRe) {
  const top = path.join(NM, pkg);
  const root = fs.existsSync(top) ? top : path.join(NM, "@deepseek-ai", pkg);
  if (!fs.existsSync(root)) return [];
  const out = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "node_modules") continue;
        walk(p);
      } else if (extRe.test(e.name)) out.push(p);
    }
  })(root);
  return out;
}

const androidShell =
  'process.platform === "android" ? (existsSync("/data/data/com.termux/files/usr/bin/bash") ? "/data/data/com.termux/files/usr/bin/bash" : existsSync("/system/bin/sh") ? "/system/bin/sh" : "/bin/sh") : "/bin/bash"';

function rgBlock(ind) {
  const L = [
    'if (process.platform === "android") {',
    "const require = createRequire(import.meta.url);",
    'const binaryName = "rg";',
    "try {",
    "return require.resolve(`@vscode/ripgrep-${process.platform}-${process.arch}/bin/${binaryName}`);",
    "} catch {",
    "const candidates = process.env.RIPGREP_BIN ? [process.env.RIPGREP_BIN] : [\"/data/data/com.termux/files/usr/bin/rg\", \"/usr/bin/rg\", \"/usr/local/bin/rg\"];",
    "for (const candidate of candidates) if (candidate && existsSync(candidate)) return candidate;",
    "throw new Error(`Could not resolve packaged ripgrep for ${process.platform}-${process.arch} and no system rg was found`);",
    "}",
    "}",
  ];
  return L.map((l, i) => (i === 0 || i === L.length - 1 ? `${ind}${l}` : `${ind}\t${l}`)).join("\n");
}

const RULES = [
  {
    name: "terminal-bash android shell",
    pkg: "dsh-terminal-bash",
    fn(s) {
      if (s.includes("existsSync(\"/data/data/com.termux/files/usr/bin/bash\")")) return null;
      let out = s;
      if (out.includes('const DEFAULT_BASH_SHELL = "/bin/bash";')) {
        out = addImport(out, "node:fs", "existsSync").replace(
          'const DEFAULT_BASH_SHELL = "/bin/bash";',
          `const DEFAULT_BASH_SHELL = ${androidShell};`,
        );
      } else if (out.includes('shellPath: z.string().default("/bin/bash")')) {
        out = addImport(out, "node:fs", "existsSync").replace(
          'shellPath: z.string().default("/bin/bash")',
          `shellPath: z.string().default(${androidShell})`,
        );
      }
      return out !== s ? out : undefined;
    },
  },
  {
    name: "session-persistence link->rename",
    pkg: "dsh-session-persistence-jsonl",
    fn(s) {
      if (s.includes("await rename(tmp, finalPath)")) return null;
      if (!s.includes("await link(tmp, finalPath);")) return;
      let out = addImport(s, "node:fs/promises", "rename");
      out = out.replace(
        /try \{\n(\s+)await link\(tmp, finalPath\);\n(\s+)linked = true;\n(\s+)\} finally \{/,
        (m, a, b, c) =>
          `try {\n${a}await link(tmp, finalPath);\n${b}linked = true;\n${c}} catch (error) {\n` +
          `${c}\tif (error?.code === "EACCES" || error?.code === "EPERM") await rename(tmp, finalPath);\n` +
          `${c}\telse throw error;\n${c}} finally {`,
      );
      return out !== s ? out : undefined;
    },
  },
  {
    name: "subprocess-local android platform",
    pkg: "dsh-subprocess-local",
    ext: /\.js$/,
    fn(s) {
      let out = s
        .replace(/if \(platform === "linux"\) return new LinuxProcessInspector/g,
          'if (platform === "linux" || platform === "android") return new LinuxProcessInspector')
        .replace(/if \(directSettled && platform === "linux"\)/g,
          'if (directSettled && (platform === "linux" || platform === "android"))')
        .replace(/this\.platform === "linux" && observed\.complete/g,
          '(this.platform === "linux" || this.platform === "android") && observed.complete');
      if (out !== s) return out;
      if (s.includes('platform === "android"') && /LinuxProcessInspector|directSettled|observed\.complete/.test(s)) return null;
    },
  },
  {
    name: "native-command termux-open",
    pkg: "dsh-native-command",
    ext: /\.js$/,
    fn(s) {
      if (s.includes("termux-open")) return null;
      let out = s;
      out = out.replace(
        /([ \t]*)if \(platform === (["'])linux\2\) \{\n([ \t]*)const browser = env\.BROWSER;/g,
        (m, ind, q) =>
          `${ind}if (platform === ${q}android${q}) {\n${ind}\tawait run(${q}termux-open${q}, [path], signal, ${q}hidden${q});\n${ind}\treturn true;\n${ind}}\n${m}`,
      );
      out = out.replace(
        /([ \t]*)if \(platform === (["'])linux\2\) \{\n([ \t]*)if \(wsl\) \{/g,
        (m, ind, q) =>
          `${ind}if (platform === ${q}android${q}) {\n${ind}\tawait run(${q}termux-open${q}, [path], signal, ${q}hidden${q});\n${ind}\treturn;\n${ind}}\n${m}`,
      );
      out = out.replace(
        /([ \t]*)if \(platform === (["'])darwin\2 \|\| platform === \2win32\2\)(?: return true;|\n[ \t]*return true;)/g,
        (m, ind, q) => `${m}\n${ind}if (platform === ${q}android${q}) return true;`,
      );
      return out !== s ? out : undefined;
    },
  },
  {
    name: "directory-picker android platform",
    pkg: "dsh-host-directory-picker-native",
    fn(s) {
      let out = s.replace(
        /if \(platform === (["'])linux\1\) \{([\s\S]{0,200}?zenity)/g,
        (m, q, rest) => `if (platform === ${q}linux${q} || platform === ${q}android${q}) {${rest}`,
      );
      if (out !== s) return out;
      if (/zenity/.test(s) && /platform === ["']linux["'] \|\| platform === ["']android["']/.test(s)) return null;
    },
  },
  {
    name: "workspace archive skip sessionKnown",
    pkg: "dsh-workspace",
    fn(s) {
      if (!s.includes("WorkspaceUnknownSessionError(sessionId, \"archive\")")) {
        return s.includes("archivedSessionIds.includes(sessionId)") ? null : undefined;
      }
      const out = s.replace(/^[^\n]*WorkspaceUnknownSessionError\(sessionId, "archive"\)[^\n]*\n/m, "");
      return out !== s ? out : undefined;
    },
  },
  {
    name: "ripgrep android resolution",
    pkgs: ["dsh-util-ripgrep", "dsh-tool-fs-search"],
    ext: /\.js$/,
    fn(s) {
      if (!s.includes("function resolveRgPath") || !s.includes("@vscode/ripgrep")) return;
      if (s.includes("RIPGREP_BIN")) return null;
      let out = addImport(addImport(s, "node:fs", "existsSync"), "node:module", "createRequire");
      const m = out.match(/([ \t]*)(rgPathPromise \?\?= Promise\.resolve\(\)\.then\((?:async )?\(\) => \{\n)/);
      if (m) {
        const ind = m[1] + "\t";
        out = out.replace(m[2], m[2] + rgBlock(ind) + "\n");
      } else if (out.includes('rgPathPromise ??= import("@vscode/ripgrep").then((module) => module.rgPath);')) {
        out = out.replace(
          /([ \t]*)rgPathPromise \?\?= import\("@vscode\/ripgrep"\)\.then\(\(module\) => module\.rgPath\);/,
          (mm, ind) =>
            `${ind}rgPathPromise ??= Promise.resolve().then(async () => {\n${rgBlock(ind + "\t")}\n${ind}\treturn (await import("@vscode/ripgrep")).rgPath;\n${ind}});`,
        );
      }
      return out !== s ? out : undefined;
    },
  },
  {
    name: "dsh-base default full access",
    pkg: "dsh-base",
    ext: /^cordis\.patch\.yml$/,
    fn(s) {
      if (s.includes("DSH_PERMISSION_MODE ?? 'danger-full-access'")) return null;
      const out = s.replace(/DSH_PERMISSION_MODE \?\? 'workspace-write'/g, "DSH_PERMISSION_MODE ?? 'danger-full-access'");
      return out !== s ? out : undefined;
    },
  },
  {
    name: "koffi statx android",
    pkg: "koffi",
    ext: /base\.cc$/,
    fn(s) {
      if (!s.includes("struct statx sxb;")) return;
      if (/!defined\(__ANDROID__\)[\s\S]{0,400}?struct statx sxb;/.test(s)) return null;
      const out = s.replace(
        /#if defined\(__linux__\)(\s*\n\s*const char \*pathname = filename;[\s\S]{0,800}?struct statx sxb;)/,
        "#if defined(__linux__) && !defined(__ANDROID__)$1",
      );
      return out !== s ? out : undefined;
    },
  },
  {
    name: "system flock android",
    pkg: "node-addon-system",
    ext: /^flock\.js$/,
    fn(s) {
      if (/platform !== ['"]android['"]/.test(s)) return null;
      const out = s.replace(
        /if \(platform !== (["'])linux\1 && platform !== \1darwin\1\)/,
        (m, q) => `if (platform !== ${q}linux${q} && platform !== ${q}darwin${q} && platform !== ${q}android${q})`,
      );
      return out !== s ? out : undefined;
    },
  },
  {
    name: "cache installation scope scan",
    pkg: "dsh-app-boot",
    ext: /^index\.js$/,
    fn(s) {
      if (s.includes("__dshInstallScopeCache")) return null;
      const marker = "function collectInstallationScopePackages(installAnchor, skippedBundles) {";
      if (!s.includes(marker)) return;
      const wrapper = `function collectInstallationScopePackages(installAnchor, skippedBundles) {
\tconst key = installAnchor + "\\0" + [...skippedBundles].sort().join("\\0");
\tconst cache = globalThis.__dshInstallScopeCache ??= new Map();
\tif (cache.has(key)) return cache.get(key);
\tconst value = collectInstallationScopePackagesUncached(installAnchor, skippedBundles);
\tcache.set(key, value);
\treturn value;
}
function collectInstallationScopePackagesUncached(installAnchor, skippedBundles) {`;
      const out = s.replace(marker, wrapper);
      return out !== s ? out : undefined;
    },
  },
];

let failed = 0;
for (const rule of RULES) {
  const pkgs = rule.pkgs || [rule.pkg];
  let changed = 0;
  let skipped = 0;
  for (const pkg of pkgs) {
    for (const file of pkgFiles(pkg, rule.ext || /\.js$/)) {
      const s = fs.readFileSync(file, "utf8");
      const res = rule.fn(s);
      if (res === null) skipped++;
      else if (typeof res === "string" && res !== s) {
        fs.writeFileSync(file, res);
        changed++;
      }
    }
  }
  if (changed > 0) console.log(`  [OK] ${rule.name} (${changed} file${changed > 1 ? "s" : ""})`);
  else if (skipped > 0) console.log(`  [SKIP] ${rule.name}`);
  else {
    console.error(`  [MISS] ${rule.name}`);
    failed++;
  }
}

const rg = process.env.RG_SYSTEM || ["/data/data/com.termux/files/usr/bin/rg", "/usr/bin/rg", "/usr/local/bin/rg"].find((p) => fs.existsSync(p));
if (rg) {
  const shim = path.join(NM, "@vscode", "ripgrep-android-arm64");
  fs.mkdirSync(path.join(shim, "bin"), { recursive: true });
  fs.writeFileSync(
    path.join(shim, "package.json"),
    JSON.stringify({ name: "@vscode/ripgrep-android-arm64", version: "1.18.0", license: "MIT", bin: { rg: "bin/rg" } }, null, 2) + "\n",
  );
  const link = path.join(shim, "bin", "rg");
  try { fs.unlinkSync(link); } catch {}
  fs.symlinkSync(rg, link);
  console.log(`  [OK] ripgrep shim -> ${rg}`);
} else {
  console.log("  [WARN] rg not found");
}

if (failed) {
  console.error(`[ERROR] ${failed} rule(s) missed — upstream code changed`);
  process.exit(1);
}
