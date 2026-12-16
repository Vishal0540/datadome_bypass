// Local server: serves this folder + API routes.
// Run: node server.js   ->  http://localhost:8765/genrator.html
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const PORT = process.env.PORT || 8765;
const HOST = process.env.HOST || '0.0.0.0'; // Was '127.0.0.1'
const ROOT = __dirname;
const TYPES = {
'.html': 'text/html; charset=utf-8',
'.js': 'text/javascript; charset=utf-8',
'.mjs': 'text/javascript; charset=utf-8',
'.json': 'application/json; charset=utf-8',
'.css': 'text/css; charset=utf-8',
'.txt': 'text/plain; charset=utf-8',
};
function sendJson(res, status, data) {
res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
res.end(JSON.stringify(data));
}
function readBody(req) {
return new Promise((resolve, reject) => {
let data = '';
req.on('data', c => { data += c; });
req.on('end', () => {
if (!data) return resolve({});
try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
});
req.on('error', reject);
});
}
function readBodyRaw(req) {
return new Promise((resolve, reject) => {
let data = '';
req.on('data', c => { data += c; });
req.on('end', () => resolve(data));
req.on('error', reject);
});
}
// ---- API routes: add your network calls here ----
const routes = {
// Health check
'GET /api/ping': async () => ({ ok: true, time: new Date().toISOString() }),
// The page posts the generated jspl here. Put your outgoing call inside.
'POST /api/jspl': async (req) => {
    const body = await readBody(req);
    console.log('[api/jspl] received jspl, length', (body.jspl || '').length);
    return { ok: true, received: (body.jspl || '').length };
},
// Generate cookie from leboncoin DataDome endpoint
'POST /api/cookie': async (req) => {
    const bodyRaw = await readBodyRaw(req);
    console.log('[api/cookie] received request, length:', bodyRaw.length);
    
    try {
        const response = await fetch('https://dd.leboncoin.fr/js/', {
            method: 'POST',
            headers: {
                'Host': 'dd.leboncoin.fr',
                'accept': '*/*',
                'accept-language': 'en-US,en;q=0.9',
                'content-type': 'application/x-www-form-urlencoded',
                'origin': 'https://www.leboncoin.fr',
                'priority': 'u=1, i',
                'referer': 'https://www.leboncoin.fr/ad/vetements/3330394972',
                'sec-ch-ua': '"Chromium";v="158", "Not.A/Brand";v="24", "Google Chrome";v="158"',
                'sec-ch-ua-mobile': '?0',
                'sec-ch-ua-platform': '"macOS"',
                'sec-fetch-dest': 'empty',
                'sec-fetch-mode': 'cors',
                'sec-fetch-site': 'same-site',
                'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
            },
            body: bodyRaw,
        });
        
        const cookies = [];
        response.headers.forEach((value, name) => {
            if (name.toLowerCase() === 'set-cookie') {
                cookies.push(value);
            }
        });
        
        const responseBody = await response.text();
        
        console.log('[api/cookie] response status:', response.status);
        console.log('[api/cookie] cookies received:', cookies.length);
        
        return {
            ok: true,
            status: response.status,
            cookies: cookies,
            body: responseBody,
        };
        
    } catch (e) {
        console.error('[api/cookie] error:', e);
        return {
            ok: false,
            error: e.message,
        };
    }
},
// Fetch one page of BMW listings from leboncoin, using the cookie the user pastes in the UI.
// Port of fetch_page_ads() in leboncoin-scraper/leboncoin_bmw_scraper.py
'POST /api/bmw-page1': async (req) => {
    const body = await readBody(req);
    const cookie = (body.cookie || '').trim();
    const page = Number(body.page) || 1;
    if (!cookie) return { ok: false, error: 'cookie is required' };

    const bmwHeaders = (referer) => ({
        'accept': '*/*',
        'accept-language': 'en-US,en;q=0.9',
        'x-nextjs-data': '1',
        'referer': referer,
        'cookie': cookie,
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
    });
    const listingUrl = `https://www.leboncoin.fr/c/voitures/${BMW_BRAND_FILTER}`;
    const pageUrl = (buildId) =>
        `https://www.leboncoin.fr/_next/data/${buildId}/c/voitures/${BMW_BRAND_FILTER_ENCODED}/p-${page}.json` +
        `?category=voitures&attpage=${BMW_BRAND_FILTER_ENCODED}&attpage=p-${page}`;

    let response = await fetch(pageUrl(bmwBuildId), { headers: bmwHeaders(`${listingUrl}/p-${Math.max(page - 1, 1)}`) });
    if (response.status === 404) {
        // Next.js build id changed on a leboncoin deploy: read the new one from the listing HTML
        const html = await (await fetch(listingUrl, { headers: bmwHeaders(listingUrl) })).text();
        const match = html.match(/"buildId":"([^"]+)"/);
        if (!match) return { ok: false, status: 404, error: 'could not find buildId (cookie probably expired)' };
        bmwBuildId = match[1];
        console.log('[api/bmw-page1] refreshed buildId:', bmwBuildId);
        response = await fetch(pageUrl(bmwBuildId), { headers: bmwHeaders(`${listingUrl}/p-${Math.max(page - 1, 1)}`) });
    }
    if (response.status === 403) return { ok: false, status: 403, error: 'Blocked by DataDome: get a fresh cookie and try again' };
    if (!response.ok) return { ok: false, status: response.status, error: `leboncoin returned HTTP ${response.status}` };

    const data = await response.json();
    const ads = data.pageProps.searchData.ads.map(ad => {
        const attrs = Object.fromEntries((ad.attributes || []).map(a => [a.key, a.value_label]));
        return {
            adId: ad.list_id,
            title: ad.subject,
            price: ad.price ? ad.price[0] : null,
            city: ad.location && ad.location.city,
            model: attrs.u_car_model || null,
            year: attrs.regdate || null,
            mileage: attrs.mileage || null,
            fuel: attrs.fuel || null,
            gearbox: attrs.gearbox || null,
            url: ad.url,
        };
    });
    console.log(`[api/bmw-page1] page ${page}: ${ads.length} ads`);
    return { ok: true, status: response.status, page, count: ads.length, ads };
},
};

// BMW listing settings (same as leboncoin_bmw_scraper.py)
const BMW_BRAND_FILTER = 'u_car_brand:BMW';
const BMW_BRAND_FILTER_ENCODED = 'u_car_brand%3ABMW';
let bmwBuildId = 'F2Oo7SXACa2eNN4KBJV9I';

// ---- static files ----
function serveStatic(req, res) {
const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
const filePath = path.join(ROOT, urlPath === '/' ? 'genrator.html' : urlPath);
if (!filePath.startsWith(ROOT + path.sep)) return sendJson(res, 403, { error: 'forbidden' });
fs.readFile(filePath, (err, data) => {
if (err) return sendJson(res, 404, { error: 'not found' });
res.writeHead(200, {
'Content-Type': TYPES[path.extname(filePath)] || 'application/octet-stream',
'Cache-Control': 'no-store',
});
res.end(data);
});
}
http.createServer(async (req, res) => {
const key = `${req.method} ${new URL(req.url, 'http://x').pathname}`;
const handler = routes[key];
if (handler) {
try {
sendJson(res, 200, await handler(req, res));
} catch (e) {
console.error(`[${key}]`, e);
sendJson(res, 500, { error: e.message });
}
return;
}
if (req.method === 'GET') return serveStatic(req, res);
sendJson(res, 404, { error: 'not found' });
}).listen(PORT, HOST, () => {
console.log(`Server on http://localhost:${PORT}/genrator.html`);
});
