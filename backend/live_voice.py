"""Gemini Live API ephemeral token minting for direct browser-to-Gemini voice sessions.

Keeps GEMINI_API_KEY strictly server-side and lets the browser stream audio directly
over WebSockets so Cloud Run remains stateless and scale-to-zero.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from google import genai
from google.genai import types

GEMINI_LIVE_MODEL = "gemini-3.8-live"
TOKEN_TTL_MINUTES = 15
NEW_SESSION_TTL_MINUTES = 2


def create_live_ephemeral_token(api_key: str) -> dict[str, Any]:
    """Mint a single-use, short-lived Gemini Live ephemeral auth token."""
    clean = api_key.strip().strip('"').strip("'")
    if not clean:
        raise ValueError("Gemini API key is empty.")

    now = datetime.now(tz=timezone.utc)
    expire_time = now + timedelta(minutes=TOKEN_TTL_MINUTES)
    new_session_expire_time = now + timedelta(minutes=NEW_SESSION_TTL_MINUTES)

    client = genai.Client(
        api_key=clean,
        http_options=types.HttpOptions(
            api_version="v1alpha",
            timeout=15_000,
            retry_options=types.HttpRetryOptions(attempts=1),
        ),
    )

    token = client.auth_tokens.create(
        config=types.CreateAuthTokenConfig(
            uses=1,
            expire_time=expire_time,
            new_session_expire_time=new_session_expire_time,
            live_connect_constraints=types.LiveConnectConstraints(
                model=f"models/{GEMINI_LIVE_MODEL}",
                config=types.LiveConnectConfig(
                    response_modalities=[types.Modality.AUDIO],
                    input_audio_transcription=types.AudioTranscriptionConfig(),
                    output_audio_transcription=types.AudioTranscriptionConfig(),
                ),
            ),
        )
    )

    token_name = getattr(token, "name", None)
    if not token_name:
        raise RuntimeError("Gemini did not return an ephemeral token name.")

    return {
        "token": token_name,
        "model": GEMINI_LIVE_MODEL,
        "expires_at": expire_time.isoformat(),
        "new_session_expires_at": new_session_expire_time.isoformat(),
    }
