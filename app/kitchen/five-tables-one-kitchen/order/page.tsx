import Link from 'next/link'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { commerceConfig, downloadable, PATH, UUID } from '@/lib/cookbook/policy'
import { cookbookRequestUrl } from '@/lib/cookbook/request-url'
import { db, type Order } from '@/lib/cookbook/server'

export const dynamic='force-dynamic'
export const metadata:Metadata={title:'Your Kitchen cookbook',robots:{index:false,follow:false}}
export default async function OrderPage({searchParams}:{searchParams:{id?:string|string[]}}) {
  const c=commerceConfig(process.env,cookbookRequestUrl())
  const id=typeof searchParams.id==='string' && UUID.test(searchParams.id) ? searchParams.id : null
  let order:Order|null=null, signIn=false
  if(c && (searchParams.id===undefined||id)) {
    try {
      const {data:{user},error}=await createClient().auth.getUser()
      if(!error&&user){
        let q=db().from('cookbook_orders').select('*').eq('buyer_id',user.id).eq('merchant_id',c.merchant).eq('livemode',c.live)
        if(id) q=q.eq('id',id)
        else q=q.in('state',['paid','refunded','pending']).order('created_at',{ascending:false}).limit(1)
        const result=await q.maybeSingle()
        if(!result.error) order=result.data as Order|null
      }else signIn=true
    }catch{}
  }
  const link=PATH+'/order'+(id?'?id='+encodeURIComponent(id):'')
  const download=order&&c&&downloadable(order,order.buyer_id,c.merchant,c.live)
  return <main className="mx-auto max-w-2xl px-4 pb-20 pt-24 sm:px-6">
    <p className="text-xs font-semibold uppercase tracking-widest text-primary">The Kitchen</p>
    <h1 className="mt-3 font-heading text-4xl font-bold">Your cookbook</h1>
    {download && order ? <><p className="mt-4">Your copy is ready.</p><a className="mt-5 inline-flex rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground" href={'/api/cookbook/download?id='+encodeURIComponent(order.id)}>Download PDF</a></>
    : order?.state==='pending' ? <p className="mt-4">Your order isn’t confirmed yet. If you just paid, wait a moment and <a className="font-semibold text-primary underline" href={link}>check again</a>. Don’t pay twice.</p>
    : order?.state==='refunded' ? <p className="mt-4">This order was refunded. The download is no longer available.</p>
    : signIn ? <Link className="mt-4 inline-flex text-primary underline" href={'/auth/signin?next='+encodeURIComponent(link)}>Sign in to find your cookbook</Link>
    : <p className="mt-4">No cookbook download is available for this order.</p>}
    <Link href={PATH} className="mt-8 block text-sm font-semibold text-primary hover:underline">Back to the cookbook preview</Link>
  </main>
}
