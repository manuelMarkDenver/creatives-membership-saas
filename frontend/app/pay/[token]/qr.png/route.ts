import { NextRequest } from 'next/server'
import { toBuffer } from 'qrcode'

/**
 * The QR of this invoice's pay page, for emails and the page itself. It only turns the address into
 * a picture and looks nothing up, so it works while the server sleeps.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[0-9a-f]{64}$/.test(token)) return new Response('Not found', { status: 404 })
  const host = request.headers.get('host') ?? request.nextUrl.host
  const protocol = request.headers.get('x-forwarded-proto')?.split(',')[0] ?? request.nextUrl.protocol.replace(':', '')
  const png = await toBuffer(`${protocol}://${host}/pay/${token}`, { width: 480, margin: 2 })
  return new Response(new Uint8Array(png), {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' },
  })
}
