import asyncio
import json
import os
import shutil
import time
import sys
import tempfile
import random
import math
from datetime import datetime
from patchright.async_api import async_playwright, Error as PlaywrightError, TimeoutError as PlaywrightTimeoutError

OUTPUT_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "captcha_network.txt")
URL = "https://www.leboncoin.fr/"
CAPTCHA_IFRAME_SELECTOR = 'iframe[src*="captcha-delivery.com"]'
SLIDER_ICON_SELECTOR = ".sliderIcon"
DATADOME_JS_URL = "https://dd.leboncoin.fr/js/"
# Both endpoints answer with {"cookie": "datadome=..."}
DATADOME_COOKIE_URLS = (DATADOME_JS_URL, "https://geo.captcha-delivery.com/captcha/check")
COOKIE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "leboncoin_cookie.txt")
MANUAL_SOLVE_TIMEOUT_S = 300
# The automatic slider drag uses a fixed distance and misses the puzzle gap, so solve by hand by default
AUTO_SLIDER = True

REAL_CHROME_DIR = os.path.expanduser("~/Library/Application Support/Google/Chrome")
# Not copied into the per-run clone: user profiles, caches, crash/metrics data, locks and multi-GB AI models
CLONE_SKIP = {
    "Default", "Guest Profile", "System Profile", "leboncoin",
    "SingletonLock", "SingletonSocket", "SingletonCookie", "RunningChromeVersion",
    "Crashpad", "CrashpadMetrics-active.pma", "CrashpadMetrics.pma", "BrowserMetrics", "DeferredBrowserMetrics",
    "GPUPersistentCache", "GraphiteDawnCache", "ShaderCache", "GrShaderCache", "Local Traces", "Webstore Downloads",
    "OptGuideOnDeviceModel", "OptGuideOnDeviceClassifierModel", "optimization_guide_model_store",
    "screen_ai", "SODA", "SODALanguagePacks", "WasmTtsEngine", "component_crx_cache", "NativeMessagingHosts",
}
# patchright's own launch switches (patchright 1.63, headed). Real Chrome never runs with these; e.g.
# --force-color-profile=srgb makes a P3 MacBook report an sRGB screen. Only the automation-flag one is kept,
# because the debugging pipe would otherwise set navigator.webdriver = true.
PATCHRIGHT_DEFAULT_SWITCHES = [
    "--disable-field-trial-config",
    "--disable-background-networking",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-breakpad",
    "--no-default-browser-check",
    "--disable-dev-shm-usage",
    "--disable-edgeupdater",
    "--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,DialMediaRouteProvider,"
    "GlobalMediaControls,HttpsUpgrades,LensOverlay,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,"
    "BlockOriginHeaderModificationOnRedirect,Translate,AutoDeElevate,OptimizationHints,msForceBrowserSignIn,"
    "msEdgeUpdateLaunchServicesPreferredVersion",
    "--enable-features=CDPScreenshotNewSurface",
    "--disable-hang-monitor",
    "--disable-prompt-on-repost",
    "--disable-renderer-backgrounding",
    "--disable-updater-scheduler",
    "--force-color-profile=srgb",
    "--no-first-run",
    "--password-store=basic",
    "--use-mock-keychain",
    "--no-service-autorun",
    "--export-tagged-pdf",
    "--disable-search-engine-choice-screen",
    "--edge-skip-compat-layer-relaunch",
    "--disable-infobars",
    "--disable-sync",
]


def build_profile_clone():
    """New user-data-dir for this run: real Chrome's shared state (Local State with variations seed,
    WidevineCdm, components) plus a brand-new empty profile. Chrome refuses automation on the real folder."""
    clone_dir = tempfile.mkdtemp(prefix="leboncoin_clone_")
    with open(os.path.join(REAL_CHROME_DIR, "Local State"), encoding="utf-8") as local_state_file:
        local_state = json.load(local_state_file)
    real_profile_dirs = set(local_state.get("profile", {}).get("info_cache", {}))

    for entry in os.listdir(REAL_CHROME_DIR):
        if entry in CLONE_SKIP or entry in real_profile_dirs or entry == "Local State":
            continue
        source = os.path.join(REAL_CHROME_DIR, entry)
        target = os.path.join(clone_dir, entry)
        try:
            if os.path.isdir(source):
                shutil.copytree(source, target, symlinks=True, ignore_dangling_symlinks=True)
            else:
                shutil.copy2(source, target)
        except (OSError, shutil.Error) as copy_error:
            print(f"Skipped {entry}: {copy_error}")

    # Keep variations/os_crypt etc., but forget your own profiles so Chrome opens a fresh "Default" (no profile picker)
    profile_state = local_state.setdefault("profile", {})
    profile_state["info_cache"] = {}
    profile_state["profiles_order"] = []
    profile_state["last_active_profiles"] = []
    profile_state["last_used"] = "Default"
    profile_state["picker_shown"] = False
    with open(os.path.join(clone_dir, "Local State"), "w", encoding="utf-8") as local_state_file:
        json.dump(local_state, local_state_file)
    return clone_dir


