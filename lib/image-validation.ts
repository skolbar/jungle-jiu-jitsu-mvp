export type ImageInfo = {width:number; height:number; size:number; type:string}

export function validateImage(info:ImageInfo, slide:boolean) {
  const {width,height,size,type} = info
  if (!Number.isSafeInteger(size) || size<1 || size>5*1024*1024)
    throw new Error('Selecione uma imagem de até 5 MB.')
  if (!['image/jpeg','image/png','image/webp'].includes(type))
    throw new Error('Envie uma imagem PNG, JPEG ou WebP.')
  if (slide && (width!==1080 || height!==1350))
    throw new Error('Use uma imagem de 1080 × 1350 px.')
  if (![width,height].every(n=>Number.isSafeInteger(n) && n>0 && n<=8192) || width*height>24000000)
    throw new Error('Dimensões da imagem inválidas ou excessivas.')
  return type==='image/jpeg'?'jpg':type.slice(6)
}

export function checkSignature(bytes:Uint8Array,type:string) {
  const starts=(codes:number[],offset=0)=>codes.every((code,i)=>bytes[i+offset]===code)
  const valid=type==='image/jpeg'?starts([255,216,255]):
    type==='image/png'?starts([137,80,78,71,13,10,26,10]):
    type==='image/webp' && starts([82,73,70,70]) && starts([87,69,66,80],8)
  if (!valid) throw new Error('O formato não corresponde à imagem selecionada.')
}

export async function inspectImage(file:File,slide=false) {
  validateImage({width:1,height:1,size:file.size,type:file.type},false)
  checkSignature(new Uint8Array(await file.slice(0,12).arrayBuffer()),file.type)
  const image=new Image()
  const src=URL.createObjectURL(file)
  try {
    image.src=src
    await image.decode()
    return validateImage({width:image.naturalWidth,height:image.naturalHeight,size:file.size,type:file.type},slide)
  } finally {
    URL.revokeObjectURL(src)
  }
}
