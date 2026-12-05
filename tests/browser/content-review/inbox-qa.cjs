const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const { chromium } = require('playwright')

const umd = pkg => fs.readFileSync(require.resolve(pkg).replace(/index.js$/, `umd/${pkg}.production.min.js`), 'utf8')
const build = file => ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React, esModuleInterop: true },
}).outputText
const fixture = `https://content-review.test/admin/content`
const folder = 'app/admin/content/'
const bundle = `${umd('react')}\n${umd('react-dom')}\n
const modules = {};
const sources = {
 "@/lib/content/venue-programs": function(exports, require) { ${build('lib/content/venue-programs.ts')} },
 "./review-queue": function(exports, require) { ${build(folder + 'review-queue.ts')} },
 "./WatermarkReview": function(exports, require) { ${build(folder + 'WatermarkReview.tsx')} },
 "./ClipWebsiteRelease": function(exports, require) { ${build(folder + 'ClipWebsiteRelease.tsx')} },
 website: function(exports, require) { ${build('app/admin/SiteContentPanel.tsx')} },
 inbox: function(exports, require) { ${build(folder + 'ContentReview.tsx')} }
};
function require(name) {
 if (name === 'react') return React;
 if (name === 'next/link') return props => React.createElement('a', props);
 if (name === 'next/navigation') return {useRouter:()=>({push:url=>location.assign(url)})};
 if (name.endsWith('.module.css')) return new Proxy({}, {get:(_,key)=>key === '__esModule' ? false : String(key)});
 if (name === './content/review-queue') return require('./review-queue');
 if (name === './SocialConnectionPanel') return () => null;
 if (!modules[name]) { modules[name] = {}; sources[name](modules[name], require); }
 return modules[name];
}
const props = location.pathname === '/admin/website' ? {standalone:true} : {jobId:new URLSearchParams(location.search).get('job')||undefined};
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(require(props.standalone ? 'website' : 'inbox').default,props));
`
const css = fs.readFileSync(folder + 'review.module.css', 'utf8')+fs.readFileSync('app/admin/dashboard.module.css', 'utf8')
const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box} body{margin:0}'+css+'</style><div id="root"></div><script src="/fixture.js"></script>'
const job = {id:'dbdfe374-1bca-44db-b150-63daa8c77c3c', title:'Stage motion preview', room:'stage', status:'pending_qa', canonical_asset_id:'master', updated_at:'review-1', output_url:'preview.mp4', slot_key:'canonical-still:stage:test', caption:'Test caption'}
const asset = {id:'master', kind:'venue', subject:'stage', active:true, approved_at:'yesterday', approved_by:'test-reviewer', sha256:'a'.repeat(64), url:'/approved-reference.svg', version:'current'}
const production = {...job,id:'working',title:'Gallery in production',room:'gallery',status:'generating'}
const stopped = {...job,id:'stopped',title:'Earlier stopped clip',status:'failed'}
const existingSite = {id:'standalone',title:'Kitchen opening copy',site_category:'kitchen',status:'pending_approval',source_job_id:null}
const futureSite = {id:'scheduled',title:'Scheduled website item',site_category:'bar',status:'approved',scheduled_at:'2099-12-01T10:00:00Z',source_job_id:null}

