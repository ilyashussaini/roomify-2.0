"""Authorize a trusted publisher and issue a capability scoped to one browser render."""
import hashlib
import hmac
import os
import secrets

from fastapi import HTTPException

MODEL = "gemini-3.1-flash-image"
FAILURES = {
    "provider": "Puter could not return an image. Check model access and account usage before trying again.",
    "allowance": "Puter declined the request for usage or billing reasons. Review your account allowance.",
    "timeout": "The browser timed out waiting for Puter. Check your account usage before submitting again.",
    "source": "The browser could not load the floor plan. Reopen the project and try again.",
    "session": "Your Puter session ended. Sign in before generating again.",
}
INTERRUPTED = "The browser did not finish saving this Puter study. Check account usage before generating again."


def publisher_key():
    key = os.getenv("PUTER_STUDIO_KEY", "").encode()
    return key if len(key) >= 32 else b""


def issue_ticket():
    token = secrets.token_urlsafe(32)
    return token, hashlib.sha256(token.encode()).digest()


def authorize_publisher(header):
    if not publisher_key():
        raise HTTPException(403, "Puter publishing is disabled on this installation.")
    if not header or not hmac.compare_digest(header.encode(), b"Bearer " + publisher_key()):
        raise HTTPException(403, "Roomify publishing authorization was declined.")


def authorize_ticket(header, digest):
    if not publisher_key():
        raise HTTPException(403, "Puter publishing is disabled on this installation.")
    if header and header.startswith("Bearer ") and digest is not None:
        supplied = hashlib.sha256(header[7:].encode()).digest()
        if hmac.compare_digest(supplied, digest):
            return
    raise HTTPException(403, "Invalid study completion ticket.")
