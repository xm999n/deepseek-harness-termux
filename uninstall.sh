# Usage: bash 1/uninstall.sh [--purge]   (--purge also removes ~/.dsh)
set -euo pipefail

PREFIX="${PREFIX:-/data/data/com.termux/files/usr}"
PURGE=false
[ "${1:-}" = "--purge" ] && PURGE=true

for pkg in @deepseek-ai/dsh dsh-termux; do
    if npm ls -g --depth=0 "$pkg" >/dev/null 2>&1; then
        echo "==> Removing $pkg"
        npm uninstall -g "$pkg" || echo "  [WARN] npm uninstall $pkg failed"
    fi
done

for rc in "$HOME/.bashrc" "$HOME/.zshrc"; do
    [ -f "$rc" ] || continue
    if grep -q "alias dsh=" "$rc"; then
        tmp="$rc.tmp.$$"
        grep -v "alias dsh=" "$rc" > "$tmp" && mv "$tmp" "$rc"
        echo "  [OK] removed dsh alias from $rc"
    fi
done

rm -f "$PREFIX/tmp/dsh-npm-install.log"

if $PURGE; then
    dsh_home="${DSH_HOME:-$HOME/.dsh}"
    echo "==> Removing $dsh_home"
    rm -rf "$dsh_home"
fi

echo "Uninstall complete."
