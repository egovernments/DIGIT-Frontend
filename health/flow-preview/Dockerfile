# HCM flow preview: the field worker app's flow screens as a Flutter web
# build, served by nginx at /flow-preview/ on the campaign console's
# (workbench-ui) domain. The console's "Preview in app" drawer embeds it.
#
# The source lives in egovernments/health-campaign-field-worker-app
# (apps/flow_preview); this file only lets DIGIT-Frontend's Build Pipeline
# (.github/workflows/build.yaml, pipeline "flow-preview") build and push it.
# Keep the build steps in sync with apps/flow_preview/docker/Dockerfile there.
#
# Build args (set in build/build-config.yml):
#   HCM_REF   commit SHA of health-campaign-field-worker-app to build
#   HCM_REPO  repository URL (default: the egovernments repository)

ARG HCM_REPO=https://github.com/egovernments/health-campaign-field-worker-app
ARG HCM_REF

# --- Build ------------------------------------------------------------------
FROM ghcr.io/cirruslabs/flutter:3.22.2 AS build
ARG HCM_REPO
ARG HCM_REF

# HCM_REF is a commit SHA, so a new commit is a new build arg value and the
# layers below are rebuilt; no lookup of a branch's commit is needed (that
# used the GitHub API, whose anonymous rate limit failed builds with 403).
RUN set -eu; \
    echo "${HCM_REF}" | grep -qx '[0-9a-f]\{40\}' \
      || { echo "HCM_REF must be a full commit SHA, got: ${HCM_REF}"; exit 1; }; \
    git init -q /src; \
    git -C /src fetch -q --depth 1 "${HCM_REPO}.git" "${HCM_REF}"; \
    git -C /src checkout -q FETCH_HEAD; \
    echo "Building health-campaign-field-worker-app at ${HCM_REF}"; \
    echo "${HCM_REF}" > /src/HCM_COMMIT

WORKDIR /src/apps/flow_preview
# Exactly what pubspec.lock pins (including the digit_ui_components git
# dependency).
RUN flutter pub get --enforce-lockfile

# --pwa-strategy=none        no service worker (see web/flutter_bootstrap.js)
# --no-web-resources-cdn     CanvasKit served from this image, not gstatic.com
# --base-href /flow-preview/ path the ingress routes to this service
RUN flutter build web --release \
      --pwa-strategy=none \
      --no-web-resources-cdn \
      --base-href /flow-preview/ \
 && cp /src/HCM_COMMIT build/web/HCM_COMMIT

# --- Serve ------------------------------------------------------------------
FROM nginx:mainline-alpine

COPY --from=build /src/apps/flow_preview/build/web /var/web/flow-preview
COPY --from=build /src/apps/flow_preview/docker/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
