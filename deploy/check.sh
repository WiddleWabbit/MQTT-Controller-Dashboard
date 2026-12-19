# Shared checks for deploy/install and deploy/update.
# Source this file. It does not run the checks on its own.

require_python() {
  local candidate
  for candidate in python3.13 python3.12 python3; do
    if command -v "$candidate" >/dev/null 2>&1; then
      if "$candidate" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 12) else 1)'; then
        echo "$candidate"
        return 0
      fi
    fi
  done
  found="$(python3 -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>/dev/null || echo "none")"
  echo "Python 3.12 or newer is required. This machine has Python ${found}." >&2
  echo "Raspberry Pi OS Trixie includes Python 3.13." >&2
  return 1
}

require_node() {
  if ! command -v node >/dev/null 2>&1; then
    _node_help "Node.js is not installed."
    return 1
  fi
  # Vite 8 requires Node.js 22.12 or newer. A 22.0 through 22.11 install is not enough.
  if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); const ok = major > 22 || (major === 22 && minor >= 12); process.exit(ok ? 0 : 1)'; then
    _node_help "Node.js 22.12 or newer is required. This machine has $(node -v)."
    return 1
  fi
}

_node_help() {
  echo "$1" >&2
  cat >&2 <<'EOF'
Install Node.js 22.12 or newer, then run this again:
  sudo apt update
  sudo apt install -y ca-certificates curl gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt install -y nodejs
Do not also install Debian's separate npm package. The NodeSource package includes npm.
EOF
}
