// Only attach pixels to the final user turn of an explicitly selected visual API.
export function visionPayload({provider,body,image}){
  if(typeof image!=='string'||image.length>5000000)throw Error('Frame too large')
  const match=/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(image)
  if(!match||match[2].length%4)throw Error('Use a PNG or JPEG frame')
  const [,mime,data]=match
  const key=provider==='google'?'contents':'messages'
  const history=body[key].slice(),last=history.at(-1)
  if(last?.role!=='user')throw Error('An image requires a user request')
  if(provider==='google'){
    history[history.length-1]={...last,parts:[...last.parts,{inlineData:{mimeType:mime,data}}]}
  }else{
    const media=provider==='anthropic'?{type:'image',source:{type:'base64',media_type:mime,data}}:
      {type:'image_url',image_url:{url:image}}
    history[history.length-1]={...last,content:[{type:'text',text:last.content},media]}
  }
  return {...body,[key]:history}
}
