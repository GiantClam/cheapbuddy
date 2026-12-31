// Preserve the exact server-only resolution object until the original first-message
// hook. No listing/order identifiers are added to browser events or prompts.
export function patchAcceptance(agentSource,routeSource) {
 function replace(s,old,next){
   if(s.includes(next))return s;
   if(s.split(old).length!==2)throw Error('Unknown market acceptance hook: '+old);
   return s.replace(old,next);
 }
 agentSource=replace(agentSource,'modesModule.markStudioMarketSkillDelivered(marketId)','modesModule.markStudioMarketSkillDelivered(marketId, marketSkill)');
 routeSource=replace(routeSource,'skillMarketMarkDelivered?: (listingId: string) => Promise<void>;', 'skillMarketMarkDelivered?: (listingId: string, resolved?: unknown) => Promise<void>;');
 routeSource=replace(routeSource,'function markStudioMarketSkillDelivered(listingId: string)', 'function markStudioMarketSkillDelivered(listingId: string, resolved?: unknown)');
 routeSource=replace(routeSource,'await billing.skillMarketMarkDelivered(listingId);','await billing.skillMarketMarkDelivered(listingId, resolved);');
 return {agentSource,routeSource}
}
