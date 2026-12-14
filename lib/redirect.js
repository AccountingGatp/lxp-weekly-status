// Send the browser back to the app with a short status the page can show.
export function backToApp(res, params) {
  const q = new URLSearchParams(
    Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v).slice(0, 300)])),
  );
  res.writeHead(302, { Location: `/?${q}`, 'Cache-Control': 'no-store' }).end();
}