def generate_human_path(start_x, start_y, end_x, end_y, num_steps=45):
    """
    Generates a realistic human mouse path with:
    - Ease-in/out acceleration
    - Gaussian noise (hand shake)
    - Micro-corrections (occasional slight backward movement)
    """
    path = []
    for i in range(num_steps):
        t = i / (num_steps - 1) if num_steps > 1 else 1.0

        # Smooth ease-in-out curve (sigmoid-like)
        ease = t * t * (3 - 2 * t)

        x = start_x + (end_x - start_x) * ease
        y = start_y + (end_y - start_y) * ease

        # Add Gaussian noise (hand shake), strongest in the middle of the drag
        noise_amplitude = 2.5 * math.sin(math.pi * t)
        x += random.gauss(0, noise_amplitude)
        y += random.gauss(0, noise_amplitude)

        # Micro-correction: 20% chance to slightly pull back (very human)
        if random.random() < 0.20 and 0.2 < t < 0.85:
            x -= random.uniform(0.5, 2.5)

        path.append((x, y))

    return path


async def inject_basic_stealth(page):
    """Mask basic Playwright indicators that DataDome checks."""
    await page.add_init_script("""
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        window.chrome = {
            runtime: {},
            csi: () => {},
            loadTimes: () => {}
        };
        const originalQuery = window.navigator.permissions.query;
        window.navigator.permissions.query = (parameters) => (
            parameters.name === 'notifications' ?
                Promise.resolve({ state: Notification.permission }) :
                originalQuery(parameters)
        );
    """)


async def find_and_solve_captcha(page, iframe_timeout_ms=30000):
    try:
        await page.wait_for_selector(CAPTCHA_IFRAME_SELECTOR, timeout=iframe_timeout_ms)
    except PlaywrightTimeoutError:
        print("No captcha iframe found on the page.")
        return False

    frame = page.frame_locator(CAPTCHA_IFRAME_SELECTOR)
    slider_icon = frame.locator(SLIDER_ICON_SELECTOR)

    try:
        await slider_icon.wait_for(state="visible", timeout=15000)
    except PlaywrightTimeoutError:
        print("Captcha iframe found, but no slider icon inside it.")
        return False

    box = await slider_icon.bounding_box()
    if not box:
        print("Could not get bounding box for slider icon.")
        return False

    start_x = box["x"] + box["width"] / 2
    start_y = box["y"] + box["height"] / 2

    # 1. Approach: Move to a random starting point outside the iframe first
    rand_start_x = random.randint(50, 250)
    rand_start_y = random.randint(50, 250)
    await page.mouse.move(rand_start_x, rand_start_y)
    await asyncio.sleep(random.uniform(0.6, 1.5))  # Human hesitation

    # Move towards the slider using a natural curve
    approach_path = generate_human_path(rand_start_x, rand_start_y, start_x, start_y, num_steps=30)
    for x, y in approach_path:
        await page.mouse.move(x, y)
        await asyncio.sleep(random.uniform(0.005, 0.015))

    # 2. Grab: Pause briefly before clicking (human reaction time)
    await asyncio.sleep(random.uniform(0.15, 0.35))
    await page.mouse.down()
    await asyncio.sleep(random.uniform(0.05, 0.12))  # Delay between down and start of drag

    # 3. Calculate dynamic slide distance
    slide_distance = 280  # Fallback default
    try:
        # Try to find the actual track to get precise width
        track = frame.locator(".slider-container, .track, .slider-bg, .dd-captcha-slider-track, .captcha-slider").first
        track_box = await track.bounding_box(timeout=2000)
        if track_box and track_box["width"] > 100:
            slide_distance = track_box["width"] - box["width"] - 15
            print(f"Dynamically calculated slide distance: {slide_distance}px")
    except Exception:
        print(f"Could not find track width, using fallback distance: {slide_distance}px")

    # Add slight randomization to the final target (humans don't hit the exact pixel every time)
    target_x = start_x + slide_distance + random.randint(-3, 5)
    target_y = start_y + random.randint(-2, 2)

    # 4. Drag: Execute the human-like path
    drag_path = generate_human_path(start_x, start_y, target_x, target_y, num_steps=50)

    for i, (x, y) in enumerate(drag_path):
        await page.mouse.move(x, y)

        # Variable speed: slower at start/end, faster in middle, with random stutters
        t = i / len(drag_path)
        if t < 0.15 or t > 0.85:
            delay = random.uniform(0.015, 0.035)  # Slower at edges
        else:
            delay = random.uniform(0.008, 0.018)  # Faster in middle

        # Random micro-stutter (15% chance to pause briefly, simulating friction)
        if random.random() < 0.15:
            delay += random.uniform(0.02, 0.05)

        await asyncio.sleep(delay)

    # 5. Release and move away (critical human signal)
    await page.mouse.up()
    await asyncio.sleep(random.uniform(0.1, 0.25))

    # Move mouse away to a random location after solving
    away_x = target_x + random.randint(30, 80)
    away_y = target_y + random.randint(-40, 40)
    await page.mouse.move(away_x, away_y)

    print("Slider interaction complete. Monitoring for success/failure...")
    return True


