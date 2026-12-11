"""Review the current public PWA on loopback, optionally using an existing release."""

import argparse
import os
from pathlib import Path
from socketserver import ThreadingMixIn
import sys
import tempfile
from threading import Thread
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


class ReviewServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class QuietHandler(WSGIRequestHandler):
    def log_message(self, *_args):
        pass


def check_language(page, language):
    page.wait_for_function("lang => document.documentElement.lang === lang", arg=language)
    assert page.locator("#site-language").input_value() == language


def check_map(page):
    chart = page.locator("[data-chart-result]")
    chart.locator(".province-map").wait_for()
    assert chart.locator("path[data-map-bin]:not([data-map-bin='-1'])").count() <= 10
    assert page.locator("#id_metric").input_value() == "rate"
    page.evaluate("""() => {
        window.reviewHeader = document.querySelector('.site-header');
        window.reviewWorkspace = document.querySelector('.query-workspace');
        window.reviewForm = document.querySelector('#query-form');
    }""")
    page.locator("#id_metric").select_option("count")
    page.wait_for_function("new URLSearchParams(location.search).get('metric') === 'count'")
    assert page.evaluate("""() => reviewHeader === document.querySelector('.site-header') &&
        reviewWorkspace === document.querySelector('.query-workspace') &&
        reviewForm === document.querySelector('#query-form')""")
    chart.locator("[data-chart-export]").click()
    dialog = page.locator("#chart-export-dialog")
    dialog.locator("[name=format]").select_option("svg")
    with page.expect_download() as result:
        dialog.locator('button[type="submit"]').click()
    assert result.value.suggested_filename.endswith(".svg")
    assert result.value.path().stat().st_size > 0


def review(base, release_available):
    from playwright.sync_api import expect, sync_playwright

    with sync_playwright() as playwright:
        settings = {"executable_path": os.environ["RNC_REVIEW_BROWSER"]} if os.getenv("RNC_REVIEW_BROWSER") else {}
        browser = playwright.chromium.launch(**settings)
        context = browser.new_context(locale="es-CU", viewport={"width": 1365, "height": 900})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        assert page.goto(base + "/consulta/").ok
        page.wait_for_function("Boolean(navigator.serviceWorker.controller)", timeout=20000)
        check_language(page, "es")
        assert context.request.get(base + "/administracion/cortes/").status == 404

        # Deliberately overlap requests to the public connection endpoint.
        assert page.evaluate("""async () => {
            const responses = await Promise.all(Array.from({length: 16}, () => fetch('/conexion.json')));
            return responses.every(response => response.ok);
        }""")

        if release_available:
            expect(page.locator("#connection-status")).to_have_attribute("data-offline-ready", "true", timeout=30000)
            page.goto(base + "/consulta/?chart=map")
            check_map(page)
        else:
            assert context.request.get(base + "/paquete-offline.json").status == 404
            expect(page.locator("#connection-status")).to_have_attribute("data-offline-ready", "false")
            assert page.locator("#query-form").count() == 0

        other = context.new_page()
        other.goto(base + "/nomencladores/")
        page.locator("#site-language").select_option("en")
        check_language(page, "en")
        check_language(other, "en")
        assert page.goto(base + "/el-rnc/#que-hacemos").ok
        check_language(page, "en")
        page.reload()
        check_language(page, "en")

        context.set_offline(True)
        assert page.goto(base + "/nomencladores/").ok
        assert page.goto(base + "/el-rnc/#que-hacemos").ok
        check_language(page, "en")
        page.locator("#site-language").select_option("es")
        check_language(page, "es")
        assert page.url.endswith("#que-hacemos")
        assert page.goto(base + "/consulta/" + ("?chart=map" if release_available else "")).ok
        check_language(page, "es")
        expect(page.locator("#connection-status")).to_have_attribute("data-state", "offline")
        if release_available:
            check_map(page)
            expect(page.locator("html")).to_have_attribute("data-query-mode", "local")

        context.set_offline(False)
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.goto(base + "/").ok
        check_language(page, "es")
        assert page.locator("body").evaluate("element => element.scrollWidth <= innerWidth")
        assert not errors, errors
        browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release-root", type=Path, help="Directory of an approved aggregate to read without publishing.")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="rnc-public-review-") as temporary:
        release_root = args.release_root.resolve() if args.release_root else Path(temporary) / "releases"
        os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings_public"
        os.environ["RNC_PUBLIC_PWA_ENABLED"] = "1"
        os.environ["RNC_PUBLIC_RELEASE_ROOT"] = str(release_root)
        os.environ["DJANGO_DEBUG"] = "1"

        from django.contrib.staticfiles.handlers import StaticFilesHandler
        from django.core.wsgi import get_wsgi_application
        from public_site.aggregate_release import current_public_release

        application = StaticFilesHandler(get_wsgi_application())
        if args.release_root and current_public_release() is None:
            parser.error("--release-root does not contain a valid approved aggregate")
        with make_server("127.0.0.1", 0, application, server_class=ReviewServer, handler_class=QuietHandler) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                review(f"http://127.0.0.1:{server.server_port}", bool(args.release_root))
            finally:
                server.shutdown()
                thread.join()
    mode = "with an approved aggregate in read-only mode" if args.release_root else "with an empty publication directory"
    print(f"Public browser review passed {mode}.")


if __name__ == "__main__":
    main()
