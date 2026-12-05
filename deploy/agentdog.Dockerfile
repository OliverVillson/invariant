# AgentDoG-Step adapter (agentdog/adapter.py), CPU only. The weights are NOT in the image: they are mounted
# read-only at /app/agentdog/models/AgentDoG-Step-Qwen3.5-0.8B and checked against agentdog-model.sha256
# (pinned revision) before the adapter starts. Fetch them with deploy/fetch-model.sh.
# Build from the repository root (compose.yaml does): docker build -f deploy/agentdog.Dockerfile .
FROM python:3.14-slim-trixie

RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.15.0
COPY deploy/requirements-agentdog.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt && rm /tmp/requirements.txt

COPY agentdog/adapter.py agentdog/run_example.py /app/agentdog/
COPY deploy/agentdog-model.sha256 deploy/agentdog-entrypoint.sh deploy/fetch-model.sh /app/deploy/

RUN useradd --system --uid 10001 --no-create-home invariant
USER 10001
WORKDIR /app/agentdog
# Offline: the adapter reads the mounted folder and never calls Hugging Face (diffs stay on this machine).
ENV HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    HF_HOME=/tmp/hf \
    HOME=/tmp \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
EXPOSE 8101
ENTRYPOINT ["sh", "/app/deploy/agentdog-entrypoint.sh"]
