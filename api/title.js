// GET /api/title?url=… → { title } — the page's og:title or <title>, for pasted links in notes.
// Public pages only: http(s), no local or private addresses, 6 s timeout, first 300 KB.
import { lookup } from 'node:dns/promises'
import net from 'node:net'

const privateIP = ip => {
  if (net.isIPv6(ip)) return /^(::1?$|f[cd]|fe[89ab]|::ffff:(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.))/i.test(ip)
  return /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip)
}
const decode = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800')
  try {
    let u = new URL(String(req.query.url || ''))
    for (let hop = 0; hop < 4; hop++) {
      if (!/^https?:$/.test(u.protocol)) return res.status(400).json({ title: null })
      const { address } = await lookup(u.hostname)
      if (privateIP(address)) return res.status(400).json({ title: null })
      const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(6000),
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; TrackU link preview)', accept: 'text/html' } })
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u); continue }
      if (!r.ok || !/html/i.test(r.headers.get('content-type') || '')) return res.json({ title: null })
      const reader = r.body.getReader(); let html = '', size = 0
      while (size < 300_000) { const { done, value } = await reader.read(); if (done) break; size += value.length; html += new TextDecoder().decode(value) }
      reader.cancel().catch(() => {})
      const m = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)
        || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title/i)
        || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
      const title = m ? decode(m[1]).replace(/\s+/g, ' ').trim() : ''
      return res.json({ title: title || null })
    }
    res.json({ title: null })
  } catch { res.json({ title: null }) }
}
