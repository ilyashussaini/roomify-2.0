FROM python:3.12-slim AS runtime
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --create-home roomify
COPY roomify ./roomify
RUN chmod -R a+rX ./roomify
USER roomify
CMD ["uvicorn", "roomify.main:app", "--host", "0.0.0.0", "--port", "8000"]

FROM runtime AS test
USER root
COPY requirements-dev.txt .
RUN pip install --no-cache-dir -r requirements-dev.txt
COPY tests ./tests
COPY benchmarks ./benchmarks
CMD ["python", "-m", "pytest", "-q"]

FROM runtime AS production
