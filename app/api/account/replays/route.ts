import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifiedMusicBytes } from '@/lib/content/music-release-server'
import { approvedRelease } from '@/lib/content/music-release-contract'
import { isExistingAhnikaArchive, readStageReplayApprovals, stageReplayAsset, stageReplayDue, stageReplayEventMatches, stageReplayMatches, STAGE_REPLAY_BUCKET, STAGE_REPLAY_COLUMNS } from '@/lib/content/stage-replay'
import { assertStageAsAiredSource, readStageAsAiredReceipts, readStageReplayEvent } from '@/lib/content/stage-replay-server'
import { loungeMembershipTier } from '@/lib/lounge-membership'
import { vipReplayId } from '@/lib/events/vip-replay-selection'

export const dynamic = 'force-dynamic'
const noStore = {'Cache-Control':'private, no-store'}
export async function GET(req:NextRequest) {
  const auth = createClient()
  const {data:{user}} = await auth.auth.getUser()
  if(!user)return NextResponse.json({error:'Sign in required'},{status:401,headers:noStore})
  const {data:member,error:memberError}=await auth.from('members_v').select('tier,status,is_admin,current_period_end').eq('id',user.id).maybeSingle()
  if(memberError)return NextResponse.json({error:'Membership could not be checked'},{status:503,headers:noStore})
  const entitled = loungeMembershipTier(member)==='vip' || member?.is_admin===true || user.app_metadata?.cafe_sativa_admin===true
  if(!entitled)return NextResponse.json({entitled:false,items:[]},{headers:noStore})
  const play=req.nextUrl.searchParams.get('play')
  const id=vipReplayId(play)
  if(play!==null && !id)return NextResponse.json({error:'Invalid replay'},{status:400,headers:noStore})
  const show=vipReplayId(req.nextUrl.searchParams.get('show'))
  const db=createAdminClient()
  const now=new Date().toISOString()
  const released=()=>db.from('cs_vip_recordings').select(STAGE_REPLAY_COLUMNS).eq('status','published').not('approved_at','is',null).lte('release_at',now)
  const readExact=(replayId:string)=>released().eq('id',replayId).maybeSingle()
  const rows=await (async()=>{
    if(id){
      const {data,error}=await readExact(id)
      return error ? null : data ? [data] : []
    }
    const {data,error}=await released().order('release_at',{ascending:false}).limit(50)
    if(error)return null
    const recent=data||[]
    if(!show || recent.some(row=>row.id===show))return recent
    // A permalink may point to a recording older than the recent catalog.
    const target=await readExact(show)
    if(target.error)return null
    return target.data ? [target.data,...recent] : recent
  })()
  if(!rows)return NextResponse.json({error:'Replay catalog unavailable'},{status:503,headers:noStore})
  let stageApprovals: ReturnType<typeof readStageReplayApprovals> = []
  const stageRows=rows.filter(row=>row.storage_bucket===STAGE_REPLAY_BUCKET)
  if(stageRows.length){
    try { stageApprovals=readStageReplayApprovals(process.env.CS_STAGE_REPLAY_APPROVALS).filter(isExistingAhnikaArchive) } catch { /* A bad legacy manifest does not hide other replays. */ }
    if(process.env.CS_STAGE_AS_AIRED_REPLAY_ENABLED==='true'){
      const remaining=stageRows.filter(row=>!stageApprovals.some(approval=>approval.eventId===row.id))
      try { stageApprovals.push(...await readStageAsAiredReceipts(db,remaining.map(row=>row.id))) } catch { /* Missing production evidence hides only newly automated replays. */ }
    }
  }
  const stageApprovalFor=(row: (typeof rows)[number])=>stageApprovals.find(approval=>stageReplayDue(approval,Date.parse(now))&&stageReplayMatches(approval,row))
  const items=rows.filter(row=>row.storage_bucket!==STAGE_REPLAY_BUCKET||stageApprovalFor(row))
  if(id){
    const visible=items.find(record=>record.id===id)
    if(!visible)return NextResponse.json({error:'Replay unavailable'},{status:404,headers:noStore})
    const result=await readExact(id)
    if(result.error || !result.data)return NextResponse.json({error:'Replay unavailable'},{status:404,headers:noStore})
    if(result.data.storage_bucket!==visible.storage_bucket||result.data.storage_path!==visible.storage_path)return NextResponse.json({error:'Replay unavailable'},{status:404,headers:noStore})
    if(result.data.storage_bucket===STAGE_REPLAY_BUCKET){
      const approval=stageApprovalFor(result.data)
      if(!approval)return NextResponse.json({error:'Replay unavailable'},{status:404,headers:noStore})
      try{
        if(!stageReplayEventMatches(approval,await readStageReplayEvent(db,approval.eventId)))return NextResponse.json({error:'Replay unavailable'},{status:404,headers:noStore})
        const bytes=await verifiedMusicBytes(db,stageReplayAsset(approval))
        if(!isExistingAhnikaArchive(approval)){
          const current=await assertStageAsAiredSource(db,approval.eventId,Date.now())
          if(!stageReplayMatches(current.approval,result.data)||bytes.length!==current.mediaBytes)return NextResponse.json({error:'Replay unavailable'},{status:404,headers:noStore})
        }
      }catch{return NextResponse.json({error:'Reviewed recording unavailable'},{status:503,headers:noStore})}
    }else{
      // Music releases bind the reviewed master bytes, not just a mutable storage path.
      const music=await db.from('cs_music_releases').select('*').eq('id',id).maybeSingle()
      if(music.error)return NextResponse.json({error:'Replay verification unavailable'},{status:503,headers:noStore})
      if(music.data){
        if(!approvedRelease(music.data)||!music.data.vip_ready)return NextResponse.json({error:'Replay unavailable'},{status:404,headers:noStore})
        try{await verifiedMusicBytes(db,music.data.manifest.master)}catch{return NextResponse.json({error:'Reviewed recording unavailable'},{status:503,headers:noStore})}
      }
    }
    const bucket=await db.storage.getBucket(result.data.storage_bucket)
    if(bucket.error||!bucket.data||bucket.data.public)return NextResponse.json({error:'Replay private storage unavailable'},{status:503,headers:noStore})
    const signed=await db.storage.from(result.data.storage_bucket).createSignedUrl(result.data.storage_path,120)
    if(signed.error || !signed.data)return NextResponse.json({error:'Replay temporarily unavailable'},{status:503,headers:noStore})
    return NextResponse.json({url:signed.data.signedUrl,expiresInSeconds:120},{headers:noStore})
  }
  return NextResponse.json({entitled:true,items:items.map(({id,title,description,release_at})=>({id,title,description,release_at}))},{headers:noStore})
}
