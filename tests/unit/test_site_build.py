"""Unit tests for the src/ -> dist/ build engine.

These tests are deliberately fast and do not need a browser, Supabase, or the
local simulation server. They protect the component/render pipeline that the
Jetro Hub shells depend on.
"""
from __future__ import annotations

import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import build  # noqa: E402
import site_build  # noqa: E402

PAGES = ("index.html", "jh.html", "capsule.html", "runner.html", "runner-share.html", "admin.html", "whistle.html", "whistle-app.html")
LOCAL_CFG = {
    "env": "local",
    "url": "http://127.0.0.1:4173",
    "key": "local-dev-anon-key",
    "csp_connect": "'self' http://127.0.0.1:* http://localhost:*",
}


class TokenTests(unittest.TestCase):
    def test_replaces_values_defaults_and_missing_tokens(self):
        text = "{{name}}|{{fallback|ok}}|{{missing}}"
        self.assertEqual(site_build._render_tokens(text, {"name": "Jetro"}), "Jetro|ok|")

    def test_json_config_parses(self):
        self.assertEqual(
            site_build._merge_config('{"class":"env","attrs":" id=\\"badge\\""}'),
            {"class": "env", "attrs": ' id="badge"'},
        )

    def test_empty_config_is_allowed(self):
        self.assertEqual(site_build._merge_config(""), {})


class IncludeTests(unittest.TestCase):
    def test_env_badge_include_uses_config(self):
        text = (
            '<!-- @include components/env-badge.html '
            '{"class":"wa-env","attrs":" id=\\"waEnv\\"","title":"Mode lokal"} -->'
        )
        out = site_build._expand_includes(text, {})
        self.assertIn('<span class="wa-env" id="waEnv" hidden title="Mode lokal">LOCAL</span>', out)

    def test_app_switcher_include_uses_label_and_attrs(self):
        text = (
            '<!-- @include components/app-switcher.html '
            '{"class":"icon-btn","attrs":" id=\\"appsBtn\\"","label":"▦"} -->'
        )
        out = site_build._expand_includes(text, {})
        self.assertIn('<a class="icon-btn" id="appsBtn" href="index.html?apps=1"', out)
        self.assertIn(">▦</a>", out)


class ComponentTests(unittest.TestCase):
    def _render_sidebar(self) -> str:
        text = '''<!-- @component components/sidebar.html
{
  "asideClass": "sidebar",
  "asideAttrs": " id=\\"sidebar\\"",
  "brandClass": "brand",
  "brandMedia": "<img src=\\"assets/logo.png\\" alt=\\"Jetro\\">",
  "brandName": "Jetro Hub",
  "brandSubtitle": "Pengenalan Angkatan",
  "brandCopyTag": "div",
  "brandCopyClass": "brand-copy",
  "brandExtra": "<span class=\\"jh-mark\\">JH</span>",
  "navClass": "nav",
  "navAttrs": " id=\\"nav\\"",
  "footClass": "side-foot"
}
-->
  <template data-slot="nav"><button data-nav="angkatan">Angkatan</button></template>
  <template data-slot="extra"><div class="side-card">Extra</div></template>
  <template data-slot="foot"><a href="index.html?apps=1">Pilih aplikasi</a></template>
<!-- @endcomponent -->'''
        return site_build._expand_components(text, {})

    def test_sidebar_renders_shell_and_all_slots(self):
        out = self._render_sidebar()
        self.assertIn('<aside class="sidebar" id="sidebar">', out)
        self.assertIn('<div class="brand">', out)
        self.assertIn('<img src="assets/logo.png" alt="Jetro">', out)
        self.assertIn("<b>Jetro Hub</b><span>Pengenalan Angkatan</span>", out)
        self.assertIn('<span class="jh-mark">JH</span>', out)
        self.assertIn('<nav class="nav" id="nav"><button data-nav="angkatan">', out)
        self.assertIn('<div class="side-card">Extra</div>', out)
        self.assertIn('<div class="side-foot">', out)
        self.assertIn('href="index.html?apps=1"', out)
        self.assertNotIn("{{", out)

    def test_sidebar_brand_tag_can_be_an_anchor(self):
        text = '''<!-- @component components/sidebar.html
{"asideClass":"wa-side","asideAttrs":"","brandTag":"a","brandAttrs":" href=\\"whistle-app.html\\"","brandClass":"wa-brand","brandMedia":"<svg></svg>","brandName":"WHISTLE","brandSubtitle":"Inbox","brandCopyTag":"span","brandCopyClass":"wa-brand-copy","brandSubtitleTag":"small","navClass":"wa-nav","navAttrs":"","footClass":"wa-side-foot"}
--><template data-slot="nav"><button data-view="inbox">Inbox</button></template><!-- @endcomponent -->'''
        out = site_build._expand_components(text, {})
        self.assertIn('<a class="wa-brand" href="whistle-app.html">', out)
        self.assertIn("<span class=\"wa-brand-copy\"><b>WHISTLE</b><small>Inbox</small></span>", out)
        self.assertIn("<svg></svg>", out)
        self.assertLess(out.index("</a>"), out.index("<nav"), "brand must close before the nav opens")

    def test_topbar_renders_all_slots_in_order(self):
        text = '''<!-- @component components/topbar.html
{"class":"topbar","attrs":" id=\\"appTop\\""}
-->
<template data-slot="menu"><button id="menuBtn">M</button></template>
<template data-slot="main"><div class="search">S</div></template>
<template data-slot="actions"><div class="actions">A</div></template>
<template data-slot="after"><div class="tabs">T</div></template>
<!-- @endcomponent -->'''
        out = site_build._expand_components(text, {})
        self.assertIn('<header class="topbar" id="appTop">', out)
        for marker in ('id="menuBtn"', 'class="search"', 'class="actions"', 'class="tabs"'):
            self.assertIn(marker, out)
        self.assertLess(out.index('id="menuBtn"'), out.index('class="search"'))
        self.assertLess(out.index('class="search"'), out.index('class="actions"'))
        self.assertLess(out.index('class="actions"'), out.index('class="tabs"'))


