// Shows one client photo. The long random id in the address is what keeps it private.
export async function onRequestGet({ params, env }) {
  const none = () => new Response('Not found', { status: 404 });
  if (!env.LEADS || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(params.id) || !/^([1-9]|10)$/.test(params.n)) return none();
  const o = await env.LEADS.get(`leads/${params.id}/${params.n}`);
  if (!o) return none();
  const type = o.httpMetadata?.contentType || 'application/octet-stream';
  const ext = type.split('/')[1];
  return new Response(o.body, { headers: {
    'Content-Type': type,
    'Content-Disposition': `${type === 'image/heic' ? 'attachment' : 'inline'}; filename="photo-${params.n}.${ext}"`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
    'Cache-Control': 'private, max-age=3600',
    'X-Robots-Tag': 'noindex',
    'Referrer-Policy': 'no-referrer',
  } });
}
