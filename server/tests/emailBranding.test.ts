import {test} from 'node:test'
import assert from 'node:assert/strict'
import {brandingFromSettings,resolveEmailBranding,safeBrandUrl,wrapWithEmailLayout,TTC_LOGO_URL} from '../../src/lib/templateEngine'

const brand={sender_name:'Orion & "Team"',sender_logo_url:'https://assets.example.invalid/logo.png?x=1&y=2',sender_website:'https://example.invalid/',sender_address:'<Office>'}
test('shared wrapper preserves authored body and uses escaped configured HTTPS branding with inline image sizing',()=>{
 const body='<p>Merhaba <strong>ekip</strong></p>'
 const html=wrapWithEmailLayout(body,brand)
 assert.ok(html.includes(body))
 assert.ok(html.includes('src="https://assets.example.invalid/logo.png?x=1&amp;y=2"'))
 assert.ok(html.includes('width="160"'))
 assert.ok(html.includes('alt="Orion &amp; &quot;Team&quot;"'))
 assert.ok(html.includes('&lt;Office&gt;'))
 assert.ok(html.includes('role="presentation"'))
 assert.equal(wrapWithEmailLayout(html,brand),html)
 const changed=wrapWithEmailLayout(html,{...brand,sender_logo_url:'https://assets.example.invalid/new.png'})
 assert.equal(changed.split('orion-mail-layout:v2').length-1,1)
 assert.ok(changed.includes('new.png'));assert.ok(!changed.includes('logo.png'));assert.ok(changed.includes(body))
})
test('unsafe or missing URL falls back to visible escaped brand text',()=>{
 for(const bad of [null,'http://example.invalid/x','javascript:alert(1)','https://a:b@example.invalid/logo','https://example.invalid/a b','data:image/png;base64,AA']){
  assert.equal(safeBrandUrl(bad),null)
  const html=wrapWithEmailLayout('<p>Content</p>',{...brand,sender_logo_url:bad,sender_website:bad})
  assert.ok(!html.includes('<img '));assert.ok(!html.includes('<a href='))
  assert.ok(html.includes('Orion &amp; &quot;Team&quot;'))
 }
 assert.equal(brandingFromSettings({sender_name:'  ',sender_logo_url:'https://example.invalid/a%20b.png'}).sender_name,'Turkish Tech Community')
})
test('known legacy wrapper is replaced without duplicating the old header or discarding authored body',()=>{
 const legacy='<!DOCTYPE html><html lang="tr"><head></head><body><div class="email-wrapper"><div class="email-header"><img src="https://old.example.invalid/logo.png"></div><div class="email-body"><div><p>Keep me</p></div></div><div class="email-footer">Old footer</div></div></body></html>'
 const html=wrapWithEmailLayout(legacy,brand)
 assert.ok(html.includes('<div><p>Keep me</p></div>'))
 assert.ok(!html.includes('old.example.invalid'));assert.ok(!html.includes('Old footer'))
 assert.equal(html.split('orion-mail-layout:v2').length-1,1)
})

test('legacy configured Orion assets are retired while TTC name and custom content are preserved',()=>{
 const logo='https://example.supabase.co/storage/v1/object/public/Orion%20Tech%20Community/orion-tech-community-logo/orionlogo.png'
 const retired={sender_name:'Orion Tech Community',sender_logo_url:logo,sender_website:'https://oriontechcommunity.com',sender_address:null}
 const resolved=resolveEmailBranding(retired)
 assert.equal(resolved.sender_name,'Turkish Tech Community')
 assert.equal(resolved.sender_logo_url,TTC_LOGO_URL)
 assert.ok(wrapWithEmailLayout('<p>Test</p>',retired).includes('width="220"'))
 assert.ok(wrapWithEmailLayout('<p>Test</p>',retired).includes('#0b192c'))
 assert.equal(resolved.sender_website,null)
 const body='<p>Authored Orion research note</p>'
 const html=wrapWithEmailLayout(body,retired)
 assert.ok(html.includes('Turkish Tech Community'));assert.ok(html.includes(body))
 assert.ok(!html.includes(logo));assert.ok(!html.includes('https://oriontechcommunity.com'))
 const newBrand={...retired,sender_name:'Turkish Tech Community',sender_logo_url:'https://example.invalid/ttc.png',sender_website:'https://example.invalid/'}
 const newHtml=wrapWithEmailLayout(html,newBrand)
 assert.ok(newHtml.includes('ttc.png'));assert.ok(newHtml.includes('https://example.invalid/'));assert.ok(newHtml.includes(body))
 assert.equal(newHtml.split('orion-mail-layout:v2').length-1,1)
})

test('approved TTC logo is present in the public build source and fallback remains configurable',async()=>{
 const {readFile}=await import('node:fs/promises')
 const {createHash}=await import('node:crypto')
 const bytes=await readFile(new URL('../../public/branding/ttc-logo.jpg',import.meta.url))
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\\0'.replace('\\0','\0')).update(bytes).digest('hex'),'0e970ddcda94a5f0cf763489f450dd39ead995ae')
 assert.equal(brandingFromSettings({sender_name:'Turkish Tech Community'}).sender_logo_url,TTC_LOGO_URL)
 assert.equal(brandingFromSettings({sender_name:'Custom Sender'}).sender_logo_url,null)
})

test('default TTC logo uses the replacement live origin',()=>{
 assert.equal(TTC_LOGO_URL,'https://notify-flow-mail-worker.onrender.com/branding/ttc-logo.jpg')
})