class PageRenderTests(unittest.TestCase):
    def test_every_page_renders_without_directives_or_tokens(self):
        context = {"LOGO": "data:image/png;base64,TEST", "DATA": "{}", "CSP_CONNECT": "'self'"}
        for page in PAGES:
            with self.subTest(page=page):
                html = site_build.render_page(f"pages/{page}", context)
                self.assertNotIn("@component", html)
                self.assertNotIn("@include", html)
                self.assertNotIn("@inline", html)
                self.assertNotIn("{{", html)
                self.assertIn("<!DOCTYPE html>", html)

    def test_app_navigation_survives_component_rendering(self):
        context = {"LOGO": "data:image/png;base64,TEST", "DATA": "{}", "CSP_CONNECT": "'self'"}
        index = site_build.render_page("pages/index.html", context)
        jh = site_build.render_page("pages/jh.html", context)
        capsule = site_build.render_page("pages/capsule.html", context)
        runner = site_build.render_page("pages/runner.html", context)
        runner_share = site_build.render_page("pages/runner-share.html", context)
        admin = site_build.render_page("pages/admin.html", context)
        whistle_app = site_build.render_page("pages/whistle-app.html", context)
        self.assertIn('id="nav"', index)
        self.assertIn('data-nav="quiz-editor"', index)
        self.assertIn('data-jh-tab="agenda"', jh)
        self.assertIn('data-nav="leaders"', jh)
        self.assertIn('href="capsule.html"', jh)
        self.assertIn('id="tcLoginForm"', capsule)
        self.assertIn('data-view="overview"', capsule)
        self.assertIn('assets/time-capsule.js', capsule)
        self.assertIn('id="rnLoginForm"', runner)
        self.assertIn('data-route="record"', runner)
        self.assertIn('assets/runner/tracking-contract.js', runner)
        self.assertIn('id="rsMap"', runner_share)
        self.assertIn('rsReplayToggle', runner_share)
        self.assertIn('data-tab="whistle"', admin)
        self.assertIn('data-view="campaigns"', whistle_app)

    def test_jh_inline_bundle_still_exposes_auth_helper(self):
        html = site_build.render_page("pages/jh.html", {})
        self.assertIn("window.JH_SUPABASE.authFetch=memberApi", html)
        self.assertIn("https://rust.am", html)
        self.assertIn("wss://*.supabase.co", html)

    def test_index_contains_built_data_and_logo(self):
        html = site_build.render_page(
            "pages/index.html",
            {"LOGO": "data:image/png;base64,TEST", "DATA": '{"meta":{"env":"local"}}', "CSP_CONNECT": "'self'"},
        )
        self.assertIn("data:image/png;base64,TEST", html)
        self.assertIn('window.KNOWLEDGE_DATA={"meta":{"env":"local"}}', html)
        self.assertIn('id="envBadge"', html)

    def test_inline_javascript_is_protected_from_token_replacement(self):
        page = "<!-- @inline src/js/fake.js --><p>{{title}}</p>"
        script = "const literal = '{{title}}';"

        def fake_read(rel):
            if rel == "pages/fake.html":
                return page
            if rel == "src/js/fake.js":
                return script
            raise FileNotFoundError(rel)

        with mock.patch.object(site_build, "_read_source", side_effect=fake_read):
            html = site_build.render_page("pages/fake.html", {"title": "Hello"})
        self.assertIn("<p>Hello</p>", html)
        self.assertIn(script, html, "tokens inside inlined JS must not be replaced")


