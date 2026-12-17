import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { readGalleryAudiencePublicConfig } from '@/lib/events/gallery-close-look-viewer'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export async function GET(req:Request){
  const url=new URL(req.url),config=readGalleryAudiencePublicConfig(process.env,url.origin)
  const held=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
  if(!config||url.pathname!=='/internal/gallery/audience/sdk'||url.search)return held()
  try{
    // Exact package version locked in package.json. No remote script, SSR
    // root layout tracker or user-supplied file path.
    const js=await readFile(path.join(process.cwd(),'node_modules','livekit-client','dist','livekit-client.umd.js'),'utf8')
    return new Response(js,{headers:{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','X-Robots-Tag':'noindex, noarchive'}})
  }catch{return held()}
}
