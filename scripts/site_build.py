"""Compose the deployable site into dist/ from src/.

Source layout:
    src/pages/       HTML pages (one per app)
    src/css/         styles owned by the page shells
    src/js/          scripts owned by the page shells
    src/components/  reusable HTML fragments with {{tokens}} and slots

Only build.py (the CLI) decides the environment. This module is intentionally
free of Supabase/config knowledge so it can be tested on its own.
"""
from __future__ import annotations

import base64
import datetime
import json
import re
import shutil
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
SRC = BASE / "src"
DIST = BASE / "dist"

PAGES = ["index.html", "jh.html", "capsule.html", "runner.html", "runner-share.html", "admin.html", "whistle.html", "whistle-app.html", "rpg.html"]

TOKEN_RE = re.compile(r"\{\{\s*([A-Za-z0-9_]+)\s*(?:\|([^}]*))?\}\}")
SLOT_RE = re.compile(r'<template\s+data-slot="([^"]+)"\s*>(.*?)</template>', re.S)
INLINE_RE = re.compile(r"<!--\s*@inline\s+(\S+)\s*-->")
INCLUDE_RE = re.compile(r"<!--\s*@include\s+(\S+)\s*(.*?)-->", re.S)
COMPONENT_OPEN_RE = re.compile(r"<!--\s*@component\s+(\S+)\s*")
COMPONENT_CLOSE_RE = re.compile(r"<!--\s*@endcomponent\s*-->")

# Folders that must never be published even if they exist in a working tree.
ASSET_IGNORE = ("angkatan", "participants", "participants.json", "participants.local.json")


def _read_source(rel: str) -> str:
    """Read a source file, accepting paths relative to the repo or src/."""
    path = Path(rel)
    if path.parts and path.parts[0] == "src":
        resolved = BASE / path
    else:
        resolved = SRC / path
    if not resolved.is_file():
        raise FileNotFoundError(f"Source not found: {rel} ({resolved})")
    return resolved.read_text(encoding="utf-8")


def _render_tokens(text: str, context: dict) -> str:
    def replace(match: re.Match) -> str:
        key = match.group(1)
        if key in context and context[key] is not None:
            return str(context[key])
        return match.group(2) or ""

    return TOKEN_RE.sub(replace, text)


def _merge_config(raw: str) -> dict:
    raw = raw.strip()
    if not raw:
        return {}
    if not raw.startswith("{"):
        raise ValueError(f"Component/include config must be JSON: {raw[:80]!r}")
    return json.loads(raw)


def _expand_inlines(text: str, store: list) -> str:
    """Protect @inline targets behind placeholders until token work is done."""

    def replace(match: re.Match) -> str:
        rel = match.group(1)
        body = _read_source(rel).rstrip() + "\n"
        wrapped = f"<style>\n{body}</style>" if rel.endswith(".css") else f"<script>\n{body}</script>"
        store.append(wrapped)
        return f"\x00INLINE{len(store) - 1}\x00"

    return INLINE_RE.sub(replace, text)


def _expand_includes(text: str, context: dict, depth: int = 0) -> str:
    if depth > 20:
        raise ValueError("Include/component recursion is too deep")

    while True:
        match = INCLUDE_RE.search(text)
        if not match:
            return text
        rel = match.group(1)
        local = {**context, **_merge_config(match.group(2))}
        fragment = _read_source(rel)
        fragment = _expand_includes(fragment, local, depth + 1)
        fragment = _render_tokens(fragment, local)
        text = text[: match.start()] + fragment + text[match.end():]


