#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

usage() {
    printf '%s\n' \
        'Usage: ./run.sh [web|cli] [additional arguments]' \
        '' \
        '  web       Start the web app with auto-reload (default), on port 9001.' \
        '  cli       Run the fixed job search in main.py.' \
        '  -h, --help Show this help.' \
        '' \
        'Examples:' \
        '  ./run.sh' \
        '  ./run.sh web --port 8080' \
        '  ./run.sh web --no-reload' \
        '  ./run.sh cli' \
        '' \
        'Requires uv and API keys in .env or the environment.' \
        'uv automatically installs project dependencies when needed.'
}

mode="${1:-web}"
if (( $# > 0 )); then
    shift
fi

case "$mode" in
    -h|--help)
        usage
        exit 0
        ;;
    web|cli)
        ;;
    *)
        printf 'Unknown mode: %s\n\n' "$mode" >&2
        usage >&2
        exit 1
        ;;
esac

if ! command -v uv >/dev/null 2>&1; then
    printf 'Error: uv is required. Install it first: https://docs.astral.sh/uv/getting-started/installation/\n' >&2
    exit 1
fi

if [[ "$mode" == cli ]]; then
    exec uv run python main.py "$@"
fi

host=127.0.0.1
port=9001
reload=1
extra_args=()

while (( $# > 0 )); do
    case "$1" in
        --host)
            host="${2:?--host requires a value}"
            shift 2
            ;;
        --host=*)
            host="${1#*=}"
            shift
            ;;
        --port)
            port="${2:?--port requires a value}"
            shift 2
            ;;
        --port=*)
            port="${1#*=}"
            shift
            ;;
        --no-reload)
            reload=0
            shift
            ;;
        *)
            extra_args+=("$1")
            shift
            ;;
    esac
done

server_args=(python -m uvicorn app:app --host "$host" --port "$port")
if (( reload )); then
    server_args+=(--reload)
fi

exec uv run "${server_args[@]}" "${extra_args[@]}"
