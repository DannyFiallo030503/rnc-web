"""Exercise the browser-based translation review site with synthetic catalog text."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import re
from pathlib import Path
import sys
import tempfile
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.build_translation_review_site import build, build_data


def run():
    from playwright.sync_api import expect, sync_playwright

    data = build_data()
    locale_counts = {
        language["code"]: sum(len(rows) for rows in language["domains"].values())
        for language in data["languages"]
    }

    with tempfile.TemporaryDirectory(prefix="rnc-translation-site-") as temporary:
        site_root = Path(temporary) / "site"
        build(site_root)
        server = ThreadingHTTPServer(
            ("127.0.0.1", 0),
            partial(SimpleHTTPRequestHandler, directory=str(site_root)),
        )
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                launch = {"headless": True}
                if os.environ.get("RNC_REVIEW_BROWSER"):
                    launch["executable_path"] = os.environ["RNC_REVIEW_BROWSER"]
                browser = playwright.chromium.launch(**launch)
                context = browser.new_context(
                    viewport={"width": 1365, "height": 900},
                    permissions=["clipboard-read", "clipboard-write"],
                )
                page = context.new_page()
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(
                    f"http://127.0.0.1:{server.server_port}/",
                    wait_until="networkidle",
                )
                page.locator(".message-card").first.wait_for()
                assert page.locator(".message-card").count() == 60
                selected = page.locator("#language").input_value()
                count = page.locator("#shown-count").inner_text()
                assert int(count.replace(",", "")) == locale_counts[selected]
                copy_button = page.locator(".copy-reference").first
                copy_button.click()
                expect(copy_button).to_have_text(re.compile(
                    r"^(Copiado / Copied|Selecciona y copia la referencia / Select and copy the reference)$"
                ))
                fallback = page.locator(".copy-fallback")
                if fallback.count():
                    assert f"Language: {selected} " in fallback.input_value()

                page.locator("#language").select_option("zh-hans")
                assert page.locator(".message-card").count() == 60
                assert page.locator(".message-card").locator(".tag.pending, .tag.missing").count() == 60
                page.locator("#load-more").click()
                assert page.locator(".message-card").count() == 120

                page.locator("#language").select_option("ar")
                assert page.locator("html").get_attribute("dir") == "rtl"
                page.locator("#language").select_option("ur")
                assert page.locator("html").get_attribute("dir") == "rtl"
                page.locator("#language").select_option("ru")
                page.locator("#domain").select_option("djangojs")
                assert "JavaScript / PWA" in page.locator(".message-card").first.inner_text()
                page.locator("#search").fill("query absent from every catalog")
                assert page.locator(".message-card").count() == 0
                assert page.locator("#shown-count").inner_text() == "0"
                page.locator("#search").fill("")

                page.set_viewport_size({"width": 390, "height": 844})
                assert page.locator("body").evaluate(
                    "element => element.scrollWidth <= window.innerWidth"
                )
                assert not errors, errors
                browser.close()
        finally:
            server.shutdown()

    print(
        f"Translation review website passed for {len(locale_counts)} locales "
        f"and {sum(locale_counts.values())} catalog rows. "
        "Checked candidate badges, search, domain filter, RTL, pagination, mobile width, and browser errors."
    )


if __name__ == "__main__":
    run()