def _expand_components(text: str, context: dict, depth: int = 0) -> str:
    if depth > 20:
        raise ValueError("Include/component recursion is too deep")

    while True:
        open_match = COMPONENT_OPEN_RE.search(text)
        if not open_match:
            return text
        open_end = text.find("-->", open_match.end())
        if open_end < 0:
            raise ValueError(f"Unclosed @component: {open_match.group(1)}")
        close_match = COMPONENT_CLOSE_RE.search(text, open_end)
        if not close_match:
            raise ValueError(f"Missing @endcomponent for: {open_match.group(1)}")

        config_raw = text[open_match.end(): open_end].strip()
        body = text[open_end + 3: close_match.start()]
        slots = {name: content for name, content in SLOT_RE.findall(body)}

        local = {**context, **_merge_config(config_raw), **slots}
        for name in list(slots):
            slots[name] = _expand_includes(slots[name], local, depth + 1)
        local.update(slots)

        component = _read_source(open_match.group(1))
        component = _expand_components(component, local, depth + 1)
        component = _expand_includes(component, local, depth + 1)
        component = _render_tokens(component, local)
        text = text[: open_match.start()] + component + text[close_match.end():]


def render_page(rel: str, context: dict | None = None) -> str:
    context = dict(context or {})
    inline_store: list[str] = []
    text = _read_source(rel)
    text = _expand_inlines(text, inline_store)
    text = _expand_components(text, context)
    text = _expand_includes(text, context)
    text = _render_tokens(text, context)
    for index, wrapped in enumerate(inline_store):
        text = text.replace(f"\x00INLINE{index}\x00", wrapped)
    return text


def _copy_assets() -> None:
    source = BASE / "assets"
    target = DIST / "assets"
    shutil.copytree(
        source,
        target,
        ignore=shutil.ignore_patterns(*ASSET_IGNORE),
    )


def build_site(cfg: dict) -> Path:
    """Write the complete static site to dist/ and return its path."""
    logo_path = BASE / "assets" / "logo.png"
    logo64 = base64.b64encode(logo_path.read_bytes()).decode()
    meta = {
        "title": "Jetro Knowledge Hub",
        "subtitle": "Jetro Learning Knowledge Platform",
        "version": "2.14.0",
        "env": cfg["env"],
        "builtAt": datetime.datetime.now().isoformat(),
        "description": (
            "Knowledge hub lokal (simulasi terisolasi)."
            if cfg["env"] == "local"
            else "Knowledge hub internal. Konten dimuat dari Supabase setelah login."
        ),
        "sourceCount": 0,
        "supabase": {"url": cfg["url"], "key": cfg["key"]},
    }
    shell = {
        "meta": meta,
        "categories": [],
        "sessions": [],
        "paths": [],
        "glossary": [],
        "cheatsheets": [],
        "sources": [],
    }
    context = {
        "CSP_CONNECT": cfg["csp_connect"],
        "LOGO": "data:image/png;base64," + logo64,
        "DATA": json.dumps(shell, ensure_ascii=False),
        "version": meta["version"],
    }

    if DIST.exists():
        shutil.rmtree(DIST)
    (DIST / "css").mkdir(parents=True)
    (DIST / "js").mkdir(parents=True)

    for page in PAGES:
        html = render_page(f"pages/{page}", context)
        if "</body>" in html and "birthday-celebration.js" not in html:
            html = html.replace(
                "</body>",
                f'<script src="assets/birthday-celebration.js?v={meta["version"]}" defer></script>\n</body>',
            )
        (DIST / page).write_text(html, encoding="utf-8")

    _copy_assets()
    shutil.copy2(BASE / "robots.txt", DIST / "robots.txt")
    shutil.copy2(SRC / "css" / "admin.css", DIST / "css" / "admin.css")
    shutil.copy2(SRC / "js" / "admin.js", DIST / "js" / "admin.js")
    shutil.copy2(SRC / "css" / "capsule.css", DIST / "css" / "capsule.css")
    shutil.copy2(SRC / "js" / "capsule.js", DIST / "js" / "capsule.js")
    shutil.copy2(SRC / "css" / "rpg.css", DIST / "css" / "rpg.css")
    shutil.copy2(SRC / "js" / "rpg.js", DIST / "js" / "rpg.js")

    env_payload = {
        "env": cfg["env"],
        "supabaseUrl": cfg["url"],
        "supabaseKey": cfg["key"],
    }
    env_js = (
        "// Generated by build.py — do not edit or commit.\n"
        f"window.__JM_ENV__ = {json.dumps(env_payload, ensure_ascii=False)};\n"
    )
    (DIST / "env-config.js").write_text(env_js, encoding="utf-8")
    return DIST
