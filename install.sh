set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
PREFIX="${PREFIX:-/data/data/com.termux/files/usr}"
DSH_VERSION="${1:-${DSH_VERSION:-latest}}"
DSH_DIR="$(npm root -g)/@deepseek-ai/dsh"

fail() { echo "  [ERROR] $*" >&2; exit 1; }

resolve_version() {
    [ "$DSH_VERSION" = latest ] || { echo "$DSH_VERSION"; return; }
    local reg v
    for reg in https://registry.npmjs.org https://registry.npmmirror.com; do
        v="$(timeout 15 npm view @deepseek-ai/dsh@latest version --registry="$reg" --silent 2>/dev/null || true)"
        v="${v//[[:space:]]/}"
        [ -n "$v" ] && { echo "$v"; return; }
    done
    echo latest
}
WANT="$(resolve_version)"
echo "==> [1/4] Installing @deepseek-ai/dsh@$WANT"
installed="$(node -p "require('$DSH_DIR/package.json').version" 2>/dev/null || true)"
if [ "$installed" = "$WANT" ]; then
    echo "  [SKIP] $WANT already installed"
else
    ok=false
    for reg in https://registry.npmjs.org https://registry.npmmirror.com ""; do
        args=(install -g --ignore-scripts --no-audit --no-fund "@deepseek-ai/dsh@$WANT")
        [ -n "$reg" ] && args+=(--registry="$reg")
        timeout "${NPM_TIMEOUT:-600}" npm "${args[@]}" && { ok=true; break; }
        echo "  [WARN] install failed via ${reg:-default registry}"
    done
    $ok || fail "npm install failed"
fi
[ -f "$DSH_DIR/package.json" ] || fail "dsh not found at $DSH_DIR"

echo "==> [2/4] Applying patches"
node "$DIR/patch.js"

echo "==> [3/4] Building native addons"
unset ANDROID_NDK_HOME ANDROID_NDK_ROOT
export GYP_DEFINES="${GYP_DEFINES:+$GYP_DEFINES }android_ndk_path="
[ -f "$PREFIX/lib/libandroid-spawn.so" ] && export LDFLAGS="${LDFLAGS:+$LDFLAGS }-landroid-spawn"
export CC="${CC:-clang}" CXX="${CXX:-clang++}"
export PYTHON="${PYTHON:-$(command -v python3 || echo python3)}"
GYP_BIN="$(dirname "$(dirname "$(command -v npm)")")/lib/node_modules/npm/bin/node-gyp-bin"
[ -d "$GYP_BIN" ] && export PATH="$GYP_BIN:$PATH"
clean() { env -u CFLAGS -u CXXFLAGS -u CPPFLAGS "$@"; }

KOFFI_DIR="$DSH_DIR/node_modules/koffi"
KOFFI_OUT="$KOFFI_DIR/build/koffi/android_arm64/koffi.node"
if [ ! -f "$KOFFI_OUT" ] || [ "$KOFFI_DIR/lib/native/base/base.cc" -nt "$KOFFI_OUT" ]; then
    (cd "$KOFFI_DIR" && clean node ./cnoke.cjs -P . -D src/koffi --prebuild --release) || fail "koffi build failed"
fi

PTY_DIR="$DSH_DIR/node_modules/node-pty"
if [ ! -f "$PTY_DIR/build/Release/pty.node" ]; then
    (cd "$PTY_DIR" && clean node-gyp rebuild) || fail "node-pty build failed"
fi

SUB_DIR="$DSH_DIR/node_modules/@deepseek-ai/dsh-subprocess-local"
if [ -f "$SUB_DIR/scripts/ensure-spawn-helper.mjs" ]; then
    (cd "$SUB_DIR" && node scripts/ensure-spawn-helper.mjs) || echo "  [WARN] spawn-helper restore failed"
fi

echo "==> [4/4] Extras and launcher"
if [ ! -d "$DSH_DIR/node_modules/@img/sharp-wasm32" ]; then
    (cd "$DSH_DIR" && npm install --no-save --ignore-scripts @img/sharp-wasm32 >/dev/null 2>&1) \
        || echo "  [WARN] @img/sharp-wasm32 install failed"
fi

PROFILE_DIR="${DSH_HOME:-$HOME/.dsh}/profiles/web"
if [ ! -d "$PROFILE_DIR/node_modules/dsh-web-mobile" ]; then
    command -v pnpm >/dev/null 2>&1 || npm install -g pnpm || echo "  [WARN] pnpm install failed"
    node --expose-internals "$DSH_DIR/lib/bin.js" plugin --profile web add github:mexiaosqwq/dsh-web-mobile \
        || echo "  [WARN] dsh-web-mobile install failed"
fi

BIN_JS="$DSH_DIR/lib/bin.js"
if [ -f "$BIN_JS" ]; then
    IFS= read -r first < "$BIN_JS" || true
    case "$first" in
        '#!'*--expose-internals*) ;;
        '#!'*)
            tmp="$BIN_JS.tmp.$$"
            { printf '#!%s --expose-internals\n' "$(command -v node)"; tail -n +2 "$BIN_JS"; } > "$tmp" \
                && chmod 755 "$tmp" && mv "$tmp" "$BIN_JS"
            ;;
    esac
fi

ALIAS="alias dsh='node --expose-internals \$(npm root -g)/@deepseek-ai/dsh/lib/bin.js'"
RC="$HOME/.bashrc"
if [ -n "${SHELL:-}" ] && [ "${SHELL##*/}" = "zsh" ] && [ -f "$HOME/.zshrc" ]; then RC="$HOME/.zshrc"; fi
touch "$RC"
grep -q "alias dsh=" "$RC" 2>/dev/null || echo "$ALIAS" >> "$RC"

(cd "$DSH_DIR" && node -e "require('node-pty'); require('koffi')") || fail "native modules failed to load"
echo "Done. Run:  dsh web"
