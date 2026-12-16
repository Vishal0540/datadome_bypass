document.addEventListener('DOMContentLoaded', () => {
    const generateBtn = document.getElementById('generateBtn');
    const cookieBtn = document.getElementById('cookieBtn');
    const resultsDiv = document.getElementById('results');
    const jsplOutput = document.getElementById('jsplOutput');
    const cookieResultsDiv = document.getElementById('cookieResults');
    const cookieOutput = document.getElementById('cookieOutput');
    const errorContainer = document.getElementById('errorContainer');
    
    // Store the generated jspl for cookie generation
    let currentJspl = null;
    
    // Load JSON from a static file: ?json=<path> (default: payload.json)
    const jsonPath = new URLSearchParams(location.search).get('json') || 'payload.json';
    
    generateBtn.addEventListener('click', async () => {
         let customJson;
         
         // Clear previous errors
         errorContainer.style.display = 'none';
         errorContainer.textContent = '';
         
         // 1. Fetch and parse the JSON file
         try {
             const r = await fetch(jsonPath, { cache: 'no-store' });
             if (!r.ok) throw new Error(`HTTP ${r.status}`);
             customJson = JSON.parse(await r.text());
             // Dashboard export file: use only its latestSignals map
             if (customJson.latestSignals && typeof customJson.latestSignals === 'object') {
                 customJson = customJson.latestSignals;
             }
         } catch (e) {
             alert(`Could not load ${jsonPath}: ${e.message}`);
             return;
         }
         
         if (!window.__ddSpy || !window.__ddSpy.signal) {
             alert('DataDome spy is not initialized. Ensure scripts are loaded correctly.');
             return;
         }
         
         // 2. RESET THE BUFFER (Crucial Step)
         if (typeof window.__ddSpyReset === 'function') {
             window.__ddSpyReset();
         } else {
             alert('Reset function not found. Did you run "node build-instrumented.mjs"?');
             return;
         }
         
         // 3. Inject custom JSON into the now-empty signal buffer
         for (const [key, value] of Object.entries(customJson)) {
             let valToInject = value;
             if (typeof value === 'object' && value !== null) {
                 valToInject = JSON.stringify(value);
             }
             window.__ddSpy.signal(key, valToInject);
         }
         
         // 4. Listen for the payload event to catch the generated jspl
         const handlePayload = (event) => {
             const payload = event.detail;
             if (payload.jsType === 'le') {
                 window.__ddSpy.bus.removeEventListener('payload', handlePayload);
                 const match = payload.body.match(/jspl=([^&]+)/);
                 const jspl = match ? decodeURIComponent(match[1]) : 'Not found in payload';
                 
                 currentJspl = jspl;
                 jsplOutput.textContent = jspl;
                 
                 // THIS IS THE KEY LINE - Show the cookie button
                 cookieBtn.style.display = 'inline-block';
                 
                 // Send the jspl to the local server
                 fetch('/api/jspl', {
                     method: 'POST',
                     headers: { 'Content-Type': 'application/json' },
                     body: JSON.stringify({ jspl }),
                 })
                     .then(r => r.json())
                     .then(data => console.log('[api/jspl]', data))
                     .catch(e => console.error('[api/jspl] failed:', e));
                     
                 resultsDiv.classList.add('visible');
             }
         };
         
         window.__ddSpy.bus.addEventListener('payload', handlePayload);
         
         // 5. Force the tag to build and "send" the report immediately
         if (window.__ddSpy.tracker && typeof window.__ddSpy.tracker.collect === 'function') {
             window.__ddSpy.tracker.collect(); 
         } else {
             alert('The DataDome tracker is not initialized yet. Please wait a second and try again.');
         }
    });
    
    // Cookie generation button handler
    cookieBtn.addEventListener('click', async () => {
        if (!currentJspl) {
            alert('No jspl available. Please generate jspl first.');
            return;
        }
        
        errorContainer.style.display = 'none';
        errorContainer.textContent = '';
        cookieResultsDiv.classList.remove('visible');
        
        try {
            const formData = new URLSearchParams();
            formData.append('jspl', currentJspl);
            formData.append('eventCounters', '[]');
            formData.append('jsType', 'ch');
            formData.append('cid', 'klpj0OYW1OhWUR7t1H4mYgfdxbwn776bOdjQ60DkY~BWxVeC35J8JWuRaEuQwil1vE7PXS4lKiMETawUIrLYu9IUBUA~~v4uhtk5aljH8TXF0pAlixy4MOmuGxe9wLyS');
            formData.append('ddk', '05B30BD9055986BD2EE8F5A199D973');
            formData.append('Referer', 'https%253A%252F%252Fwww.leboncoin.fr%252Fad%252Fvetements%252F3330394972');
            formData.append('request', '%252Fad%252Fvetements%252F3330394972');
            formData.append('responsePage', 'origin');
            formData.append('ddv', '5.13.1');
            
            const response = await fetch('/api/cookie', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: formData.toString(),
            });
            
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }
            
            const result = await response.json();
            
            if (result.error) {
                throw new Error(result.error);
            }
            
            cookieOutput.textContent = JSON.stringify(result, null, 2);
            cookieResultsDiv.classList.add('visible');
            
        } catch (e) {
            errorContainer.textContent = `Error generating cookie: ${e.message}`;
            errorContainer.style.display = 'block';
            console.error('Cookie generation failed:', e);
        }
    });
    });