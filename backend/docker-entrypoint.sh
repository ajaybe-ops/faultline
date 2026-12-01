#!/bin/sh
set -eu

echo "faultline: applying migrations"
attempt=1
until alembic upgrade head; do
  if [ "$attempt" -ge 30 ]; then
    echo "faultline: database never became reachable" >&2
    exit 1
  fi
  echo "faultline: migration attempt ${attempt} failed; retrying in 2s"
  attempt=$((attempt + 1))
  sleep 2
done

echo "faultline: ensuring example data"
python -m app.seed --if-empty

echo "faultline: starting API on port ${PORT:-8000}"
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --workers "${WEB_CONCURRENCY:-1}"
