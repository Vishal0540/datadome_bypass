# DataDome Bypass

A tool to bypass DataDome bot protection, specifically designed for scraping **leboncoin.fr**. This project demonstrates how to generate valid DataDome cookies programmatically by intercepting browser fingerprinting signals.

## 📋 Overview

 This project reverse-engineers the DataDome tracking mechanism to generate valid authentication tokens (`jspl` payload) and obtain session cookies that allow automated requests to pass through the protection.

2. **Payload Generation:**
   - Fetches signal data from `payload.json` (or a custom JSON file via URL params).
   - Resets the DataDome spy buffer using `window.__ddSpyReset()`.
   - Injects the custom signals into `window.__ddSpy.signal()`.
   - Triggers `window.__ddSpy.tracker.collect()` to force DataDome to generate a new `jspl`.
3. **Event Listening:** Listens for the `payload` event on the spy bus to capture the generated `jspl`.
4. **Cookie Request:** When the user clicks "Get Cookie," it formats the `jspl` into a URL-encoded form body and sends it to the local server's `/api/cookie` endpoint.