def read_post_data(request):
    post_data_buffer = request.post_data_buffer
    if post_data_buffer is None:
        return None
    return post_data_buffer.decode("utf-8", errors="replace")


def save_to_file(data):
    with open(OUTPUT_FILE, "a", encoding="utf-8") as f:
        f.write("\n" + "=" * 100 + "\n")
        f.write(data)
        f.write("\n")


async def is_real_page(page):
    try:
        return await page.evaluate(
            """() => !!document.querySelector('script#__NEXT_DATA__')
                     && !document.querySelector('iframe[src*="captcha-delivery.com"]')"""
        )
    except Exception:
        # The page navigates right after a solved captcha, which interrupts evaluate
        return False


async def wait_for_real_page(page):
    """Wait until the real leboncoin page is shown, giving the user time to solve a captcha by hand."""
    told_user = False
    for _ in range(MANUAL_SOLVE_TIMEOUT_S):
        if await is_real_page(page):
            return True
        if not told_user and await page.locator(CAPTCHA_IFRAME_SELECTOR).count():
            print(f"Captcha shown: solve it by hand in the Chrome window (waiting up to {MANUAL_SOLVE_TIMEOUT_S}s)...")
            told_user = True
        await asyncio.sleep(1)
    return False


async def build_cookie_header(context):
    leboncoin_cookies = await context.cookies("https://www.leboncoin.fr")
    return "; ".join(f"{cookie['name']}={cookie['value']}" for cookie in leboncoin_cookies)


async def save_cookie_file(context):
    cookie_header = await build_cookie_header(context)
    with open(COOKIE_FILE, "w", encoding="utf-8") as cookie_file:
        cookie_file.write(cookie_header)
    return cookie_header


async def launch_chrome(playwright, profile_dir):
    return await playwright.chromium.launch_persistent_context(
        user_data_dir=profile_dir,
        channel="chrome",  # Use real Chrome, not Chromium
        headless=False,  # headless sends "HeadlessChrome" and DataDome hard-blocks it (t=bv, no slider)
        no_viewport=True,
        chromium_sandbox=True,  # otherwise patchright adds --no-sandbox
        ignore_default_args=PATCHRIGHT_DEFAULT_SWITCHES,
    )


async def make_fullscreen(context, page):
    """macOS Chrome ignores --start-fullscreen under automation; set the window state instead (browser-level, page untouched)."""
    cdp_session = await context.new_cdp_session(page)
    window = await cdp_session.send("Browser.getWindowForTarget")
    await cdp_session.send("Browser.setWindowBounds", {"windowId": window["windowId"], "bounds": {"windowState": "fullscreen"}})
    await cdp_session.detach()
    # macOS full-screen animation
    await asyncio.sleep(1.5)


async def check_fingerprint(test_page_url):
    """Open a local detection page instead of leboncoin, to check the browser before spending a visit."""
    profile_dir = build_profile_clone()
    try:
        async with async_playwright() as p:
            context = await launch_chrome(p, profile_dir)
            page = context.pages[0] if context.pages else await context.new_page()
            await make_fullscreen(context, page)
            await page.goto(test_page_url)
            await page.wait_for_function("document.title === 'done'", timeout=15000)
            print(await page.inner_text("#o"))
            await context.close()
    finally:
        shutil.rmtree(profile_dir, ignore_errors=True)


