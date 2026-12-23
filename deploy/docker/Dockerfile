# syntax=docker/dockerfile:1
#
# Offset Aware (formerly the ISO Training Portal) as one Docker image.
#
#   docker build -f deploy/docker/Dockerfile -t offset-aware:1.0.0 .
#
# Everything the portal writes (database, sessions, course packs, its HTTPS
# certificate and logs) goes to /data. Mount a volume there, or it is
# lost when the container is removed. compose.yaml does this.

# ── build ───────────────────────────────────────────────────────────────────
FROM node:24-alpine AS build
# sqlite3 downloads a ready-made driver when one exists for this platform, and
# compiles one when it does not. These are only needed for the second case,
# and stay in this stage.
RUN apk add --no-cache python3 make g++
WORKDIR /src
COPY package.json package-lock.json ./

# node-windows installs the Windows service and has no use here. Take it out,
# then install the rest at the versions in the lockfile, without running any
# install scripts. Then fetch or build the one driver that needs its script.
RUN npm pkg delete dependencies.node-windows \
 && npm install --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm rebuild sqlite3

# ── runtime ─────────────────────────────────────────────────────────────────
FROM node:24-alpine AS runtime
ARG APP_VERSION=1.0.0

# dumb-init passes on the stop signal so the portal shuts down cleanly.
#
# The operating system's packages are brought up to date, so a fix published
# since the base image was built is in this one. And npm, npx, corepack and
# yarn are taken out: they are for building, nothing here runs them, and each
# is one more thing in the image that can have a flaw.
#
# Last, the tools someone who already runs code in the container would reach
# for next are taken away: the package manager, and busybox's wget and nc
# links. Nothing in the product runs them; the healthcheck uses node. The
# package list stays, so image scanners can still see what is installed. The
# links go after apk: removing apk runs busybox's trigger, which would put
# them back. Removing apk also drops the libraries only it used (OpenSSL's,
# zlib) and busybox's ssl_client; node carries its own. The root certificate
# bundle is named so it stays where other tools expect it; node has its own.
# The commands still live inside busybox itself (`busybox wget`, plain
# HTTP only once ssl_client is gone); only a different busybox would drop them.
RUN apk upgrade --no-cache \
 && apk add --no-cache dumb-init tzdata ca-certificates-bundle \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
           /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
 && addgroup -g 10001 -S portal \
 && adduser -u 10001 -S portal -G portal \
 && apk del --no-cache apk-tools \
 && rm -f /usr/bin/wget /usr/bin/nc

WORKDIR /app
COPY --from=build /src/node_modules ./node_modules
# Owned by root. The portal user can read and run these files but not change
# them: the running portal cannot rewrite its own code.
COPY package.json server.js quizzes.js logger.js tls.js reset_admin_password.js LICENSE ./
COPY public ./public

# INSTALL_KIND=docker makes the portal listen on PORT whatever its settings
# say, and makes Check for updates say how to update in Docker.
ENV NODE_ENV=production \
    INSTALL_KIND=docker \
    APP_VERSION=${APP_VERSION} \
    PORT=3000 \
    DB_PATH=/data/database.sqlite \
    UPLOADS_DIR=/data/uploads \
    CERT_DIR=/data/certs \
    LOG_DIR=/data/logs \
    TRAINING_DIR=/data/training

# TRAINING_DIR is where course packs added from Settings are kept: in the data
# volume, so an update does not lose them. The five starter videos stay in the
# image and are found there.
#
# /data holds everything the portal writes. It is created here so that a fresh
# named volume mounted over it starts owned by the portal user.
RUN mkdir -p /data && chown -R portal:portal /data

USER portal
EXPOSE 3000

# image.source is what ties this package to its repository on GitHub, which
# is also what makes GitHub show that repository's README on the package page.
# Without it a customer arriving at Packages reads nothing at all.
LABEL org.opencontainers.image.title="Offset Aware" \
      org.opencontainers.image.description="Security awareness training for your staff, on your own server." \
      org.opencontainers.image.vendor="Offset Security" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.source="https://github.com/offsetsecurity/offset-aware"

# The portal always serves HTTPS, with its own certificate, so the check does
# not verify it. It only asks whether the portal is up.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "require('https').get({host:'localhost',port:process.env.PORT,path:'/api/setup/status',rejectUnauthorized:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server.js"]
