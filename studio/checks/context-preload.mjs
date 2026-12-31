// Record calls in the isolated process. Do not change lookup, routing or permission decisions.
globalThis.countContext = name => appendFileSync(join(root,'events'),name+'\n')
plugin({
  name:'count-context-in-isolated-runtime',
  setup(build){
    build.onLoad({filter:/\/agent\/runtime\/index\.ts$/},({path})=>{
      const source=readFileSync(path,'utf8')
      const markers=[
        ['anchorSearchTurn = turn;', 'globalThis.countContext("anchor.tool.accepted");'],
        [source.includes('turnAnchors.read=modes.studioAnchorReaderForTurn(')
          ? 'turnAnchors.read=modes.studioAnchorReaderForTurn('
          : 'anchors = await modes.findStudioCreatorAnchors(', 'globalThis.countContext("anchor.lookup");'],
        ['return tool.execute(args[0], args[1], toolSignal,', 'globalThis.countContext("tool.dispatch "+tool.name);']
      ]
      let contents=source
      for(const [needle,trace] of markers){
        if(!source.includes(needle))throw Error('Unrecognized context implementation')
        contents=contents.replace(needle,trace+' '+needle)
      }
      return {loader:'ts',contents}
    })
  }
})
