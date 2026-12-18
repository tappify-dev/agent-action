#!/usr/bin/env bash
# Installs the project's packages so its check can run. A failed install is left for the check to report.
set -u
if [ -f pnpm-lock.yaml ]; then
  corepack enable && pnpm install --frozen-lockfile
elif [ -f yarn.lock ]; then
  corepack enable && (yarn install --immutable || yarn install --frozen-lockfile)
elif [ -f package-lock.json ] || [ -f npm-shrinkwrap.json ]; then
  npm ci
else
  echo "No lockfile for pnpm, yarn or npm: nothing installed."
fi || echo "::warning::Installing packages failed; the check decides whether that matters."
exit 0
