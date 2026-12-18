import {test} from 'node:test'
import assert from 'node:assert/strict'
import {validateImage,checkSignature,inspectImage} from '../lib/image-validation.ts'

test('partner artwork must be exactly 1080 by 1350 before upload',()=>{
  const valid={type:'image/webp',width:1080,height:1350,size:4096}
  assert.equal(validateImage(valid,true),'webp')
  for (const change of [{width:2160,height:2700},{type:'image/svg+xml'},{size:5242881},{size:0}])
    assert.throws(()=>validateImage({...valid,...change},true))
  assert.throws(()=>validateImage({...valid,width:8193},false))
})
test('fake JPEG fails before creating a preview',async()=>{
  await assert.rejects(inspectImage(new File(['invalid'],'photo.jpg',{type:'image/jpeg'})),/formato/)
  checkSignature(new Uint8Array([137,80,78,71,13,10,26,10]),'image/png')
})
