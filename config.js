/* LeakedWiki.site — deployment config.
 *
 * Local use (start.bat / python server.py): leave apiBase empty.
 * GitHub Pages + a hosted scan API (python server.py --public-scan):
 * set apiBase to your API origin, e.g. 'https://api.leakedwiki.site'.
 * Notes then stay in the browser (localStorage) while nickname/phone scans
 * are sent to that API.
 */
window.LEAKEDWIKI = Object.assign({ apiBase: '' }, window.LEAKEDWIKI || {});
