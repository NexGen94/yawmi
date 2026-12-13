# Yawmi web image: build the Preact PWA, serve dist/ with nginx on 8080 as a non-root user.
# Build from this folder:  docker build -t ghcr.io/nexgen94/yawmi-web:<version> web
FROM node:24.19.0-alpine3.24 AS build
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: no dependency install script runs in the build (supply-chain hardening).
RUN npm ci --ignore-scripts
COPY . .
# Sign-in with an account (issue #66), fixed at build time; none of them is a secret (the key is
# the publishable one). Empty: sign-in shows its configuration notice and pairing still works.
ARG VITE_SUPABASE_URL=""
ARG VITE_SUPABASE_PUBLISHABLE_KEY=""
ARG VITE_AUTH_PROVIDERS=""
# The CAPTCHA of the email link (W17), off while both are empty: the provider (`turnstile`) and its
# public site key. The secret key is never a build variable (Supabase dashboard only).
ARG VITE_AUTH_CAPTCHA=""
ARG VITE_AUTH_CAPTCHA_SITE_KEY=""
# Sign-up of the email link: closed unless this is exactly `true` (opened at W21, with the API's
# YAWMI_SIGNUP_OPEN). Closed, the link only reaches identities that already exist.
ARG VITE_SIGNUP_OPEN=""
# The error tracker (C-48), off while empty: the Sentry project's DSN, public by design (the browser
# sends it). Its ingest origin, https://<host> taken from the DSN, is written for the policy below.
ARG VITE_ERROR_DSN=""
RUN npm run build && node scripts/check-budget.mjs \
  && printf '%s' "$VITE_ERROR_DSN" | sed -E 's#^https://[^@/]+@([^/]+)/.*$#https://\1#' > error-origin \
  && { [ ! -s error-origin ] || grep -Eqx 'https://[A-Za-z0-9.:-]+' error-origin || { echo "VITE_ERROR_DSN is not https://<key>@<host>/<project>" >&2; exit 1; }; }

FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24
COPY nginx.conf /etc/nginx/conf.d/default.conf
# The security headers are rendered at start (docker/40-yawmi-csp.sh): the built-in policy, plus
# the Supabase origin in connect-src when YAWMI_SUPABASE_ORIGIN is set, and the Turnstile origin in
# script-src and frame-src when YAWMI_AUTH_CAPTCHA=turnstile, and the error tracker's origin in
# connect-src when the build had VITE_ERROR_DSN. The root filesystem is
# read-only, so the rendered file lives in /tmp and /etc/nginx/security-headers.conf links to it.
COPY security-headers.conf /etc/yawmi/security-headers.conf
COPY --chmod=755 docker/40-yawmi-csp.sh /docker-entrypoint.d/40-yawmi-csp.sh
COPY --from=build /app/error-origin /etc/yawmi/error-origin
USER root
RUN ln -sf /tmp/yawmi/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build /app/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
