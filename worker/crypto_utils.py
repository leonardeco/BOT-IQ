import hashlib
import os
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def _get_raw_key() -> bytes:
    hex_key = os.getenv("CREDENTIALS_ENCRYPTION_KEY", "").strip().strip('"')
    if len(hex_key) == 64:
        try:
            return bytes.fromhex(hex_key)
        except ValueError:
            pass
    fallback = os.getenv(
        "BETTER_AUTH_SECRET", "default-dev-key-change-in-prod"
    ).strip().strip('"')
    return hashlib.sha256(fallback.encode("utf-8")).digest()


def encrypt_secret(plain_text: str) -> str:
    key = _get_raw_key()
    iv = os.urandom(12)
    aesgcm = AESGCM(key)
    ct_with_tag = aesgcm.encrypt(iv, plain_text.encode("utf-8"), None)
    ciphertext = ct_with_tag[:-16]
    tag = ct_with_tag[-16:]
    return f"{iv.hex()}:{ciphertext.hex()}:{tag.hex()}"


def decrypt_secret(payload: str) -> str:
    parts = payload.split(":")
    if len(parts) != 3:
        raise ValueError("Invalid encrypted secret format")
    iv = bytes.fromhex(parts[0])
    ciphertext = bytes.fromhex(parts[1])
    tag = bytes.fromhex(parts[2])
    aesgcm = AESGCM(_get_raw_key())
    decrypted = aesgcm.decrypt(iv, ciphertext + tag, None)
    return decrypted.decode("utf-8")
