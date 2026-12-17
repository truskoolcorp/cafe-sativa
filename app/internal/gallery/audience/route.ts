import { randomBytes } from 'node:crypto'
import { readGalleryAudiencePublicConfig, galleryViewerHeaders, galleryAudienceDocument } from '@/lib/events/gallery-close-look-viewer'
import { GALLERY_VIEWER_CLIENT } from '@/lib/events/gallery-close-look-viewer-client'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export async function GET(req:Request){
  const url=new URL(req.url),config=readGalleryAudiencePublicConfig(process.env,url.origin)
  if(!config||url.pathname!=='/internal/gallery/audience'||url.search||url.hash)
    return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
  const nonce=randomBytes(24).toString('base64')
  return new Response(galleryAudienceDocument(nonce,config,GALLERY_VIEWER_CLIENT),{headers:galleryViewerHeaders(nonce,config)})
}
