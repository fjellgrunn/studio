"""Run the single-file lab with no network services or external assets."""

import argparse
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
LISTINGS = json.loads((ROOT / "assets/listings.json").read_text())
MENU = ["schema", "contracts", "bridge", "graph-planner", "sync", "time"]


def screen(page, w):
    page.set_viewport_size({"width": w, "height": 960})
    check_layout(page)


def check_layout(page):
    issues = page.evaluate("""() => {
      const width=document.documentElement.clientWidth;
      const errors=[];
      if (document.documentElement.scrollWidth>width+1) errors.push('page overflows '+width);
      for(const e of document.querySelectorAll('img')) if(!e.naturalWidth)errors.push('image');
      for(const e of document.querySelectorAll('.player, button, select')) {
         let r=e.getBoundingClientRect()
         if (r.left < -1||r.right>width+1) errors.push(e.id);
      }
      return errors
    }""")
    assert not issues, issues


def axe(page):
    script = Path(
        os.environ.get("FJELL_AXE", ROOT / "node_modules/axe-core/axe.min.js")
    )
    page.add_script_tag(path=script)
    result = page.evaluate("""async ()=>(await axe.run(document,{runOnly:{type:'tag',
      values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}}))
      .violations.map(v=>[v.id, v.nodes.map(n=>[n.target,n.failureSummary]).slice(0,3)])""")
    assert not result, result


def exercise_copy(page):
    # Permission requests may finish late or never. Navigation must keep working.
    page.evaluate("""() => {
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
        writeText: text=>new Promise(resolve=>{
          window.chosen=text
          window.finish=resolve
        })
      }})
    }""")
    source = page.locator("#source code").text_content()
    page.locator("#copy").click()
    assert page.evaluate("window.chosen") == source
    assert page.locator("#copy").inner_text() == "Selected"
    assert page.evaluate("getSelection().toString()").strip() == source.strip()
    page.locator("#language-1").click()
    assert page.locator("#language-1").get_attribute("aria-pressed") == "true"
    page.evaluate("window.finish()")
    assert page.locator("#copy").inner_text() == "Copy"
    page.locator("#copy").click()
    page.evaluate("window.finish()")
    assert page.locator("#copy").inner_text() == "Copied"
    page.evaluate(
        "() => {navigator.clipboard.writeText=()=>Promise.reject(new Error('denied'))}"
    )
    page.locator("#copy").click()
    assert page.locator("#copy").inner_text() == "Selected"
    assert (
        page.evaluate("getSelection().toString()").strip()
        == page.locator("#source code").text_content().strip()
    )


