FROM node:24-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY vite.config.ts tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts ./scripts
COPY characters ./characters
COPY example ./example

RUN npm ci --no-audit --no-fund && npm run build

RUN mkdir -p /site/dist /site/example /site/characters \
    /site/mediapipe/wasm \
    /site/vendor/three/build \
    /site/vendor/three/examples/jsm/loaders \
    /site/vendor/three/examples/jsm/utils \
    /site/vendor/three-vrm \
 && cp -a dist/. /site/dist/ \
 && cp -a characters/. /site/characters/ \
 && cp -a example/. /site/example/ \
 && cp node_modules/@mediapipe/tasks-vision/vision_bundle.mjs /site/mediapipe/ \
 && cp node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.* \
       node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.* \
       /site/mediapipe/wasm/ \
 && cp node_modules/three/build/three.module.js node_modules/three/build/three.core.js /site/vendor/three/build/ \
 && cp node_modules/three/examples/jsm/loaders/GLTFLoader.js /site/vendor/three/examples/jsm/loaders/ \
 && cp node_modules/three/examples/jsm/utils/*.js /site/vendor/three/examples/jsm/utils/ \
 && cp node_modules/@pixiv/three-vrm/lib/three-vrm.module.min.js /site/vendor/three-vrm/

RUN node --input-type=module -e "import { writeFile } from 'node:fs/promises'; const r = await fetch('https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'); if (!r.ok) throw new Error(String(r.status)); await writeFile('/site/mediapipe/face_landmarker.task', Buffer.from(await r.arrayBuffer()));" \
 && echo "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff  /site/mediapipe/face_landmarker.task" | sha256sum -c -

RUN sed \
    -e 's#https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@[^/]*/vision_bundle.mjs#/mediapipe/vision_bundle.mjs#' \
    -e 's#src="errors.js"#src="/example/errors.js"#' \
    -e "s#'./camera.js'#'/example/camera.js'#" \
    -e "s#'./loading.js'#'/example/loading.js'#" \
    -e "s#'vrm.html'#'/example/vrm.html'#" \
    example/demo.html > /site/index.html \
 && sed -i \
    -e 's#https://cdn.jsdelivr.net/npm/three@[^/]*/build/three.module.js#/vendor/three/build/three.module.js#' \
    -e 's#https://cdn.jsdelivr.net/npm/three@[^/]*/examples/jsm/#/vendor/three/examples/jsm/#' \
    -e 's#https://cdn.jsdelivr.net/npm/@pixiv/three-vrm@[^/]*/lib/three-vrm.module.min.js#/vendor/three-vrm/three-vrm.module.min.js#' \
    -e 's#https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@[^/]*/vision_bundle.mjs#/mediapipe/vision_bundle.mjs#' \
    /site/example/vrm.html \
 && test -f /site/dist/index.js \
 && test -f /site/characters/d03ft.livliv

FROM nginxinc/nginx-unprivileged:alpine
COPY --from=build /site/ /usr/share/nginx/html/
COPY nginx.conf /etc/nginx/conf.d/default.conf

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://127.0.0.1:8080/ || exit 1

EXPOSE 8080