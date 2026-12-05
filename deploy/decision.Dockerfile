# INVARIANT decision service: policy/service.py on Bhavik's Prolog engine (invariant-policy/).
# Build from the repository root (compose.yaml does): docker build -f deploy/decision.Dockerfile .
FROM python:3.14-slim-trixie

RUN apt-get update \
 && apt-get install -y --no-install-recommends swi-prolog-nox \
 && rm -rf /var/lib/apt/lists/*

COPY deploy/requirements-decision.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt && rm /tmp/requirements.txt

# Only what the service runs: the engine, the API and the demo facts (replace them with a mounted file).
COPY invariant-policy/policy/ /app/invariant-policy/policy/
COPY policy/service.py /app/policy/service.py
COPY policy/prolog/facts/demo-bhavik.pl /app/policy/prolog/facts/demo-bhavik.pl

RUN useradd --system --uid 10001 --no-create-home invariant
USER 10001
WORKDIR /app/policy
# INVARIANT_REQUIRE_TOKEN=1: the service will not start without INVARIANT_API_TOKEN (32+ characters).
ENV INVARIANT_REQUIRE_TOKEN=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOME=/tmp
EXPOSE 8102
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8102/healthz', timeout=4)"
CMD ["uvicorn", "service:app", "--host", "0.0.0.0", "--port", "8102", "--no-server-header"]
