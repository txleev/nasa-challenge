# Backend image: pipeline + database loader + tests. One container, one codebase.
# The API server will be added to this same image in the next phase.
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# System libs the rasterio wheel links against at runtime (slim images lack them)
RUN apt-get update \
 && apt-get install -y --no-install-recommends libexpat1 \
 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install -r requirements.txt

COPY app ./app
COPY db ./db
COPY pipeline ./pipeline
COPY config ./config
COPY tests ./tests
COPY pyproject.toml ./

# Raw and derived data live in /app/data, mounted as a volume so runs are cached.
VOLUME ["/app/data"]

ENV LOG_FORMAT=json \
    LOG_LEVEL=INFO

CMD ["python", "-m", "pipeline.run"]
