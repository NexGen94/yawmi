# Yawmi backup image (W16): the daily encrypted backup job, with every tool baked in at build time.
# Nothing is installed when the container runs (no `apk add` in the scripts). Build context: this
# folder (docker build -t yawmi-backup deploy/backup). Built and published by the owner only
# ("waits for the owner"): CI builds it without pushing, as a check.
#
# The base is the same Postgres major as the server (pg_dump and pg_restore must not be older than
# the server). age encrypts, rclone copies off the server, curl posts the alert (its URL goes on
# stdin, never on a command line). Versions are exact; raise them together when the base moves.

FROM postgres:16.16-alpine3.24

RUN apk add --no-cache age=1.3.2-r1 rclone=1.75.2-r0 curl=8.23.0-r0

COPY --chmod=0755 backup.sh scheduler.sh /opt/yawmi-backup/

# The postgres image starts a server by default; this one runs the scheduler loop only.
ENTRYPOINT ["/bin/sh", "/opt/yawmi-backup/scheduler.sh"]
