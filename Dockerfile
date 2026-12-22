FROM node:22.23.4-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3-venv g++ cmake make git tini openssh-client util-linux && rm -rf /var/lib/apt/lists/*
COPY deploy/linux/bootstrap.txt /opt/locks/bootstrap.txt
RUN python3 -m venv /opt/runtime && /opt/runtime/bin/pip install --no-cache-dir --require-hashes --only-binary=:all: -r /opt/locks/bootstrap.txt
ENV UV_PYTHON_INSTALL_DIR=/opt/python PATH="/opt/runtime/bin:${PATH}" UV_NO_CACHE=1
COPY deploy/linux/runtime.txt deploy/linux/build.txt /opt/locks/
RUN uv venv --python 3.12.16 .lab/env && \
    CMAKE_BUILD_PARALLEL_LEVEL=2 CMAKE_ARGS="-DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DLLAMA_CURL=OFF" \
    uv pip sync --python .lab/env/bin/python --require-hashes --require-build-hashes \
      --build-constraints /opt/locks/build.txt /opt/locks/runtime.txt && \
    uv pip check --python .lab/env/bin/python
COPY controller/hermes-revision controller/
COPY deploy/hermes.sh deploy/hermes-packages.json deploy/
ARG POSSE_ENGINES=core
# Codex runs every new bot. The others are for people who already use them.
RUN case "$POSSE_ENGINES" in core) ;; all) sh deploy/hermes.sh --container ;; *) exit 2 ;; esac
RUN npm install -g @openai/codex@0.179.0 && codex --version
COPY package*.json ./
RUN npm ci --no-fund --no-audit
RUN case "$POSSE_ENGINES" in core) ;; all) npm install -g --no-fund --no-audit @anthropic-ai/claude-code@2.1.353 @google/gemini-cli@0.74.1 opencode-ai@1.19.6 ;; *) exit 2 ;; esac
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr tesseract-ocr-eng && rm -rf /var/lib/apt/lists/*
COPY . .
RUN npm run build && mkdir -p .lab/server && chown node:node .lab/server
ENV PERSONAL_AI_DATABASE=container
ENTRYPOINT ["tini","-g","--","sh","deploy/start.sh"]
