import { createHash } from 'node:crypto'
import { debutWork } from '../../app/gallery/debut-work.ts'

type ArtworkBinding = Readonly<{ artworkSlug:string; displayPath:string; displaySha256:string; siteCommit:string }>
type Question = Readonly<{ ref:string; sha:string; text:string }>
const sha=(v:string)=>createHash('sha256').update(v,'utf8').digest('hex')
const SHA=/^[0-9a-f]{64}$/

// The protected booking separately verifies these display bytes and this
// site commit against the actual operator approval and public catalog.
export function isCanonicalGalleryArtwork(binding:ArtworkBinding) {
  return binding.artworkSlug===debutWork.slug&&binding.displayPath===debutWork.primary_image_url&&
    debutWork.description==='A brass saxophone at an open window, with the last light of sunset on the water.'&&
    SHA.test(binding.displaySha256)&&/^[0-9a-f]{40}$/.test(binding.siteCommit)
}

// Narrow, deterministic reasoning over the committed editorial catalog. These
// are whole-question matches, not keywords in arbitrary audience text. Do not
// send private or unrecognized prompts to a provider or synthesize them as speech.
const facts=[
  {id:'title',patterns:[/^(?:what is|what's) (?:this|the) (?:artwork|piece|work|painting) called\??$/,
    /^(?:what is|what's) the title(?: of (?:this|the) (?:artwork|piece|work))?\??$/],answer:()=>`The artwork is titled ${debutWork.title}.`},
  {id:'credit',patterns:[/^who (?:made|created) (?:this|the) (?:artwork|piece|work)\??$/,
    /^who is the artist\??$/],answer:()=>`The published artwork credits ${debutWork.artist_name}.`},
  {id:'subject',patterns:[/^what (?:is|do we see|can we see) in (?:this|the) (?:artwork|piece|work|image)\??$/,
    /^what does (?:this|the) (?:artwork|piece|work|image) show\??$/],answer:()=>debutWork.description},
  {id:'instrument',patterns:[/^what (?:kind of )?instrument is (?:that|shown|in the (?:artwork|image|picture))\??$/,
    /^is that a saxophone\??$/],answer:()=>`The published description identifies a brass saxophone.`},
  {id:'light',patterns:[/^what time of day (?:is it|is shown)\??$/,
    /^is (?:that|it) (?:a )?sunset\??$/],answer:()=>`The published description identifies the last light of sunset on the water.`},
  {id:'looking-prompt',patterns:[/^what (?:should|could) (?:i|we) look at (?:next|more closely)\??$/,
    /^where (?:should|could) (?:i|we) look next\??$/],answer:()=>`Try following the light from the brass toward the water. That's an invitation to look again, not a claim about the artist's intent.`},
  {id:'availability',patterns:[/^is (?:this|the) (?:artwork|piece|work) for sale\??$/,
    /^can (?:i|we) buy (?:this|the) (?:artwork|piece|work)\??$/],answer:()=>`This editorial artwork is display-only in the Gallery. I'm not offering a sale or checkout for it.`},
] as const

// This function only proposes a bounded response. A current authenticated,
// room-scoped moderator and the durable review still authorize any speech.
export function proposeGalleryGroundedAnswer(binding:ArtworkBinding,occurrenceBinding:string,question:Question) {
  if(!isCanonicalGalleryArtwork(binding)||!SHA.test(occurrenceBinding)||
      !SHA.test(question.sha)||sha(question.text)!==question.sha||question.text.length>500||
      !/^[\x20-\x7e]+$/.test(question.text)||question.text.trim()!==question.text)return null
  const normalized=question.text.toLowerCase().replace(/ +/g,' ')
  const matches=facts.filter(f=>f.patterns.some(pattern=>pattern.test(normalized)))
  if(matches.length!==1)return null
  const fact=matches[0],answer=fact.answer()
  const proposalSha=sha(JSON.stringify(['gallery-grounded-v1',occurrenceBinding,binding.siteCommit,
    binding.artworkSlug,binding.displayPath,binding.displaySha256,question.ref,question.sha,fact.id,answer]))
  return {factId:fact.id,answer,proposalSha}
}
