# DataDome Bypass

Research into how DataDome detects bots, tested on **leboncoin.fr**.

## What this is

I reverse-engineered DataDome's browser tag to see which signals it collects and how it builds the encrypted `jspl` payload.

Based on that analysis, I patched the browser setup to fix the automation signals the script checks for. My working approach gets a valid session through real Chrome with those patches, handles the slider challenge when it appears, and runs on datacenter proxies. That code is not in this repo.

## What is in this repo

The research code for the payload side:

- `tags.instrumented.js`: instrumented copy of the DataDome tag that exposes the signals it collects
- `spy.js`: records those signals and the generated payload
- `generator.js`, `genrator.html`: page that replays signals from `payload.json` and captures the resulting `jspl`
- `server.js`: local server that sends the payload to the cookie endpoint

## Status

Generating a cookie directly from a replayed payload is **not a reliable bypass**. My earlier benchmark for it was wrong, so treat this code as research, not as a working tool.
