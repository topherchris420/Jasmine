#!/bin/sh
# Double-click on a Mac, or run it on Linux. It uses Node.js 24 if you have it. If not, it downloads a copy from
# nodejs.org into this folder and checks it. Nothing is installed on the rest of the computer.
set -eu
cd "$(dirname "$0")"

good() { [ -x "$1" ] && [ "$("$1" -p 'Number(process.versions.node.split(".")[0]) >= 24' 2>/dev/null)" = "true" ]; }

node=$(command -v node || true)
if ! good "$node"; then
  node="$PWD/.runtime/node/bin/node"
  if ! good "$node"; then
    case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) echo "This starter works on Mac and Linux. On Windows, use Start Jasmine.bat."; exit 1 ;; esac
    case "$(uname -m)" in arm64|aarch64) cpu=arm64 ;; x86_64|amd64) cpu=x64 ;; *) echo "Install Node.js 24 from https://nodejs.org, then start Jasmine again."; exit 1 ;; esac
    base=https://nodejs.org/dist/latest-v24.x
    echo "Getting Node.js, which runs Jasmine. This happens once."
    rm -rf .runtime/download .runtime/node; mkdir -p .runtime/download .runtime/node
    curl -fsSL "$base/SHASUMS256.txt" -o .runtime/download/sums
    line=$(grep -E "  node-v[0-9.]+-$os-$cpu\.tar\.gz$" .runtime/download/sums)
    file=${line##* }
    curl -fL --progress-bar "$base/$file" -o ".runtime/download/$file"
    if command -v sha256sum >/dev/null; then got=$(sha256sum ".runtime/download/$file"); else got=$(shasum -a 256 ".runtime/download/$file"); fi
    if [ "${got%% *}" != "${line%% *}" ]; then echo "The download was damaged. Start again."; rm -rf .runtime/download; exit 1; fi
    tar -xzf ".runtime/download/$file" -C .runtime/node --strip-components 1
    rm -rf .runtime/download
  fi
fi
exec "$node" scripts/launch.mjs "$@"
