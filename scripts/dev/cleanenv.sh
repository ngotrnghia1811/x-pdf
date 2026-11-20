#!/bin/bash
set -euo pipefail
# WHY: inherited app paths must never send a check to the user's live data.
base="${TMPDIR:-/private/var/folders/sz/2hvwvpb16c77mfzqnvkb5gbc0000gn/T/opencode}"
space="$(mktemp -d "${base%/}/x-pdf-cleanenv.XXXXXX")"
trap 'rm -rf "$space"' EXIT
while IFS= read -r name; do
  case "$name" in
    X_PDF_CHECK_*|X_PDF_SWEEP_QUICK) ;;
    X_PDF_*) unset "$name" ;;
  esac
done < <(compgen -e)
export X_PDF_BACKGROUND=1
export X_PDF_DATA_DIR="$space/hub"
export X_PDF_TEST_TRASH_DIR="$space/trash"
# WHY an empty folder: the diagram bridge of the Mac app must never find the
# real OpenChamber workspaces of the user in a check (unit 4.8).
mkdir -p "$space/diagram-roots"
export X_PDF_DIAGRAM_ROOTS="$space/diagram-roots"
"$@"
