# ML-сервис: причины остановок (CatBoost + Байес, SHAP, LLM), ИИ-сводка смены, эмулятор ТПА.
FROM python:3.11-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONIOENCODING=utf-8
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend ./backend
COPY emulator ./emulator
COPY data/train_reasons.csv data/eval_reasons.csv ./data/
EXPOSE 8001
HEALTHCHECK --interval=15s --timeout=5s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/health')"
CMD ["python", "-m", "uvicorn", "backend.ml_service:app", "--host", "0.0.0.0", "--port", "8001"]
