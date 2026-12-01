"""FAULTLINE API entrypoint.

Run locally:
    uvicorn app.main:app --reload --port 8000
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from .api import account, architectures, billing, examples, overview, reports, simulations
from .billing import metering
from .config import settings
from .services import runner
from .services.database import init_db

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if settings.auto_create_tables:
        init_db()
    stop_forwarder = None
    if settings.auth_enabled and settings.stripe_secret_key:
        stop_forwarder = metering.start_forwarder()
    logging.getLogger("faultline").info(
        "FAULTLINE API %s started · db=%s", settings.version, settings.database_url
    )
    yield
    if stop_forwarder is not None:
        stop_forwarder.set()
    runner.shutdown()


app = FastAPI(
    title="FAULTLINE API",
    version=settings.version,
    description=(
        "Deterministic AI-system failure simulation. Build an architecture, inject "
        "faults, and measure propagation, recovery, and resilience. All results are "
        "synthetic simulation output, not production telemetry."
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    # Vercel preview deployments get a new hostname on every push. Set
    # FAULTLINE_CORS_ORIGIN_REGEX to allow that family without listing each
    # URL, e.g. ^https://faultline(-[a-z0-9-]+)?\.vercel\.app$
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

app.include_router(account.router)
app.include_router(billing.router)
app.include_router(architectures.router)
app.include_router(simulations.router)
app.include_router(reports.router)
app.include_router(overview.router)
app.include_router(examples.router)


@app.get("/api", tags=["meta"])
def api_root():
    return {
        "name": "FAULTLINE",
        "tagline": "Break your AI system before production does.",
        "version": settings.version,
        "docs": "/docs",
        "openapi": "/openapi.json",
        "simulated_data": True,
    }


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    details = [
        {
            "location": ".".join(str(part) for part in error.get("loc", [])),
            "message": error.get("msg", "invalid value"),
            "type": error.get("type", "value_error"),
        }
        for error in exc.errors()
    ]
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "validation_error",
                "message": "request validation failed",
                "details": details,
            }
        },
    )


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(_request: Request, exc: StarletteHTTPException):
    detail = exc.detail
    if isinstance(detail, dict):
        body = {"error": detail}
    else:
        body = {
            "error": {
                "code": f"http_{exc.status_code}",
                "message": str(detail),
            }
        }
    return JSONResponse(
        status_code=exc.status_code,
        content=jsonable_encoder(body),
        headers=exc.headers,
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception):
    logging.getLogger("faultline").exception("unhandled error: %s", exc)
    return JSONResponse(
        status_code=500,
        content={
            "error": {
                "code": "internal_error",
                "message": "internal server error",
            }
        },
    )
