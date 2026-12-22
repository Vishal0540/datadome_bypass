# DataDome Bypass

Research into how DataDome detects bots, tested on **leboncoin.fr**.

I analysed DataDome's script to see which signals it collects, then patched the browser setup based on what it checks.

## Working approach: `datadome_captcha_solver.py`

1. Starts real Chrome with a fresh profile on every run, using patchright.
2. Removes the launch switches and browser signals that give automation away.
3. If the slider challenge appears, tries to complete it. The drag distance is estimated, so it can miss. In that case you have 5 minutes to solve it by hand in the open window.
4. Once the real page loads, saves the session cookie to `leboncoin_cookie.txt` and keeps it updated while Chrome stays open.

I run this on datacenter proxies. Proxy setup is not included in the script.

### Run it

Needs macOS, Google Chrome and Python 3.

```shell
pip install -r requirements.txt
python datadome_captcha_solver.py
```

It also writes all network traffic to `captcha_network.txt`. That file and the cookie file contain live session data, so don't share them.

## Research code: payload analysis

- `tags.instrumented.js`: instrumented copy of the DataDome tag that exposes the signals it collects
- `spy.js`: records those signals and the generated `jspl` payload
- `generator.js`, `genrator.html`: page that replays signals from `payload.json` and captures the resulting `jspl`
- `server.js`: local server that sends the payload to the cookie endpoint

Generating a cookie directly from a replayed payload is **not a reliable bypass**. My earlier benchmark for it was wrong, so treat this part as research only.
