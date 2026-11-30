const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'), vm=require('node:vm'), ts=require('typescript')
const model={exports:{}}
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/content/visitor-copy.ts','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText,model)
const {visitorFeatureCopy}=model.exports
test('legacy copy becomes useful to a guest without overriding unrelated or revised content',()=>{
  const title='The Cigar Lounge: conversation, craft and guided formats'
  assert.match(visitorFeatureCopy(title,'Laviche’s established Cigar Lounge formats include…'),/Don Aurelio Vanté/)
  assert.equal(visitorFeatureCopy(title,'New editorial text stays in place.'),'New editorial text stays in place.')
  assert.equal(visitorFeatureCopy('__proto__','A guest description.'),'A guest description.')
})
test('the operator console inherits the staff authorization check before rendering',()=>{
  const text=fs.readFileSync('app/host/avatar/layout.tsx','utf8')
  assert.match(text,/if \(!await isContentAdmin\(\)\) notFound\(\)/)
  assert.match(text,/index: false, follow: false/)
})