def visit(browser, url, engine, compat, folder, run_axe, inline):
    page = browser.new_page(reduced_motion="reduce", accept_downloads=True)
    page.set_default_timeout(8000)
    requests = []
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on(
        "request",
        lambda r: (
            requests.append(r.url)
            if r.resource_type != "document"
            and urlsplit(r.url).scheme in ("http", "https")
            else None
        ),
    )
    if compat == "instantiate":
        # Small feature probes can pass even if the real module cannot instantiate.
        page.add_init_script("""
            WebAssembly.instantiate=async()=>{ throw new Error('test: module unavailable'); }
        """)
    elif compat:
        page.add_init_script(
            "Object.defineProperty(window,'WebAssembly',{value:undefined})"
        )
    if inline:
        # Deliver the unmodified file from memory, even with networking disabled.
        page.route(
            "**/*",
            lambda r: (
                r.fulfill(
                    path=ROOT / "dist/index.html",
                    content_type="text/html; charset=utf-8",
                )
                if r.request.is_navigation_request()
                else r.abort()
            ),
        )
    page.goto(url)

    def el(selector):
        return page.locator("#" + selector)

    def click(selector):
        el(selector).click()
        assert not errors, errors
        assert not el("progress").is_visible(), selector
        check_layout(page)

    def text(selector):
        return el(selector).inner_text()

    def output():
        return el("detail").locator(".output pre").last.text_content()

    el("score").wait_for()
    assert not errors, errors
    assert text("runtime") == ("JavaScript" if compat else "WebAssembly"), text(
        "runtime"
    )
    if compat:
        assert text("score") == "−$35.50", text("score")
        assert el("language-1").get_attribute("aria-pressed") == "true"
        click("known-1")
        assert text("score") == "−$34.50"
        click("cup")
        click("mode-2")
        assert text("score") == "1 – 2"
        click("tab-1")
        for _ in range(3):
            click("step")
        assert "Readback verified" in text("detail")
        click("rollback")
        assert not requests, requests
        page.close()
        print(engine, "JavaScript fallback and URL preferences passed", flush=True)
        return
    # The unqualified URL opens the database example. Explicit Cup links still work.
    assert text("score") == "−$35.50", repr(text("score"))
    assert el("ledger").get_attribute("aria-pressed") == "true"
    assert json.loads(output())["key"]["pk"] == 0
    click("known-1")
    assert text("score") == "−$34.50"
    click("cup")
    if urlsplit(page.url).scheme in ("http", "https"):
        assert "journey=cup" in page.url
        page.reload()
        el("score").wait_for()
    assert text("score") == "2 – 1", repr(text("score"))
    assert el("pitch").locator("img").count() == 2
    for width in (320, 360, 390, 600, 768, 891, 990, 1120, 1440):
        screen(page, width)
    if run_axe:
        axe(page)
    for index in (0, 1, 2, 3, 4, 5):
        click("pick-" + str(index))
        assert json.loads(output())["key"]["pk"] == index
    click("pick-0")
    click("mode-1")
    assert text("score") == "2 – 1" and "28 of 28" in text("story")
    click("mode-2")
    assert text("score") == "1 – 2" and el("story").locator(".bad").count() == 3
    click("see-proof")
    assert "today.f_end IS NULL" in text("detail") and "API_DRIFT" in text("detail")
    with page.expect_download() as result:
        click("download")
    file = folder / (engine + "-wrong-join.json")
    result.value.save_as(file)
    report = json.loads(file.read_text())
    assert report["answers"]["score"] == [["m42", "harbor", 1], ["m42", "summit", 2]]
    assert report["format"] == "fjell.project/1"
    click("mode-3")
    assert text("score") == "2 – 1" and el("story").locator(".bad").count() == 1
    assert "scorers" in el("story").locator(".bad").text_content()
    if run_axe:
        axe(page)
    screen(page, 320)
    click("mode-1")
    click("inspect-item")
    assert el("tab-0").evaluate("e=>e===document.activeElement")
    for i, token in enumerate(
        (
            '"registration"',
            '"r0_owner1": "harbor"',
            '"children"',
            "GET /appearance/",
            "get_appearance(pk: 0",
            '"fullReplacementRejected": true',
        )
    ):
        click("shape-" + str(i))
        assert token in output(), output()[:250]
    click("tab-1")
    for num in (10, 20, 28):
        click("step")
        assert el("transfer").get_attribute("value") == str(num)
    assert el("step").is_disabled() and "Readback verified" in text("detail")
    click("rollback")
    assert el("rollback").is_disabled() and el("transfer").get_attribute("value") == "0"
    click("tab-2")
    el("limit").select_option("2")
    assert "Mina Solberg" in output()
    click("deny")
    assert "Mina Solberg" not in output()
    click("each")
    click("budget")
    assert json.loads(output()) == {"code": "BUDGET", "calls": 0}
    click("budget")
    assert "Mina Solberg" not in output()
    click("deny")
    assert "Mina Solberg" in output()
    if run_axe:
        axe(page)
    click("tab-3")
    for status in ("applied", "conflict", "applied", "applied"):
        click("next")
        payload = json.loads(output())
        assert payload["receipt"]["status"] == status
        if payload["replayed"]:
            assert payload["journalSize"] == 2
    assert payload["journalSize"] == 3 and payload["receipt"]["revision"] == 3
    click("restart")
    assert json.loads(output())["view"]["fields"]["shirt"] == 7
    click("ledger")
    assert text("score") == "−$35.50"
    click("known-1")
    assert text("score") == "−$34.50"
    click("mode-1")
    assert text("score") == "−$32.00"
    click("mode-2")
    click("known-2")
    assert text("score") == "−$23.00"
    assert json.loads(output())["key"]["pk"] == 1
    assert el("pick-0").count() == 0
    click("reset")
    click("pick-0")
    click("shape-4")
    assert 'get_entry(pk: 0, owner0: "2026-11", owner1: "acct-7")' in output()
    click("tab-2")
    assert "North Pier Books" in output()
    click("deny")
    assert "North Pier Books" not in output()
    screen(page, 1240)
    click("tab-0")
    if run_axe:
        axe(page)
    for i, lang in enumerate(("typescript", "rust", "python")):
        click("language-" + str(i))
        for n, name in enumerate(MENU):
            el("demo").select_option(str(n))
            listing = LISTINGS[name][lang]
            assert listing["source"] == el("source").locator("code").text_content()
            assert listing["head"] in el("source").locator(".outlabel a").get_attribute(
                "href"
            )
            assert text("score") == "−$35.50"
    click("copy")
    assert text("copy") in ("Copied", "Selected")
    exercise_copy(page)
    click("credits")
    assert el("notices").is_visible()
    page.keyboard.press("Escape")
    el("notices").wait_for(state="hidden")
    el("cup").focus()
    page.keyboard.press("Enter")
    assert text("score") == "2 – 1"
    assert not requests, requests
    assert not errors, errors
    page.close()
    print(
        engine,
        "both domains, six representations, offline conflict, rollback, query, Doctor, 18 listings passed",
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--engine", choices=["chromium", "webkit", "firefox"], default="chromium"
    )
    parser.add_argument("--url")
    parser.add_argument("--axe", action="store_true")
    parser.add_argument("--result", type=Path, default=ROOT / "browser-results")
    args = parser.parse_args()
    args.result.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = getattr(pw, args.engine).launch(
            executable_path=os.environ.get("FJELL_BROWSER_" + args.engine.upper())
        )
        try:
            url = args.url or "https://studio.example.invalid/index.html"
            visit(browser, url, args.engine, False, args.result, args.axe, not args.url)
            visit(
                browser,
                url + "?journey=ledger&language=rust",
                args.engine,
                True,
                args.result,
                False,
                not args.url,
            )
            visit(
                browser,
                url + "?journey=ledger&language=rust",
                args.engine,
                "instantiate",
                args.result,
                False,
                not args.url,
            )
        finally:
            browser.close()


if __name__ == "__main__":
    main()
