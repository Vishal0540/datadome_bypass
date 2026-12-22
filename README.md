# DataDome Bypass

Research into how DataDome detects bots, tested on **leboncoin.fr**.

I analysed DataDome's script to see which signals it collects, then patched the browser setup based on what it checks.

## How it works: `datadome_captcha_solver.py`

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

## Status

This is ongoing research. An earlier version tried to generate cookies directly from a replayed payload. It was not reliable, so I removed it.
