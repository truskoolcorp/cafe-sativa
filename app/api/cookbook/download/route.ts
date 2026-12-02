import { createClient } from '@/lib/supabase/server'
import { db, readPdf, type Order } from '@/lib/cookbook/server'
import { commerceConfig, downloadable, NO_STORE, UUID } from '@/lib/cookbook/policy'

export const runtime='nodejs'
export const dynamic='force-dynamic'
const deny=(status=404)=>new Response(null,{status,headers:NO_STORE})

export async function GET(request:Request) {
  const c=commerceConfig(process.env,request.url)
  if(!c) return deny()
  const id=new URL(request.url).searchParams.get('id')
  if(!id||!UUID.test(id)) return deny()
  try {
    const {data:{user},error}=await createClient().auth.getUser()
    if(error||!user) return deny()
    const admin=db()
    const load=()=>admin.from('cookbook_orders').select('*').eq('id',id).eq('buyer_id',user.id).maybeSingle()
    const first=await load(), o=first.data as Order|null
    if(first.error||!o||!downloadable(o,user.id,c.merchant,c.live)) return deny()
    const bytes=await readPdf(admin,o.pdf_sha256)
    if(!bytes) return deny(503)
    const final=await load(), current=final.data as Order|null
    if(final.error||!current||current.pdf_sha256!==o.pdf_sha256||current.edition!==o.edition||
      !downloadable(current,user.id,c.merchant,c.live)) return deny()
    return new Response(Buffer.from(bytes),{headers:{...NO_STORE,
      'Content-Length':String(bytes.length),'Content-Type':'application/pdf',
      'Content-Disposition':'attachment; filename="'+(c.live?'five-tables-one-kitchen.pdf':'cookbook-test-fixture.pdf')+'"',
      'Cross-Origin-Resource-Policy':'same-origin'}})
  }catch{return deny(503)}
}