async function main() {
  const browser = await chromium.launch({headless:true, executablePath:process.env.CONTENT_REVIEW_CHROMIUM || undefined})
  try {
    const page = await browser.newPage({viewport:{width:375,height:812},serviceWorkers:'block'})
    page.setDefaultTimeout(8000)
    const errors = [], writes = []
    let watermark = '', approved = false, denied = false, published = false, hasDraft = false, reused = false, exportWatermark = '', scheduledAt = ''
    const exportPath=`variants/${job.id}/${'a'.repeat(64)}-landscape-preserve-frame-v1/${'b'.repeat(64)}.mp4`
    page.on('pageerror', e => errors.push(String(e)))
    await page.route('**/*', route => {
      const request = route.request(), url = new URL(request.url())
      if (url.origin !== new URL(fixture).origin) return route.abort()
      if (url.pathname === '/admin/content' || url.pathname === '/admin/website') return route.fulfill({ contentType:'text/html', body:html })
      if (url.pathname === '/fixture.js') return route.fulfill({ contentType:'text/javascript',body:bundle })
      if (url.pathname === '/approved-reference.svg') return route.fulfill({ contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="56"/>' })
      if (url.pathname === '/api/content/review' && request.method()==='GET') {
        if (denied) return route.fulfill({status:401,json:{error:'Sign in with an authorized account.'}})
        const detail = url.searchParams.has('job'), current = approved ? {...job,status:'approved',updated_at:'review-2',slot_key:reused?'reused-stage':job.slot_key} : job
        const draft = {id:'exact-site',title:'Stage website preview',site_category:'stage',status:published?'published':scheduledAt?'approved':'pending_approval',copy_draft:'Review this caption.',published_at:published?'2026-01-01T00:00:00Z':null,scheduled_at:scheduledAt||null,source_job_id:job.id,updated_at:published?'released':'site-revision'}
        const site = hasDraft ? [draft] : []
        return route.fulfill({json:{jobs:detail?[current]:[current,production,stopped],assets:[asset],websiteItems:detail?(reused?[]:site):[existingSite,futureSite,...site],relatedWebsiteItems:reused?[{...draft,id:'published-original',status:'published'}]:[],generationEnabled:false,monthlyLimitCents:2500,monthlyReservedCents:0}})
      }
      if (url.pathname === '/api/content/video-export') return route.fulfill({status:202,json:{status:'review_required',objectPath:exportPath}})
      if (url.pathname === '/api/content/watermark-review' && request.method()==='GET') {
        const derivative=url.searchParams.get('objectPath')===exportPath;
        const recorded=derivative?exportWatermark:watermark;
        return route.fulfill({body:'fake media for UI QA',headers:{'Content-Type':'video/mp4','X-Media-Sha256':'b'.repeat(64),'X-Media-Path':derivative?exportPath:'preview.mp4','X-Review-At':recorded?'2026-01-01T00:00:00Z':'','X-Review-Result':recorded}})
      }
      if (url.pathname === '/api/content/watermark-review' && request.method()==='POST') {
        const body=request.postDataJSON();writes.push(body);if(body.objectPath===exportPath)exportWatermark='pass';else watermark='pass'
        return route.fulfill({json:{saved:true}})
      }
      if (url.pathname === '/api/content/review' && request.method()==='POST') {
        writes.push(request.postDataJSON()); approved = true
        return route.fulfill({json:{id:job.id,status:'approved'}})
      }
      if (url.pathname === '/api/content/site' && request.method()==='GET') {
        assert.equal(url.searchParams.get('item'),'exact-site')
        return route.fulfill({json:{items:[{id:'exact-site',title:'Stage website preview',site_category:'stage',status:published?'published':'pending_approval',published_at:published?'2026-01-01T00:00:00Z':null,copy_draft:'Review this caption.',media_url:'preview.mp4',scheduled_at:null,source_job_id:job.id,updated_at:'site-revision'}]}})
      }
      if (url.pathname === '/api/content/site' && request.method()==='POST') {
        const body = request.postDataJSON()
        writes.push(body)
        if (body.action === 'prepare_clip') {
          assert.equal(body.jobId,job.id)
          hasDraft=true
          return route.fulfill({json:{prepared:true}})
        }
        scheduledAt=body.scheduledAt
        published=!scheduledAt
        return route.fulfill({json:{saved:true,published:1,socialQueued:false}})
      }
      return route.abort()
    })
    await page.goto(fixture)
    const inbox = page.getByRole('region',{name:'Review queue'})
    await inbox.getByRole('heading',{name:'Stage motion preview'}).waitFor()
    assert.equal(await inbox.getByRole('heading',{name:'Gallery in production'}).count(),0)
    assert.equal(await page.locator('video').count(),0)
    const search = page.getByRole('searchbox',{name:'Find in this list'})
    await search.fill('kitchen')
    assert.equal(await inbox.getByRole('heading',{name:'Stage motion preview'}).count(),0)
    await search.fill('')
    await page.getByRole('button',{name:/Waiting/}).click()
    await inbox.getByText('Website release scheduled',{exact:true}).waitFor()
    assert.equal(await inbox.getByText('Website release recorded',{exact:true}).count(),0)
    await page.getByRole('button',{name:/Completed & stopped/}).click()
    await inbox.getByRole('heading',{name:'Earlier stopped clip'}).waitFor()
    await page.getByRole('button',{name:/Needs you/}).click()
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true)
    if(process.env.CONTENT_REVIEW_QA_ARTIFACTS)await page.screenshot({path:process.env.CONTENT_REVIEW_QA_ARTIFACTS+'/review-queue-mobile.png',fullPage:true})
    await page.getByRole('link',{name:'Review video: Stage motion preview'}).click()
    await page.getByRole('heading',{name:'Stage motion preview',exact:true}).waitFor()
    await page.locator('video').waitFor()
    assert.equal(await page.locator('video').count(),1)
    await page.locator('summary').filter({hasText:'1. Watermark check'}).click()
    await page.getByRole('combobox',{name:'Watermark result',exact:true}).selectOption('pass')
    await page.getByLabel('What did you check?').fill('Synthetic full-clip inspection')
    await page.getByLabel('I checked the entire video.').check()
    await page.getByRole('button',{name:'Save watermark check'}).click()
    await page.getByText('Passed',{exact:true}).waitFor()
    assert.equal(writes.length,1)
    assert.equal(writes[0].sha256,'b'.repeat(64))
    await page.locator('summary').filter({hasText:'2. Accuracy review'}).click()
    const approveButton = page.getByRole('button',{name:'Approve clip accuracy'})
    assert.equal(await approveButton.isEnabled(),false)
    const checks = page.locator('fieldset').filter({has:approveButton}).getByRole('checkbox')
    for (const check of await checks.all()) await check.check()
    await approveButton.click()
    assert.equal(writes.length,2)
    assert.equal(writes[1].action,'approve')
    assert.equal(writes[1].canonicalSnapshot.version,'current')
    await page.getByRole('button',{name:'Prepare website draft',exact:true}).click()
    const release = page.getByRole('button',{name:'Publish to website now',exact:true})
    await release.waitFor()
    assert.equal(writes.length,3)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true)
    await page.setViewportSize({width:1280,height:900})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true)
    assert.equal(await release.isEnabled(),false)
    await page.getByLabel('When should it go live?').selectOption('later')
    await page.getByRole('checkbox',{name:/I confirm this caption/}).check()
    assert.equal(await page.getByRole('button',{name:'Schedule on website'}).isEnabled(),false)
    await page.getByLabel('When should it go live?').selectOption('now')
    await page.getByRole('checkbox',{name:/I confirm this caption/}).check()
    await release.click()
    await page.getByRole('heading',{name:'Published to the website'}).waitFor()
    assert.equal(await page.getByRole('link',{name:'View on the website ↗'}).getAttribute('href'),'/events?category=stage#feature-exact-site')
    assert.equal(writes.length,4)
    assert.equal(writes[3].id,'exact-site')
    assert.equal(writes[3].sourceJobId,job.id)
    assert.equal(writes[3].publishSocial,false)
    assert.equal(new URL(page.url()).pathname,'/admin/content')
    reused=true
    await page.goto(fixture+'?job='+job.id)
    await page.getByText('Already used on the website',{exact:true}).waitFor()
    assert.equal(await page.locator('video').count(),0)
    assert.equal(await page.getByRole('link',{name:/Open existing website record/}).getAttribute('href'),'/admin/website?item=published-original')
    await page.locator('summary').filter({hasText:'Optional download copy'}).click()
    await page.getByRole('button',{name:'Prepare 16:9 copy'}).click()
    await page.getByText('Copy prepared.',{exact:false}).waitFor()
    assert.equal(await page.getByRole('alert').count(),0)
    assert.equal(await page.getByRole('link',{name:'Download reviewed copy'}).count(),0)
    await page.getByRole('combobox',{name:'Watermark result',exact:true}).selectOption('pass')
    await page.getByLabel('What did you check?').fill('Synthetic derivative review')
    await page.getByLabel('I checked the entire video.').check()
    await page.getByRole('button',{name:'Save watermark check'}).click()
    await page.getByRole('link',{name:'Download reviewed copy'}).waitFor()
    assert.equal(writes[4].objectPath,exportPath)
    denied = true
    await page.goto(fixture+'?job='+job.id)
    const signin = page.getByRole('link',{name:'Sign in to Content Review →'})
    await signin.waitFor()
    assert.match(await signin.getAttribute('href'),/next=.*%3Fjob%3D/)
    assert.deepEqual(errors,[])
    console.log('Content Review browser checks passed: queue, search, status evidence, exact handoff, auth prompt, and mobile/desktop layout.')
  } finally { await browser.close() }
}
main().catch(e=>{console.error(e);process.exitCode=1})
