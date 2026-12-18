# Multi-variant Dockerfile for different builds
FROM --platform=$BUILDPLATFORM node:20-alpine AS build
RUN apk update && apk upgrade
RUN apk add --no-cache git>2.30.0

# Build argument to specify which variant to build
ARG BUILD_VARIANT=core-ui
ARG WORK_DIR

WORKDIR /app

# Copy the entire micro-ui-react19 directory into the container
COPY health/micro-ui-react19 .

# Copy variant-specific files (index.js, package.json) from builds folder
COPY health/micro-ui-react19/web/builds/${BUILD_VARIANT}/index.js ./web/src/index.js
COPY health/micro-ui-react19/web/builds/${BUILD_VARIANT}/package.json ./web/package.json

# If variant has public folder files, copy them too
# Using conditional copy with proper syntax
RUN if [ -d "web/builds/${BUILD_VARIANT}/public" ]; then \
        cp -r web/builds/${BUILD_VARIANT}/public/* web/public/; \
    fi

# Use WORKDIR instead of cd
WORKDIR /app/web
RUN yarn install \
    && yarn build:prod

# Production stage
FROM nginx:mainline-alpine
# nginx:mainline-alpine can ship Alpine packages that already have security fixes (busybox,
# ssl_client and zlib were flagged by the image scan). Upgrading picks up whatever Alpine has fixed.
RUN apk upgrade --no-cache
ARG BUILD_VARIANT=core-ui
ENV BUILD_VARIANT=${BUILD_VARIANT}
ENV WORK_DIR=/var/web/${BUILD_VARIANT}

RUN mkdir -p ${WORK_DIR}

COPY --from=build /app/web/build ${WORK_DIR}/

# Copy the nginx template and substitute the BUILD_VARIANT
COPY health/micro-ui-react19/web/docker/nginx.conf.template /tmp/nginx.conf.template
RUN envsubst '${BUILD_VARIANT}' < /tmp/nginx.conf.template > /etc/nginx/conf.d/default.conf \
    && rm /tmp/nginx.conf.template