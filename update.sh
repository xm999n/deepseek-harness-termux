# Usage: bash 1/update.sh [version]   (default: latest; or set DSH_VERSION)
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
VERSION="${1:-${DSH_VERSION:-latest}}"
exec bash "$DIR/install.sh" "$VERSION"