async def main():
    # New profile every run, built on real Chrome's shared state
    profile_dir = build_profile_clone()
    print("Profile dir:", profile_dir)

    async with async_playwright() as p:
        context = await launch_chrome(p, profile_dir)

        page = context.pages[0] if context.pages else await context.new_page()
        await make_fullscreen(context, page)

        requests = {}
        slider_solved = asyncio.Event()

        # --- RESTORED FULL RESPONSE HANDLING ---
        async def log_request(request):
            requests[request] = {
                "timestamp": datetime.now().isoformat(),
                "request": {
                    "method": request.method,
                    "url": request.url,
                    "headers": await request.all_headers(),
                    "post_data": read_post_data(request),
                }
            }

        async def log_response(response):
            data = requests.get(response.request)

            if not data:
                data = {
                    "timestamp": datetime.now().isoformat(),
                    "request": {
                        "method": response.request.method,
                        "url": response.request.url,
                        "headers": await response.request.all_headers(),
                        "post_data": read_post_data(response.request),
                    }
                }

            # Response information
            response_data = {
                "status": response.status,
                "status_text": response.status_text,
                "headers": await response.all_headers(),
            }

            # Try to capture response body
            try:
                body = await response.body()

                try:
                    body_text = body.decode("utf-8", errors="replace")
                except Exception:
                    body_text = str(body)

                response_data["body"] = body_text

            except Exception as e:
                response_data["body_error"] = str(e)

            data["response"] = response_data

            output = json.dumps(data, indent=2, ensure_ascii=False)

            save_to_file(output)

            if response.url.startswith(DATADOME_COOKIE_URLS) and '"cookie"' in response_data.get("body", ""):
                cookie_header = await save_cookie_file(context)
                datadome_value = next((part for part in cookie_header.split("; ") if part.startswith("datadome=")), "datadome=?")
                print(f"{datetime.now():%H:%M:%S} new cookie from {response.url.split('?')[0]} -> {datadome_value[:40]}...")

            if response.url.startswith(DATADOME_JS_URL):
                slider_stage = "AFTER SLIDER" if slider_solved.is_set() else "BEFORE SLIDER"
                print("\n" + "=" * 40 + f" DATADOME /js/ RESPONSE ({slider_stage}) " + "=" * 40)
                print(json.dumps(response_data, indent=2, ensure_ascii=False))
        # ---------------------------------------

        # Requests still in flight when Chrome closes raise "Target ... has been closed"; nothing left to log then
        async def handle_request(request):
            try:
                await log_request(request)
            except PlaywrightError:
                pass

        async def handle_response(response):
            try:
                await log_response(response)
            except PlaywrightError:
                pass

        page.on("request", handle_request)
        page.on("response", handle_response)

        print("Opening:", URL)
        await page.goto(URL, wait_until="domcontentloaded", timeout=120000)

        if AUTO_SLIDER and await find_and_solve_captcha(page):
            slider_solved.set()

        if not await wait_for_real_page(page):
            print(f"leboncoin did not load within {MANUAL_SOLVE_TIMEOUT_S}s, no cookie saved.")
            await context.close()
            return

        cookie_header = await save_cookie_file(context)
        print(f"\nleboncoin loaded. Cookie saved to {COOKIE_FILE}")
        print(f"{cookie_header[:120]}...")

        # Keep the browser open and keep refreshing the cookie file from DataDome's cookie responses
        browser_closed = asyncio.Event()
        context.on("close", lambda _: browser_closed.set())
        print("Monitoring DataDome cookie responses (Ctrl+C or close Chrome to stop)...")
        try:
            await browser_closed.wait()
        finally:
            page.remove_listener("request", handle_request)
            page.remove_listener("response", handle_response)
            if not browser_closed.is_set():
                await context.close()


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--check":
        # e.g. --check file:///path/to/detect.html : test the fingerprint locally without visiting leboncoin
        asyncio.run(check_fingerprint(sys.argv[2]))
    else:
        try:
            asyncio.run(main())
        except KeyboardInterrupt:
            print("\nStopped. Last cookie is in", COOKIE_FILE)
        finally:
            # Chrome can still be flushing files right after closing, which leaves a half-deleted clone
            time.sleep(2)
            for leftover in os.listdir(tempfile.gettempdir()):
                if leftover.startswith("leboncoin_clone_"):
                    shutil.rmtree(os.path.join(tempfile.gettempdir(), leftover), ignore_errors=True)