class RepoLayoutTests(unittest.TestCase):
    def test_html_and_root_js_css_sources_are_not_in_repo_root(self):
        for name in (
            "index.html",
            "template.html",
            "jh.html",
            "capsule.html",
            "runner.html",
            "runner-share.html",
            "admin.html",
            "whistle.html",
            "whistle-app.html",
            "app.js",
            "admin.js",
            "app.css",
            "admin.css",
        ):
            with self.subTest(name=name):
                self.assertFalse((ROOT / name).exists(), f"{name} must live under src/ or dist/")

    def test_all_main_apps_use_the_shared_sidebar_component(self):
        for page in ("index.html", "jh.html", "capsule.html", "runner.html", "admin.html", "whistle-app.html"):
            with self.subTest(page=page):
                html = (ROOT / "src" / "pages" / page).read_text(encoding="utf-8")
                self.assertIn("@component components/sidebar.html", html)

    def test_all_main_apps_use_the_shared_topbar_component(self):
        for page in ("index.html", "jh.html", "capsule.html", "runner.html", "admin.html", "whistle-app.html"):
            with self.subTest(page=page):
                html = (ROOT / "src" / "pages" / page).read_text(encoding="utf-8")
                self.assertIn("@component components/topbar.html", html)

    def test_public_whistle_page_has_no_private_sidebar(self):
        html = (ROOT / "src" / "pages" / "whistle.html").read_text(encoding="utf-8")
        self.assertNotIn("components/sidebar.html", html)
        self.assertNotIn("components/topbar.html", html)
        self.assertNotIn("env-badge.html", html)


class BuildOutputTests(unittest.TestCase):
    def test_build_site_writes_deployable_dist(self):
        temp_dir = Path(tempfile.mkdtemp(prefix="jmhub-build-test-"))
        original_dist = site_build.DIST
        site_build.DIST = temp_dir / "dist"
        try:
            out = site_build.build_site(LOCAL_CFG)
            for page in PAGES:
                file = out / page
                self.assertTrue(file.is_file(), f"{page} must be built")
                html = file.read_text(encoding="utf-8")
                self.assertNotIn("{{", html)
                self.assertNotIn("@component", html)
                self.assertNotIn("@include", html)
                self.assertNotIn("@inline", html)
            self.assertTrue((out / "env-config.js").is_file())
            self.assertIn('"env": "local"', (out / "env-config.js").read_text(encoding="utf-8"))
            self.assertTrue((out / "css" / "admin.css").is_file())
            self.assertTrue((out / "js" / "admin.js").is_file())
            self.assertTrue((out / "css" / "capsule.css").is_file())
            self.assertTrue((out / "js" / "capsule.js").is_file())
            self.assertIn('href="css/admin.css"', (out / "admin.html").read_text(encoding="utf-8"))
            self.assertIn('src="js/admin.js"', (out / "admin.html").read_text(encoding="utf-8"))
            self.assertIn('href="css/capsule.css"', (out / "capsule.html").read_text(encoding="utf-8"))
            self.assertIn('src="js/capsule.js"', (out / "capsule.html").read_text(encoding="utf-8"))
            self.assertIn("assets/time-capsule-admin.js", (out / "admin.html").read_text(encoding="utf-8"))
            self.assertTrue((out / "assets" / "whistle-core.js").is_file())
            self.assertTrue((out / "assets" / "angkatan.js").is_file())
            self.assertTrue((out / "assets" / "runner" / "tracking-contract.js").is_file())
            self.assertTrue((out / "assets" / "runner" / "browser-provider.js").is_file())
            self.assertTrue((out / "assets" / "runner" / "native-provider.js").is_file())
            self.assertFalse((out / "assets" / "angkatan").exists())
            self.assertFalse((out / "assets" / "games" / "participants").exists())
        finally:
            site_build.DIST = original_dist
            shutil.rmtree(temp_dir, ignore_errors=True)

    def test_local_and_production_config_stay_separated(self):
        local = build.resolve_config("local", {})
        self.assertEqual(local["env"], "local")
        self.assertNotIn("supabase.co", local["csp_connect"])
        with self.assertRaises(ValueError):
            build.resolve_config("production", {"SUPABASE_URL": "http://127.0.0.1:4173", "SUPABASE_ANON_KEY": "x"})
        with self.assertRaises(ValueError):
            build.resolve_config("local", {"SUPABASE_URL": "https://prod.supabase.co"})


if __name__ == "__main__":
    unittest.main()
