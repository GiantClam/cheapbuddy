// Loaded only by the local Bun process. All configured services are on loopback.
const networkFetch=globalThis.fetch
globalThis.fetch=Object.assign(async function(input,init) {
  const url=new URL(input?.url ?? input)
  if(url.protocol==='data:') return networkFetch(input,init)
  if(url.hostname!=='127.0.0.1' || url.protocol!=='http:') throw Error('External service disabled in local Studio')
  return networkFetch(input,{...init,redirect:'error'})
},networkFetch)
