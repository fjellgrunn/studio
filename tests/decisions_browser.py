"""Exercise both Decisions routes offline. Optionally import a PostgreSQL lab snapshot."""

import argparse
import json
import os
import re
from pathlib import Path

from browser import ROOT, axe, check_layout, screen, sync_playwright


def exercise(browser, engine, snapshot, audit, folder, local, measurement):
    p = browser.new_page(reduced_motion="reduce", accept_downloads=True)
    p.set_default_timeout(6500)
    failures = []
    p.on("pageerror", lambda error: failures.append(str(error)))
    p.on("console", lambda m: failures.append(m.text) if m.type == "error" else None)

    def route(r):
        if r.request.is_navigation_request() and r.request.url.startswith(
            "https://studio.example.invalid/"
        ):
            file = (
                "decisions.html"
                if r.request.url.endswith("/decisions.html")
                else "index.html"
            )
            r.fulfill(
                path=ROOT / "dist" / file, content_type="text/html; charset=utf-8"
            )
        else:
            failures.append("unexpected request")
            r.abort()

    p.route(re.compile(r"^https?:"), route)

    def el(selector):
        return p.locator(selector)

    def text(selector):
        return el(selector).inner_text()

    def click(selector):
        return el(selector).click()

    base = (ROOT / "dist").as_uri() if local else "https://studio.example.invalid"
    for uri in ["/index.html?journey=decisions", "/decisions.html"]:
        p.goto(base + uri)
        el("#di-title").wait_for()
        assert text("#di-title") == "Affected decisions"
        assert not el("#app").is_visible()
    assert text("#decisions-panel .di-summary").startswith("Preview · 3 of 4 affected")
    assert [x.inner_text() for x in el(".di-tag").all()] == [
        "Replace",
        "Withdraw",
        "Unchanged",
        "Review",
    ]
    for width in [
        320,
        360,
        390,
        495,
        580,
        584,
        706,
        790,
        890,
        892,
        940,
        948,
        1024,
        1101,
        1280,
        1440,
    ]:
        screen(p, width)
        if width in (390, 1280) and not local:
            p.screenshot(path=folder / f"{engine}-impact-{width}.png", full_page=True)
    if audit:
        axe(p)
    click("#di-original")
    assert "HEL" in text(".di-chosen")
    click("#di-trial")
    assert "FRA" in text(".di-chosen")
    click(".di-sim summary")
    assert "€12" in text("#di-variant") and "FRA" in text("#di-variant")
    el("#di-outage").select_option("FRA")
    assert "No match" in text("#di-variant")
    el("#di-budget").select_option("1200")
    assert "DUB" in text("#di-variant")
    el("#di-size").select_option("512")
    assert "No match" in text("#di-variant")
    screen(p, 320)
    screen(p, 1280)
    click("#di-row-1")
    assert "€9" in text(".di-focus") and "No match" in text(".di-cap")
    click("#di-row-3")
    assert "Assigned" in text(".di-record")
    click("#di-row-0")
    with p.expect_download() as download:
        click("#di-export")
    body = download.value.path().read_bytes()
    report = json.loads(body)
    assert (
        report["format"] == "fjell.decisions.inspection/1"
        and report["affectedMemories"] == 2
    )

    def upload(data):
        el("#di-file").set_input_files(
            {"name": "comparison.json", "mimeType": "application/json", "buffer": data}
        )

    upload(snapshot.read_bytes() if snapshot else body)
    el("#di-close").wait_for()
    assert not el("#di-approve").count() and not el("#di-apply").count()
    assert "Read-only" in text(".di-toolbar")
    if snapshot:
        assert "v" + str(json.loads(snapshot.read_bytes())["version"]) in text(
            ".di-toolbar"
        )
    click("#di-row-3")
    assert "Stored at revision 2" in text("#decisions-panel")
    if audit:
        axe(p)
    click("#di-close")
    report["rows"][0]["goal"]["region"] = "<em>BAD</em>"
    upload(json.dumps(report).encode())
    el(".di-message").wait_for()
    assert (
        "Cannot open" in text(".di-message") and not el("#decisions-panel em").count()
    )
    assert el("#di-apply").is_visible()
    click("#di-apply")
    assert text(".di-tag.di-review") == "Review"
    assert "1 active" in text(".di-history")
    el(".di-history summary").nth(1).click()
    assert "Retired 09:00" in text(".di-history")
    assert "Helsinki qualifies" not in text(".di-history")
    click("#di-old")
    assert "withdrawn" in text(".di-message") and "Revision 1" in text(".di-record")
    click("#di-row-3")
    assert "Review required" in text(".di-record")
    click(".di-focus details:last-child summary")
    assert "initial-3" in text(".di-focus details:last-child")
    click("#di-row-0")
    click("#di-approve")
    assert "assigned FRA" in text(".di-message") and "Revision 2" in text(".di-record")
    click("#di-retry")
    assert "replayed" in text(".di-message") and "Revision 2" in text(".di-record")
    if audit:
        axe(p)
    click("#reset")
    for change, first in [
        ("abroad", "Unchanged"),
        ("gap", "Withdraw"),
        ("deny", "Withdraw"),
        ("cheaper", "Replace"),
    ]:
        el("#di-scenario").select_option(change)
        assert text("#di-row-0 .di-tag") == first
    assert "AMS" in text("#di-row-0")
    el("#di-scenario").select_option("late")
    click("#di-row-3")
    click("#di-apply")
    assert "Review required" in text(".di-record")
    assert "08:50" in text(".di-correction") and "FRA" in text(".di-correction")
    assert "09:00" in text(".di-correction")
    click("#reset")
    el("#di-scenario").select_option("cheaper")
    click("#di-inquiry")
    assert "Ask HEL next" in text(".di-cap") and "10 of 16" in text(".di-cap")
    screen(p, 320)
    screen(p, 1280)
    if not local:
        p.screenshot(path=folder / f"{engine}-inquiry.png", full_page=True)
    if audit:
        axe(p)
    el("#di-objective").select_option("cheapest")
    assert "Ask AMS next" in text(".di-cap")
    el("#di-objective").select_option("resilient")
    click("#di-ask")
    assert "Ask FRA next" in text(".di-cap")
    click("#di-run")
    assert "Two pools qualify" in text(".di-cap")
    assert "2 / 3" in text("#decisions-panel")
    click("#di-tick")
    assert "Expired" in text(".di-owners")
    click("#di-run")
    assert "3 / 3" in text("#decisions-panel") and "Why ask about DUB?" in text(
        "#decisions-panel"
    )
    if audit:
        axe(p)
    click("#di-fund")
    click("#di-run")
    assert "4 / 4" in text("#decisions-panel") and "Two pools qualify" in text(
        ".di-cap"
    )
    click("#di-plans")
    assert text("#di-preferred") == "Narrow index"
    assert "Index alternatives" in text("#di-title")
    for width in [320, 390, 581, 890, 944, 1024, 1280]:
        screen(p, width)
        if not local and width in (390, 1280):
            p.screenshot(path=folder / f"{engine}-plans-{width}.png", full_page=True)
    if audit:
        axe(p)
    el("#di-reads").select_option("100")
    assert text("#di-preferred") == "Keep current plan"
    el("#di-reads").select_option("209")
    assert text("#di-preferred") == "Covering index"
    el("#di-reads").select_option("25000")
    assert text("#di-preferred") == "Narrow index"
    el("#di-extra").select_option("2")
    assert text("#di-preferred") == "Keep current plan"
    click("#di-restore-plan")
    assert text("#di-preferred") == "Narrow index"
    path = measurement or ROOT / "assets/index-measurement.json"
    el("#di-plan-file").set_input_files(path)
    el(".di-summary b").filter(has_text="Read-only file").wait_for()
    assert json.loads(path.read_text())["postgres"] in text(".di-summary")
    assert not el("#di-approve").count() and not el("#di-apply").count()
    el("#di-plan-file").set_input_files(
        {"name": "bad.json", "mimeType": "application/json", "buffer": b"{}"}
    )
    el(".di-message").wait_for()
    assert "Cannot open" in text(".di-message")
    click("#ledger")
    assert el("#app").is_visible()
    click("#decisions")
    click("#di-impact")
    assert "AMS" in text("#di-row-0")
    el("#cup").focus()
    p.keyboard.press("Enter")
    el("#score").wait_for()
    assert text("#score") == "2 – 1"
    check_layout(p)
    assert not failures, failures
    p.close()
    print(
        engine,
        "file" if local else "intercepted",
        "inspector, export/import, approval, retry, inquiry, expiry, measured plans, navigation passed",
        flush=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--engine", choices=["chromium", "webkit", "firefox"], default="chromium"
    )
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--measurement", type=Path)
    parser.add_argument("--axe", action="store_true")
    parser.add_argument(
        "--file",
        action="store_true",
        help="Also run via file:// in browsers that permit local navigation",
    )
    parser.add_argument("--result", type=Path, default=ROOT / "browser-results")
    args = parser.parse_args()
    args.result.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        b = getattr(pw, args.engine).launch(
            executable_path=os.environ.get("FJELL_BROWSER_" + args.engine.upper())
        )
        try:
            exercise(
                b,
                args.engine,
                args.snapshot,
                args.axe,
                args.result,
                False,
                args.measurement,
            )
            if args.file:
                exercise(
                    b,
                    args.engine,
                    args.snapshot,
                    False,
                    args.result,
                    True,
                    args.measurement,
                )
        finally:
            b.close()
